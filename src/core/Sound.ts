import { settings as defaultSettings, type AppSettings } from './Settings';
import {
  SOUND_CUES,
  cueDuration,
  isSoundCueId,
  type CueLayer,
  type SoundCueId,
} from './sound/cues';

/** Minimum interval between two plays of the same cue. */
export const SOUND_THROTTLE_MS = 40;
/** Maximum number of simultaneously scheduled cue layers/voices. */
export const MAX_SOUND_VOICES = 12;
const SILENCE = 0.0001;
const DEFAULT_ATTACK = 0.005;
const GAIN_SMOOTH_TIME = 0.02;
const NOISE_BUFFER_SECONDS = 1;

/** Minimal settings source needed by the sound engine (matches `SettingsStore`). */
export interface SoundSettingsSource {
  get(): AppSettings;
  subscribe(listener: () => void): () => void;
}

export interface SoundOptions {
  settings?: SoundSettingsSource;
  /** Creates the AudioContext lazily. Return null or throw when audio is unavailable. */
  createContext?: () => AudioContext | null;
  now?: () => number;
  throttleMs?: number;
  maxVoices?: number;
}

/** Maps app sound settings to the master output gain (0 when muted, otherwise 0–1). */
export function effectiveGain(state: Pick<AppSettings, 'soundEnabled' | 'volume'>): number {
  if (!state.soundEnabled) return 0;
  if (!Number.isFinite(state.volume)) return 0;
  return Math.min(1, Math.max(0, state.volume));
}

function defaultCreateContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const host = window as Window & { webkitAudioContext?: typeof AudioContext };
  const Ctor = window.AudioContext ?? host.webkitAudioContext;
  if (typeof Ctor !== 'function') return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

interface VoiceToken {
  endsAt: number;
}

/**
 * Procedural Web Audio sound engine.
 *
 * - Never creates an AudioContext until `unlock()` / `play()` runs inside or after a user gesture.
 * - Honours the global settings live: muting silences output and volume updates the master gain.
 * - Throttles repeated cues and caps active voices to avoid clipping.
 * - Degrades silently when Web Audio is missing or AudioContext creation fails (no retries).
 */
export class SoundEngine {
  private readonly settings: SoundSettingsSource;
  private readonly createContext: () => AudioContext | null;
  private readonly now: () => number;
  private readonly throttleMs: number;
  private readonly maxVoices: number;
  private readonly lastPlayed = new Map<SoundCueId, number>();
  private readonly voices = new Set<VoiceToken>();
  private readonly unsubscribeSettings: () => void;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private unavailable = false;

  constructor(options: SoundOptions = {}) {
    this.settings = options.settings ?? defaultSettings;
    this.createContext = options.createContext ?? defaultCreateContext;
    this.now =
      options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.throttleMs = options.throttleMs ?? SOUND_THROTTLE_MS;
    this.maxVoices = options.maxVoices ?? MAX_SOUND_VOICES;
    this.unsubscribeSettings = this.settings.subscribe(() => this.applySettings());
  }

  /** True until context creation has failed or audio is unsupported. */
  get isAvailable(): boolean {
    return !this.unavailable;
  }

  /**
   * Call from a user gesture (pointerdown / keydown) to create or resume the AudioContext.
   * Safe to call repeatedly and when settings are muted or Web Audio is unavailable.
   */
  unlock(): void {
    if (this.unavailable) return;
    if (effectiveGain(this.settings.get()) <= 0) return;
    this.ensureContext();
  }

  /** Schedules a named cue. Returns true when a voice was actually scheduled. */
  play(cueId: SoundCueId): boolean {
    if (!isSoundCueId(cueId)) return false;
    if (effectiveGain(this.settings.get()) <= 0) return false;

    const now = this.now();
    const last = this.lastPlayed.get(cueId);
    if (last !== undefined && now - last < this.throttleMs) return false;

    this.pruneVoices(now);
    if (this.voices.size >= this.maxVoices) return false;

    const cue = SOUND_CUES[cueId];
    const ctx = this.ensureContext();
    if (!ctx || !this.master) return false;

    this.lastPlayed.set(cueId, now);
    const token: VoiceToken = { endsAt: now + cueDuration(cue) * 1000 };
    this.voices.add(token);

    const start = ctx.currentTime + 0.001;
    try {
      for (const layer of cue.layers) {
        this.scheduleLayer(ctx, this.master, layer, start, token);
      }
    } catch {
      this.voices.delete(token);
      return false;
    }
    return true;
  }

  /** Unsubscribes from settings and closes the AudioContext. Safe to call once. */
  dispose(): void {
    this.unsubscribeSettings();
    this.voices.clear();
    this.lastPlayed.clear();
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    if (ctx) {
      try {
        const closing = ctx.close();
        if (closing && typeof closing.catch === 'function') closing.catch(() => {});
      } catch {
        // Ignore errors when closing an already-closed context.
      }
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.unavailable) return null;
    if (this.ctx) {
      if (this.ctx.state === 'closed') {
        this.unavailable = true;
        this.ctx = null;
        this.master = null;
        return null;
      }
      if (this.ctx.state === 'suspended') this.resumeContext(this.ctx);
      return this.ctx;
    }

    let ctx: AudioContext | null = null;
    try {
      ctx = this.createContext();
    } catch {
      ctx = null;
    }
    if (!ctx) {
      this.unavailable = true;
      return null;
    }

    try {
      const master = ctx.createGain();
      master.gain.value = effectiveGain(this.settings.get());
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      this.noiseBuffer = null;
      if (ctx.state === 'suspended') this.resumeContext(ctx);
      return ctx;
    } catch {
      this.unavailable = true;
      this.ctx = null;
      this.master = null;
      try {
        const closing = ctx.close();
        if (closing && typeof closing.catch === 'function') closing.catch(() => {});
      } catch {
        // Ignore cleanup errors.
      }
      return null;
    }
  }

  private resumeContext(ctx: AudioContext): void {
    try {
      const result = ctx.resume();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // Autoplay policy can reject resume; stay silent and retry on a later gesture.
    }
  }

  private applySettings(): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const target = effectiveGain(this.settings.get());
    try {
      const param = master.gain;
      const time = ctx.currentTime;
      param.cancelScheduledValues(time);
      param.setTargetAtTime(target, time, GAIN_SMOOTH_TIME);
    } catch {
      try {
        master.gain.value = target;
      } catch {
        // Ignore audio parameter failures.
      }
    }
  }

  private pruneVoices(now: number): void {
    for (const token of [...this.voices]) {
      if (token.endsAt <= now) this.voices.delete(token);
    }
  }

  private scheduleLayer(
    ctx: AudioContext,
    master: GainNode,
    layer: CueLayer,
    start: number,
    token: VoiceToken,
  ): void {
    const t0 = start + (layer.delay ?? 0);
    const duration = layer.duration;
    const attack = Math.min(layer.attack ?? DEFAULT_ATTACK, duration * 0.5);
    const peak = Math.max(SILENCE, Math.min(1, layer.gain));

    const envelope = ctx.createGain();
    const gainParam = envelope.gain;
    gainParam.setValueAtTime(SILENCE, t0);
    gainParam.linearRampToValueAtTime(peak, t0 + attack);
    gainParam.exponentialRampToValueAtTime(SILENCE, t0 + duration);
    envelope.connect(master);

    let source: AudioScheduledSourceNode;
    if (layer.kind === 'tone') {
      const osc = ctx.createOscillator();
      osc.type = layer.wave;
      osc.frequency.setValueAtTime(Math.max(1, layer.freq), t0);
      if (layer.toFreq !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, layer.toFreq), t0 + duration);
      }
      osc.connect(envelope);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
      source = osc;
    } else {
      const noise = ctx.createBufferSource();
      noise.buffer = this.getNoiseBuffer(ctx);
      if (layer.filter) {
        const filter = ctx.createBiquadFilter();
        filter.type = layer.filter;
        filter.frequency.setValueAtTime(Math.max(20, layer.filterFreq ?? 1800), t0);
        filter.Q.setValueAtTime(layer.q ?? 0.7, t0);
        noise.connect(filter);
        filter.connect(envelope);
      } else {
        noise.connect(envelope);
      }
      noise.start(t0);
      noise.stop(t0 + duration + 0.02);
      source = noise;
    }

    source.onended = () => {
      this.voices.delete(token);
      try {
        envelope.disconnect();
        source.disconnect();
      } catch {
        // Ignore disconnect errors after teardown.
      }
    };
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer) return this.noiseBuffer;
    const sampleRate = ctx.sampleRate > 0 ? ctx.sampleRate : 44100;
    const length = Math.max(1, Math.floor(sampleRate * NOISE_BUFFER_SECONDS));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    // Deterministic LCG noise so runs are reproducible and need no Math.random.
    let seed = 0x1234567;
    for (let index = 0; index < data.length; index += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[index] = (seed / 0xffffffff) * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }
}

/** App-wide sound engine. Games should call `sound.play('<cueId>')` instead of creating contexts. */
export const sound = new SoundEngine();
