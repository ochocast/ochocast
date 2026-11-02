import { Inject, Injectable, Logger } from '@nestjs/common';
import { IRecordingVMGateway } from '../gateways/recording-vm.gateway';
import { IRecordingErrorGateway } from '../gateways/recording-error.gateway';
import { withSpan } from 'src/common/telemetry';

/**
 * Stop the recorder of a track; the recorder then posts the segment (US-1).
 * No-op when nothing is recording on the track. A failure is recorded for
 * the organizer (US-5c).
 */
@Injectable()
export class StopRecordingUsecase {
  private readonly logger = new Logger(StopRecordingUsecase.name);

  constructor(
    @Inject('RecordingVMGateway')
    private recordingVMGateway: IRecordingVMGateway,
    @Inject('RecordingErrorGateway')
    private recordingErrorGateway: IRecordingErrorGateway,
  ) {}

  async execute(trackId: string): Promise<void> {
    const { status } = await this.recordingVMGateway.getStatus(trackId);
    if (status !== 'recording') return;

    const attributes = { 'recording.track_id': trackId };
    try {
      await withSpan('recording.stop', attributes, () =>
        this.recordingVMGateway.stopRecording(trackId),
      );
    } catch (err) {
      this.logger.error(
        { event: 'recording.failed', ...attributes, err },
        'recording stop failed',
      );
      await this.recordingErrorGateway.setError(trackId, 'stop_failed');
      throw err;
    }
    this.logger.log(
      { event: 'recording.stopped', ...attributes },
      'recording stopped',
    );
    await this.recordingErrorGateway.clearError(trackId);
  }
}
