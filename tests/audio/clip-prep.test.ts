import { describe, expect, it } from 'vitest';
import { MAX_CLIP_SOURCE_BYTES, encodeWavMono16, prepareClip, trimLeadingSilence } from '../../src/audio/ClipPrep';

describe('clip prep', () => {
  it('trims leading silence and cuts to 3 s', () => {
    expect(Array.from(trimLeadingSilence(new Float32Array([0, 0.001, 0, 0.5, 0.1])))).toEqual([0.5, 0.1].map(Math.fround));
    expect(trimLeadingSilence(new Float32Array([0, 0.01, -0.01])).length).toBe(0);
  });

  it('refuses to encode more than 3 s', () => {
    expect(() => encodeWavMono16(new Float32Array(4 * 22050), 22050)).toThrow();
  });

  it('encodes a mono 16-bit PCM WAV', () => {
    const w = encodeWavMono16(new Float32Array([0, 1, -1]), 22050);
    expect(w.length).toBe(50);
    const v = new DataView(w.buffer, w.byteOffset, w.byteLength);
    const tag = (o: number) => String.fromCharCode(...w.slice(o, o + 4));
    expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(v.getUint32(4, true)).toBe(42);
    expect([v.getUint16(20, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true)]).toEqual([1, 1, 22050, 16]);
    expect(v.getUint32(40, true)).toBe(6);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([0, 32767, -32768]);
  });

  it('prepareClip refuses huge files before decoding', async () => {
    await expect(prepareClip({ size: MAX_CLIP_SOURCE_BYTES + 1 } as Blob)).rejects.toThrow('That file is too big.');
  });
});
