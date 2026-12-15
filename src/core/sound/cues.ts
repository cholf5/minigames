/**
 * Catalogue of original, procedurally synthesized sound cues.
 *
 * Every cue is a small recipe of oscillator / filtered-noise layers rendered live with the
 * Web Audio API. No audio files, fonts, network requests or third-party libraries are used.
 * Gains are kept intentionally low and durations short so repeated game feedback stays gentle.
 */

export type ToneWave = 'sine' | 'triangle' | 'square' | 'sawtooth';
export type NoiseFilter = 'lowpass' | 'highpass' | 'bandpass';

export interface ToneLayer {
  kind: 'tone';
  wave: ToneWave;
  /** Start frequency in Hz. */
  freq: number;
  /** Optional glide target frequency in Hz (exponential ramp across the layer duration). */
  toFreq?: number;
  /** Offset from the cue start in seconds. */
  delay?: number;
  /** Layer duration in seconds (including release). */
  duration: number;
  /** Peak layer gain (0–1) before the master volume is applied. */
  gain: number;
  /** Linear attack time in seconds (defaults to a short anti-click ramp). */
  attack?: number;
}

export interface NoiseLayer {
  kind: 'noise';
  filter?: NoiseFilter;
  /** Filter cutoff / center frequency in Hz. */
  filterFreq?: number;
  /** Filter resonance (Q). */
  q?: number;
  delay?: number;
  duration: number;
  gain: number;
  attack?: number;
}

export type CueLayer = ToneLayer | NoiseLayer;

export type SoundCueId =
  | 'click'
  | 'select'
  | 'move'
  | 'tick'
  | 'score'
  | 'hit'
  | 'bounce'
  | 'flip'
  | 'match'
  | 'error'
  | 'clear'
  | 'powerup'
  | 'shoot'
  | 'wave'
  | 'win'
  | 'lose';

export interface SoundCueDefinition {
  id: SoundCueId;
  /** Short human-readable usage note for game integrations. */
  description: string;
  layers: readonly CueLayer[];
}

const tone = (
  freq: number,
  duration: number,
  gain: number,
  options: Partial<Pick<ToneLayer, 'wave'>> &
    Omit<ToneLayer, 'kind' | 'freq' | 'duration' | 'gain' | 'wave'> = {},
): ToneLayer => ({
  ...options,
  kind: 'tone',
  wave: options.wave ?? 'sine',
  freq,
  duration,
  gain,
});

const noise = (
  duration: number,
  gain: number,
  options: Omit<NoiseLayer, 'kind' | 'duration' | 'gain'> = {},
): NoiseLayer => ({
  ...options,
  kind: 'noise',
  filter: options.filter ?? 'lowpass',
  filterFreq: options.filterFreq ?? 1800,
  q: options.q ?? 0.7,
  duration,
  gain,
});

export const SOUND_CUES: Readonly<Record<SoundCueId, SoundCueDefinition>> = {
  click: {
    id: 'click',
    description: '通用按钮点击 / 轻触确认',
    layers: [tone(720, 0.05, 0.16, { toFreq: 560, wave: 'sine', attack: 0.004 })],
  },
  select: {
    id: 'select',
    description: '选择选项 / 设置中心试听',
    layers: [
      tone(660, 0.09, 0.15, { attack: 0.006 }),
      tone(880, 0.11, 0.12, { delay: 0.055, attack: 0.008 }),
    ],
  },
  move: {
    id: 'move',
    description: '棋子 / 方块 / 蛇移动一步',
    layers: [tone(320, 0.055, 0.14, { wave: 'triangle', toFreq: 360, attack: 0.004 })],
  },
  tick: {
    id: 'tick',
    description: '倒计时 / 计时滴答',
    layers: [tone(1180, 0.035, 0.11, { attack: 0.003 })],
  },
  score: {
    id: 'score',
    description: '得分 / 合并 / 消除计数增加',
    layers: [
      tone(660, 0.08, 0.14, { wave: 'triangle', attack: 0.005 }),
      tone(880, 0.11, 0.13, { delay: 0.06, wave: 'triangle', attack: 0.006 }),
    ],
  },
  hit: {
    id: 'hit',
    description: '撞击 / 受击 / 踩雷爆炸',
    layers: [
      noise(0.09, 0.22, { filter: 'lowpass', filterFreq: 1400 }),
      tone(190, 0.12, 0.18, { wave: 'triangle', toFreq: 95, attack: 0.004 }),
    ],
  },
  bounce: {
    id: 'bounce',
    description: '球拍 / 墙壁反弹',
    layers: [tone(300, 0.08, 0.16, { wave: 'sine', toFreq: 440, attack: 0.004 })],
  },
  flip: {
    id: 'flip',
    description: '翻牌 / 翻转卡片',
    layers: [
      noise(0.05, 0.1, { filter: 'highpass', filterFreq: 2400 }),
      tone(520, 0.08, 0.12, { wave: 'triangle', toFreq: 760, delay: 0.01, attack: 0.005 }),
    ],
  },
  match: {
    id: 'match',
    description: '配对成功 / 落子生效',
    layers: [
      tone(523.25, 0.11, 0.13, { attack: 0.006 }),
      tone(659.25, 0.11, 0.13, { delay: 0.065, attack: 0.006 }),
      tone(783.99, 0.17, 0.15, { delay: 0.13, attack: 0.008 }),
    ],
  },
  error: {
    id: 'error',
    description: '无效操作 / 配对失败 / 错误提示',
    layers: [
      tone(155, 0.16, 0.1, { wave: 'square', toFreq: 125, attack: 0.008 }),
      tone(165, 0.16, 0.08, { wave: 'sawtooth', toFreq: 130, delay: 0.1, attack: 0.008 }),
    ],
  },
  clear: {
    id: 'clear',
    description: '消行 / 击碎砖块 / 连连看消除',
    layers: [
      tone(440, 0.1, 0.13, { wave: 'triangle', attack: 0.005 }),
      tone(660, 0.1, 0.13, { wave: 'triangle', delay: 0.05, attack: 0.005 }),
      tone(880, 0.18, 0.15, { wave: 'triangle', delay: 0.1, attack: 0.006 }),
    ],
  },
  powerup: {
    id: 'powerup',
    description: '拾取道具 / 获得增益',
    layers: [
      tone(520, 0.2, 0.14, { wave: 'sine', toFreq: 1040, attack: 0.01 }),
      tone(780, 0.2, 0.09, { wave: 'triangle', toFreq: 1560, delay: 0.06, attack: 0.01 }),
    ],
  },
  shoot: {
    id: 'shoot',
    description: '发射子弹 / 激光',
    layers: [
      tone(880, 0.08, 0.09, { wave: 'square', toFreq: 240, attack: 0.003 }),
      noise(0.06, 0.08, { filter: 'highpass', filterFreq: 2200 }),
    ],
  },
  wave: {
    id: 'wave',
    description: '新一波敌人 / 阶段开始',
    layers: [
      tone(220, 0.26, 0.13, { wave: 'triangle', toFreq: 330, attack: 0.02 }),
      tone(330, 0.26, 0.1, { wave: 'sine', toFreq: 440, delay: 0.12, attack: 0.02 }),
    ],
  },
  win: {
    id: 'win',
    description: '胜利 / 达成目标',
    layers: [
      tone(523.25, 0.14, 0.13, { wave: 'triangle', attack: 0.008 }),
      tone(659.25, 0.14, 0.13, { wave: 'triangle', delay: 0.1, attack: 0.008 }),
      tone(783.99, 0.14, 0.14, { wave: 'triangle', delay: 0.2, attack: 0.008 }),
      tone(1046.5, 0.32, 0.15, { wave: 'sine', delay: 0.3, attack: 0.012 }),
    ],
  },
  lose: {
    id: 'lose',
    description: '失败 / 游戏结束',
    layers: [
      tone(392, 0.15, 0.13, { wave: 'triangle', attack: 0.01 }),
      tone(329.63, 0.15, 0.13, { wave: 'triangle', delay: 0.13, attack: 0.01 }),
      tone(261.63, 0.3, 0.14, { wave: 'triangle', delay: 0.26, toFreq: 220, attack: 0.012 }),
    ],
  },
};

export const SOUND_CUE_IDS = Object.freeze(Object.keys(SOUND_CUES) as SoundCueId[]);

export function isSoundCueId(value: unknown): value is SoundCueId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SOUND_CUES, value);
}

/** Total cue length in seconds (latest layer end), including delays. */
export function cueDuration(cue: SoundCueDefinition): number {
  let end = 0;
  for (const layer of cue.layers) {
    end = Math.max(end, (layer.delay ?? 0) + layer.duration);
  }
  return end;
}
