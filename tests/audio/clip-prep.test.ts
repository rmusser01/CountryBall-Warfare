import { afterEach, describe, expect, it } from 'vitest';
import { MAX_CLIP_SOURCE_BYTES, encodeWavMono16, prepareClip, recordClip, trimLeadingSilence } from '../../src/audio/ClipPrep';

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

describe('recordClip stream cleanup', () => {
  const g = globalThis as any;
  const saved = { nav: Object.getOwnPropertyDescriptor(g, 'navigator'), mr: g.MediaRecorder };
  afterEach(() => {
    if (saved.nav) Object.defineProperty(g, 'navigator', saved.nav);
    g.MediaRecorder = saved.mr;
  });
  function setup(recorder: unknown) {
    let stops = 0;
    const stream = { getTracks: () => [{ stop: () => stops++ }] };
    Object.defineProperty(g, 'navigator', {
      configurable: true,
      value: { mediaDevices: { getUserMedia: async () => stream } },
    });
    g.MediaRecorder = recorder;
    return () => stops;
  }

  it('already-aborted signal stops tracks and resolves empty', async () => {
    const stops = setup(class {});
    const ac = new AbortController();
    ac.abort();
    expect((await recordClip(ac.signal)).size).toBe(0);
    expect(stops()).toBe(1);
  });

  it('recorder constructor failure stops tracks and rejects', async () => {
    const stops = setup(class { constructor() { throw new Error('x'); } });
    await expect(recordClip()).rejects.toThrow('Recording failed.');
    expect(stops()).toBe(1);
  });

  it('abort during recording stops tracks once and resolves', async () => {
    class FakeRec {
      state = 'inactive';
      mimeType = 'audio/webm';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      start() { this.state = 'recording'; }
      stop() { this.state = 'inactive'; this.onstop?.(); }
    }
    const stops = setup(FakeRec);
    const ac = new AbortController();
    const p = recordClip(ac.signal);
    await Promise.resolve();
    await Promise.resolve();
    ac.abort();
    await p;
    expect(stops()).toBe(1);
  });
});
