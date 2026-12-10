import { SilenceRange } from '../types/analysis.types';

export const VOICE_SAMPLE_RATE = 16000;
const FRAME_SECONDS = 0.02;
const FRAME_SAMPLES = VOICE_SAMPLE_RATE * FRAME_SECONDS;
const FRAME_BYTES = FRAME_SAMPLES * 2;
const SPEECH_PADDING_SECONDS = 0.15;
const MIN_SPEECH_FRAMES = 5;
const MAX_SILENCES = 99;

interface FvadModule {
  HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(pointer: number): void;
  _fvad_new(): number;
  _fvad_free(detector: number): void;
  _fvad_set_mode(detector: number, mode: number): number;
  _fvad_set_sample_rate(detector: number, rate: number): number;
  _fvad_process(detector: number, frame: number, samples: number): number;
}

/** Receives signed 16-bit mono PCM. Only one 20 ms frame is buffered. */
export async function createVoiceActivity(
  duration: number,
  minSilenceSeconds: number,
  onProgress: (seconds: number) => void,
) {
  // The worker runs on Node 22, which supports requiring this ESM factory.
  const { default: loadFvad } = require('@echogarden/fvad-wasm') as {
    default: () => Promise<FvadModule>;
  };
  const wasm = await loadFvad();
  const detector = wasm._fvad_new();
  const pointer = wasm._malloc(FRAME_BYTES);
  const close = () => {
    if (pointer) wasm._free(pointer);
    if (detector) wasm._fvad_free(detector);
  };
  if (
    !detector ||
    !pointer ||
    wasm._fvad_set_sample_rate(detector, VOICE_SAMPLE_RATE) !== 0 ||
    wasm._fvad_set_mode(detector, 2) !== 0
  ) {
    close();
    throw new Error('Could not initialize WebRTC voice detection');
  }

  const frame = Buffer.alloc(FRAME_BYTES);
  const silences: SilenceRange[] = [];
  let buffered = 0;
  let frames = 0;
  let pauseStart = 0;
  let speechFrames = 0;

  const addPause = (end: number, speechFollows: boolean) => {
    if (end - pauseStart + 1e-6 < minSilenceSeconds) return;
    const start = pauseStart > 0 ? pauseStart + SPEECH_PADDING_SECONDS : 0;
    const stop = speechFollows ? end - SPEECH_PADDING_SECONDS : end;
    if (stop > start && silences.length < MAX_SILENCES)
      silences.push({ start, end: stop });
  };

  const processFrame = () => {
    wasm.HEAPU8.set(frame, pointer);
    const result = wasm._fvad_process(detector, pointer, FRAME_SAMPLES);
    if (result !== 0 && result !== 1)
      throw new Error('WebRTC voice detection rejected an audio frame');
    speechFrames = result === 1 ? speechFrames + 1 : 0;
    // Brief detections can be room noise. When speech is confirmed, keep its
    // first frames as well as a margin around the utterance.
    if (speechFrames === MIN_SPEECH_FRAMES) {
      const speechStart = (frames + 1 - MIN_SPEECH_FRAMES) * FRAME_SECONDS;
      addPause(Math.min(duration, speechStart), true);
    }
    if (speechFrames >= MIN_SPEECH_FRAMES)
      pauseStart = (frames + 1) * FRAME_SECONDS;
    frames++;
    if (frames % 50 === 0)
      onProgress(Math.min(duration, frames * FRAME_SECONDS));
  };

  return {
    write(chunk: Buffer) {
      let offset = 0;
      while (offset < chunk.length) {
        const bytes = Math.min(FRAME_BYTES - buffered, chunk.length - offset);
        chunk.copy(frame, buffered, offset, offset + bytes);
        buffered += bytes;
        offset += bytes;
        if (buffered === FRAME_BYTES) {
          processFrame();
          buffered = 0;
        }
      }
    },
    finish(): SilenceRange[] | null {
      if (buffered > 0) {
        frame.fill(0, buffered);
        processFrame();
      }
      if (!frames) return null;
      addPause(duration, false);
      return silences;
    },
    close,
  };
}
