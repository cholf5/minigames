import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings } from './Settings';
import {
  MAX_SOUND_VOICES,
  SOUND_THROTTLE_MS,
  SoundEngine,
  effectiveGain,
  sound,
  type SoundSettingsSource,
} from './Sound';
import {
  SOUND_CUES,
  SOUND_CUE_IDS,
  cueDuration,
  isSoundCueId,
  type CueLayer,
  type SoundCueId,
} from './sound/cues';

class FakeAudioParam {
  value = 1;
  readonly calls: { method: string; args: number[] }[] = [];

  setValueAtTime(value: number, time: number): void {
    this.calls.push({ method: 'setValueAtTime', args: [value, time] });
  }
  linearRampToValueAtTime(value: number, time: number): void {
    this.calls.push({ method: 'linearRampToValueAtTime', args: [value, time] });
  }
  exponentialRampToValueAtTime(value: number, time: number): void {
    this.calls.push({ method: 'exponentialRampToValueAtTime', args: [value, time] });
  }
  cancelScheduledValues(time: number): void {
    this.calls.push({ method: 'cancelScheduledValues', args: [time] });
  }
  setTargetAtTime(target: number, time: number, timeConstant: number): void {
    this.calls.push({ method: 'setTargetAtTime', args: [target, time, timeConstant] });
  }
  lastCall(method: string): number[] | undefined {
    return [...this.calls].reverse().find((call) => call.method === method)?.args;
  }
}

class FakeNode {
  readonly connected: FakeNode[] = [];
  disconnected = false;
  connect(destination: FakeNode): FakeNode {
    this.connected.push(destination);
    return destination;
  }
  disconnect(): void {
    this.disconnected = true;
  }
}

class FakeGainNode extends FakeNode {
  readonly gain = new FakeAudioParam();
}

class FakeOscillatorNode extends FakeNode {
  type: OscillatorType = 'sine';
  readonly frequency = new FakeAudioParam();
  startedAt: number[] = [];
  stoppedAt: number[] = [];
  onended: (() => void) | null = null;
  start(time: number): void {
    this.startedAt.push(time);
  }
  stop(time: number): void {
    this.stoppedAt.push(time);
  }
}

class FakeBufferSourceNode extends FakeNode {
  buffer: FakeAudioBuffer | null = null;
  startedAt: number[] = [];
  stoppedAt: number[] = [];
  onended: (() => void) | null = null;
  start(time: number): void {
    this.startedAt.push(time);
  }
  stop(time: number): void {
    this.stoppedAt.push(time);
  }
}

class FakeBiquadFilterNode extends FakeNode {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new FakeAudioParam();
  readonly Q = new FakeAudioParam();
}

class FakeAudioBuffer {
  private readonly channels: Float32Array[];
  readonly sampleRate: number;
  constructor(channels: number, length: number, sampleRate: number) {
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
    this.sampleRate = sampleRate;
  }
  getChannelData(channel: number): Float32Array {
    return this.channels[channel]!;
  }
}

class FakeAudioContext {
  state: AudioContextState = 'suspended';
  currentTime = 0;
  sampleRate = 44100;
  readonly destination = new FakeNode();
  readonly gains: FakeGainNode[] = [];
  readonly oscillators: FakeOscillatorNode[] = [];
  readonly bufferSources: FakeBufferSourceNode[] = [];
  readonly filters: FakeBiquadFilterNode[] = [];
  resumeCalls = 0;
  closeCalls = 0;

  createGain(): FakeGainNode {
    const node = new FakeGainNode();
    this.gains.push(node);
    return node;
  }
  createOscillator(): FakeOscillatorNode {
    const node = new FakeOscillatorNode();
    this.oscillators.push(node);
    return node;
  }
  createBufferSource(): FakeBufferSourceNode {
    const node = new FakeBufferSourceNode();
    this.bufferSources.push(node);
    return node;
  }
  createBiquadFilter(): FakeBiquadFilterNode {
    const node = new FakeBiquadFilterNode();
    this.filters.push(node);
    return node;
  }
  createBuffer(channels: number, length: number, sampleRate: number): FakeAudioBuffer {
    return new FakeAudioBuffer(channels, length, sampleRate);
  }
  resume(): Promise<void> {
    this.resumeCalls += 1;
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.closeCalls += 1;
    this.state = 'closed';
    return Promise.resolve();
  }
  asAudioContext(): AudioContext {
    return this as unknown as AudioContext;
  }
  get masterGain(): FakeGainNode {
    const master = this.gains[0];
    if (!master) throw new Error('master gain was not created');
    return master;
  }
}

class FakeSettings implements SoundSettingsSource {
  state: AppSettings = { ...DEFAULT_SETTINGS };
  private readonly listeners = new Set<() => void>();
  get(): AppSettings {
    return this.state;
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  update(patch: Partial<AppSettings>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }
}

function makeWorld(options: { maxVoices?: number; throttleMs?: number } = {}) {
  const settings = new FakeSettings();
  const contexts: FakeAudioContext[] = [];
  const factory = vi.fn(() => {
    const ctx = new FakeAudioContext();
    contexts.push(ctx);
    return ctx.asAudioContext();
  });
  const clock = { now: 1000 };
  const engine = new SoundEngine({
    settings,
    createContext: factory,
    now: () => clock.now,
    ...options,
  });
  return { settings, contexts, factory, clock, engine };
}

describe('sound cues', () => {
  it('defines a unique, semantically complete catalogue', () => {
    expect(SOUND_CUE_IDS.length).toBe(16);
    expect(new Set(SOUND_CUE_IDS).size).toBe(SOUND_CUE_IDS.length);
    expect(Object.keys(SOUND_CUES).sort()).toEqual([...SOUND_CUE_IDS].sort());
    for (const id of [
      'click',
      'select',
      'move',
      'score',
      'hit',
      'bounce',
      'flip',
      'match',
      'error',
      'clear',
      'powerup',
      'win',
      'lose',
      'wave',
      'shoot',
    ]) {
      expect(isSoundCueId(id)).toBe(true);
    }
    expect(isSoundCueId('explosion')).toBe(false);
    expect(isSoundCueId('')).toBe(false);
    expect(isSoundCueId(null)).toBe(false);
    expect(isSoundCueId(42)).toBe(false);
  });

  it('keeps every cue short, quiet and within safe synthesis bounds', () => {
    for (const id of SOUND_CUE_IDS) {
      const cue = SOUND_CUES[id];
      expect(cue.id).toBe(id);
      expect(cue.description.length).toBeGreaterThan(0);
      expect(cue.layers.length).toBeGreaterThan(0);
      const duration = cueDuration(cue);
      expect(duration).toBeGreaterThan(0);
      expect(duration).toBeLessThanOrEqual(1.2);

      for (const layer of cue.layers) {
        expect(layer.duration).toBeGreaterThan(0);
        expect(layer.duration).toBeLessThanOrEqual(0.6);
        expect(layer.gain).toBeGreaterThan(0);
        expect(layer.gain).toBeLessThanOrEqual(0.35);
        expect(layer.delay ?? 0).toBeGreaterThanOrEqual(0);
        if (layer.attack !== undefined) {
          expect(layer.attack).toBeGreaterThan(0);
          expect(layer.attack).toBeLessThanOrEqual(layer.duration);
        }
        if (layer.kind === 'tone') {
          expect(layer.freq).toBeGreaterThanOrEqual(40);
          expect(layer.freq).toBeLessThanOrEqual(4000);
          if (layer.toFreq !== undefined) {
            expect(layer.toFreq).toBeGreaterThanOrEqual(40);
            expect(layer.toFreq).toBeLessThanOrEqual(4000);
          }
        } else {
          expect(layer.filterFreq ?? 1800).toBeGreaterThanOrEqual(40);
          expect(layer.filterFreq ?? 1800).toBeLessThanOrEqual(4000);
        }
        const typedLayer: CueLayer = layer;
        expect(['tone', 'noise']).toContain(typedLayer.kind);
      }
    }
  });
});

describe('effectiveGain', () => {
  it('maps settings to master gain', () => {
    expect(effectiveGain({ soundEnabled: true, volume: 0.7 })).toBe(0.7);
    expect(effectiveGain({ soundEnabled: true, volume: 0.25 })).toBe(0.25);
    expect(effectiveGain({ soundEnabled: false, volume: 0.7 })).toBe(0);
    expect(effectiveGain({ soundEnabled: true, volume: 0 })).toBe(0);
    expect(effectiveGain({ soundEnabled: true, volume: -1 })).toBe(0);
    expect(effectiveGain({ soundEnabled: true, volume: 2 })).toBe(1);
    expect(effectiveGain({ soundEnabled: true, volume: Number.NaN })).toBe(0);
  });
});

describe('SoundEngine', () => {
  it('is a safe no-op in environments without Web Audio (Node)', () => {
    expect(sound.isAvailable).toBe(true);
    expect(() => sound.unlock()).not.toThrow();
    expect(sound.play('click')).toBe(false);
    expect(sound.play('bogus' as SoundCueId)).toBe(false);
    expect(() => sound.dispose()).not.toThrow();
  });

  it('does not create an AudioContext on construction and unlocks lazily once', () => {
    const { factory, contexts, engine } = makeWorld();
    expect(factory).not.toHaveBeenCalled();

    engine.unlock();
    expect(factory).toHaveBeenCalledTimes(1);
    const ctx = contexts[0]!;
    expect(ctx.resumeCalls).toBe(1);
    expect(ctx.state).toBe('running');
    expect(ctx.masterGain.gain.value).toBe(0.7);
    expect(ctx.masterGain.connected).toEqual([ctx.destination]);

    engine.unlock();
    expect(factory).toHaveBeenCalledTimes(1);
    expect(engine.isAvailable).toBe(true);
  });

  it('play lazily creates the context and schedules all cue layers', () => {
    const { factory, contexts, engine } = makeWorld();
    const selectLayers = SOUND_CUES.select.layers.length;
    expect(engine.play('select')).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
    const ctx = contexts[0]!;
    expect(ctx.resumeCalls).toBe(1);
    expect(ctx.oscillators).toHaveLength(selectLayers);
    // master gain + one envelope gain per layer
    expect(ctx.gains).toHaveLength(1 + selectLayers);
    for (const osc of ctx.oscillators) {
      expect(osc.startedAt).toHaveLength(1);
      expect(osc.stoppedAt).toHaveLength(1);
      expect(osc.stoppedAt[0]!).toBeGreaterThan(osc.startedAt[0]!);
    }
  });

  it('synthesizes filtered noise layers without external assets', () => {
    const { contexts, engine } = makeWorld();
    expect(engine.play('hit')).toBe(true);
    const ctx = contexts[0]!;
    expect(ctx.bufferSources).toHaveLength(1);
    expect(ctx.filters).toHaveLength(1);
    const source = ctx.bufferSources[0]!;
    expect(source.buffer).not.toBeNull();
    const data = source.buffer!.getChannelData(0);
    expect(data.length).toBeGreaterThan(1000);
    expect(data.some((sample) => sample !== 0)).toBe(true);
    expect(ctx.filters[0]!.type).toBe('lowpass');

    // A second noise cue reuses the cached buffer.
    engine.play('flip');
    expect(ctx.bufferSources).toHaveLength(2);
    expect(ctx.bufferSources[1]!.buffer).toBe(source.buffer);
  });

  it('stays silent and never creates a context when muted or volume is zero', () => {
    const { settings, factory, engine } = makeWorld();
    settings.update({ soundEnabled: false });
    engine.unlock();
    expect(engine.play('click')).toBe(false);
    expect(factory).not.toHaveBeenCalled();

    settings.update({ soundEnabled: true, volume: 0 });
    engine.unlock();
    expect(engine.play('click')).toBe(false);
    expect(factory).not.toHaveBeenCalled();
  });

  it('degrades safely when AudioContext is unsupported or creation throws', () => {
    const settings = new FakeSettings();
    const unsupported = vi.fn(() => null);
    const engine = new SoundEngine({ settings, createContext: unsupported });
    expect(() => engine.unlock()).not.toThrow();
    expect(engine.play('click')).toBe(false);
    engine.unlock();
    engine.play('move');
    expect(unsupported).toHaveBeenCalledTimes(1);
    expect(engine.isAvailable).toBe(false);

    const throwing = vi.fn(() => {
      throw new Error('blocked');
    });
    const engine2 = new SoundEngine({ settings, createContext: throwing });
    expect(() => engine2.unlock()).not.toThrow();
    expect(engine2.play('click')).toBe(false);
    expect(throwing).toHaveBeenCalledTimes(1);
    expect(engine2.isAvailable).toBe(false);
  });

  it('cleans up if context graph setup fails', () => {
    const settings = new FakeSettings();
    const contexts: FakeAudioContext[] = [];
    const engine = new SoundEngine({
      settings,
      createContext: () => {
        const ctx = new FakeAudioContext();
        contexts.push(ctx);
        vi.spyOn(ctx, 'createGain').mockImplementation(() => {
          throw new Error('boom');
        });
        return ctx.asAudioContext();
      },
    });
    expect(engine.play('click')).toBe(false);
    expect(engine.isAvailable).toBe(false);
    expect(contexts[0]!.closeCalls).toBe(1);
  });

  it('updates master gain smoothly when settings change', () => {
    const { settings, contexts, engine } = makeWorld();
    expect(engine.unlock()).toBeUndefined();
    const ctx = contexts[0]!;
    const param = ctx.masterGain.gain;
    param.calls.length = 0;

    settings.update({ volume: 0.3 });
    expect(param.lastCall('cancelScheduledValues')).toEqual([0]);
    expect(param.lastCall('setTargetAtTime')).toEqual([0.3, 0, 0.02]);

    settings.update({ soundEnabled: false });
    expect(param.lastCall('setTargetAtTime')).toEqual([0, 0, 0.02]);

    settings.update({ soundEnabled: true, volume: 0.9 });
    expect(param.lastCall('setTargetAtTime')).toEqual([0.9, 0, 0.02]);

    // Muted engine stops scheduling new voices.
    settings.update({ soundEnabled: false });
    expect(engine.play('click')).toBe(false);
  });

  it('throttles repeated plays of the same cue per cue', () => {
    const { clock, engine } = makeWorld();
    expect(engine.play('click')).toBe(true);
    clock.now += SOUND_THROTTLE_MS - 5;
    expect(engine.play('click')).toBe(false);
    // A different cue is not throttled.
    expect(engine.play('move')).toBe(true);
    clock.now += 5;
    expect(engine.play('click')).toBe(true);
    expect(engine.play('move')).toBe(false);
  });

  it('caps concurrent voices and frees slots as voices end', () => {
    const { clock, engine } = makeWorld({ maxVoices: 2 });
    expect(engine.play('click')).toBe(true);
    expect(engine.play('move')).toBe(true);
    expect(engine.play('tick')).toBe(false);

    // click lasts ~50ms, move ~55ms; advance past both and slots free up.
    clock.now += 100;
    expect(engine.play('tick')).toBe(true);
    expect(engine.play('score')).toBe(true);
    expect(engine.play('flip')).toBe(false);
  });

  it('defaults concurrency cap to MAX_SOUND_VOICES', () => {
    const { engine } = makeWorld();
    let scheduled = 0;
    for (const id of SOUND_CUE_IDS) {
      if (engine.play(id)) scheduled += 1;
    }
    expect(MAX_SOUND_VOICES).toBeGreaterThan(0);
    expect(scheduled).toBe(MAX_SOUND_VOICES);
  });

  it('ignores unknown cue ids at runtime', () => {
    const { factory, engine } = makeWorld();
    expect(engine.play('not-a-cue' as SoundCueId)).toBe(false);
    expect(factory).not.toHaveBeenCalled();
  });

  it('disposes cleanly: closes context and unsubscribes settings', () => {
    const { settings, contexts, engine } = makeWorld();
    engine.unlock();
    const ctx = contexts[0]!;
    engine.dispose();
    expect(ctx.closeCalls).toBe(1);
    expect(ctx.state).toBe('closed');
    expect(() => settings.update({ volume: 0.1 })).not.toThrow();
    expect(() => engine.dispose()).not.toThrow();
  });

  it('reuses the same context if it was closed externally and stops trying', () => {
    const { contexts, factory, engine } = makeWorld();
    engine.unlock();
    contexts[0]!.state = 'closed';
    expect(engine.play('click')).toBe(false);
    engine.unlock();
    expect(factory).toHaveBeenCalledTimes(1);
    expect(engine.isAvailable).toBe(false);
  });
});
