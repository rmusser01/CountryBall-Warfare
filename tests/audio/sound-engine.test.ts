import { existsSync } from 'node:fs';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { SoundEngine, soundFileUrl } from '../../src/audio/SoundEngine';
import {
  LOSER_SOUNDS,
  VICTORY_SOUNDS,
  type LoserSoundId,
  type SimEvent,
  type TeamConfig,
  type VictorySoundId,
} from '../../src/sim/game/Types';
import { LOSER_LABELS, VICTORY_LABELS } from '../../src/ui/teamIdentityLabels';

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
      { type: 'HOLY_CHOIR', pos: { x: 60, y: 15, z: 60 } },
      { type: 'SNIPER_TRACE', from: { x: 20, y: 16, z: 20 }, to: { x: 95, y: 16, z: 20 } },
      { type: 'TELEPORT', unitId: 'u1', from: { x: 20, y: 16, z: 20 }, to: { x: 70, y: 16, z: 70 } },
      { type: 'TOOL_TICK', tool: 'blowtorch', unitId: 'u1', pos: { x: 30, y: 16, z: 30 }, dir: { x: 1, y: 0, z: 0 }, active: true },
      { type: 'POLAND_ROCKET_APEX', pos: { x: 50, y: 48, z: 50 }, ownerId: 'u1' },
    ];

    expect(() => sound.handleEvents(allEvents)).not.toThrow();
    expect(() => sound.updateChargeHum(true, 0.5)).not.toThrow();
    expect(() => sound.updateChargeHum(false, 0)).not.toThrow();
    expect(() => sound.dispose()).not.toThrow();
  });

  it('plays the your-turn chime, but not while muted', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;
    const sound = new SoundEngine();
    sound.unlock();

    sound.setMuted(true);
    sound.playTurnAlert();
    expect(state.oscillators).toHaveLength(0);
    sound.setMuted(false);
    sound.playTurnAlert();
    expect(state.oscillators).toHaveLength(2);
    sound.dispose();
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

  it('plays the bat whoosh when the rope is fired', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;
    const sound = new SoundEngine();
    sound.unlock();
    const made = () => [state.oscillators.length, state.bufferSources.length];

    sound.handleEvents([{ type: 'BAT_SWING', pos: { x: 0, y: 0, z: 0 }, dir: { x: 1, y: 0, z: 0 } }]);
    const bat = made();
    expect(bat[0] + bat[1]).toBeGreaterThan(0);
    sound.handleEvents([{ type: 'WEAPON_FIRED', unitId: 'u1', weaponId: 'rope', pos: { x: 0, y: 0, z: 0 } }]);
    expect(made()).toEqual([bat[0] * 2, bat[1] * 2]);
    sound.dispose();
  });

  it('plays a plip that gets higher with each skip', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;
    const sound = new SoundEngine();
    sound.unlock();
    const buffers = state.bufferSources.length;
    const starts = [1, 2, 3, 4].map((skip) => {
      sound.handleEvents([{ type: 'SPLASH', pos: { x: 0, y: 0, z: 0 }, skip }]);
      return state.oscillators.at(-1)!.frequency.setValueAtTime.mock.calls[0][0] as number;
    });
    expect(state.bufferSources.length).toBe(buffers); // not the big splash
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(new Set(starts).size).toBe(4);
  });

  it('deduplicates splash SFX when UNIT_DROWNED and SPLASH occur at the same XZ in one batch', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();

    // Single drowning emits both UNIT_DROWNED and SPLASH at same XZ -> only 1 splash SFX
    sound.handleEvents([
      { type: 'UNIT_DROWNED', unitId: 'u1', pos: { x: 42.5, y: 5.2, z: 31.25 } },
      { type: 'SPLASH', pos: { x: 42.5, y: 6.0, z: 31.25 } },
    ]);
    expect(state.bufferSources.length).toBe(1);
    expect(state.oscillators.length).toBe(1);

    // Two distinct drownings at different XZ -> 2 splash SFX (not 4)
    sound.handleEvents([
      { type: 'UNIT_DROWNED', unitId: 'u2', pos: { x: 10, y: 5.0, z: 20 } },
      { type: 'SPLASH', pos: { x: 10, y: 6.0, z: 20 } },
      { type: 'UNIT_DROWNED', unitId: 'u3', pos: { x: 80, y: 5.0, z: 90 } },
      { type: 'SPLASH', pos: { x: 80, y: 6.0, z: 90 } },
    ]);
    expect(state.bufferSources.length).toBe(3);
    expect(state.oscillators.length).toBe(3);

    // Standalone UNIT_DROWNED without SPLASH still triggers 1 splash SFX
    sound.handleEvents([
      { type: 'UNIT_DROWNED', unitId: 'u4', pos: { x: 55, y: 5.0, z: 55 } },
    ]);
    expect(state.bufferSources.length).toBe(4);
    expect(state.oscillators.length).toBe(4);

    sound.dispose();
  });

  it('plays a descending whistle sweep on WEAPON_FIRED for airstrike only', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();

    // Non-airstrike WEAPON_FIRED should not trigger the whistle
    sound.handleEvents([
      { type: 'WEAPON_FIRED', unitId: 'u1', weaponId: 'bazooka', pos: { x: 64, y: 18, z: 64 } },
    ]);
    expect(state.oscillators.length).toBe(0);

    // Airstrike WEAPON_FIRED triggers descending whistle sweep
    sound.handleEvents([
      { type: 'WEAPON_FIRED', unitId: 'u1', weaponId: 'airstrike', pos: { x: 64, y: 18, z: 64 } },
    ]);
    expect(state.oscillators.length).toBe(1);
    const whistle = state.oscillators[0];
    const startFreq = whistle.frequency.setValueAtTime.mock.calls[0][0] as number;
    const endFreq = whistle.frequency.exponentialRampToValueAtTime.mock.calls[0][0] as number;
    expect(startFreq).toBeGreaterThan(1200);
    expect(endFreq).toBeLessThan(500);
    expect(startFreq).toBeGreaterThan(endFreq);

    sound.dispose();
  });

  it('synthesizes Holy Choir, Sniper, Teleport, Tool Tick, and Rocket Sputter without error', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();
    expect(() =>
      sound.handleEvents([
        { type: 'HOLY_CHOIR', pos: { x: 60, y: 15, z: 60 } },
        { type: 'SNIPER_TRACE', from: { x: 20, y: 16, z: 20 }, to: { x: 95, y: 16, z: 20 } },
        { type: 'TELEPORT', unitId: 'u1', from: { x: 20, y: 16, z: 20 }, to: { x: 70, y: 16, z: 70 } },
        { type: 'TOOL_TICK', tool: 'drill', unitId: 'u1', pos: { x: 30, y: 16, z: 30 }, dir: { x: 0, y: -1, z: 0 }, active: true },
        { type: 'POLAND_ROCKET_APEX', pos: { x: 50, y: 48, z: 50 }, ownerId: 'u1' },
      ]),
    ).not.toThrow();

    // Holy Choir spawns at least 4 oscillator voices, plus sniper/teleport/drill/sputter
    expect(state.oscillators.length).toBeGreaterThanOrEqual(7);

    // TOOL_TICK is throttled with 0.12s cooldown so rapid 60Hz ticks don't spam voices
    const oscBeforeSpam = state.oscillators.length;
    const bufBeforeSpam = state.bufferSources.length;
    for (let i = 0; i < 5; i++) {
      state.currentTime += 0.016;
      sound.handleEvents([
        { type: 'TOOL_TICK', tool: 'blowtorch', unitId: 'u1', pos: { x: 30, y: 16, z: 30 }, dir: { x: 1, y: 0, z: 0 }, active: true },
      ]);
    }
    // At most 1 tick should have fired within 0.08s
    expect(state.oscillators.length - oscBeforeSpam + (state.bufferSources.length - bufBeforeSpam)).toBeLessThanOrEqual(2);

    // After > 0.12s, another tool tick fires cleanly
    state.currentTime += 0.15;
    const totalBefore = state.oscillators.length + state.bufferSources.length;
    sound.handleEvents([
      { type: 'TOOL_TICK', tool: 'jetpack', unitId: 'u1', pos: { x: 30, y: 20, z: 30 }, dir: { x: 0, y: 1, z: 0 }, active: true },
    ]);
    expect(state.oscillators.length + state.bufferSources.length).toBeGreaterThan(totalBefore);

    sound.dispose();
  });

  it('a higher Pogo Stick bounce sounds higher', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const sound = new SoundEngine();
    sound.unlock();
    const start = (pogo: number): number => {
      state.currentTime += 1;
      sound.handleEvents([{ type: 'JUMP', pos: { x: 30, y: 16, z: 30 }, pogo }]);
      return state.oscillators.at(-1)!.frequency.setValueAtTime.mock.calls[0][0] as number;
    };
    const pitches = [0, 1, 2, 3].map(start);
    expect(pitches).toEqual([...pitches].sort((a, b) => a - b));
    expect(new Set(pitches).size).toBe(4);
    sound.dispose();
    vi.restoreAllMocks();
  });

  it('synthesizes all 7 Wave 1 SimEvent audio cues cleanly without error', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();

    const wave1Events: SimEvent[] = [
      { type: 'SMG_TRACE', from: { x: 10, y: 16, z: 10 }, to: { x: 30, y: 16, z: 10 } },
      { type: 'FIRE_SHATTER', pos: { x: 40, y: 16, z: 40 }, count: 14 },
      { type: 'GAS_RELEASE', pos: { x: 45, y: 16, z: 45 }, radius: 5.5 },
      { type: 'STICKY_ATTACH', pos: { x: 50, y: 16, z: 50 } },
      { type: 'MELEE_STRIKE', kind: 'uppercut', unitId: 'u1', pos: { x: 20, y: 16, z: 20 }, dir: { x: 1, y: 0, z: 0 } },
      { type: 'MELEE_STRIKE', kind: 'poke', unitId: 'u1', pos: { x: 22, y: 16, z: 20 }, dir: { x: 1, y: 0, z: 0 } },
      { type: 'MELEE_STRIKE', kind: 'battle_axe', unitId: 'u1', pos: { x: 24, y: 16, z: 20 }, dir: { x: 1, y: 0, z: 0 } },
      { type: 'FIRE_TICK', unitId: 'u2', pos: { x: 41, y: 16, z: 40 }, amount: 4 },
      { type: 'POISON_TICK', unitId: 'u2', pos: { x: 46, y: 16, z: 45 }, amount: 5 },
    ];

    for (const ev of wave1Events) {
      const beforeVoices = state.oscillators.length + state.bufferSources.length;
      expect(() => sound.handleEvents([ev])).not.toThrow();
      const afterVoices = state.oscillators.length + state.bufferSources.length;
      expect(afterVoices).toBeGreaterThan(beforeVoices);
    }

    // Muted safely no-ops
    sound.setMuted(true);
    const mutedVoicesBefore = state.oscillators.length + state.bufferSources.length;
    expect(() => sound.handleEvents(wave1Events)).not.toThrow();
    expect(state.oscillators.length + state.bufferSources.length).toBe(mutedVoicesBefore);

    sound.dispose();
  });

  it('synthesizes CRITTER_HOP, CRITTER_WING_DEPLOY, and all 5 CRITTER_LAUNCH kinds cleanly', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();

    const critterEvents: SimEvent[] = [
      { type: 'CRITTER_HOP', kind: 'ram', pos: { x: 40, y: 16, z: 40 } },
      { type: 'CRITTER_HOP', kind: 'hussar', pos: { x: 41, y: 16, z: 40 } },
      { type: 'CRITTER_HOP', kind: 'bison', pos: { x: 42, y: 16, z: 40 } },
      { type: 'CRITTER_WING_DEPLOY', critterId: 'c_h1', pos: { x: 43, y: 18, z: 40 } },
      { type: 'CRITTER_LAUNCH', kind: 'ram', pos: { x: 44, y: 16, z: 40 } },
      { type: 'CRITTER_LAUNCH', kind: 'hussar', pos: { x: 45, y: 16, z: 40 } },
      { type: 'CRITTER_LAUNCH', kind: 'babushka', pos: { x: 46, y: 16, z: 40 } },
      { type: 'CRITTER_LAUNCH', kind: 'bison', pos: { x: 47, y: 16, z: 40 } },
      { type: 'CRITTER_LAUNCH', kind: 'falcon', pos: { x: 48, y: 16, z: 40 } },
    ];

    for (const ev of critterEvents) {
      const before = state.oscillators.length + state.bufferSources.length;
      expect(() => sound.handleEvents([ev])).not.toThrow();
      const after = state.oscillators.length + state.bufferSources.length;
      expect(after).toBeGreaterThan(before);
    }

    // Muted safely no-ops
    sound.setMuted(true);
    const mutedBefore = state.oscillators.length + state.bufferSources.length;
    expect(() => sound.handleEvents(critterEvents)).not.toThrow();
    expect(state.oscillators.length + state.bufferSources.length).toBe(mutedBefore);

    sound.dispose();

    // Unavailable AudioContext safely no-ops
    delete (globalThis as Record<string, unknown>).AudioContext;
    const headlessSound = new SoundEngine();
    expect(() => headlessSound.handleEvents(critterEvents)).not.toThrow();
    headlessSound.dispose();
  });

  it('death poof and grave thud play without throwing', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();
    expect(() => sound.playDeathPoof()).not.toThrow();
    expect(state.bufferSources.length).toBe(1);
    expect(() => sound.playGraveThud()).not.toThrow();
    const thud = state.oscillators[state.oscillators.length - 1];
    expect(thud.type).toBe('sine');
    expect(thud.frequency.setValueAtTime.mock.calls[0][0]).toBeCloseTo(110, 0);
    expect(thud.frequency.exponentialRampToValueAtTime.mock.calls[0][0]).toBeCloseTo(60, 0);

    sound.setMuted(true);
    const before = state.oscillators.length + state.bufferSources.length;
    sound.playDeathPoof();
    sound.playGraveThud();
    expect(state.oscillators.length + state.bufferSources.length).toBe(before);
    sound.dispose();

    delete (globalThis as Record<string, unknown>).AudioContext;
    const headless = new SoundEngine();
    expect(() => headless.playDeathPoof()).not.toThrow();
    expect(() => headless.playGraveThud()).not.toThrow();
    headless.dispose();
  });

  it('fireworks play one bang per burst, on time, and stay quiet when muted', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;
    const sound = new SoundEngine();
    sound.unlock();
    sound.playFireworks([0, 0.35]);
    expect(state.bufferSources).toHaveLength(2);
    const starts = state.bufferSources.map((s) => s.start.mock.calls[0][0] as number);
    expect(starts[1] - starts[0]).toBeCloseTo(0.35, 5);

    sound.setMuted(true);
    sound.playFireworks([0]);
    expect(state.bufferSources).toHaveLength(2);
    sound.dispose();
  });

  it('synthesizes BRIDGE_PLACED, CHUTE_DEPLOYED, BUFF_ACTIVATED (3 kinds), and UNIT_THAWED cleanly', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();

    const wave3Events: SimEvent[] = [
      { type: 'BRIDGE_PLACED', pos: { x: 50, y: 15, z: 50 }, yaw: 0, shape: 'flat', voxelCount: 24 },
      { type: 'CHUTE_DEPLOYED', unitId: 'u1', pos: { x: 52, y: 22, z: 50 } },
      { type: 'BUFF_ACTIVATED', kind: 'freeze', unitId: 'u1', teamIndex: 0, pos: { x: 54, y: 16, z: 50 } },
      { type: 'BUFF_ACTIVATED', kind: 'low_gravity', unitId: 'u1', teamIndex: 0, pos: { x: 56, y: 16, z: 50 } },
      { type: 'BUFF_ACTIVATED', kind: 'double_damage', unitId: 'u1', teamIndex: 0, pos: { x: 58, y: 16, z: 50 } },
      { type: 'UNIT_THAWED', unitId: 'u1', pos: { x: 60, y: 16, z: 50 } },
    ];

    for (const ev of wave3Events) {
      const before = state.oscillators.length + state.bufferSources.length;
      expect(() => sound.handleEvents([ev])).not.toThrow();
      const after = state.oscillators.length + state.bufferSources.length;
      expect(after).toBeGreaterThan(before);
    }

    // Muted safely no-ops
    sound.setMuted(true);
    const mutedBefore = state.oscillators.length + state.bufferSources.length;
    expect(() => sound.handleEvents(wave3Events)).not.toThrow();
    expect(state.oscillators.length + state.bufferSources.length).toBe(mutedBefore);

    sound.dispose();

    // Disposed engine safely no-ops
    expect(() => sound.handleEvents(wave3Events)).not.toThrow();

    // Unavailable AudioContext safely no-ops
    delete (globalThis as Record<string, unknown>).AudioContext;
    const headlessSound = new SoundEngine();
    expect(() => headlessSound.handleEvents(wave3Events)).not.toThrow();
    headlessSound.dispose();
  });

  it('synthesizes all 6 Wave 4 disaster events, 500KG heavy boom, and meteor whoosh with throttling & safe no-ops', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();

    const wave4Events: SimEvent[] = [
      { type: 'DISASTER_WARNING', kind: 'obelisk', pos: { x: 50, y: 16, z: 50 }, ownerTeamIndex: 0 },
      { type: 'DISASTER_WARNING', kind: 'orbital_laser', pos: { x: 52, y: 16, z: 50 }, ownerTeamIndex: 0 },
      { type: 'DISASTER_WARNING', kind: 'bomb_500kg', pos: { x: 54, y: 16, z: 50 }, ownerTeamIndex: 0 },
      { type: 'DISASTER_WARNING', kind: 'earthquake', pos: { x: 64, y: 16, z: 64 }, ownerTeamIndex: 0 },
      { type: 'DISASTER_WARNING', kind: 'meteor_barrage', pos: { x: 64, y: 16, z: 64 }, ownerTeamIndex: 0 },
      { type: 'OBELISK_SLAM', pos: { x: 50, y: 15, z: 50 } },
      { type: 'EARTHQUAKE_TICK', intensity: 1 },
      { type: 'NUKE_DETONATED', waterLevel: 9.5, teamIndex: 0 },
      { type: 'LASER_TICK', pos: { x: 52, y: 14, z: 50 }, topY: 16 },
      { type: 'BOMB_EMBEDDED', pos: { x: 54, y: 15, z: 50 } },
      { type: 'WEAPON_FIRED', unitId: 'u1', weaponId: 'meteor_barrage', pos: { x: 64, y: 16, z: 64 } },
    ];

    for (const ev of wave4Events) {
      const before = state.oscillators.length + state.bufferSources.length;
      expect(() => sound.handleEvents([ev])).not.toThrow();
      const after = state.oscillators.length + state.bufferSources.length;
      expect(after).toBeGreaterThan(before);
    }

    // 500KG explosion (radius >= 9.5) spawns extra sub-bass boom layer compared to standard explosion
    state.currentTime += 1.0;
    const beforeStd = state.oscillators.length + state.bufferSources.length;
    sound.handleEvents([{ type: 'EXPLOSION', pos: { x: 50, y: 15, z: 50 }, radius: 4.5, maxDamage: 45, rubble: [] }]);
    const stdVoices = state.oscillators.length + state.bufferSources.length - beforeStd;

    state.currentTime += 1.0;
    const before500 = state.oscillators.length + state.bufferSources.length;
    sound.handleEvents([{ type: 'EXPLOSION', pos: { x: 50, y: 15, z: 50 }, radius: 10.0, maxDamage: 100, rubble: [] }]);
    const bomb500Voices = state.oscillators.length + state.bufferSources.length - before500;
    expect(bomb500Voices).toBeGreaterThan(stdVoices);

    // Throttling: rapid EARTHQUAKE_TICK and LASER_TICK within 0.18s do not spam voices
    state.currentTime += 1.0;
    const eqBefore = state.oscillators.length + state.bufferSources.length;
    sound.handleEvents([{ type: 'EARTHQUAKE_TICK', intensity: 1 }]);
    const eqAfterFirst = state.oscillators.length + state.bufferSources.length;
    expect(eqAfterFirst).toBeGreaterThan(eqBefore);
    state.currentTime += 0.05;
    sound.handleEvents([{ type: 'EARTHQUAKE_TICK', intensity: 1 }]);
    expect(state.oscillators.length + state.bufferSources.length).toBe(eqAfterFirst);

    const lsBefore = state.oscillators.length + state.bufferSources.length;
    sound.handleEvents([{ type: 'LASER_TICK', pos: { x: 52, y: 12, z: 50 }, topY: 16 }]);
    const lsAfterFirst = state.oscillators.length + state.bufferSources.length;
    expect(lsAfterFirst).toBeGreaterThan(lsBefore);
    state.currentTime += 0.05;
    sound.handleEvents([{ type: 'LASER_TICK', pos: { x: 52, y: 10, z: 50 }, topY: 16 }]);
    expect(state.oscillators.length + state.bufferSources.length).toBe(lsAfterFirst);

    // Muted no-ops
    sound.setMuted(true);
    const mutedBefore = state.oscillators.length + state.bufferSources.length;
    expect(() => sound.handleEvents(wave4Events)).not.toThrow();
    expect(state.oscillators.length + state.bufferSources.length).toBe(mutedBefore);

    sound.dispose();

    // Disposed no-ops
    expect(() => sound.handleEvents(wave4Events)).not.toThrow();

    // Unavailable AudioContext no-ops
    delete (globalThis as Record<string, unknown>).AudioContext;
    const headless = new SoundEngine();
    expect(() => headless.handleEvents(wave4Events)).not.toThrow();
    headless.dispose();
  });

  it('deduplicates meteor_barrage whoosh when WEAPON_FIRED and DISASTER_WARNING arrive in the same handleEvents batch', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();

    // Single DISASTER_WARNING (meteor_barrage) node count
    const beforeSingle = state.oscillators.length + state.bufferSources.length;
    sound.handleEvents([
      { type: 'DISASTER_WARNING', kind: 'meteor_barrage', pos: { x: 64, y: 16, z: 64 }, ownerTeamIndex: 0 },
    ]);
    const singleCount = state.oscillators.length + state.bufferSources.length - beforeSingle;
    expect(singleCount).toBeGreaterThan(0);

    // Combined WEAPON_FIRED + DISASTER_WARNING in one batch must play only once (same node count)
    const beforeCombined = state.oscillators.length + state.bufferSources.length;
    sound.handleEvents([
      { type: 'WEAPON_FIRED', unitId: 'u1', weaponId: 'meteor_barrage', pos: { x: 64, y: 16, z: 64 } },
      { type: 'DISASTER_WARNING', kind: 'meteor_barrage', pos: { x: 64, y: 16, z: 64 }, ownerTeamIndex: 0 },
    ]);
    const combinedCount = state.oscillators.length + state.bufferSources.length - beforeCombined;
    expect(combinedCount).toBe(singleCount);

    // Single WEAPON_FIRED (meteor_barrage) alone still plays once
    const beforeFiredOnly = state.oscillators.length + state.bufferSources.length;
    sound.handleEvents([
      { type: 'WEAPON_FIRED', unitId: 'u1', weaponId: 'meteor_barrage', pos: { x: 64, y: 16, z: 64 } },
    ]);
    const firedOnlyCount = state.oscillators.length + state.bufferSources.length - beforeFiredOnly;
    expect(firedOnlyCount).toBe(singleCount);

    sound.dispose();
  });

  it('synthesizes all 8 FORT_* events, scales Wonder bell pitch by urgency, throttles damage crunch, and safely no-ops', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();

    const fortEvents: SimEvent[] = [
      { type: 'FORT_BUILDING_BUILT', buildingId: 'b1', slotId: 's1', kind: 'watchtower', teamIndex: 0, level: 1, pos: { x: 40, y: 15, z: 40 } },
      { type: 'FORT_BUILDING_REPAIRED', buildingId: 'b1', teamIndex: 0, hpRestored: 36, pos: { x: 40, y: 15, z: 40 } },
      { type: 'FORT_BUILDING_DAMAGED', buildingId: 'b1', teamIndex: 0, damage: 25, hp: 95, maxHp: 120, pos: { x: 40, y: 15, z: 40 } },
      { type: 'FORT_BUILDING_COLLAPSED', buildingId: 'b1', slotId: 's1', kind: 'watchtower', teamIndex: 0, pos: { x: 40, y: 15, z: 40 } },
      { type: 'FORT_KEEP_DESTROYED', teamIndex: 1, pos: { x: 80, y: 15, z: 80 } },
      { type: 'FORT_TURRET_FIRE', buildingId: 'b2', teamIndex: 0, from: { x: 45, y: 20, z: 40 }, targetPos: { x: 75, y: 16, z: 40 } },
      { type: 'FORT_DEPOT_RESUPPLY', teamIndex: 0, weaponIds: ['cluster'], pos: { x: 42, y: 15, z: 40 } },
      { type: 'FORT_WONDER_TICK', teamIndex: 0, turnsLeft: 3, pos: { x: 50, y: 25, z: 40 } },
    ];

    for (const ev of fortEvents) {
      const before = state.oscillators.length + state.bufferSources.length;
      expect(() => sound.handleEvents([ev])).not.toThrow();
      const after = state.oscillators.length + state.bufferSources.length;
      expect(after).toBeGreaterThan(before);
    }

    // FORT_WONDER_TICK pitch rises as turnsLeft drops (3 -> 0)
    const randSpy = vi.spyOn(Math, 'random').mockReturnValue(0.5); // neutral jitter = 1.0
    const oscBeforeT3 = state.oscillators.length;
    sound.handleEvents([{ type: 'FORT_WONDER_TICK', teamIndex: 0, turnsLeft: 3, pos: { x: 50, y: 25, z: 40 } }]);
    const freqT3 = state.oscillators[oscBeforeT3].frequency.setValueAtTime.mock.calls[0][0] as number;

    const oscBeforeT0 = state.oscillators.length;
    sound.handleEvents([{ type: 'FORT_WONDER_TICK', teamIndex: 0, turnsLeft: 0, pos: { x: 50, y: 25, z: 40 } }]);
    const freqT0 = state.oscillators[oscBeforeT0].frequency.setValueAtTime.mock.calls[0][0] as number;
    expect(freqT0).toBeGreaterThan(freqT3);
    randSpy.mockRestore();

    // FORT_BUILDING_DAMAGED throttling (~0.14s cooldown)
    state.currentTime += 1.0;
    const dmgBefore = state.oscillators.length + state.bufferSources.length;
    sound.handleEvents([
      { type: 'FORT_BUILDING_DAMAGED', buildingId: 'b1', teamIndex: 0, damage: 15, hp: 80, maxHp: 120, pos: { x: 40, y: 15, z: 40 } },
    ]);
    const dmgAfterFirst = state.oscillators.length + state.bufferSources.length;
    expect(dmgAfterFirst).toBeGreaterThan(dmgBefore);

    state.currentTime += 0.05;
    sound.handleEvents([
      { type: 'FORT_BUILDING_DAMAGED', buildingId: 'b1', teamIndex: 0, damage: 15, hp: 65, maxHp: 120, pos: { x: 40, y: 15, z: 40 } },
    ]);
    expect(state.oscillators.length + state.bufferSources.length).toBe(dmgAfterFirst);

    state.currentTime += 0.15;
    sound.handleEvents([
      { type: 'FORT_BUILDING_DAMAGED', buildingId: 'b1', teamIndex: 0, damage: 15, hp: 50, maxHp: 120, pos: { x: 40, y: 15, z: 40 } },
    ]);
    expect(state.oscillators.length + state.bufferSources.length).toBeGreaterThan(dmgAfterFirst);

    // Muted safely no-ops
    sound.setMuted(true);
    const mutedBefore = state.oscillators.length + state.bufferSources.length;
    expect(() => sound.handleEvents(fortEvents)).not.toThrow();
    expect(state.oscillators.length + state.bufferSources.length).toBe(mutedBefore);

    // Disposed safely no-ops
    sound.dispose();
    expect(() => sound.handleEvents(fortEvents)).not.toThrow();

    // Unavailable AudioContext safely no-ops
    delete (globalThis as Record<string, unknown>).AudioContext;
    const headless = new SoundEngine();
    expect(() => headless.handleEvents(fortEvents)).not.toThrow();
    headless.dispose();
  });

  it('deduplicates Keep collapse SFX when FORT_BUILDING_COLLAPSED (kind: keep) and FORT_KEEP_DESTROYED arrive in one batch', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;

    const sound = new SoundEngine();
    sound.unlock();

    const beforeKeepOnly = state.oscillators.length + state.bufferSources.length;
    sound.handleEvents([{ type: 'FORT_KEEP_DESTROYED', teamIndex: 1, pos: { x: 80, y: 15, z: 80 } }]);
    const keepOnlyVoices = state.oscillators.length + state.bufferSources.length - beforeKeepOnly;
    expect(keepOnlyVoices).toBeGreaterThan(0);

    const beforeBatch = state.oscillators.length + state.bufferSources.length;
    sound.handleEvents([
      {
        type: 'FORT_BUILDING_COLLAPSED',
        buildingId: 'b_keep_1',
        slotId: 's_keep_1',
        kind: 'keep',
        teamIndex: 1,
        pos: { x: 80, y: 15, z: 80 },
      },
      { type: 'FORT_KEEP_DESTROYED', teamIndex: 1, pos: { x: 80, y: 15, z: 80 } },
    ]);
    const batchVoices = state.oscillators.length + state.bufferSources.length - beforeBatch;
    expect(batchVoices).toBe(keepOnlyVoices);

    sound.dispose();
  });
});

describe('SoundEngine team sounds', () => {
  const orig = (globalThis as Record<string, unknown>).AudioContext;
  afterEach(() => {
    if (orig === undefined) delete (globalThis as Record<string, unknown>).AudioContext;
    else (globalThis as Record<string, unknown>).AudioContext = orig;
  });

  const team = (victorySound?: TeamConfig['victorySound'], loserSound?: TeamConfig['loserSound']) =>
    ({ nations: ['poland'], victorySound, loserSound }) as unknown as TeamConfig;
  const ended = (w: number | null, draw = false): SimEvent[] => [
    { type: 'MATCH_ENDED', winnerTeamIndex: w, isDraw: draw },
  ];

  it('winner cheers first, then each distinct loser sound', () => {
    const { MockAudioContext } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;
    const sound = new SoundEngine();
    const v = vi.spyOn(sound, 'playVictorySound').mockImplementation(() => {});
    const l = vi.spyOn(sound, 'playLoserSound').mockImplementation(() => {});
    sound.handleEvents(ended(0), [
      team('airhorn', 'trombone'),
      team('fanfare', 'boo'),
      team('fanfare', 'boo'),
      team('cheer', 'raspberry'),
    ]);
    expect(v).toHaveBeenCalledTimes(1);
    expect(v.mock.calls[0][0]).toBe('airhorn');
    expect(v.mock.calls[0][1] ?? 0).toBe(0);
    expect(l).toHaveBeenCalledTimes(2);
    expect(l.mock.calls[0][0]).toBe('boo');
    expect(l.mock.calls[0][1]).toBeCloseTo(1.6);
    expect(l.mock.calls[1][0]).toBe('raspberry');
    expect(l.mock.calls[1][1]).toBeCloseTo(2.0);
  });

  it('an out-of-range winner plays no victory sound', () => {
    const { MockAudioContext } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;
    const sound = new SoundEngine();
    const v = vi.spyOn(sound, 'playVictorySound').mockImplementation(() => {});
    const l = vi.spyOn(sound, 'playLoserSound').mockImplementation(() => {});
    for (const w of [5, -1]) sound.handleEvents(ended(w), [team('airhorn', 'trombone'), team('fanfare', 'boo')]);
    expect(v).not.toHaveBeenCalled();
    expect(l).toHaveBeenCalledTimes(4);
  });

  it('a draw plays each distinct loser sound', () => {
    const { MockAudioContext } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;
    const sound = new SoundEngine();
    const v = vi.spyOn(sound, 'playVictorySound').mockImplementation(() => {});
    const l = vi.spyOn(sound, 'playLoserSound').mockImplementation(() => {});
    sound.handleEvents(ended(null, true), [team(undefined, 'trombone'), team()]);
    expect(v).not.toHaveBeenCalled();
    expect(l).toHaveBeenCalledTimes(1);
    expect(l.mock.calls[0][0]).toBe('trombone');
    expect(l.mock.calls[0][1]).toBeCloseTo(0);
  });

  it('no team list plays the old fanfare', () => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;
    const sound = new SoundEngine();
    sound.handleEvents(ended(0));
    expect(state.oscillators.filter((o) => o.type === 'triangle').length).toBe(3);
    const n = state.oscillators.length;
    sound.handleEvents(ended(0), []);
    expect(state.oscillators.slice(n).filter((o) => o.type === 'triangle').length).toBe(3);
  });
});

describe('SoundEngine team clips', () => {
  const origCtx = (globalThis as Record<string, unknown>).AudioContext;
  const origFetch = globalThis.fetch;
  afterEach(() => {
    if (origCtx === undefined) delete (globalThis as Record<string, unknown>).AudioContext;
    else (globalThis as Record<string, unknown>).AudioContext = origCtx;
    globalThis.fetch = origFetch;
  });

  const durations: Record<string, number> = { win: 3, lose: 1, 'fanfare.mp3': 5 };
  const setup = (failIds: string[] = []) => {
    const { MockAudioContext, state } = createMockAudioContextClass();
    (MockAudioContext.prototype as unknown as Record<string, unknown>).decodeAudioData = async (ab: ArrayBuffer) => ({
      duration: durations[new TextDecoder().decode(ab)] ?? 1,
    });
    (globalThis as Record<string, unknown>).AudioContext = MockAudioContext;
    const fetchMock = vi.fn(async (url: string) => {
      const id = url.split('/').pop()!;
      if (failIds.includes(id)) return { ok: false, arrayBuffer: async () => new ArrayBuffer(0) };
      return { ok: true, arrayBuffer: async () => new TextEncoder().encode(id).buffer };
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    return { state, fetchMock, sound: new SoundEngine() };
  };
  const url = (id: string) => `/api/library/assets/${id}`;
  const clipTeam = (victory?: string, loser?: string) =>
    ({
      nations: ['poland'],
      victorySound: 'fanfare',
      loserSound: 'trombone',
      media: { victory, loser },
    }) as unknown as TeamConfig;
  const ended = (w: number | null): SimEvent[] => [{ type: 'MATCH_ENDED', winnerTeamIndex: w, isDraw: false }];
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('a clip that is not decoded yet falls back to the built-in sound', () => {
    const { sound } = setup();
    const v = vi.spyOn(sound, 'playVictorySound').mockImplementation(() => {});
    vi.spyOn(sound, 'playLoserSound').mockImplementation(() => {});
    sound.handleEvents(ended(0), [clipTeam('win', 'lose'), clipTeam()]);
    expect(v).toHaveBeenCalledTimes(1);
  });

  it('decoded clips play instead of built-ins, deduped by url', async () => {
    const { sound, state } = setup();
    const v = vi.spyOn(sound, 'playVictorySound').mockImplementation(() => {});
    const l = vi.spyOn(sound, 'playLoserSound').mockImplementation(() => {});
    sound.preloadClips([url('win'), url('lose'), url('lose')]);
    await flush();
    sound.handleEvents(ended(0), [clipTeam('win'), clipTeam(undefined, 'lose'), clipTeam(undefined, 'lose')]);
    expect(v).not.toHaveBeenCalled();
    expect(l).not.toHaveBeenCalled();
    expect(state.bufferSources.length).toBe(2);
    expect(state.bufferSources[0].start.mock.calls[0][0]).toBeCloseTo(1.0);
  });

  it('losers wait for a long winner clip', async () => {
    const { sound, state } = setup();
    sound.preloadClips([url('win'), url('lose')]);
    await flush();
    sound.handleEvents(ended(0), [clipTeam('win'), clipTeam(undefined, 'lose')]);
    expect(state.bufferSources[1].start.mock.calls[0][0]).toBeCloseTo(1.0 + 3.2);

    const b = setup();
    const l = vi.spyOn(b.sound, 'playLoserSound').mockImplementation(() => {});
    b.sound.handleEvents(ended(0), [clipTeam(), clipTeam()]);
    expect(l.mock.calls[0][1]).toBeCloseTo(1.6);
  });

  it('a failed clip fetch is remembered and never retried in that session', async () => {
    const { sound, fetchMock } = setup(['bad']);
    sound.preloadClips([url('bad')]);
    await flush();
    sound.preloadClips([url('bad')]);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sound.playClip(url('bad'))).toBe(false);
    expect(sound.clipDuration(url('bad'))).toBeNull();
  });

  it('every built-in sound but the raspberry ships as a file, each under its own name', () => {
    for (const id of [...VICTORY_SOUNDS, ...LOSER_SOUNDS]) {
      if (id !== 'raspberry') expect(existsSync(`public/sounds/${id}.mp3`), id).toBe(true);
    }
    const names = [...Object.values(VICTORY_LABELS), ...Object.values(LOSER_LABELS)];
    expect(new Set(names).size).toBe(VICTORY_SOUNDS.length + LOSER_SOUNDS.length);
  });

  it('a built-in sound plays its file once it has loaded, even when preload is still in flight', async () => {
    const { sound, state, fetchMock } = setup();
    sound.preloadClips([soundFileUrl('cheer2')!]);
    sound.playVictorySound('cheer2');
    await flush();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['/sounds/cheer2.mp3']);
    expect(state.bufferSources.length).toBe(1);
    expect(state.oscillators.length).toBe(0);
  });

  it('a built-in sound whose file will not load uses the synth instead', async () => {
    const all = [...VICTORY_SOUNDS, ...LOSER_SOUNDS];
    const { sound, state } = setup(all.map((id) => `${id}.mp3`));
    for (const id of all) {
      const before = state.oscillators.length + state.bufferSources.length;
      if ((VICTORY_SOUNDS as readonly string[]).includes(id)) sound.playVictorySound(id as VictorySoundId);
      else sound.playLoserSound(id as LoserSoundId);
      await flush();
      expect(state.oscillators.length + state.bufferSources.length, id).toBeGreaterThan(before);
    }
  });

  it('the raspberry stays synthesized', () => {
    const { sound, state, fetchMock } = setup();
    sound.playLoserSound('raspberry');
    expect(state.oscillators.length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('losers wait for a long built-in winner file', async () => {
    const { sound, state } = setup();
    sound.preloadClips([soundFileUrl('fanfare')!, soundFileUrl('trombone')!]);
    await flush();
    sound.handleEvents(ended(0), [clipTeam(), clipTeam()]);
    await flush();
    expect(state.bufferSources[1].start.mock.calls[0][0]).toBeCloseTo(1.0 + 5.2);
  });

  it('previewClip plays once the clip is ready', async () => {
    const { sound, state } = setup();
    sound.previewClip(url('win'));
    await flush();
    expect(state.bufferSources.length).toBe(1);
    expect(sound.clipDuration(url('win'))).toBe(3);
  });

  it('previewClip during a preload plays once that load lands', async () => {
    const { sound, state, fetchMock } = setup();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const inner = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (u: string) => {
      await held;
      return inner(u);
    });
    sound.preloadClips([url('win')]);
    sound.previewClip(url('win'));
    await flush();
    expect(state.bufferSources.length).toBe(0);
    release();
    await flush();
    expect(state.bufferSources.length).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('two previewClip calls during a slow load play once', async () => {
    const { sound, state, fetchMock } = setup();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const inner = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (u: string) => {
      await held;
      return inner(u);
    });
    sound.previewClip(url('win'));
    sound.previewClip(url('win'));
    await flush();
    release();
    await flush();
    expect(state.bufferSources.length).toBe(1);
  });

  it('previewClip of a clip whose load fails plays nothing and does not throw', async () => {
    const { sound, state } = setup(['bad']);
    expect(() => sound.previewClip(url('bad'))).not.toThrow();
    await flush();
    expect(state.bufferSources.length).toBe(0);
  });
});
