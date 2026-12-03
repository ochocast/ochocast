import {
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { S3_CONFIG } from '../config/s3.config';
import {
  AnalysisJob,
  AnalysisResult,
  AnalysisSettings,
  SilenceRange,
} from '../types/analysis.types';
import { PermanentJobError } from '../types/job.types';
import { maxSourceBytes } from './transcoding.service';
import { createVoiceActivity, VOICE_SAMPLE_RATE } from './voice-activity';

type Detection = {
  duration: number;
  silences: SilenceRange[];
  outcome: 'cuts' | 'no_audio' | 'no_silence';
};
async function processOutput(
  command: string,
  args: string[],
  signal: AbortSignal,
  output: (chunk: Buffer) => void,
): Promise<void> {
  const child = spawn(command, args, {
    signal,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errorTail = '';
  child.stderr.on('data', (chunk) => {
    errorTail = (errorTail + chunk.toString()).slice(-2000);
  });
  const completed = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) =>
      code === 0
        ? resolve()
        : reject(
            signal.aborted
              ? new Error('Analysis interrupted')
              : new PermanentJobError(
                  'invalid_source',
                  `Audio analysis failed (${code}): ${errorTail}`,
                ),
          ),
    );
  });
  const readOutput = async () => {
    for await (const chunk of child.stdout) output(chunk);
  };
  try {
    await Promise.all([completed, readOutput()]);
  } catch (error) {
    child.kill();
    throw error;
  }
}
/** Pure file analysis for generated fixtures as well as the S3-backed worker. */
export async function analyzeFile(
  input: string,
  settings: AnalysisSettings,
  signal: AbortSignal,
  onProgress: (seconds: number) => void = () => {},
): Promise<Detection> {
  let probeText = '';
  await processOutput(
    process.env.FFPROBE_PATH || 'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration:stream=codec_type',
      '-of',
      'json',
      input,
    ],
    signal,
    (chunk) => {
      probeText = (probeText + chunk.toString()).slice(-1024 * 1024);
    },
  );
  let probe: {
    streams?: { codec_type: string }[];
    format?: { duration?: string };
  };
  try {
    probe = JSON.parse(probeText);
  } catch {
    throw new PermanentJobError('invalid_source', 'Unreadable source metadata');
  }
  const duration = Number(probe.format?.duration);
  if (
    !Number.isFinite(duration) ||
    duration < 1 ||
    !probe.streams?.some((s) => s.codec_type === 'video')
  )
    throw new PermanentJobError(
      'invalid_source',
      'Source duration or video stream missing',
    );
  if (!probe.streams.some((s) => s.codec_type === 'audio'))
    return { duration, silences: [], outcome: 'no_audio' };
  const activity = await createVoiceActivity(
    duration,
    settings.minSilenceSeconds,
    onProgress,
  );
  try {
    onProgress(0);
    await processOutput(
      process.env.FFMPEG_PATH || 'ffmpeg',
      [
        '-hide_banner',
        '-nostdin',
        '-nostats',
        '-v',
        'error',
        '-threads',
        '1',
        '-i',
        input,
        '-map',
        '0:a:0',
        '-vn',
        '-sn',
        '-dn',
        '-af',
        `aresample=${VOICE_SAMPLE_RATE}:async=1:first_pts=0`,
        '-ac',
        '1',
        '-ar',
        String(VOICE_SAMPLE_RATE),
        '-f',
        's16le',
        'pipe:1',
      ],
      signal,
      activity.write,
    );
    const silences = activity.finish();
    onProgress(duration);
    if (silences === null)
      return { duration, silences: [], outcome: 'no_audio' };
    return {
      duration,
      silences,
      outcome: silences.length ? 'cuts' : 'no_silence',
    };
  } finally {
    activity.close();
  }
}
export class AnalysisService {
  constructor(private readonly s3: S3Client) {}
  async analyze(
    job: AnalysisJob,
    signal: AbortSignal,
    onProgress: (seconds: number) => void,
  ): Promise<AnalysisResult> {
    if (job.sourceBytes > maxSourceBytes())
      throw new PermanentJobError(
        'source_too_large',
        'Original exceeds worker size limit',
      );
    const root = process.env.TRANSCODING_WORK_DIR || tmpdir();
    await mkdir(root, { recursive: true });
    const work = await mkdtemp(path.join(root, 'silence-analysis-'));
    try {
      const object = { Bucket: S3_CONFIG.mediaBucket, Key: job.sourceKey };
      let head;
      try {
        head = await this.s3.send(new HeadObjectCommand(object), {
          abortSignal: signal,
        });
      } catch (error) {
        if (
          (error as { $metadata?: { httpStatusCode?: number } }).$metadata
            ?.httpStatusCode === 404
        )
          throw new PermanentJobError(
            'invalid_source',
            'Original file not found',
          );
        throw error;
      }
      if (
        head.ETag !== job.sourceEtag ||
        head.ContentLength !== job.sourceBytes
      )
        throw new PermanentJobError(
          'invalid_source',
          'Original changed since analysis was requested',
        );
      let response;
      try {
        response = await this.s3.send(
          new GetObjectCommand({ ...object, IfMatch: job.sourceEtag }),
          { abortSignal: signal },
        );
      } catch (error) {
        const status = (error as { $metadata?: { httpStatusCode?: number } })
          .$metadata?.httpStatusCode;
        if (status === 404 || status === 412)
          throw new PermanentJobError(
            'invalid_source',
            'Original changed or disappeared',
          );
        throw error;
      }
      if (!response.Body)
        throw new PermanentJobError('invalid_source', 'Original is empty');
      let bytes = 0;
      const limit = new Transform({
        transform(chunk, _encoding, callback) {
          bytes += chunk.length;
          callback(
            bytes > job.sourceBytes || bytes > maxSourceBytes()
              ? new PermanentJobError(
                  'source_too_large',
                  'Original exceeds size budget',
                )
              : null,
            chunk,
          );
        },
      });
      const input = path.join(work, 'original');
      await pipeline(
        response.Body as Readable,
        limit,
        createWriteStream(input),
        { signal },
      );
      if (bytes !== job.sourceBytes)
        throw new Error('Incomplete source download');
      const detection = await analyzeFile(
        input,
        job.settings,
        signal,
        onProgress,
      );
      // The editable interval can end slightly before the file duration.
      const silences = detection.silences
        .filter(({ start }) => start < job.duration)
        .map(({ start, end }) => ({ start, end: Math.min(end, job.duration) }));
      return {
        jobId: job.jobId,
        success: true,
        ...detection,
        detector: 'webrtc-vad',
        silences,
        outcome:
          detection.outcome === 'no_audio'
            ? 'no_audio'
            : silences.length
              ? 'cuts'
              : 'no_silence',
      };
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }
}
