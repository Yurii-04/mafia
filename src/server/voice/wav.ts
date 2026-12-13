export interface PcmAudio {
  sampleRate: number;
  /** Mono, signed 16-bit. */
  samples: Int16Array;
}

interface WavFormat {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
}

const PCM = 1;
const IEEE_FLOAT = 3;
const EXTENSIBLE = 0xfffe;

/** Decodes a 16-bit integer or 32-bit float WAV file, downmixing it to mono. */
export function decodeWav(bytes: Uint8Array): PcmAudio {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (bytes.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Not a WAV file");

  let format: WavFormat | null = null;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;

    if (id === "fmt ") {
      format = {
        audioFormat: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bitsPerSample: view.getUint16(body + 14, true),
      };
    }
    if (id === "data") {
      if (!format) throw new Error("WAV data chunk comes before its format chunk");
      // Streamed WAVs may declare an unknown (maximal) data size, so the real end is the buffer's end.
      const end = Math.min(body + size, bytes.byteLength);
      return { sampleRate: format.sampleRate, samples: readSamples(view, body, end, format) };
    }
    offset = body + size + (size % 2);
  }
  throw new Error("WAV file has no data chunk");
}

function readSamples(view: DataView, start: number, end: number, format: WavFormat): Int16Array {
  const { audioFormat, channels, bitsPerSample } = format;
  const integer = bitsPerSample === 16 && (audioFormat === PCM || audioFormat === EXTENSIBLE);
  const float = bitsPerSample === 32 && (audioFormat === IEEE_FLOAT || audioFormat === EXTENSIBLE);
  if (!integer && !float)
    throw new Error(`Unsupported WAV encoding: format ${audioFormat}, ${bitsPerSample} bit`);

  const bytesPerSample = bitsPerSample / 8;
  const frames = Math.floor((end - start) / (bytesPerSample * channels));
  const samples = new Int16Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel++) {
      const at = start + (frame * channels + channel) * bytesPerSample;
      sum += integer ? view.getInt16(at, true) : view.getFloat32(at, true) * 32767;
    }
    samples[frame] = clamp16(sum / channels);
  }
  return samples;
}

/**
 * Changes the sample rate. Downsampling averages every source sample that falls into an output
 * sample's window, a cheap low-pass that keeps aliasing out of speech.
 */
export function resample(samples: Int16Array, from: number, to: number): Int16Array {
  if (from === to) return samples;
  const step = from / to;
  const output = new Int16Array(Math.floor(samples.length / step));

  for (let i = 0; i < output.length; i++) {
    const position = i * step;
    if (step <= 1) {
      const left = Math.floor(position);
      const a = samples[left] ?? 0;
      const b = samples[left + 1] ?? a;
      output[i] = clamp16(a + (b - a) * (position - left));
      continue;
    }
    const first = Math.floor(position);
    const last = Math.min(samples.length, Math.floor(position + step));
    let sum = 0;
    for (let j = first; j < last; j++) sum += samples[j] ?? 0;
    output[i] = clamp16(sum / Math.max(1, last - first));
  }
  return output;
}

/** Raw little-endian bytes, as `audio/pcm` consumers (Simli) expect. */
export function pcmBytes(samples: Int16Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (const [i, sample] of samples.entries()) view.setInt16(i * 2, sample, true);
  return bytes;
}

function clamp16(value: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(value)));
}
