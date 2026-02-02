// Unit tests for audio utility functions
// Focus: PERF-001 buffer optimization and audio processing

import { describe, it, expect, beforeEach } from 'vitest';
import {
  convertToPCM16,
  decodePCM16ToFloat32,
  calculateAudioLevel,
  AudioChunkBuffer,
} from '../../src/lib/audio-utils';

describe('convertToPCM16', () => {
  it('converts silence (zeros) correctly', () => {
    const input = new Float32Array([0, 0, 0, 0]);
    const result = convertToPCM16(input);
    const view = new DataView(result);

    expect(result.byteLength).toBe(8); // 4 samples * 2 bytes
    for (let i = 0; i < 4; i++) {
      expect(view.getInt16(i * 2, true)).toBe(0);
    }
  });

  it('converts maximum positive value', () => {
    const input = new Float32Array([1.0]);
    const result = convertToPCM16(input);
    const view = new DataView(result);

    // Max positive 16-bit is 0x7FFF = 32767
    expect(view.getInt16(0, true)).toBe(32767);
  });

  it('converts maximum negative value', () => {
    const input = new Float32Array([-1.0]);
    const result = convertToPCM16(input);
    const view = new DataView(result);

    // Max negative 16-bit is -0x8000 = -32768
    expect(view.getInt16(0, true)).toBe(-32768);
  });

  it('clamps values above 1.0', () => {
    const input = new Float32Array([1.5]);
    const result = convertToPCM16(input);
    const view = new DataView(result);

    expect(view.getInt16(0, true)).toBe(32767);
  });

  it('clamps values below -1.0', () => {
    const input = new Float32Array([-1.5]);
    const result = convertToPCM16(input);
    const view = new DataView(result);

    expect(view.getInt16(0, true)).toBe(-32768);
  });

  it('handles typical audio waveform', () => {
    const input = new Float32Array([0, 0.5, 1.0, 0.5, 0, -0.5, -1.0, -0.5]);
    const result = convertToPCM16(input);

    expect(result.byteLength).toBe(16);
  });
});

describe('decodePCM16ToFloat32', () => {
  it('decodes silence correctly', () => {
    const buffer = new ArrayBuffer(8);
    const view = new DataView(buffer);
    for (let i = 0; i < 4; i++) {
      view.setInt16(i * 2, 0, true);
    }

    const result = decodePCM16ToFloat32(buffer);

    expect(result.length).toBe(4);
    result.forEach(sample => expect(sample).toBe(0));
  });

  it('decodes maximum positive value', () => {
    const buffer = new ArrayBuffer(2);
    const view = new DataView(buffer);
    view.setInt16(0, 32767, true);

    const result = decodePCM16ToFloat32(buffer);

    expect(result[0]).toBeCloseTo(1.0, 2);
  });

  it('decodes maximum negative value', () => {
    const buffer = new ArrayBuffer(2);
    const view = new DataView(buffer);
    view.setInt16(0, -32768, true);

    const result = decodePCM16ToFloat32(buffer);

    expect(result[0]).toBe(-1.0);
  });

  it('roundtrip conversion is accurate', () => {
    // Original values
    const original = new Float32Array([0, 0.5, -0.5, 0.25, -0.75]);

    // Convert to PCM16 and back
    const pcm = convertToPCM16(original);
    const decoded = decodePCM16ToFloat32(pcm);

    expect(decoded.length).toBe(original.length);
    // Allow for quantization error (16-bit has ~0.00003 precision)
    for (let i = 0; i < original.length; i++) {
      expect(decoded[i]).toBeCloseTo(original[i], 3);
    }
  });
});

describe('calculateAudioLevel', () => {
  it('returns 0 for silence', () => {
    const silence = new Float32Array(100);
    expect(calculateAudioLevel(silence)).toBe(0);
  });

  it('returns 1 for maximum amplitude', () => {
    // Full volume sine-ish wave (values between -1 and 1)
    const loud = new Float32Array([1, -1, 1, -1, 1, -1, 1, -1]);
    // RMS of this is 1, amplified by 3 = 3, clamped to 1
    expect(calculateAudioLevel(loud)).toBe(1);
  });

  it('returns value between 0 and 1 for typical audio', () => {
    // Typical speech-level audio (peak around 0.3)
    const speech = new Float32Array(100);
    for (let i = 0; i < 100; i++) {
      speech[i] = Math.sin(i * 0.1) * 0.3;
    }

    const level = calculateAudioLevel(speech);
    expect(level).toBeGreaterThan(0);
    expect(level).toBeLessThanOrEqual(1);
  });

  it('handles single sample', () => {
    const single = new Float32Array([0.5]);
    const level = calculateAudioLevel(single);
    // RMS of 0.5 is 0.5, * 3 = 1.5, clamped to 1
    expect(level).toBe(1);
  });
});

describe('AudioChunkBuffer (PERF-001 fix)', () => {
  let buffer: AudioChunkBuffer;

  beforeEach(() => {
    buffer = new AudioChunkBuffer();
  });

  describe('push', () => {
    it('starts empty', () => {
      expect(buffer.totalSamples).toBe(0);
      expect(buffer.chunkCount).toBe(0);
    });

    it('adds chunks without copying (O(1))', () => {
      const chunk1 = new Float32Array([1, 2, 3]);
      const chunk2 = new Float32Array([4, 5, 6, 7]);

      buffer.push(chunk1);
      expect(buffer.totalSamples).toBe(3);
      expect(buffer.chunkCount).toBe(1);

      buffer.push(chunk2);
      expect(buffer.totalSamples).toBe(7);
      expect(buffer.chunkCount).toBe(2);
    });

    it('handles large number of chunks efficiently', () => {
      // This should be O(N) not O(N²)
      const startTime = performance.now();

      for (let i = 0; i < 1000; i++) {
        buffer.push(new Float32Array(100));
      }

      const elapsed = performance.now() - startTime;
      expect(buffer.totalSamples).toBe(100000);
      expect(buffer.chunkCount).toBe(1000);
      // Should complete very quickly (< 50ms on any reasonable machine)
      expect(elapsed).toBeLessThan(50);
    });
  });

  describe('extractSamples', () => {
    it('extracts exact chunk size', () => {
      buffer.push(new Float32Array([1, 2, 3]));
      buffer.push(new Float32Array([4, 5, 6]));

      const extracted = buffer.extractSamples(3);

      expect(Array.from(extracted)).toEqual([1, 2, 3]);
      expect(buffer.totalSamples).toBe(3);
      expect(buffer.chunkCount).toBe(1);
    });

    it('extracts partial chunk', () => {
      buffer.push(new Float32Array([1, 2, 3, 4, 5]));

      const extracted = buffer.extractSamples(2);

      expect(Array.from(extracted)).toEqual([1, 2]);
      expect(buffer.totalSamples).toBe(3);
    });

    it('extracts across multiple chunks', () => {
      buffer.push(new Float32Array([1, 2]));
      buffer.push(new Float32Array([3, 4]));
      buffer.push(new Float32Array([5, 6]));

      const extracted = buffer.extractSamples(5);

      expect(Array.from(extracted)).toEqual([1, 2, 3, 4, 5]);
      expect(buffer.totalSamples).toBe(1);
    });

    it('extracts all samples', () => {
      buffer.push(new Float32Array([1, 2, 3]));

      const extracted = buffer.extractSamples(3);

      expect(Array.from(extracted)).toEqual([1, 2, 3]);
      expect(buffer.totalSamples).toBe(0);
      expect(buffer.chunkCount).toBe(0);
    });

    it('handles request larger than buffer', () => {
      buffer.push(new Float32Array([1, 2]));

      const extracted = buffer.extractSamples(10);

      // Should return what's available, rest is zeros
      expect(extracted[0]).toBe(1);
      expect(extracted[1]).toBe(2);
      expect(extracted.length).toBe(10);
      expect(buffer.totalSamples).toBe(0);
    });

    it('handles empty buffer', () => {
      const extracted = buffer.extractSamples(5);

      expect(extracted.length).toBe(5);
      expect(buffer.totalSamples).toBe(0);
    });
  });

  describe('clear', () => {
    it('clears all chunks', () => {
      buffer.push(new Float32Array([1, 2, 3]));
      buffer.push(new Float32Array([4, 5, 6]));

      buffer.clear();

      expect(buffer.totalSamples).toBe(0);
      expect(buffer.chunkCount).toBe(0);
    });
  });

  describe('streaming simulation', () => {
    it('handles typical streaming pattern', () => {
      // Simulate receiving chunks and playing them
      const receivedSamples: number[] = [];

      // Receive 10 chunks of 100 samples each
      for (let i = 0; i < 10; i++) {
        const chunk = new Float32Array(100);
        for (let j = 0; j < 100; j++) {
          chunk[j] = i * 100 + j;
        }
        buffer.push(chunk);
      }

      // Extract in playback chunks of 240 samples
      while (buffer.totalSamples >= 240) {
        const playChunk = buffer.extractSamples(240);
        receivedSamples.push(...Array.from(playChunk));
      }

      // Should have extracted 960 samples (4 * 240)
      expect(receivedSamples.length).toBe(960);
      // Remaining 40 samples
      expect(buffer.totalSamples).toBe(40);

      // Verify order is preserved
      for (let i = 0; i < receivedSamples.length; i++) {
        expect(receivedSamples[i]).toBe(i);
      }
    });
  });
});
