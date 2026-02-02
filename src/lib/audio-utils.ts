// Audio utility functions for PCM processing and buffer management

/**
 * Convert Float32Array audio to 16-bit PCM ArrayBuffer
 * Used for sending microphone audio to Gemini API (expects 16kHz mono PCM)
 */
export function convertToPCM16(float32Array: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(float32Array.length * 2);
  const view = new DataView(buffer);

  for (let i = 0; i < float32Array.length; i++) {
    // Clamp to [-1, 1] and convert to 16-bit signed integer
    const sample = Math.max(-1, Math.min(1, float32Array[i]));
    const int16 = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
    view.setInt16(i * 2, int16, true); // Little-endian
  }

  return buffer;
}

/**
 * Convert 16-bit PCM to Float32Array
 * Used for playing audio received from Gemini API (24kHz PCM)
 */
export function decodePCM16ToFloat32(pcmData: ArrayBuffer): Float32Array {
  const view = new DataView(pcmData);
  const numSamples = pcmData.byteLength / 2;
  const float32 = new Float32Array(numSamples);

  for (let i = 0; i < numSamples; i++) {
    const int16 = view.getInt16(i * 2, true); // Little-endian
    float32[i] = int16 / 0x8000; // Convert to float [-1, 1]
  }

  return float32;
}

/**
 * Calculate audio level (RMS) for visualizer
 * Returns a value between 0 and 1
 */
export function calculateAudioLevel(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  const rms = Math.sqrt(sum / samples.length);
  // Normalize to 0-1 range with some amplification
  return Math.min(1, rms * 3);
}

/**
 * Audio chunk buffer manager
 * Uses array of chunks to avoid O(N²) buffer reallocation
 */
export class AudioChunkBuffer {
  private chunks: Float32Array[] = [];
  private _totalSamples = 0;

  get totalSamples(): number {
    return this._totalSamples;
  }

  get chunkCount(): number {
    return this.chunks.length;
  }

  /**
   * Add a chunk to the buffer (O(1) operation)
   */
  push(chunk: Float32Array): void {
    this.chunks.push(chunk);
    this._totalSamples += chunk.length;
  }

  /**
   * Extract samples from the buffer
   * Only flattens the needed portion, avoiding full buffer copies
   */
  extractSamples(sampleCount: number): Float32Array {
    const result = new Float32Array(sampleCount);
    let offset = 0;
    let remaining = sampleCount;

    while (remaining > 0 && this.chunks.length > 0) {
      const chunk = this.chunks[0];
      const take = Math.min(remaining, chunk.length);

      result.set(chunk.subarray(0, take), offset);
      offset += take;
      remaining -= take;

      if (take === chunk.length) {
        // Consumed entire chunk, remove it
        this.chunks.shift();
      } else {
        // Partial consumption, keep remainder
        this.chunks[0] = chunk.subarray(take);
      }
      this._totalSamples -= take;
    }

    return result;
  }

  /**
   * Clear all buffered audio
   */
  clear(): void {
    this.chunks = [];
    this._totalSamples = 0;
  }
}
