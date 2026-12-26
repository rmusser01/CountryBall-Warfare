import type {
  CritterKind,
  DisasterKind,
  LoserSoundId,
  SimEvent,
  TeamConfig,
  VictorySoundId,
} from '../sim/game/Types';
import { assetUrl } from '../net/TeamLibraryFormat';
import { withAppBasePath } from '../net/LibraryApi';

const MAX_EXPLOSION_VOICES = 3;
const EXPLOSION_CAP_WINDOW_SEC = 0.25;
const TOOL_TICK_COOLDOWN_SEC = 0.12;
const EARTHQUAKE_TICK_COOLDOWN_SEC = 0.18;
const LASER_TICK_COOLDOWN_SEC = 0.18;
const FORT_DAMAGE_COOLDOWN_SEC = 0.14;
const CHARGE_HUM_MIN_HZ = 180;
const CHARGE_HUM_MAX_HZ = 520;
const NOISE_BUFFER_SECONDS = 1.5;

/** The file behind a built-in sound; null for the raspberry, which is only synthesized. */
export function soundFileUrl(id: VictorySoundId | LoserSoundId): string | null {
  return id === 'raspberry' ? null : withAppBasePath(`/sounds/${id}.mp3`);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

type AudioContextCtor = new () => AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  const g = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

/**
 * Pure Web Audio API procedural sound engine.
 * Routes all synthesized voices through `masterGain -> DynamicsCompressorNode -> destination`,
 * enforces explosion voice caps (max 3 within 0.25s), applies ±8% pitch jitter,
 * and gracefully no-ops when AudioContext is unavailable.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private humOsc: OscillatorNode | null = null;
  private humFilter: BiquadFilterNode | null = null;
  private humGain: GainNode | null = null;

  private muted = false;
  private volume = 0.75;
  private disposed = false;
  private readonly loading = new Map<string, Promise<void>>();
  private readonly previewWaiting = new Set<string>();
  private readonly clips = new Map<string, AudioBuffer | 'loading' | 'failed'>();

  private readonly explosionTimestamps: number[] = [];
  private lastToolTickTime = -Infinity;
  private lastEarthquakeTickTime = -Infinity;
  private lastLaserTickTime = -Infinity;
  private lastFortDamageTime = -Infinity;

  unlock(): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {
        // Ignore autoplay restriction rejections until next user gesture
      });
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterGain();
    if (muted) {
      this.silenceChargeHum();
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setVolume(v: number): void {
    this.volume = clamp(Number.isFinite(v) ? v : 0, 0, 1);
    this.applyMasterGain();
  }

  getVolume(): number {
    return this.volume;
  }

  /** Soft noise puff (~0.25 s) when a dead ball poofs. */
  playDeathPoof(): void {
    if (this.disposed || this.muted || !this.ensureContext()) return;
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(300 * pitch, now + 0.25);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.3, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.27);
  }

  /** One bang with a crackling tail per burst, each `delay` seconds from now. */
  playFireworks(delays: readonly number[]): void {
    if (this.disposed || this.muted || !this.ensureContext()) return;
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    for (const delay of delays) {
      const start = this.ctx.currentTime + delay;
      const pitch = this.jitterPitch();

      const thump = this.ctx.createOscillator();
      const thumpGain = this.ctx.createGain();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(170 * pitch, start);
      thump.frequency.exponentialRampToValueAtTime(45 * pitch, start + 0.2);
      thumpGain.gain.setValueAtTime(0.35, start);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, start + 0.25);
      thump.connect(thumpGain);
      thumpGain.connect(this.masterGain);
      thump.start(start);
      thump.stop(start + 0.27);

      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(900 * pitch, start);
      filter.frequency.exponentialRampToValueAtTime(3500 * pitch, start + 0.3);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.3, start);
      gain.gain.exponentialRampToValueAtTime(0.02, start + 0.14);
      for (let t = 0.2; t < 0.6; t += 0.04 + Math.random() * 0.05) {
        gain.gain.setValueAtTime(0.12 * (1 - t), start + t);
        gain.gain.exponentialRampToValueAtTime(0.001, start + t + 0.03);
      }
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      noise.start(start);
      noise.stop(start + 0.7);
    }
  }

  /** Low sine drop (110 -> 60 Hz over 0.15 s) when a headstone lands. */
  playGraveThud(): void {
    if (this.disposed || this.muted || !this.ensureContext()) return;
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(60, now + 0.15);
    gain.gain.setValueAtTime(0.4, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  handleEvents(events: readonly SimEvent[], teams?: readonly TeamConfig[]): void {
    if (this.disposed || this.muted || events.length === 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Deduplicate drowning splash SFX when MatchEngine emits both UNIT_DROWNED and SPLASH at the same XZ
    const splashCounts = new Map<string, number>();
    for (const event of events) {
      if (event.type === 'SPLASH') {
        const key = `${Math.round(event.pos.x * 100)},${Math.round(event.pos.z * 100)}`;
        splashCounts.set(key, (splashCounts.get(key) ?? 0) + 1);
      }
    }

    let playedMeteorWhoosh = false;
    for (const event of events) {
      switch (event.type) {
        case 'EXPLOSION':
          this.playExplosion(event.radius);
          break;
        case 'WEAPON_FIRED':
          if (event.weaponId === 'airstrike' || event.weaponId === 'napalm_strike') {
            this.playAirstrikeWhistle();
          } else if (event.weaponId === 'meteor_barrage' && !playedMeteorWhoosh) {
            playedMeteorWhoosh = true;
            this.playMeteorWhoosh();
          } else if (event.weaponId === 'rope') {
            this.playBatSwing();
          }
          break;
        case 'SHOTGUN_TRACE':
          this.playShotgun();
          break;
        case 'BAT_SWING':
          this.playBatSwing();
          break;
        case 'BOUNCE':
          this.playBounce();
          break;
        case 'MINE_TRIGGERED':
          this.playMineBeep();
          break;
        case 'SPLASH':
          if (event.skip) this.playSkip(event.skip);
          else this.playSplash();
          break;
        case 'UNIT_DROWNED': {
          const key = `${Math.round(event.pos.x * 100)},${Math.round(event.pos.z * 100)}`;
          const pending = splashCounts.get(key) ?? 0;
          if (pending > 0) {
            splashCounts.set(key, pending - 1);
          } else {
            this.playSplash();
          }
          break;
        }
        case 'CRATE_COLLECTED':
          this.playCrateChime();
          break;
        case 'JUMP':
          this.playJump(event.pogo);
          break;
        case 'SUDDEN_DEATH':
          this.playSuddenDeathHorn();
          break;
        case 'TURN_STARTED':
          this.playTurnStartClick();
          break;
        case 'MATCH_ENDED':
          this.playMatchEnd(event.winnerTeamIndex, event.isDraw, teams);
          break;
        case 'HOLY_CHOIR':
          this.playHolyChoir();
          break;
        case 'SNIPER_TRACE':
          this.playSniperCrack();
          break;
        case 'TELEPORT':
          this.playTeleportWarp();
          break;
        case 'TOOL_TICK':
          if (event.active) {
            this.playToolTick(event.tool);
          }
          break;
        case 'POLAND_ROCKET_APEX':
          this.playRocketSputter();
          break;
        case 'SMG_TRACE':
          this.playSmgPop();
          break;
        case 'FIRE_SHATTER':
          this.playFireShatter();
          break;
        case 'GAS_RELEASE':
          this.playGasRelease();
          break;
        case 'STICKY_ATTACH':
          this.playStickyAttach();
          break;
        case 'MELEE_STRIKE':
          this.playMeleeStrike(event.kind);
          break;
        case 'FIRE_TICK':
          this.playFireTick();
          break;
        case 'POISON_TICK':
          this.playPoisonTick();
          break;
        case 'CRITTER_HOP':
          this.playCritterHop(event.kind);
          break;
        case 'CRITTER_WING_DEPLOY':
          this.playCritterWingDeploy();
          break;
        case 'CRITTER_LAUNCH':
          this.playCritterLaunch(event.kind);
          break;
        case 'BRIDGE_PLACED':
          this.playBridgePlaced();
          break;
        case 'CHUTE_DEPLOYED':
          this.playChuteDeployed();
          break;
        case 'BUFF_ACTIVATED':
          this.playBuffActivated(event.kind);
          break;
        case 'UNIT_THAWED':
          this.playUnitThawed();
          break;
        case 'DISASTER_WARNING':
          if (event.kind === 'meteor_barrage') {
            if (!playedMeteorWhoosh) {
              playedMeteorWhoosh = true;
              this.playMeteorWhoosh();
            }
          } else {
            this.playDisasterWarning(event.kind);
          }
          break;
        case 'OBELISK_SLAM':
          this.playObeliskSlam();
          break;
        case 'EARTHQUAKE_TICK':
          this.playEarthquakeTick(event.intensity);
          break;
        case 'NUKE_DETONATED':
          this.playNukeDetonated();
          break;
        case 'LASER_TICK':
          this.playLaserTick();
          break;
        case 'BOMB_EMBEDDED':
          this.playBombEmbedded();
          break;
        case 'FORT_BUILDING_BUILT':
          this.playFortBuilt();
          break;
        case 'FORT_BUILDING_REPAIRED':
          this.playFortRepaired();
          break;
        case 'FORT_BUILDING_DAMAGED':
          this.playFortDamaged();
          break;
        case 'FORT_BUILDING_COLLAPSED':
          if (event.kind !== 'keep') {
            this.playFortCollapsed();
          }
          break;
        case 'FORT_KEEP_DESTROYED':
          this.playFortKeepDestroyed();
          break;
        case 'FORT_TURRET_FIRE':
          this.playFortTurretFire();
          break;
        case 'FORT_DEPOT_RESUPPLY':
          this.playFortDepotResupply();
          break;
        case 'FORT_WONDER_TICK':
          this.playFortWonderTick(event.turnsLeft);
          break;
        default:
          break;
      }
    }
  }

  updateChargeHum(charging: boolean, chargeRatio: number): void {
    if (this.disposed) return;

    if (!charging || this.muted) {
      this.silenceChargeHum();
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const ratio = clamp(chargeRatio, 0, 1);
    const freq = CHARGE_HUM_MIN_HZ + ratio * (CHARGE_HUM_MAX_HZ - CHARGE_HUM_MIN_HZ);
    const now = ctx.currentTime;

    if (!this.humOsc || !this.humGain || !this.humFilter) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(950, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);

      this.humOsc = osc;
      this.humFilter = filter;
      this.humGain = gain;
    }

    this.humOsc.frequency.setTargetAtTime(freq, now, 0.025);
    this.humGain.gain.setTargetAtTime(0.09 + ratio * 0.09, now, 0.03);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.humOsc) {
      try {
        this.humOsc.stop();
        this.humOsc.disconnect();
      } catch {
        // Ignore already-stopped oscillator errors
      }
      this.humOsc = null;
    }
    if (this.humFilter) {
      try {
        this.humFilter.disconnect();
      } catch {
        // ignore
      }
      this.humFilter = null;
    }
    if (this.humGain) {
      try {
        this.humGain.disconnect();
      } catch {
        // ignore
      }
      this.humGain = null;
    }
    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch {
        // ignore
      }
      this.masterGain = null;
    }
    if (this.compressor) {
      try {
        this.compressor.disconnect();
      } catch {
        // ignore
      }
      this.compressor = null;
    }
    if (this.ctx) {
      try {
        void this.ctx.close();
      } catch {
        // ignore
      }
      this.ctx = null;
    }
    this.noiseBuffer = null;
    this.explosionTimestamps.length = 0;
    this.lastToolTickTime = -Infinity;
    this.lastEarthquakeTickTime = -Infinity;
    this.lastLaserTickTime = -Infinity;
    this.lastFortDamageTime = -Infinity;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;

    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;

    try {
      const ctx = new Ctor();
      const masterGain = ctx.createGain();
      const compressor = ctx.createDynamicsCompressor();

      compressor.threshold.setValueAtTime(-14, ctx.currentTime);
      compressor.knee.setValueAtTime(12, ctx.currentTime);
      compressor.ratio.setValueAtTime(8, ctx.currentTime);
      compressor.attack.setValueAtTime(0.003, ctx.currentTime);
      compressor.release.setValueAtTime(0.2, ctx.currentTime);

      // Required routing: voice -> masterGain -> DynamicsCompressorNode -> destination
      masterGain.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.compressor = compressor;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
      this.applyMasterGain();
      return ctx;
    } catch {
      return null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * NOISE_BUFFER_SECONDS));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const gainVal = this.muted ? 0 : this.volume;
    this.masterGain.gain.setValueAtTime(gainVal, this.ctx.currentTime);
  }

  private silenceChargeHum(): void {
    if (!this.ctx || !this.humGain) return;
    this.humGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
  }

  /**
   * Random ±8% pitch multiplier in [0.92, 1.08].
   */
  private jitterPitch(): number {
    return 0.92 + Math.random() * 0.16;
  }

  private playExplosion(radius: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Enforce max 3 overlapping explosion voices within 0.25s
    while (
      this.explosionTimestamps.length > 0 &&
      now - this.explosionTimestamps[0] > EXPLOSION_CAP_WINDOW_SEC
    ) {
      this.explosionTimestamps.shift();
    }
    if (this.explosionTimestamps.length >= MAX_EXPLOSION_VOICES) {
      return;
    }
    this.explosionTimestamps.push(now);

    const pitch = this.jitterPitch();
    const scale = clamp(radius / 4.5, 0.55, 1.5);
    const duration = 0.42 + scale * 0.26;

    // Sub-bass sine drop
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(118 * pitch, now);
    subOsc.frequency.exponentialRampToValueAtTime(28 * pitch, now + duration * 0.85);

    subGain.gain.setValueAtTime(0.42 * scale, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    subOsc.connect(subGain);
    subGain.connect(this.masterGain);
    subOsc.start(now);
    subOsc.stop(now + duration + 0.02);

    // Lowpass noise burst
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.playbackRate.setValueAtTime(pitch, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + duration);

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.45 * scale, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + duration + 0.02);

    // 500KG Bomb (radius >= 9.5): extra deep sub-bass boom + extended shockwave layer
    if (radius >= 9.5) {
      const megaDur = 1.45;
      const megaOsc = this.ctx.createOscillator();
      const megaGain = this.ctx.createGain();
      megaOsc.type = 'sine';
      megaOsc.frequency.setValueAtTime(68 * pitch, now);
      megaOsc.frequency.exponentialRampToValueAtTime(18 * pitch, now + megaDur);

      megaGain.gain.setValueAtTime(0.62, now);
      megaGain.gain.exponentialRampToValueAtTime(0.001, now + megaDur);

      megaOsc.connect(megaGain);
      megaGain.connect(this.masterGain);
      megaOsc.start(now);
      megaOsc.stop(now + megaDur + 0.03);

      const shockNoise = this.ctx.createBufferSource();
      shockNoise.buffer = this.noiseBuffer;
      const shockFilter = this.ctx.createBiquadFilter();
      shockFilter.type = 'lowpass';
      shockFilter.frequency.setValueAtTime(420 * pitch, now);
      shockFilter.frequency.exponentialRampToValueAtTime(55, now + megaDur);
      const shockGain = this.ctx.createGain();
      shockGain.gain.setValueAtTime(0.5, now);
      shockGain.gain.exponentialRampToValueAtTime(0.001, now + megaDur);
      shockNoise.connect(shockFilter);
      shockFilter.connect(shockGain);
      shockGain.connect(this.masterGain);
      shockNoise.start(now);
      shockNoise.stop(now + megaDur + 0.03);
    }
  }

  private playAirstrikeWhistle(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();
    const duration = 0.95;

    // Crisp descending airstrike bomb whistle sweep
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(1750 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(340 * pitch, now + duration);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(380 * pitch, now + duration);
    filter.Q.setValueAtTime(2.5, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  }

  private playShotgun(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Sharp bandpass noise crack
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.playbackRate.setValueAtTime(pitch, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1650 * pitch, now);
    filter.Q.setValueAtTime(1.4, now);

    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.5, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.18);

    // Low-mid punch
    const punch = this.ctx.createOscillator();
    const punchGain = this.ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(190 * pitch, now);
    punch.frequency.exponentialRampToValueAtTime(48, now + 0.12);

    punchGain.gain.setValueAtTime(0.32, now);
    punchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    punch.connect(punchGain);
    punchGain.connect(this.masterGain);
    punch.start(now);
    punch.stop(now + 0.15);
  }

  private playBatSwing(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Woody thwack
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(115 * pitch, now + 0.09);

    gain.gain.setValueAtTime(0.36, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.13);

    // Air whoosh
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(450 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(1500 * pitch, now + 0.14);
    filter.Q.setValueAtTime(2.0, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.24, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.2);
  }

  private playBounce(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(920 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(520 * pitch, now + 0.08);

    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  private playMineBeep(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Urgent double high square beep
    for (let i = 0; i < 2; i++) {
      const start = now + i * 0.12;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1480 * pitch, start);

      gain.gain.setValueAtTime(0.14, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.08);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.09);
    }
  }

  /** A short plip, higher with each skip so they can be counted: no pitch jitter here. */
  private playSkip(skip: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = 520 * 1.25 ** (skip - 1);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 1.8, now + 0.07);

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  private playSplash(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Filtered noise splash
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(260 * pitch, now + 0.36);
    filter.Q.setValueAtTime(1.5, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.32, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.4);

    // Water plop bubble
    const plop = this.ctx.createOscillator();
    const pGain = this.ctx.createGain();
    plop.type = 'sine';
    plop.frequency.setValueAtTime(340 * pitch, now);
    plop.frequency.exponentialRampToValueAtTime(120 * pitch, now + 0.14);

    pGain.gain.setValueAtTime(0.22, now);
    pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    plop.connect(pGain);
    pGain.connect(this.masterGain);
    plop.start(now);
    plop.stop(now + 0.18);
  }

  private playCrateChime(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();
    const notes = [587.33, 880]; // D5 -> A5 ascending chime

    for (let i = 0; i < notes.length; i++) {
      const start = now + i * 0.11;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i] * pitch, start);

      gain.gain.setValueAtTime(0.22, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.26);
    }
  }

  /** A hop, or with `pogo` a springier note that climbs with the bounce. */
  private playJump(pogo?: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch() * (pogo === undefined ? 1 : 0.6 * 1.25 ** pogo);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = pogo === undefined ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(210 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(510 * pitch, now + 0.14);

    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  private playSuddenDeathHorn(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(98 * pitch, now);
    osc.frequency.linearRampToValueAtTime(84 * pitch, now + 0.85);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.98);
  }

  private playTurnStartClick(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(480 * pitch, now + 0.06);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  /** Winner's sound at 0, then each distinct loser sound 0.4 s apart (from 1.6 s, or after a long winner clip; from 0 on a draw). */
  private playMatchEnd(
    winner: number | null,
    isDraw: boolean,
    teams: readonly TeamConfig[] | undefined,
  ): void {
    if (!teams || teams.length === 0) {
      this.playMatchFanfare();
      return;
    }
    const w = !isDraw && winner !== null && winner >= 0 && winner < teams.length ? teams[winner] : undefined;
    const hasWinner = w !== undefined;
    let delay = 0;
    if (hasWinner) {
      const t = w;
      const vUrl = t.media?.victory ? assetUrl(t.media.victory) : null;
      if (vUrl && this.playClip(vUrl, 0)) {
        delay = Math.max(1.6, (this.clipDuration(vUrl) ?? 0) + 0.2);
      } else {
        const id = t.victorySound ?? 'fanfare';
        const file = soundFileUrl(id);
        this.playVictorySound(id, 0);
        delay = Math.max(1.6, ((file ? this.clipDuration(file) : null) ?? 0) + 0.2);
      }
    }
    const seen = new Set<string>();
    teams.forEach((team, i) => {
      if (hasWinner && i === winner) return;
      const lUrl = team.media?.loser ? assetUrl(team.media.loser) : null;
      const useClip = lUrl !== null && this.clipDuration(lUrl) !== null;
      const id = team.loserSound ?? 'trombone';
      const key = useClip ? lUrl! : `builtin:${id}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (!useClip || !this.playClip(lUrl!, delay)) this.playLoserSound(id, delay);
      delay += 0.4;
    });
  }

  /** Fetch + decode clips into the cache (no gesture needed). Failures are remembered, never retried. */
  preloadClips(urls: string[]): void {
    for (const url of new Set(urls)) void this.loadClip(url);
  }

  private loadClip(url: string): Promise<void> {
    const ctx = this.disposed ? null : this.ensureContext();
    if (!ctx) return Promise.resolve();
    const pending = this.loading.get(url);
    if (pending) return pending;
    if (this.clips.has(url)) return Promise.resolve();
    this.clips.set(url, 'loading');
    const p = this.fetchClip(url, ctx).finally(() => this.loading.delete(url));
    this.loading.set(url, p);
    return p;
  }

  private async fetchClip(url: string, ctx: AudioContext): Promise<void> {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      this.clips.set(url, await ctx.decodeAudioData(await res.arrayBuffer()));
    } catch {
      this.clips.set(url, 'failed');
    }
  }

  clipDuration(url: string): number | null {
    const c = this.clips.get(url);
    return c && typeof c === 'object' ? c.duration : null;
  }

  /** True when the clip is decoded (played, or silenced by mute); false means use the built-in. */
  playClip(url: string, delaySeconds = 0): boolean {
    const c = this.clips.get(url);
    if (!c || typeof c !== 'object') return false;
    if (this.disposed || this.muted) return true;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return true;
    const src = ctx.createBufferSource();
    src.buffer = c;
    src.connect(this.masterGain);
    src.start(ctx.currentTime + delaySeconds);
    return true;
  }

  previewClip(url: string): void {
    this.unlock();
    if (this.playClip(url)) return;
    // One wait per URL: a second click during a slow load must not stack another play.
    if (this.previewWaiting.has(url)) return;
    this.previewWaiting.add(url);
    void this.loadClip(url)
      .then(() => this.playClip(url))
      .finally(() => this.previewWaiting.delete(url));
  }

  playVictorySound(id: VictorySoundId, delaySeconds = 0): void {
    this.playBuiltIn(id, delaySeconds, (delay) => {
      if (id.startsWith('cheer')) this.synthCheer(delay);
      else if (id.startsWith('airhorn')) this.synthAirHorn(delay);
      else this.synthBrassFanfare(delay);
    });
  }

  playLoserSound(id: LoserSoundId, delaySeconds = 0): void {
    this.playBuiltIn(id, delaySeconds, (delay) => {
      if (id.startsWith('boo')) this.synthBoo(delay);
      else if (id === 'raspberry') this.synthRaspberry(delay);
      else this.synthTrombone(delay);
    });
  }

  /** Plays the sound's file, waiting for it to load if need be; `synth` covers a file that won't. */
  private playBuiltIn(id: VictorySoundId | LoserSoundId, delaySeconds: number, synth: (delay: number) => void): void {
    if (this.disposed || this.muted || !this.ensureContext()) return;
    const url = soundFileUrl(id);
    if (!url) return synth(delaySeconds);
    if (this.playClip(url, delaySeconds)) return;
    void this.loadClip(url).then(() => {
      if (!this.playClip(url, delaySeconds) && !this.disposed && !this.muted) synth(delaySeconds);
    });
  }

  /** Two rising notes for a player whose turn started while they were in another tab. */
  playTurnAlert(): void {
    if (this.disposed || this.muted || !this.ensureContext()) return;
    const now = this.ctx!.currentTime;
    [660, 990].forEach((hz, i) => {
      this.tone('sine', now + i * 0.16, 0.22, 0.25, (osc, t) => osc.frequency.setValueAtTime(hz, t));
    });
  }

  /** One enveloped oscillator (optionally lowpassed) into the master bus. */
  private tone(
    type: OscillatorType,
    t0: number,
    dur: number,
    peak: number,
    freq: (osc: OscillatorNode, t: number) => void,
    lowpassHz?: number,
  ): OscillatorNode | null {
    if (!this.ctx || !this.masterGain) return null;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    freq(osc, t0);
    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.linearRampToValueAtTime(peak, t0 + 0.03);
    gain.gain.setValueAtTime(peak, t0 + dur * 0.7);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    if (lowpassHz) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(lowpassHz, t0);
      osc.connect(f);
      f.connect(gain);
    } else {
      osc.connect(gain);
    }
    gain.connect(this.masterGain);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
    return osc;
  }

  /** Filtered noise burst into the master bus. */
  private noiseBurst(
    t0: number,
    dur: number,
    peak: number,
    filterType: BiquadFilterType,
    hz: number,
  ): GainNode | null {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(hz, t0);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, t0);
    gain.gain.linearRampToValueAtTime(peak, t0 + 0.15);
    gain.gain.setValueAtTime(peak, t0 + dur * 0.7);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(t0);
    src.stop(t0 + dur + 0.03);
    return gain;
  }

  /** Low-frequency wobble added onto an AudioParam. */
  private wobble(param: AudioParam, t0: number, dur: number, hz: number, depth: number): void {
    if (!this.ctx) return;
    const lfo = this.ctx.createOscillator();
    const amt = this.ctx.createGain();
    lfo.frequency.setValueAtTime(hz, t0);
    amt.gain.setValueAtTime(depth, t0);
    lfo.connect(amt);
    amt.connect(param);
    lfo.start(t0);
    lfo.stop(t0 + dur + 0.03);
  }

  /** Rising C-E-G-C brass, sawtooth through a lowpass (~1.4 s). */
  private synthBrassFanfare(delay: number): void {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    [523.25, 659.25, 783.99, 1046.5].forEach((hz, i) => {
      const last = i === 3;
      this.tone('sawtooth', t0 + i * 0.22, last ? 0.7 : 0.26, 0.16, (o, t) => o.frequency.setValueAtTime(hz, t), 2200);
    });
  }

  /** Bandpassed noise with a 10 Hz wobble (~1.4 s). */
  private synthCheer(delay: number): void {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const gain = this.noiseBurst(t0, 1.4, 0.4, 'bandpass', 1500);
    if (gain) this.wobble(gain.gain, t0, 1.4, 10, 0.12);
  }

  /** Three blasts of a 440 + 554 Hz sawtooth pair (~1.5 s). */
  private synthAirHorn(delay: number): void {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    for (let i = 0; i < 3; i++) {
      for (const hz of [440, 554]) {
        this.tone('sawtooth', t0 + i * 0.5, 0.4, 0.1, (o, t) => o.frequency.setValueAtTime(hz, t), 1800);
      }
    }
  }

  /** Lowpassed noise plus a low sawtooth sliding down (~1.2 s). */
  private synthBoo(delay: number): void {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    this.noiseBurst(t0, 1.2, 0.3, 'lowpass', 500);
    this.tone('sawtooth', t0, 1.2, 0.14, (o, t) => {
      o.frequency.setValueAtTime(180, t);
      o.frequency.exponentialRampToValueAtTime(90, t + 1.2);
    }, 400);
  }

  /** Four falling notes G3 F#3 F3 E3, the last held with vibrato (~1.5 s). */
  private synthTrombone(delay: number): void {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    [196, 185, 174.61, 164.81].forEach((hz, i) => {
      const last = i === 3;
      const osc = this.tone('sawtooth', t0 + i * 0.3, last ? 0.6 : 0.28, 0.2, (o, t) => o.frequency.setValueAtTime(hz, t), 900);
      if (last && osc) this.wobble(osc.frequency, t0 + i * 0.3, 0.6, 6, 4);
    });
  }

  /** 90 Hz sawtooth with a 30 Hz wobble plus noise (~0.8 s). */
  private synthRaspberry(delay: number): void {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.tone('sawtooth', t0, 0.8, 0.22, (o, t) => o.frequency.setValueAtTime(90, t), 700);
    if (osc) this.wobble(osc.frequency, t0, 0.8, 30, 40);
    this.noiseBurst(t0, 0.8, 0.12, 'lowpass', 1200);
  }

  private playMatchFanfare(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();
    const notes = [523.25, 659.25, 783.99]; // C5 - E5 - G5 3-note fanfare

    for (let i = 0; i < notes.length; i++) {
      const start = now + i * 0.14;
      const dur = i === notes.length - 1 ? 0.55 : 0.22;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i] * pitch, start);

      gain.gain.setValueAtTime(0.24, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + dur + 0.03);
    }
  }

  private playHolyChoir(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const duration = 1.35;

    // 4-voice "Hallelujah!" chord: C4-E4-G4-C5 resolving to F4-A4-C5-F5
    const startChord = [261.63, 329.63, 392.0, 523.25];
    const resolveChord = [349.23, 440.0, 523.25, 698.46];
    const detuneFactors = [0.996, 1.003, 0.998, 1.005];

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.linearRampToValueAtTime(1950, now + 0.6);
    filter.frequency.exponentialRampToValueAtTime(850, now + duration);
    filter.Q.setValueAtTime(1.2, now);

    const busGain = this.ctx.createGain();
    busGain.gain.setValueAtTime(0.001, now);
    busGain.gain.linearRampToValueAtTime(0.32, now + 0.14);
    busGain.gain.linearRampToValueAtTime(0.28, now + 0.65);
    busGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    filter.connect(busGain);
    busGain.connect(this.masterGain);

    for (let i = 0; i < 4; i++) {
      const osc = this.ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'triangle' : 'sawtooth';
      const f0 = startChord[i] * detuneFactors[i];
      const f1 = resolveChord[i] * detuneFactors[i];
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.setValueAtTime(f0, now + 0.52);
      osc.frequency.linearRampToValueAtTime(f1, now + 0.62);

      const voiceGain = this.ctx.createGain();
      voiceGain.gain.setValueAtTime(i % 2 === 0 ? 0.3 : 0.16, now);

      osc.connect(voiceGain);
      voiceGain.connect(filter);
      osc.start(now);
      osc.stop(now + duration + 0.04);
    }
  }

  private playSniperCrack(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Sharp supersonic crack noise burst with crisp tail
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.playbackRate.setValueAtTime(pitch * 1.15, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(3400 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(920 * pitch, now + 0.24);
    filter.Q.setValueAtTime(1.2, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.55, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.28);

    // High-velocity transient snap
    const snap = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    snap.type = 'triangle';
    snap.frequency.setValueAtTime(1850 * pitch, now);
    snap.frequency.exponentialRampToValueAtTime(190 * pitch, now + 0.08);

    sGain.gain.setValueAtTime(0.3, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    snap.connect(sGain);
    sGain.connect(this.masterGain);
    snap.start(now);
    snap.stop(now + 0.11);
  }

  private playTeleportWarp(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();
    const freqs: Array<[number, number, number]> = [
      [320, 1280, 0.36],
      [480, 1920, 0.42],
    ];

    for (const [fStart, fEnd, dur] of freqs) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(fStart * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(fEnd * pitch, now + dur);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }
  }

  private playToolTick(tool: 'blowtorch' | 'drill' | 'jetpack'): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this.lastToolTickTime < TOOL_TICK_COOLDOWN_SEC) {
      return;
    }
    this.lastToolTickTime = now;

    const pitch = this.jitterPitch();

    if (tool === 'blowtorch') {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      noise.playbackRate.setValueAtTime(pitch, now);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2200 * pitch, now);
      filter.Q.setValueAtTime(1.8, now);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.12);
    } else if (tool === 'drill') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(160 * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(72 * pitch, now + 0.075);

      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.095);
    } else {
      // Jetpack thruster puff roar
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(700 * pitch, now);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.12);
    }
  }

  private playRocketSputter(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Descending comedy whistle
    const whistle = this.ctx.createOscillator();
    const wGain = this.ctx.createGain();
    whistle.type = 'sine';
    whistle.frequency.setValueAtTime(1180 * pitch, now);
    whistle.frequency.exponentialRampToValueAtTime(260 * pitch, now + 0.55);

    wGain.gain.setValueAtTime(0.18, now);
    wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.56);

    whistle.connect(wGain);
    wGain.connect(this.masterGain);
    whistle.start(now);
    whistle.stop(now + 0.58);

    // Two comic cough sputters
    for (const offset of [0.05, 0.18]) {
      const start = now + offset;
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(620 * pitch, start);
      filter.Q.setValueAtTime(2.4, start);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.24, start);
      nGain.gain.exponentialRampToValueAtTime(0.001, start + 0.09);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(start);
      noise.stop(start + 0.1);
    }
  }

  private playSmgPop(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Crisp rapid-fire noise snap
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.playbackRate.setValueAtTime(pitch * 1.1, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2100 * pitch, now);
    filter.Q.setValueAtTime(1.6, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.28, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.07);

    // Punchy rapid pop transient
    const pop = this.ctx.createOscillator();
    const pGain = this.ctx.createGain();
    pop.type = 'triangle';
    pop.frequency.setValueAtTime(520 * pitch, now);
    pop.frequency.exponentialRampToValueAtTime(135 * pitch, now + 0.05);

    pGain.gain.setValueAtTime(0.22, now);
    pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    pop.connect(pGain);
    pGain.connect(this.masterGain);
    pop.start(now);
    pop.stop(now + 0.065);
  }

  private playFireShatter(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Bright glass-shatter noise burst
    const glassNoise = this.ctx.createBufferSource();
    glassNoise.buffer = this.noiseBuffer;
    glassNoise.playbackRate.setValueAtTime(pitch * 1.25, now);

    const highFilter = this.ctx.createBiquadFilter();
    highFilter.type = 'highpass';
    highFilter.frequency.setValueAtTime(2800 * pitch, now);

    const gGain = this.ctx.createGain();
    gGain.gain.setValueAtTime(0.34, now);
    gGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    glassNoise.connect(highFilter);
    highFilter.connect(gGain);
    gGain.connect(this.masterGain);
    glassNoise.start(now);
    glassNoise.stop(now + 0.16);

    // Bright glass shard pings
    const shardFreqs = [2750, 3920];
    for (let i = 0; i < shardFreqs.length; i++) {
      const start = now + i * 0.025;
      const osc = this.ctx.createOscillator();
      const oGain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(shardFreqs[i] * pitch, start);
      osc.frequency.exponentialRampToValueAtTime(shardFreqs[i] * 0.72 * pitch, start + 0.07);

      oGain.gain.setValueAtTime(0.14, start);
      oGain.gain.exponentialRampToValueAtTime(0.001, start + 0.08);

      osc.connect(oGain);
      oGain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.09);
    }

    // Low ignition whoosh
    const whoosh = this.ctx.createBufferSource();
    whoosh.buffer = this.noiseBuffer;

    const lowFilter = this.ctx.createBiquadFilter();
    lowFilter.type = 'lowpass';
    lowFilter.frequency.setValueAtTime(720 * pitch, now + 0.02);
    lowFilter.frequency.exponentialRampToValueAtTime(190 * pitch, now + 0.36);

    const wGain = this.ctx.createGain();
    wGain.gain.setValueAtTime(0.001, now);
    wGain.gain.linearRampToValueAtTime(0.32, now + 0.05);
    wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    whoosh.connect(lowFilter);
    lowFilter.connect(wGain);
    wGain.connect(this.masterGain);
    whoosh.start(now);
    whoosh.stop(now + 0.4);
  }

  private playGasRelease(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();
    const duration = 0.55;

    // Bandpass-filtered hissing gas release
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.playbackRate.setValueAtTime(pitch, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2200 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(1150 * pitch, now + duration);
    filter.Q.setValueAtTime(2.6, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + duration + 0.02);
  }

  private playStickyAttach(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Wet pitch-dropping thud
    const thud = this.ctx.createOscillator();
    const tGain = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(420 * pitch, now);
    thud.frequency.exponentialRampToValueAtTime(92 * pitch, now + 0.11);

    tGain.gain.setValueAtTime(0.3, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    thud.connect(tGain);
    tGain.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.14);

    // Resonant squelch noise
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1150 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(310 * pitch, now + 0.09);
    filter.Q.setValueAtTime(4.0, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.22, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.11);
  }

  private playMeleeStrike(kind: 'uppercut' | 'poke' | 'battle_axe' | 'stomp'): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    if (kind === 'uppercut' || kind === 'stomp') {
      // Punch crack, with a rising fiery whoosh for the uppercut
      if (kind === 'uppercut' && this.noiseBuffer) {
        const whoosh = this.ctx.createBufferSource();
        whoosh.buffer = this.noiseBuffer;

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(340 * pitch, now);
        filter.frequency.exponentialRampToValueAtTime(2200 * pitch, now + 0.22);
        filter.Q.setValueAtTime(1.8, now);

        const wGain = this.ctx.createGain();
        wGain.gain.setValueAtTime(0.28, now);
        wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

        whoosh.connect(filter);
        filter.connect(wGain);
        wGain.connect(this.masterGain);
        whoosh.start(now);
        whoosh.stop(now + 0.27);
      }

      const crack = this.ctx.createOscillator();
      const cGain = this.ctx.createGain();
      crack.type = 'triangle';
      crack.frequency.setValueAtTime(330 * pitch, now);
      crack.frequency.exponentialRampToValueAtTime(95 * pitch, now + 0.12);

      cGain.gain.setValueAtTime(0.36, now);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

      crack.connect(cGain);
      cGain.connect(this.masterGain);
      crack.start(now);
      crack.stop(now + 0.15);
      return;
    }

    if (kind === 'poke') {
      // Short comical boop / squeak
      const boop = this.ctx.createOscillator();
      const bGain = this.ctx.createGain();
      boop.type = 'sine';
      boop.frequency.setValueAtTime(520 * pitch, now);
      boop.frequency.exponentialRampToValueAtTime(960 * pitch, now + 0.05);
      boop.frequency.exponentialRampToValueAtTime(600 * pitch, now + 0.1);

      bGain.gain.setValueAtTime(0.24, now);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

      boop.connect(bGain);
      bGain.connect(this.masterGain);
      boop.start(now);
      boop.stop(now + 0.12);
      return;
    }

    // 'battle_axe': deep metallic clang/cleave
    const clangFreqs = [215, 587];
    for (let i = 0; i < clangFreqs.length; i++) {
      const osc = this.ctx.createOscillator();
      const oGain = this.ctx.createGain();
      osc.type = i === 0 ? 'sawtooth' : 'square';
      osc.frequency.setValueAtTime(clangFreqs[i] * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(clangFreqs[i] * 0.78 * pitch, now + 0.28);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1600 * pitch, now);
      filter.frequency.exponentialRampToValueAtTime(380 * pitch, now + 0.3);

      oGain.gain.setValueAtTime(i === 0 ? 0.28 : 0.15, now);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

      osc.connect(filter);
      filter.connect(oGain);
      oGain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.34);
    }

    if (this.noiseBuffer) {
      const cleave = this.ctx.createBufferSource();
      cleave.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(950 * pitch, now);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.3, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

      cleave.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);
      cleave.start(now);
      cleave.stop(now + 0.18);
    }
  }

  private playFireTick(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Soft subtle crackle pop
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    noise.playbackRate.setValueAtTime(pitch * 1.2, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2400 * pitch, now);
    filter.Q.setValueAtTime(2.2, now);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + 0.065);
  }

  private playPoisonTick(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Low bubbling bloop
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(390 * pitch, now + 0.12);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  private playCritterHop(kind: CritterKind): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    if (kind === 'ram' || kind === 'hussar') {
      // Light comedic sheep bleat with vibrato triangle wave
      const dur = 0.15;
      const osc = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(420 * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(340 * pitch, now + dur);

      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(24, now);
      lfoGain.gain.setValueAtTime(28 * pitch, now);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(920 * pitch, now);
      filter.Q.setValueAtTime(1.8, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);

      osc.start(now);
      lfo.start(now);
      osc.stop(now + dur + 0.02);
      lfo.stop(now + dur + 0.02);
      return;
    }

    // Short heavy thump for bison (and fallback)
    const thump = this.ctx.createOscillator();
    const tGain = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(135 * pitch, now);
    thump.frequency.exponentialRampToValueAtTime(46 * pitch, now + 0.11);

    tGain.gain.setValueAtTime(0.28, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    thump.connect(tGain);
    tGain.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.13);
  }

  private playCritterWingDeploy(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Heroic soaring brassy two-note fanfare chord: (D4 + A4) -> (G4 + D5)
    const chords: Array<{ offset: number; dur: number; freqs: readonly number[] }> = [
      { offset: 0, dur: 0.22, freqs: [293.66, 440.0] },
      { offset: 0.17, dur: 0.48, freqs: [392.0, 587.33] },
    ];

    for (const chord of chords) {
      const start = now + chord.offset;
      for (const freq of chord.freqs) {
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();

        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq * pitch, start);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1900 * pitch, start);
        filter.frequency.exponentialRampToValueAtTime(880 * pitch, start + chord.dur);
        filter.Q.setValueAtTime(1.4, start);

        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.16, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, start + chord.dur);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.masterGain);
        osc.start(start);
        osc.stop(start + chord.dur + 0.03);
      }
    }

    // Soaring filtered air whoosh
    if (this.noiseBuffer) {
      const whoosh = this.ctx.createBufferSource();
      whoosh.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(420 * pitch, now);
      filter.frequency.exponentialRampToValueAtTime(2100 * pitch, now + 0.34);
      filter.Q.setValueAtTime(1.5, now);

      const wGain = this.ctx.createGain();
      wGain.gain.setValueAtTime(0.001, now);
      wGain.gain.linearRampToValueAtTime(0.28, now + 0.08);
      wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

      whoosh.connect(filter);
      filter.connect(wGain);
      wGain.connect(this.masterGain);
      whoosh.start(now);
      whoosh.stop(now + 0.44);
    }
  }

  private playCritterLaunch(kind: CritterKind): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    if (kind === 'ram' || kind === 'hussar') {
      // Cheerful sheep "baa" vibrato
      const dur = 0.28;
      const osc = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime((kind === 'hussar' ? 430 : 370) * pitch, now);
      osc.frequency.linearRampToValueAtTime((kind === 'hussar' ? 390 : 320) * pitch, now + dur);

      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(20, now);
      lfoGain.gain.setValueAtTime(34 * pitch, now);
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1050 * pitch, now);
      filter.Q.setValueAtTime(2.0, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.26, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);

      osc.start(now);
      lfo.start(now);
      osc.stop(now + dur + 0.02);
      lfo.stop(now + dur + 0.02);
      return;
    }

    if (kind === 'babushka') {
      // Playful low grumbling double-mutter
      const syllables: Array<{ offset: number; fStart: number; fEnd: number; dur: number }> = [
        { offset: 0, fStart: 168, fEnd: 128, dur: 0.14 },
        { offset: 0.16, fStart: 152, fEnd: 112, dur: 0.16 },
      ];
      for (const s of syllables) {
        const start = now + s.offset;
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();

        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(s.fStart * pitch, start);
        osc.frequency.exponentialRampToValueAtTime(s.fEnd * pitch, start + s.dur);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(480 * pitch, start);

        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.22, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + s.dur);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.masterGain);
        osc.start(start);
        osc.stop(start + s.dur + 0.02);
      }
      return;
    }

    if (kind === 'bison') {
      // Deep low-pass snort & stampede rumble
      const osc = this.ctx.createOscillator();
      const oFilter = this.ctx.createBiquadFilter();
      const oGain = this.ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(92 * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(52 * pitch, now + 0.34);

      oFilter.type = 'lowpass';
      oFilter.frequency.setValueAtTime(320 * pitch, now);

      oGain.gain.setValueAtTime(0.001, now);
      oGain.gain.linearRampToValueAtTime(0.3, now + 0.04);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

      osc.connect(oFilter);
      oFilter.connect(oGain);
      oGain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.38);

      if (this.noiseBuffer) {
        const snort = this.ctx.createBufferSource();
        snort.buffer = this.noiseBuffer;

        const nFilter = this.ctx.createBiquadFilter();
        nFilter.type = 'lowpass';
        nFilter.frequency.setValueAtTime(560 * pitch, now);
        nFilter.frequency.exponentialRampToValueAtTime(180 * pitch, now + 0.28);

        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(0.28, now);
        nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

        snort.connect(nFilter);
        nFilter.connect(nGain);
        nGain.connect(this.masterGain);
        snort.start(now);
        snort.stop(now + 0.32);
      }
      return;
    }

    // 'falcon': bright descending bird screech chirp
    const dur = 0.34;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(2650 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(1950 * pitch, now + 0.09);
    osc.frequency.exponentialRampToValueAtTime(1280 * pitch, now + dur);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2200 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(1350 * pitch, now + dur);
    filter.Q.setValueAtTime(2.2, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private playBridgePlaced(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Metallic steel clang + solid thud
    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(165 * pitch, now);
    thud.frequency.exponentialRampToValueAtTime(55 * pitch, now + 0.16);
    thudGain.gain.setValueAtTime(0.32, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    thud.connect(thudGain);
    thudGain.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.2);

    const clang = this.ctx.createOscillator();
    const clangFilter = this.ctx.createBiquadFilter();
    const clangGain = this.ctx.createGain();
    clang.type = 'square';
    clang.frequency.setValueAtTime(920 * pitch, now);
    clang.frequency.exponentialRampToValueAtTime(640 * pitch, now + 0.24);
    clangFilter.type = 'bandpass';
    clangFilter.frequency.setValueAtTime(1100 * pitch, now);
    clangFilter.Q.setValueAtTime(4.5, now);
    clangGain.gain.setValueAtTime(0.18, now);
    clangGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    clang.connect(clangFilter);
    clangFilter.connect(clangGain);
    clangGain.connect(this.masterGain);
    clang.start(now);
    clang.stop(now + 0.28);
  }

  private playChuteDeployed(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Crisp cloth snap + airy whoosh
    const snap = this.ctx.createOscillator();
    const snapGain = this.ctx.createGain();
    snap.type = 'sine';
    snap.frequency.setValueAtTime(240 * pitch, now);
    snap.frequency.exponentialRampToValueAtTime(520 * pitch, now + 0.08);
    snapGain.gain.setValueAtTime(0.22, now);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    snap.connect(snapGain);
    snapGain.connect(this.masterGain);
    snap.start(now);
    snap.stop(now + 0.14);

    if (this.noiseBuffer) {
      const breeze = this.ctx.createBufferSource();
      breeze.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1400 * pitch, now);
      filter.frequency.exponentialRampToValueAtTime(520 * pitch, now + 0.34);
      filter.Q.setValueAtTime(1.2, now);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      breeze.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      breeze.start(now);
      breeze.stop(now + 0.38);
    }
  }

  private playBuffActivated(kind: 'freeze' | 'low_gravity' | 'double_damage' | 'radar' | 'shoes'): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    if (kind === 'freeze') {
      // Shimmering crystalline ice chime arpeggio
      const notes = [1046.5, 1318.5, 1567.98, 2093.0];
      notes.forEach((freq, idx) => {
        if (!this.ctx || !this.masterGain) return;
        const t0 = now + idx * 0.055;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * pitch, t0);
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.linearRampToValueAtTime(0.16, t0 + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.34);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(t0);
        osc.stop(t0 + 0.36);
      });
      return;
    }

    if (kind === 'low_gravity') {
      // Sci-fi upward warble/hum (fundamental + shimmering harmonic sweep)
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(220 * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(660 * pitch, now + 0.36);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.44);

      const shimmer = this.ctx.createOscillator();
      const shimmerGain = this.ctx.createGain();
      shimmer.type = 'triangle';
      shimmer.frequency.setValueAtTime(445 * pitch, now);
      shimmer.frequency.exponentialRampToValueAtTime(995 * pitch, now + 0.36);
      shimmerGain.gain.setValueAtTime(0.001, now);
      shimmerGain.gain.linearRampToValueAtTime(0.09, now + 0.06);
      shimmerGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      shimmer.connect(shimmerGain);
      shimmerGain.connect(this.masterGain);
      shimmer.start(now);
      shimmer.stop(now + 0.42);
      return;
    }

    if (kind === 'radar') {
      // Sonar ping: two decaying sine blips
      [0, 0.16].forEach((dt) => {
        if (!this.ctx || !this.masterGain) return;
        const t0 = now + dt;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1400 * pitch, t0);
        gain.gain.setValueAtTime(0.001, t0);
        gain.gain.linearRampToValueAtTime(0.18, t0 + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.2);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(t0);
        osc.stop(t0 + 0.22);
      });
      return;
    }

    // 'double_damage': heroic rising power-up triad chord
    const triad = [440, 554.37, 659.25, 880];
    triad.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t0 = now + idx * 0.045;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq * pitch, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(0.18, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.32);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t0);
      osc.stop(t0 + 0.34);
    });
  }

  private playUnitThawed(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Crisp ice crackle burst
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1850 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(620 * pitch, now + 0.14);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.18);

    if (this.noiseBuffer) {
      const crack = this.ctx.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(2400 * pitch, now);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.18, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      crack.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);
      crack.start(now);
      crack.stop(now + 0.16);
    }
  }

  private playDisasterWarning(kind: DisasterKind): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    if (kind === 'orbital_laser') {
      // Rising sci-fi orbital charge whine
      const dur = 0.85;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220 * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(1320 * pitch, now + dur);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(480 * pitch, now);
      filter.frequency.exponentialRampToValueAtTime(2400 * pitch, now + dur);
      filter.Q.setValueAtTime(3.0, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.1);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + dur + 0.03);
      return;
    }

    if (kind === 'bomb_500kg') {
      // Jet screech + urgent double klaxon alert
      for (let i = 0; i < 2; i++) {
        const t0 = now + i * 0.18;
        const klaxon = this.ctx.createOscillator();
        const kGain = this.ctx.createGain();
        klaxon.type = 'square';
        klaxon.frequency.setValueAtTime(880 * pitch, t0);
        klaxon.frequency.exponentialRampToValueAtTime(620 * pitch, t0 + 0.13);
        kGain.gain.setValueAtTime(0.16, t0);
        kGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.14);
        klaxon.connect(kGain);
        kGain.connect(this.masterGain);
        klaxon.start(t0);
        klaxon.stop(t0 + 0.15);
      }

      if (this.noiseBuffer) {
        const screech = this.ctx.createBufferSource();
        screech.buffer = this.noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(2100 * pitch, now);
        filter.frequency.exponentialRampToValueAtTime(520 * pitch, now + 0.55);
        filter.Q.setValueAtTime(3.2, now);
        const sGain = this.ctx.createGain();
        sGain.gain.setValueAtTime(0.001, now);
        sGain.gain.linearRampToValueAtTime(0.24, now + 0.06);
        sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
        screech.connect(filter);
        filter.connect(sGain);
        sGain.connect(this.masterGain);
        screech.start(now);
        screech.stop(now + 0.6);
      }
      return;
    }

    if (kind === 'obelisk') {
      // Deep resonant marble bell chime
      const partials = [196, 293.66, 392];
      partials.forEach((freq, idx) => {
        if (!this.ctx || !this.masterGain) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = idx === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq * pitch, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.18 / (idx + 1), now + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + 0.68);
      });
      return;
    }

    if (kind === 'earthquake') {
      // Seismic rumble swell
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(42 * pitch, now);
      osc.frequency.linearRampToValueAtTime(58 * pitch, now + 0.45);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.32, now + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.58);
      return;
    }

    // 'meteor_barrage'
    this.playMeteorWhoosh();
  }

  private playMeteorWhoosh(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    if (this.noiseBuffer) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1600 * pitch, now);
      filter.frequency.exponentialRampToValueAtTime(240 * pitch, now + 0.65);
      filter.Q.setValueAtTime(2.0, now);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.28, now + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.7);
    } else {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(620 * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(140 * pitch, now + 0.45);
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.5);
    }
  }

  private playObeliskSlam(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Heavy stone/marble low-end thud
    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(96 * pitch, now);
    thud.frequency.exponentialRampToValueAtTime(26 * pitch, now + 0.34);
    thudGain.gain.setValueAtTime(0.5, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    thud.connect(thudGain);
    thudGain.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.4);

    // Brittle marble crack transient
    if (this.noiseBuffer) {
      const crack = this.ctx.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2200 * pitch, now);
      filter.Q.setValueAtTime(2.6, now);
      const cGain = this.ctx.createGain();
      cGain.gain.setValueAtTime(0.36, now);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      crack.connect(filter);
      filter.connect(cGain);
      cGain.connect(this.masterGain);
      crack.start(now);
      crack.stop(now + 0.16);
    }
  }

  private playEarthquakeTick(intensity: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (now - this.lastEarthquakeTickTime < EARTHQUAKE_TICK_COOLDOWN_SEC) return;
    this.lastEarthquakeTickTime = now;

    const pitch = this.jitterPitch();
    const amp = clamp(Number.isFinite(intensity) ? intensity : 1, 0.25, 1.5);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(48 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(28 * pitch, now + 0.22);
    gain.gain.setValueAtTime(0.28 * amp, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.26);

    if (this.noiseBuffer) {
      const rumble = this.ctx.createBufferSource();
      rumble.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(160 * pitch, now);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.24 * amp, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      rumble.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);
      rumble.start(now);
      rumble.stop(now + 0.24);
    }
  }

  private playNukeDetonated(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Rising/falling nuclear warning siren swell
    const siren = this.ctx.createOscillator();
    const sFilter = this.ctx.createBiquadFilter();
    const sGain = this.ctx.createGain();
    siren.type = 'sawtooth';
    siren.frequency.setValueAtTime(310 * pitch, now);
    siren.frequency.exponentialRampToValueAtTime(760 * pitch, now + 0.45);
    siren.frequency.exponentialRampToValueAtTime(260 * pitch, now + 1.15);

    sFilter.type = 'lowpass';
    sFilter.frequency.setValueAtTime(1250, now);

    sGain.gain.setValueAtTime(0.001, now);
    sGain.gain.linearRampToValueAtTime(0.24, now + 0.14);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 1.2);

    siren.connect(sFilter);
    sFilter.connect(sGain);
    sGain.connect(this.masterGain);
    siren.start(now);
    siren.stop(now + 1.24);

    // Geiger counter crackle clicks
    const clickOffsets = [0.04, 0.11, 0.19, 0.31, 0.44, 0.62, 0.81];
    for (const offset of clickOffsets) {
      const t0 = now + offset;
      const click = this.ctx.createOscillator();
      const cGain = this.ctx.createGain();
      click.type = 'square';
      click.frequency.setValueAtTime((2400 + offset * 900) * pitch, t0);
      cGain.gain.setValueAtTime(0.14, t0);
      cGain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.018);
      click.connect(cGain);
      cGain.connect(this.masterGain);
      click.start(t0);
      click.stop(t0 + 0.022);
    }
  }

  private playLaserTick(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (now - this.lastLaserTickTime < LASER_TICK_COOLDOWN_SEC) return;
    this.lastLaserTickTime = now;

    const pitch = this.jitterPitch();
    const dur = 0.24;

    // High-energy sci-fi beam hum
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(98 * pitch, now + dur);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(920 * pitch, now);
    filter.Q.setValueAtTime(2.2, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);

    if (this.noiseBuffer) {
      const roar = this.ctx.createBufferSource();
      roar.buffer = this.noiseBuffer;
      const rFilter = this.ctx.createBiquadFilter();
      rFilter.type = 'bandpass';
      rFilter.frequency.setValueAtTime(1500 * pitch, now);
      rFilter.Q.setValueAtTime(1.4, now);
      const rGain = this.ctx.createGain();
      rGain.gain.setValueAtTime(0.18, now);
      rGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      roar.connect(rFilter);
      rFilter.connect(rGain);
      rGain.connect(this.masterGain);
      roar.start(now);
      roar.stop(now + dur + 0.02);
    }
  }

  private playBombEmbedded(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Heavy metallic thud
    const thud = this.ctx.createOscillator();
    const tGain = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(150 * pitch, now);
    thud.frequency.exponentialRampToValueAtTime(42 * pitch, now + 0.16);
    tGain.gain.setValueAtTime(0.38, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    thud.connect(tGain);
    tGain.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.2);

    // Sharp armed warning beep
    const beep = this.ctx.createOscillator();
    const bGain = this.ctx.createGain();
    beep.type = 'square';
    beep.frequency.setValueAtTime(1760 * pitch, now + 0.06);
    bGain.gain.setValueAtTime(0.16, now + 0.06);
    bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    beep.connect(bGain);
    bGain.connect(this.masterGain);
    beep.start(now + 0.06);
    beep.stop(now + 0.24);
  }

  private playFortBuilt(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Layered low stone thud
    const thud = this.ctx.createOscillator();
    const thudGain = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(125 * pitch, now);
    thud.frequency.exponentialRampToValueAtTime(48 * pitch, now + 0.16);
    thudGain.gain.setValueAtTime(0.38, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    thud.connect(thudGain);
    thudGain.connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.2);

    // Crisp metallic hammer chime
    const chimeNotes = [1046.5, 1567.98];
    for (let i = 0; i < chimeNotes.length; i++) {
      const start = now + 0.04 + i * 0.06;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(chimeNotes[i] * pitch, start);
      gain.gain.setValueAtTime(0.2, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.24);
    }
  }

  private playFortRepaired(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Ascending wrench/anvil twin chime
    const notes = [659.25, 987.77];
    for (let i = 0; i < notes.length; i++) {
      const start = now + i * 0.09;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i] * pitch, start);
      osc.frequency.exponentialRampToValueAtTime(notes[i] * 1.03 * pitch, start + 0.18);
      gain.gain.setValueAtTime(0.22, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.24);
    }
  }

  private playFortDamaged(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    if (now - this.lastFortDamageTime < FORT_DAMAGE_COOLDOWN_SEC) return;
    this.lastFortDamageTime = now;

    const pitch = this.jitterPitch();

    // Short stone knock
    const knock = this.ctx.createOscillator();
    const kGain = this.ctx.createGain();
    knock.type = 'triangle';
    knock.frequency.setValueAtTime(175 * pitch, now);
    knock.frequency.exponentialRampToValueAtTime(72 * pitch, now + 0.09);
    kGain.gain.setValueAtTime(0.24, now);
    kGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    knock.connect(kGain);
    kGain.connect(this.masterGain);
    knock.start(now);
    knock.stop(now + 0.12);

    // Brittle masonry crunch noise
    if (this.noiseBuffer) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1650 * pitch, now);
      filter.frequency.exponentialRampToValueAtTime(520 * pitch, now + 0.12);
      filter.Q.setValueAtTime(1.8, now);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.26, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.15);
    }
  }

  private playFortCollapsed(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Deep sub-bass collapse thump
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(92 * pitch, now);
    sub.frequency.exponentialRampToValueAtTime(24 * pitch, now + 0.58);
    subGain.gain.setValueAtTime(0.46, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + 0.65);

    // Cascading rubble crumble bursts
    if (this.noiseBuffer) {
      const offsets = [0, 0.14];
      for (let i = 0; i < offsets.length; i++) {
        const start = now + offsets[i];
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime((1150 - i * 320) * pitch, start);
        filter.frequency.exponentialRampToValueAtTime(140, start + 0.48);
        const nGain = this.ctx.createGain();
        nGain.gain.setValueAtTime(0.36 - i * 0.08, start);
        nGain.gain.exponentialRampToValueAtTime(0.001, start + 0.52);
        noise.connect(filter);
        filter.connect(nGain);
        nGain.connect(this.masterGain);
        noise.start(start);
        noise.stop(start + 0.55);
      }
    }
  }

  private playFortKeepDestroyed(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Dramatic low fortress collapse boom
    const boom = this.ctx.createOscillator();
    const boomGain = this.ctx.createGain();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(72 * pitch, now);
    boom.frequency.exponentialRampToValueAtTime(19 * pitch, now + 1.05);
    boomGain.gain.setValueAtTime(0.58, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 1.12);
    boom.connect(boomGain);
    boomGain.connect(this.masterGain);
    boom.start(now);
    boom.stop(now + 1.15);

    if (this.noiseBuffer) {
      const rumble = this.ctx.createBufferSource();
      rumble.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(620 * pitch, now);
      filter.frequency.exponentialRampToValueAtTime(68, now + 1.05);
      const rGain = this.ctx.createGain();
      rGain.gain.setValueAtTime(0.46, now);
      rGain.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
      rumble.connect(filter);
      filter.connect(rGain);
      rGain.connect(this.masterGain);
      rumble.start(now);
      rumble.stop(now + 1.12);
    }

    // Somber brass defeat horn sting
    const hornNotes = [220, 164.81];
    for (let i = 0; i < hornNotes.length; i++) {
      const start = now + 0.16 + i * 0.28;
      const horn = this.ctx.createOscillator();
      const hFilter = this.ctx.createBiquadFilter();
      const hGain = this.ctx.createGain();
      horn.type = 'sawtooth';
      horn.frequency.setValueAtTime(hornNotes[i] * pitch, start);
      horn.frequency.linearRampToValueAtTime(hornNotes[i] * 0.94 * pitch, start + 0.34);
      hFilter.type = 'lowpass';
      hFilter.frequency.setValueAtTime(680, start);
      hGain.gain.setValueAtTime(0.001, start);
      hGain.gain.linearRampToValueAtTime(0.24, start + 0.04);
      hGain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
      horn.connect(hFilter);
      hFilter.connect(hGain);
      hGain.connect(this.masterGain);
      horn.start(start);
      horn.stop(start + 0.45);
    }
  }

  private playFortTurretFire(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Sharp mechanical lock-on chirp
    const chirp = this.ctx.createOscillator();
    const cGain = this.ctx.createGain();
    chirp.type = 'square';
    chirp.frequency.setValueAtTime(980 * pitch, now);
    chirp.frequency.exponentialRampToValueAtTime(1680 * pitch, now + 0.08);
    cGain.gain.setValueAtTime(0.14, now);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    chirp.connect(cGain);
    cGain.connect(this.masterGain);
    chirp.start(now);
    chirp.stop(now + 0.11);

    // Punchy artillery cannon thump
    const shotStart = now + 0.07;
    const cannon = this.ctx.createOscillator();
    const canGain = this.ctx.createGain();
    cannon.type = 'sine';
    cannon.frequency.setValueAtTime(155 * pitch, shotStart);
    cannon.frequency.exponentialRampToValueAtTime(38 * pitch, shotStart + 0.22);
    canGain.gain.setValueAtTime(0.42, shotStart);
    canGain.gain.exponentialRampToValueAtTime(0.001, shotStart + 0.24);
    cannon.connect(canGain);
    canGain.connect(this.masterGain);
    cannon.start(shotStart);
    cannon.stop(shotStart + 0.26);

    if (this.noiseBuffer) {
      const blast = this.ctx.createBufferSource();
      blast.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1250 * pitch, shotStart);
      filter.Q.setValueAtTime(1.2, shotStart);
      const bGain = this.ctx.createGain();
      bGain.gain.setValueAtTime(0.32, shotStart);
      bGain.gain.exponentialRampToValueAtTime(0.001, shotStart + 0.18);
      blast.connect(filter);
      filter.connect(bGain);
      bGain.connect(this.masterGain);
      blast.start(shotStart);
      blast.stop(shotStart + 0.2);
    }
  }

  private playFortDepotResupply(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Crisp wooden crate rattle
    if (this.noiseBuffer) {
      for (const offset of [0, 0.055]) {
        const start = now + offset;
        const rattle = this.ctx.createBufferSource();
        rattle.buffer = this.noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1350 * pitch, start);
        filter.Q.setValueAtTime(2.4, start);
        const rGain = this.ctx.createGain();
        rGain.gain.setValueAtTime(0.18, start);
        rGain.gain.exponentialRampToValueAtTime(0.001, start + 0.045);
        rattle.connect(filter);
        filter.connect(rGain);
        rGain.connect(this.masterGain);
        rattle.start(start);
        rattle.stop(start + 0.055);
      }
    }

    // Bright pickup chime
    const notes = [739.99, 1108.73];
    for (let i = 0; i < notes.length; i++) {
      const start = now + 0.07 + i * 0.08;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i] * pitch, start);
      gain.gain.setValueAtTime(0.2, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.2);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.22);
    }
  }

  private playFortWonderTick(turnsLeft: number): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const pitch = this.jitterPitch();

    // Higher urgency & pitch as turnsLeft drops 3 -> 2 -> 1 -> 0
    const clampedTurns = clamp(Number.isFinite(turnsLeft) ? turnsLeft : 3, 0, 3);
    const urgencyStep = 3 - clampedTurns;
    const baseHz = 293.66 * (1 + urgencyStep * 0.14) * pitch; // D4 rising toward ~F#4/G4
    const partials = clampedTurns <= 1 ? [1, 2.0, 3.02] : [1, 2.0];

    for (let i = 0; i < partials.length; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = i === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(baseHz * partials[i], now);
      const amp = i === 0 ? 0.34 : 0.14 / i;
      const dur = i === 0 ? 0.92 : 0.55;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(amp, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + dur + 0.03);
    }
  }
}
