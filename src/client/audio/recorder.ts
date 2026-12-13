/**
 * Records the player's microphone for server-side transcription. The browser cleans the signal
 * (echo cancellation keeps the agents' voices out, noise suppression, automatic gain), then the
 * clip is converted to 16 kHz mono WAV: what Whisper works at, and no ffmpeg needed on the server.
 */

export const STT_SAMPLE_RATE = 16_000;

const MIC: MediaTrackConstraints = {
  channelCount: 1,
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

export class MicRecorder {
  private readonly chunks: Blob[] = [];

  private constructor(
    private readonly stream: MediaStream,
    private readonly recorder: MediaRecorder,
  ) {
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
  }

  /** Asks for the microphone (the browser prompts once) and starts recording. */
  static async start(): Promise<MicRecorder> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: MIC });
    const recorder = new MediaRecorder(stream);
    const mic = new MicRecorder(stream, recorder);
    recorder.start();
    return mic;
  }

  /** Stops and returns the recording as 16 kHz mono WAV. */
  async stop(): Promise<Blob> {
    const stopped = new Promise<void>((resolve) => {
      this.recorder.onstop = () => resolve();
    });
    this.recorder.stop();
    await stopped;
    this.release();
    return toWav(new Blob(this.chunks, { type: this.recorder.mimeType }));
  }

  cancel() {
    if (this.recorder.state !== "inactive") this.recorder.stop();
    this.release();
  }

  private release() {
    for (const track of this.stream.getTracks()) track.stop();
  }
}

/** Decodes any recording the browser made and resamples it to 16 kHz mono WAV. */
async function toWav(recording: Blob): Promise<Blob> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await recording.arrayBuffer());
    const length = Math.max(1, Math.ceil(decoded.duration * STT_SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, length, STT_SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const mono = await offline.startRendering();
    return encodeWav(mono.getChannelData(0), STT_SAMPLE_RATE);
  } finally {
    void context.close();
  }
}

/** 16-bit PCM WAV from float samples in [-1, 1]. */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}
