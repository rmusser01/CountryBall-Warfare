import { describe, it, expect, vi, afterEach } from 'vitest';
import { SoundEngine } from '../../src/audio/SoundEngine';
import type { SimEvent } from '../../src/sim/game/Types';

interface MockAudioParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  setTargetAtTime: ReturnType<typeof vi.fn>;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
}

function createParam(initial = 0): MockAudioParam {
  const param: MockAudioParam = {
    value: initial,
    setValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    exponentialRampToValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    linearRampToValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    setTargetAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    cancelScheduledValues: vi.fn(),
  };
  return param;
}

function createMockAudioContextClass() {
  const state = {
    currentTime: 1.0,
    compressorsCreated: 0,
    masterToCompressorConnected: false,
    compressorToDestConnected: false,
    oscillators: [] as Array<{ type: string; frequency: MockAudioParam; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }>,
    bufferSources: [] as Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }>,
    closed: false,
  };

  class MockAudioContext {
    state = 'running';
    sampleRate = 44100;
    destination = { kind: 'destination' };

    get currentTime() {
      return state.currentTime;
    }

    resume = vi.fn(async () => {
      this.state = 'running';
    });

    close = vi.fn(async () => {
      state.closed = true;
      this.state = 'closed';
    });

    createGain = vi.fn(() => {
      const node = {
        kind: 'gain',
        gain: createParam(1),
        connect: vi.fn((target: { kind?: string }) => {
          if (target?.kind === 'compressor') {
            state.masterToCompressorConnected = true;
          }
          return target;
        }),
        disconnect: vi.fn(),
      };
      return node;
    });

    createDynamicsCompressor = vi.fn(() => {
      state.compressorsCreated++;
      return {
        kind: 'compressor',
        threshold: createParam(-24),
        knee: createParam(30),
        ratio: createParam(12),
        attack: createParam(0.003),
        release: createParam(0.25),
        connect: vi.fn((target: { kind?: string }) => {
          if (target?.kind === 'destination') {
            state.compressorToDestConnected = true;
          }
          return target;
        }),
        disconnect: vi.fn(),
      };
    });

    createOscillator = vi.fn(() => {
      const osc = {
        kind: 'osc',
        type: 'sine',
        frequency: createParam(440),
        connect: vi.fn((t: unknown) => t),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      state.oscillators.push(osc);
      return osc;
    });

    createBiquadFilter = vi.fn(() => ({
      kind: 'filter',
      type: 'lowpass',
      frequency: createParam(1000),
      Q: createParam(1),
      connect: vi.fn((t: unknown) => t),
      disconnect: vi.fn(),
    }));

    createBuffer = vi.fn((_channels: number, length: number, _sampleRate: number) => {
      const data = new Float32Array(length);
      return {
        getChannelData: () => data,
      };
    });

    createBufferSource = vi.fn(() => {
      const src = {
        kind: 'bufferSource',
        buffer: null as unknown,
        playbackRate: createParam(1),
        connect: vi.fn((t: unknown) => t),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      state.bufferSources.push(src);
      return src;
    });
  }

  return { MockAudioContext, state };
}

describe('SoundEngine', () => {
  const origAudioContext = (globalThis as Record<string, unknown>).AudioContext;

  afterEach(() => {
    if (origAudioContext === undefined) {
      delete (globalThis as Record<string, unknown>).AudioContext;
    } else {
      (globalThis as Record<string, unknown>).AudioContext = origAudioContext;
    }
  });

  it('gracefully no-ops when AudioContext is unavailable', () => {
    delete (globalThis as Record<string, unknown>).AudioContext;

    const sound = new SoundEngine();
    expect(() => sound.unlock()).not.toThrow();

    sound.setVolume(1.5);
    expect(sound.getVolume()).toBe(1);
    sound.setVolume(-0.4);
    expect(sound.getVolume()).toBe(0);
    sound.setMuted(true);
    expect(sound.isMuted()).toBe(true);

    const allEvents: SimEvent[] = [
      { type: 'EXPLOSION', pos: { x: 0, y: 0, z: 0 }, radius: 4, maxDamage: 45, rubble: [] },
      { type: 'SHOTGUN_TRACE', from: { x: 0, y: 0, z: 0 }, to: { x: 1, y: 0, z: 0 } },
      { type: 'BAT_SWING', pos: { x: 0, y: 0, z: 0 }, dir: { x: 1, y: 0, z: 0 } },
      { type: 'BOUNCE', pos: { x: 0, y: 0, z: 0 } },
      { type: 'MINE_TRIGGERED', mineId: 'm1', pos: { x: 0, y: 0, z: 0 } },
      { type: 'SPLASH', pos: { x: 0, y: 0, z: 0 } },
      { type: 'UNIT_DROWNED', unitId: 'u1', pos: { x: 0, y: 0, z: 0 } },
      { type: 'CRATE_COLLECTED', unitId: 'u1', pos: { x: 0, y: 0, z: 0 }, kind: 'health' },
      { type: 'JUMP', pos: { x: 0, y: 0, z: 0 } },
      { type: 'SUDDEN_DEATH', waterLevel: 8.5, firstTrigger: true },
      { type: 'TURN_STARTED', teamIndex: 0, unitId: 'u1', roundNumber: 1 },
      { type: 'MATCH_ENDED', winnerTeamIndex: 0, isDraw: false },
    ];

    expect(() => sound.handleEvents(allEvents)).not.toThrow();
    expect(() => sound.updateChargeHum(true, 0.5)).not.toThrow();
    expect(() => sound.updateChargeHum(false, 0)).not.toThrow();
    expect(() => sound.dispose()).not.toThrow();
  });

  it('routes through DynamicsCompressorNode, caps explosion voices at 3 within 0.25s, and sweeps charge hum 180-520Hz', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();

    expect(state.compressorsCreated).toBe(1);
    expect(state.masterToCompressorConnected).toBe(true);
    expect(state.compressorToDestConnected).toBe(true);

    // Fire 6 simultaneous explosions at t = 1.0s -> only 3 should spawn voices
    const burst: SimEvent[] = Array.from({ length: 6 }, () => ({
      type: 'EXPLOSION',
      pos: { x: 64, y: 15, z: 64 },
      radius: 4.5,
      maxDamage: 45,
      rubble: [],
    }));
    sound.handleEvents(burst);
    expect(state.bufferSources.length).toBe(3);

    // Advance time by 0.3s (> 0.25s window) -> new explosion plays
    state.currentTime = 1.3;
    sound.handleEvents([burst[0]]);
    expect(state.bufferSources.length).toBe(4);

    // Trigger all remaining event types and confirm pitch jitter stays within ±8%
    const oscBeforeJump = state.oscillators.length;
    sound.handleEvents([
      { type: 'JUMP', pos: { x: 0, y: 0, z: 0 } },
      { type: 'SHOTGUN_TRACE', from: { x: 0, y: 0, z: 0 }, to: { x: 10, y: 0, z: 0 } },
      { type: 'BAT_SWING', pos: { x: 0, y: 0, z: 0 }, dir: { x: 1, y: 0, z: 0 } },
      { type: 'BOUNCE', pos: { x: 0, y: 0, z: 0 } },
      { type: 'MINE_TRIGGERED', mineId: 'm1', pos: { x: 0, y: 0, z: 0 } },
      { type: 'SPLASH', pos: { x: 0, y: 0, z: 0 } },
      { type: 'UNIT_DROWNED', unitId: 'u1', pos: { x: 0, y: 0, z: 0 } },
      { type: 'CRATE_COLLECTED', unitId: 'u1', pos: { x: 0, y: 0, z: 0 }, kind: 'weapon', weaponId: 'cluster' },
      { type: 'SUDDEN_DEATH', waterLevel: 8.5, firstTrigger: true },
      { type: 'TURN_STARTED', teamIndex: 0, unitId: 'u1', roundNumber: 1 },
      { type: 'MATCH_ENDED', winnerTeamIndex: 0, isDraw: false },
    ]);
    const jumpOsc = state.oscillators[oscBeforeJump];
    const startFreqCall = jumpOsc.frequency.setValueAtTime.mock.calls[0][0] as number;
    expect(startFreqCall).toBeGreaterThanOrEqual(210 * 0.92 - 0.01);
    expect(startFreqCall).toBeLessThanOrEqual(210 * 1.08 + 0.01);

    // Charge hum sweeps from 180Hz to 520Hz
    const oscBefore = state.oscillators.length;
    sound.updateChargeHum(true, 0);
    expect(state.oscillators.length).toBe(oscBefore + 1);
    const humOsc = state.oscillators[state.oscillators.length - 1];
    expect(humOsc.frequency.value).toBeCloseTo(180, 1);

    sound.updateChargeHum(true, 1);
    expect(humOsc.frequency.value).toBeCloseTo(520, 1);

    sound.updateChargeHum(false, 0);
    sound.dispose();
    expect(state.closed).toBe(true);
  });
});
