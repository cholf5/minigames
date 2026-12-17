import { describe, expect, it } from 'vitest';
import {
  ALPHABET_LETTERS,
  DEFAULT_DIFFICULTY,
  DIFFICULTIES,
  EMPTY_STATS,
  HangmanEngine,
  MAX_LIVES,
  WORD_BANK,
  WORD_CATEGORIES,
  WORD_CATEGORY_IDS,
  applyRoundResult,
  getDifficulty,
  isDifficultyId,
  normalizeLetter,
  sanitizeStats,
  wordsForDifficulty,
  type DifficultyId,
  type HangmanStats,
  type WordEntry,
} from './engine';

function makeWord(word: string, difficulty: DifficultyId = 'easy'): WordEntry {
  return { word, meaning: '测试词', category: 'daily', difficulty };
}

/** 用三个各不相同的字母消耗次数，确保不会意外猜中或耗尽机会。 */
function wrongLetters(count: number, avoid: string): string[] {
  const letters: string[] = [];
  for (const letter of ALPHABET_LETTERS) {
    if (letters.length >= count) break;
    if (!avoid.includes(letter)) letters.push(letter);
  }
  return letters;
}

describe('词库 WORD_BANK', () => {
  it('至少包含 80 个原创常用词（当前 105 个）', () => {
    expect(WORD_BANK.length).toBeGreaterThanOrEqual(80);
    expect(WORD_BANK.length).toBe(105);
  });

  it('单词全部为不重复的大写 A–Z 字母', () => {
    const words = WORD_BANK.map((entry) => entry.word);
    expect(new Set(words).size).toBe(words.length);
    for (const word of words) {
      expect(word).toMatch(/^[A-Z]{4,10}$/);
    }
  });

  it('每个词都有中文释义、合法类别与难度，且长度落在对应难度区间内', () => {
    for (const entry of WORD_BANK) {
      expect(entry.meaning.trim().length).toBeGreaterThan(0);
      expect(entry.meaning).toBe(entry.meaning.trim());
      expect(WORD_CATEGORY_IDS).toContain(entry.category);
      expect(isDifficultyId(entry.difficulty)).toBe(true);
      const info = getDifficulty(entry.difficulty);
      expect(entry.word.length).toBeGreaterThanOrEqual(info.minLength);
      expect(entry.word.length).toBeLessThanOrEqual(info.maxLength);
      expect(WORD_CATEGORIES[entry.category].trim().length).toBeGreaterThan(0);
    }
  });

  it('按 5 个类别 × 3 档难度分组，每组 7 个词', () => {
    for (const category of WORD_CATEGORY_IDS) {
      for (const difficulty of ['easy', 'normal', 'hard'] as const) {
        const group = WORD_BANK.filter(
          (entry) => entry.category === category && entry.difficulty === difficulty,
        );
        expect(group, `${category}/${difficulty}`).toHaveLength(7);
      }
    }
  });

  it('类别标签完整且各不相同', () => {
    const labels = WORD_CATEGORY_IDS.map((id) => WORD_CATEGORIES[id]);
    expect(new Set(labels).size).toBe(labels.length);
    expect(WORD_CATEGORIES.nature).toBe('自然');
    expect(WORD_CATEGORIES.animal).toBe('动物');
    expect(WORD_CATEGORIES.food).toBe('美食');
    expect(WORD_CATEGORIES.daily).toBe('日常');
    expect(WORD_CATEGORIES.journey).toBe('旅途');
  });
});

describe('难度与字母辅助函数', () => {
  it('三档难度各有明确词长范围、6 次机会与递减的提示次数', () => {
    expect(DIFFICULTIES.map((item) => item.id)).toEqual(['easy', 'normal', 'hard']);
    expect(DEFAULT_DIFFICULTY).toBe('normal');
    expect(MAX_LIVES).toBe(6);
    for (const item of DIFFICULTIES) {
      expect(item.label.trim().length).toBeGreaterThan(0);
      expect(item.lives).toBe(6);
      expect(item.minLength).toBeLessThan(item.maxLength);
    }
    expect(DIFFICULTIES[0]!.hints).toBe(3);
    expect(DIFFICULTIES[1]!.hints).toBe(2);
    expect(DIFFICULTIES[2]!.hints).toBe(1);
    expect(getDifficulty('hard').label).toBe('挑战');
    expect(getDifficulty('unknown' as DifficultyId).id).toBe('normal');
  });

  it('isDifficultyId 只接受三档合法难度', () => {
    expect(isDifficultyId('easy')).toBe(true);
    expect(isDifficultyId('normal')).toBe(true);
    expect(isDifficultyId('hard')).toBe(true);
    expect(isDifficultyId('expert')).toBe(false);
    expect(isDifficultyId('')).toBe(false);
    expect(isDifficultyId(null)).toBe(false);
    expect(isDifficultyId(1)).toBe(false);
  });

  it('ALPHABET_LETTERS 是 26 个大写字母', () => {
    expect(ALPHABET_LETTERS).toHaveLength(26);
    expect(ALPHABET_LETTERS[0]).toBe('A');
    expect(ALPHABET_LETTERS[25]).toBe('Z');
    expect(new Set(ALPHABET_LETTERS).size).toBe(26);
  });

  it('normalizeLetter 规范化大小写与首尾空白，非法输入返回空串', () => {
    expect(normalizeLetter('a')).toBe('A');
    expect(normalizeLetter(' z ')).toBe('Z');
    expect(normalizeLetter('B')).toBe('B');
    expect(normalizeLetter('')).toBe('');
    expect(normalizeLetter('  ')).toBe('');
    expect(normalizeLetter('ab')).toBe('');
    expect(normalizeLetter('1')).toBe('');
    expect(normalizeLetter('é')).toBe('');
    expect(normalizeLetter(123 as unknown as string)).toBe('');
  });

  it('wordsForDifficulty 按难度筛选，空结果时回落到整份词库', () => {
    const pool = [makeWord('CAT', 'easy'), makeWord('DOG', 'easy'), makeWord('PLANET', 'normal')];
    expect(wordsForDifficulty(pool, 'easy').map((entry) => entry.word)).toEqual(['CAT', 'DOG']);
    expect(wordsForDifficulty(pool, 'normal').map((entry) => entry.word)).toEqual(['PLANET']);
    expect(wordsForDifficulty(pool, 'hard')).toEqual(pool);
  });
});

describe('HangmanEngine 初始化与抽词', () => {
  it('按默认难度、注入随机源抽出第一个标准词并正确初始化状态', () => {
    const engine = new HangmanEngine({ rng: () => 0 });
    const expected = WORD_BANK.find((entry) => entry.difficulty === 'normal')!;
    expect(engine.difficulty).toBe('normal');
    expect(engine.answer).toBe(expected.word);
    expect(engine.meaning).toBe(expected.meaning);
    expect(engine.category).toBe(expected.category);
    expect(engine.categoryLabel).toBe(WORD_CATEGORIES[expected.category]);
    expect(engine.wordLength).toBe(expected.word.length);
    expect(engine.status).toBe('playing');
    expect(engine.finished).toBe(false);
    expect(engine.round).toBe(1);
    expect(engine.lives).toBe(6);
    expect(engine.maxLives).toBe(6);
    expect(engine.mistakes).toBe(0);
    expect(engine.attempts).toBe(0);
    expect(engine.hintsLeft).toBe(2);
    expect(engine.maxHints).toBe(2);
    expect(engine.hintsUsed).toBe(0);
    expect(engine.canHint).toBe(true);
    expect(engine.remainingPositions).toBe(expected.word.length);
    expect(engine.hiddenLetters).toEqual([...new Set([...expected.word])]);
    expect(engine.letters).toHaveLength(expected.word.length);
    for (const cell of engine.letters) {
      expect(cell.revealed).toBe(false);
      expect(cell.fromHint).toBe(false);
    }
    expect(engine.letters.map((cell) => cell.char).join('')).toBe(expected.word);
    for (const letter of ALPHABET_LETTERS) {
      expect(engine.letterState(letter)).toBe('unused');
    }
    expect(engine.letterState('?')).toBe('unused');
  });

  it('可注入随机源决定抽词结果，并把越界 / 非有限随机数钳制到合法范围', () => {
    const pool = [makeWord('CAT'), makeWord('DOG'), makeWord('FOX')];
    const cases: Array<[number, string]> = [
      [0, 'CAT'],
      [0.34, 'DOG'],
      [0.67, 'FOX'],
      [0.999999, 'FOX'],
      [1, 'FOX'],
      [5, 'FOX'],
      [-0.2, 'CAT'],
      [Number.NaN, 'CAT'],
      [Number.POSITIVE_INFINITY, 'CAT'],
    ];
    for (const [roll, expected] of cases) {
      const engine = new HangmanEngine({ pool, rng: () => roll });
      expect(engine.answer, `roll=${roll}`).toBe(expected);
    }
  });

  it('构造时只消费一次随机数，换词时再消费一次', () => {
    let calls = 0;
    const rng = () => {
      calls += 1;
      return 0;
    };
    const engine = new HangmanEngine({
      pool: [makeWord('CAT'), makeWord('DOG'), makeWord('FOX')],
      rng,
    });
    expect(calls).toBe(1);
    engine.nextWord();
    expect(calls).toBe(2);
    engine.nextWord();
    expect(calls).toBe(3);
  });

  it('切换初始难度时抽对应词库并给出对应提示次数', () => {
    const easy = new HangmanEngine({ difficulty: 'easy', rng: () => 0 });
    expect(easy.difficulty).toBe('easy');
    expect(easy.answer.length).toBeGreaterThanOrEqual(4);
    expect(easy.answer.length).toBeLessThanOrEqual(5);
    expect(easy.hintsLeft).toBe(3);
    expect(easy.maxHints).toBe(3);

    const hard = new HangmanEngine({ difficulty: 'hard', rng: () => 0 });
    expect(hard.difficulty).toBe('hard');
    expect(hard.answer.length).toBeGreaterThanOrEqual(8);
    expect(hard.answer.length).toBeLessThanOrEqual(10);
    expect(hard.hintsLeft).toBe(1);
    expect(hard.maxHints).toBe(1);
    expect(hard.lives).toBe(6);
  });

  it('非法难度回落到默认难度', () => {
    const engine = new HangmanEngine({ difficulty: 'impossible' as DifficultyId, rng: () => 0 });
    expect(engine.difficulty).toBe('normal');
  });

  it('清洗外部词库：小写转大写、丢弃非法词条、补全缺省字段', () => {
    const pool = [
      { word: ' cat ', meaning: ' 猫 ', category: 'animal', difficulty: 'easy' },
      { word: '123', meaning: '数字', category: 'daily', difficulty: 'easy' },
      { word: 'A', meaning: '字母', category: 'daily', difficulty: 'easy' },
      null,
      { word: 'dog', meaning: '', category: 'weird', difficulty: 'easy' },
      { word: 'fox', meaning: '狐狸', category: 'animal', difficulty: 'weird' },
    ] as unknown as WordEntry[];
    const engine = new HangmanEngine({ pool, difficulty: 'easy', rng: () => 0 });
    expect(engine.answer).toBe('CAT');
    expect(engine.meaning).toBe('猫');
    expect(engine.categoryLabel).toBe('动物');

    const second = new HangmanEngine({ pool, difficulty: 'easy', rng: () => 0.99 });
    expect(second.answer).toBe('DOG');
    expect(second.meaning).toBe('待解暗号');
    expect(second.categoryLabel).toBe('日常');

    // 非法难度回落到默认难度 normal，非法类别回落到日常。
    const third = new HangmanEngine({ pool, difficulty: 'normal', rng: () => 0 });
    expect(third.answer).toBe('FOX');
    expect(third.meaning).toBe('狐狸');
    expect(third.categoryLabel).toBe('动物');
  });

  it('词库为空或全部非法时回落到内置词库', () => {
    const empty = new HangmanEngine({ pool: [], rng: () => 0 });
    expect(WORD_BANK.some((entry) => entry.word === empty.answer)).toBe(true);
    const invalid = new HangmanEngine({
      pool: [{ word: '', meaning: '', category: 'daily', difficulty: 'easy' }],
      rng: () => 0,
    });
    expect(WORD_BANK.some((entry) => entry.word === invalid.answer)).toBe(true);
  });

  it('指定难度没有候选词时回落到整份自定义词库，仍使用该难度的提示与机会', () => {
    const pool = [makeWord('CAT', 'easy'), makeWord('DOG', 'easy')];
    const engine = new HangmanEngine({ pool, difficulty: 'hard', rng: () => 0 });
    expect(engine.answer).toBe('CAT');
    expect(engine.difficulty).toBe('hard');
    expect(engine.hintsLeft).toBe(1);
    expect(engine.lives).toBe(6);
  });
});

describe('nextWord 与 setDifficulty', () => {
  it('nextWord 换词并重置回合状态、递增回合序号、避开当前词', () => {
    const pool = [makeWord('CAT'), makeWord('DOG'), makeWord('FOX')];
    const engine = new HangmanEngine({ pool, difficulty: 'easy', rng: () => 0 });
    expect(engine.answer).toBe('CAT');
    engine.guessLetter('C');
    engine.guessLetter('Z');
    expect(engine.hintsLeft).toBe(3);

    engine.nextWord();
    // rng 仍返回 0，但会避开上一个词 CAT，顺延到 DOG。
    expect(engine.answer).toBe('DOG');
    expect(engine.round).toBe(2);
    expect(engine.lives).toBe(6);
    expect(engine.mistakes).toBe(0);
    expect(engine.attempts).toBe(0);
    expect(engine.status).toBe('playing');
    expect(engine.finished).toBe(false);
    expect(engine.hintsLeft).toBe(3);
    expect(engine.letterState('C')).toBe('unused');
    expect(engine.letterState('Z')).toBe('unused');
    expect(engine.letters.every((cell) => !cell.revealed)).toBe(true);

    engine.nextWord();
    expect(engine.answer).toBe('CAT');
    expect(engine.round).toBe(3);
  });

  it('词库里有两个词时也总能交替换词', () => {
    const pool = [makeWord('CAT'), makeWord('DOG')];
    const engine = new HangmanEngine({ pool, rng: () => 0.99 });
    expect(engine.answer).toBe('DOG');
    engine.nextWord();
    expect(engine.answer).toBe('CAT');
    engine.nextWord();
    expect(engine.answer).toBe('DOG');

    // rng 始终返回 0 时也一样：抽到与上一个词相同的结果会顺延到下一个词。
    const next = new HangmanEngine({ pool, rng: () => 0 });
    expect(next.answer).toBe('CAT');
    next.nextWord();
    expect(next.answer).toBe('DOG');
    next.nextWord();
    expect(next.answer).toBe('CAT');
  });

  it('setDifficulty 切换难度并立即开新局，重复或非法难度返回 false', () => {
    const pool = [
      makeWord('CAT', 'easy'),
      makeWord('PLANET', 'normal'),
      makeWord('ADVENTURE', 'hard'),
    ];
    const engine = new HangmanEngine({ pool, difficulty: 'easy', rng: () => 0 });
    expect(engine.answer).toBe('CAT');
    engine.guessLetter('Z');
    expect(engine.lives).toBe(5);

    expect(engine.setDifficulty('hard')).toBe(true);
    expect(engine.difficulty).toBe('hard');
    expect(engine.answer).toBe('ADVENTURE');
    expect(engine.round).toBe(2);
    expect(engine.lives).toBe(6);
    expect(engine.hintsLeft).toBe(1);
    expect(engine.attempts).toBe(0);
    expect(engine.letterState('Z')).toBe('unused');

    expect(engine.setDifficulty('hard')).toBe(false);
    expect(engine.round).toBe(2);
    expect(engine.setDifficulty('nope' as DifficultyId)).toBe(false);
    expect(engine.round).toBe(2);
    expect(engine.difficulty).toBe('hard');
  });

  it('结算后也能直接换词或切换难度重新开始', () => {
    const pool = [makeWord('CAT', 'easy'), makeWord('DOG', 'easy')];
    const engine = new HangmanEngine({ pool, difficulty: 'easy', rng: () => 0 });
    for (const letter of ['B', 'E', 'F', 'G', 'H', 'I']) engine.guessLetter(letter);
    expect(engine.status).toBe('lost');
    engine.nextWord();
    expect(engine.status).toBe('playing');
    expect(engine.finished).toBe(false);
    expect(engine.lives).toBe(6);
    expect(engine.answer).toBe('DOG');
  });
});

describe('guessLetter 猜中', () => {
  it('猜中会揭示该字母的全部位置，不扣机会', () => {
    const engine = new HangmanEngine({ pool: [makeWord('LEVEL')], rng: () => 0 });
    const outcome = engine.guessLetter('L');
    expect(outcome).toEqual({
      kind: 'correct',
      letter: 'L',
      positions: [0, 4],
      lives: 6,
      won: false,
      lost: false,
    });
    expect(engine.letterState('L')).toBe('hit');
    expect(engine.lives).toBe(6);
    expect(engine.mistakes).toBe(0);
    expect(engine.attempts).toBe(1);
    expect(engine.remainingPositions).toBe(3);
    expect(engine.hiddenLetters).toEqual(['E', 'V']);
    expect(engine.letters.map((cell) => cell.revealed)).toEqual([true, false, false, false, true]);
    expect(engine.letters[0]).toMatchObject({ index: 0, char: 'L', fromHint: false });
    expect(engine.status).toBe('playing');
  });

  it('接受小写与首尾空白', () => {
    const engine = new HangmanEngine({ pool: [makeWord('LEVEL')], rng: () => 0 });
    const outcome = engine.guessLetter(' e ');
    expect(outcome.kind).toBe('correct');
    expect(outcome.letter).toBe('E');
    expect(outcome.positions).toEqual([1, 3]);
  });

  it('全部字母揭示后获胜，随后输入被忽略', () => {
    const engine = new HangmanEngine({ pool: [makeWord('LEVEL')], rng: () => 0 });
    engine.guessLetter('L');
    engine.guessLetter('E');
    const last = engine.guessLetter('V');
    expect(last).toMatchObject({
      kind: 'correct',
      won: true,
      lost: false,
      positions: [2],
      lives: 6,
    });
    expect(engine.status).toBe('won');
    expect(engine.finished).toBe(true);
    expect(engine.remainingPositions).toBe(0);
    expect(engine.hiddenLetters).toEqual([]);
    expect(engine.letters.every((cell) => cell.revealed)).toBe(true);
    expect(engine.attempts).toBe(3);
    expect(engine.canHint).toBe(false);

    const after = engine.guessLetter('Z');
    expect(after).toMatchObject({ kind: 'ignored', won: false, lost: false, lives: 6 });
    expect(engine.lives).toBe(6);
    expect(engine.attempts).toBe(3);
    expect(engine.status).toBe('won');
  });

  it('重复字母的单词每个位置一起揭示（BANANA）', () => {
    const engine = new HangmanEngine({ pool: [makeWord('BANANA')], rng: () => 0 });
    const a = engine.guessLetter('a');
    expect(a.positions).toEqual([1, 3, 5]);
    expect(engine.remainingPositions).toBe(3);
    const n = engine.guessLetter('N');
    expect(n.positions).toEqual([2, 4]);
    expect(n.won).toBe(false);
    const b = engine.guessLetter('B');
    expect(b.won).toBe(true);
    expect(engine.status).toBe('won');
  });

  it('在最后一次机会时猜中剩余字母仍然获胜', () => {
    const engine = new HangmanEngine({ pool: [makeWord('CAT')], rng: () => 0 });
    for (const letter of ['B', 'D', 'E', 'F', 'G']) engine.guessLetter(letter);
    expect(engine.lives).toBe(1);
    expect(engine.status).toBe('playing');
    engine.guessLetter('C');
    engine.guessLetter('A');
    const last = engine.guessLetter('T');
    expect(last.won).toBe(true);
    expect(engine.status).toBe('won');
    expect(engine.lives).toBe(1);
    expect(engine.mistakes).toBe(5);
  });
});

describe('guessLetter 落空与失败', () => {
  it('猜错扣一次机会并记录为 miss', () => {
    const engine = new HangmanEngine({ pool: [makeWord('CAT')], rng: () => 0 });
    const outcome = engine.guessLetter('z');
    expect(outcome).toEqual({
      kind: 'wrong',
      letter: 'Z',
      positions: [],
      lives: 5,
      won: false,
      lost: false,
    });
    expect(engine.letterState('Z')).toBe('miss');
    expect(engine.lives).toBe(5);
    expect(engine.mistakes).toBe(1);
    expect(engine.attempts).toBe(1);
    expect(engine.remainingPositions).toBe(3);
    expect(engine.canHint).toBe(true);
  });

  it('重复猜同一个字母返回 repeat 且不扣机会、不增加计数', () => {
    const engine = new HangmanEngine({ pool: [makeWord('CAT')], rng: () => 0 });
    engine.guessLetter('C');
    const repeatHit = engine.guessLetter('c');
    expect(repeatHit).toMatchObject({
      kind: 'repeat',
      letter: 'C',
      previous: 'hit',
      lives: 6,
      positions: [],
      won: false,
      lost: false,
    });
    engine.guessLetter('Z');
    const repeatMiss = engine.guessLetter('Z');
    expect(repeatMiss).toMatchObject({
      kind: 'repeat',
      letter: 'Z',
      previous: 'miss',
      lives: 5,
      positions: [],
    });
    expect(engine.lives).toBe(5);
    expect(engine.attempts).toBe(2);
  });

  it('非法输入被忽略且不影响状态', () => {
    const engine = new HangmanEngine({ pool: [makeWord('CAT')], rng: () => 0 });
    for (const raw of ['', '   ', 'AB', '1', '!', 'é', '中', 42 as unknown as string]) {
      const outcome = engine.guessLetter(raw);
      expect(outcome.kind).toBe('ignored');
      expect(outcome.letter).toBe('');
      expect(outcome.lives).toBe(6);
    }
    expect(engine.lives).toBe(6);
    expect(engine.attempts).toBe(0);
    expect(engine.status).toBe('playing');
  });

  it('猜错 6 次后热气球着陆（失败），之后输入被忽略', () => {
    const engine = new HangmanEngine({ pool: [makeWord('CAT')], rng: () => 0 });
    const letters = wrongLetters(6, 'CAT');
    const results = letters.map((letter) => engine.guessLetter(letter));
    expect(results.map((result) => result.lives)).toEqual([5, 4, 3, 2, 1, 0]);
    expect(results.map((result) => result.lost)).toEqual([false, false, false, false, false, true]);
    expect(results.every((result) => result.kind === 'wrong' && !result.won)).toBe(true);
    expect(engine.status).toBe('lost');
    expect(engine.finished).toBe(true);
    expect(engine.lives).toBe(0);
    expect(engine.mistakes).toBe(6);
    expect(engine.attempts).toBe(6);
    expect(engine.canHint).toBe(false);
    expect(engine.hiddenLetters).toEqual(['C', 'A', 'T']);
    expect(engine.remainingPositions).toBe(3);
    expect(engine.letters.every((cell) => !cell.revealed)).toBe(true);

    const extra = engine.guessLetter('C');
    expect(extra).toMatchObject({ kind: 'ignored', won: false, lost: false, lives: 0 });
    expect(engine.status).toBe('lost');
    expect(engine.lives).toBe(0);
    expect(engine.attempts).toBe(6);
  });

  it('猜错不会揭示任何字母，已猜中的字母在失败后仍保持揭示', () => {
    const engine = new HangmanEngine({ pool: [makeWord('CAT')], rng: () => 0 });
    engine.guessLetter('C');
    for (const letter of wrongLetters(6, 'CAT')) engine.guessLetter(letter);
    expect(engine.status).toBe('lost');
    expect(engine.letters.map((cell) => cell.revealed)).toEqual([true, false, false]);
    expect(engine.letters.map((cell) => cell.fromHint)).toEqual([false, false, false]);
    expect(engine.hiddenLetters).toEqual(['A', 'T']);
    expect(engine.remainingPositions).toBe(2);
  });
});

describe('useHint 提示', () => {
  it('从左到右点亮第一个未揭示字母的全部位置，不消耗机会与次数', () => {
    const engine = new HangmanEngine({
      pool: [makeWord('BANANA')],
      difficulty: 'easy',
      rng: () => 0,
    });
    const first = engine.useHint();
    expect(first).toEqual({
      kind: 'revealed',
      letter: 'B',
      positions: [0],
      hintsLeft: 2,
      won: false,
    });
    expect(engine.letterState('B')).toBe('hint');
    expect(engine.lives).toBe(6);
    expect(engine.attempts).toBe(0);
    expect(engine.hintsLeft).toBe(2);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.letters[0]).toMatchObject({ revealed: true, fromHint: true });
    expect(engine.canHint).toBe(true);

    const second = engine.useHint();
    expect(second).toMatchObject({
      kind: 'revealed',
      letter: 'A',
      positions: [1, 3, 5],
      hintsLeft: 1,
    });
    expect(engine.letterState('A')).toBe('hint');
    expect(engine.remainingPositions).toBe(2);
    expect(engine.hiddenLetters).toEqual(['N']);
  });

  it('提示点亮最后一个字母时直接获胜，之后不能再提示或猜字母', () => {
    const engine = new HangmanEngine({
      pool: [makeWord('PLANET')],
      difficulty: 'normal',
      rng: () => 0,
    });
    engine.guessLetter('P');
    engine.guessLetter('L');
    engine.guessLetter('A');
    engine.guessLetter('N');
    engine.guessLetter('E');
    const last = engine.useHint();
    expect(last).toEqual({
      kind: 'revealed',
      letter: 'T',
      positions: [5],
      hintsLeft: 1,
      won: true,
    });
    expect(engine.status).toBe('won');
    expect(engine.finished).toBe(true);
    expect(engine.canHint).toBe(false);
    expect(engine.attempts).toBe(5);
    expect(engine.hintsUsed).toBe(1);
    expect(engine.letters.map((cell) => cell.fromHint)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
    ]);

    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'finished', hintsLeft: 1 });
  });

  it('提示次数用完后返回 exhausted', () => {
    const engine = new HangmanEngine({
      pool: [makeWord('NUMBER', 'normal')],
      difficulty: 'normal',
      rng: () => 0,
    });
    expect(engine.useHint()).toMatchObject({ kind: 'revealed', letter: 'N', hintsLeft: 1 });
    expect(engine.useHint()).toMatchObject({ kind: 'revealed', letter: 'U', hintsLeft: 0 });
    expect(engine.canHint).toBe(false);
    expect(engine.hintsUsed).toBe(2);
    expect(engine.useHint()).toEqual({ kind: 'none', reason: 'exhausted', hintsLeft: 0 });
    expect(engine.hintsLeft).toBe(0);
    expect(engine.status).toBe('playing');
  });

  it('不同难度提示次数不同（轻松 3 / 标准 2 / 挑战 1）', () => {
    const easy = new HangmanEngine({ pool: [makeWord('NUMBER', 'easy')], difficulty: 'easy' });
    expect(easy.maxHints).toBe(3);
    easy.useHint();
    easy.useHint();
    easy.useHint();
    expect(easy.useHint()).toEqual({ kind: 'none', reason: 'exhausted', hintsLeft: 0 });

    const normal = new HangmanEngine({
      pool: [makeWord('NUMBER', 'normal')],
      difficulty: 'normal',
    });
    expect(normal.maxHints).toBe(2);
    normal.useHint();
    normal.useHint();
    expect(normal.useHint()).toEqual({ kind: 'none', reason: 'exhausted', hintsLeft: 0 });

    const hard = new HangmanEngine({ pool: [makeWord('MOUNTAIN', 'hard')], difficulty: 'hard' });
    expect(hard.maxHints).toBe(1);
    expect(hard.useHint()).toMatchObject({ kind: 'revealed', letter: 'M', hintsLeft: 0 });
    expect(hard.canHint).toBe(false);
    expect(hard.useHint()).toEqual({ kind: 'none', reason: 'exhausted', hintsLeft: 0 });
  });

  it('提示点亮的字母再被猜测时按 repeat 处理，不扣机会', () => {
    const engine = new HangmanEngine({ pool: [makeWord('CAT')], rng: () => 0 });
    engine.useHint();
    expect(engine.letterState('C')).toBe('hint');
    const repeat = engine.guessLetter('C');
    expect(repeat).toMatchObject({ kind: 'repeat', letter: 'C', previous: 'hit', lives: 6 });
    expect(engine.lives).toBe(6);
    expect(engine.attempts).toBe(0);
    expect(engine.letterState('C')).toBe('hint');
  });

  it('跳过已猜中的字母，提示只点亮还没揭示的字母', () => {
    const engine = new HangmanEngine({ pool: [makeWord('CAT')], rng: () => 0 });
    engine.guessLetter('C');
    const hinted = engine.useHint();
    expect(hinted).toMatchObject({ kind: 'revealed', letter: 'A', positions: [1] });
    expect(engine.letters.map((cell) => cell.fromHint)).toEqual([false, true, false]);
    expect(engine.letters.map((cell) => cell.revealed)).toEqual([true, true, false]);
  });
});

describe('战绩统计 sanitizeStats / applyRoundResult', () => {
  it('非对象或损坏输入回落到全 0，且不修改冻结的 EMPTY_STATS', () => {
    const invalid: unknown[] = [null, undefined, 0, 42, 'stats', true, [], [1, 2, 3], () => 1];
    for (const raw of invalid) {
      expect(sanitizeStats(raw)).toEqual({ wins: 0, losses: 0, streak: 0, bestStreak: 0 });
    }
    expect(EMPTY_STATS).toEqual({ wins: 0, losses: 0, streak: 0, bestStreak: 0 });
    expect(Object.isFrozen(EMPTY_STATS)).toBe(true);
  });

  it('缺失或非法字段单独回落到 0，合法字段保留', () => {
    expect(sanitizeStats({ wins: 3 })).toEqual({ wins: 3, losses: 0, streak: 0, bestStreak: 0 });
    expect(
      sanitizeStats({
        wins: '5',
        losses: -2,
        streak: Number.NaN,
        bestStreak: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({ wins: 0, losses: 0, streak: 0, bestStreak: 0 });
    expect(sanitizeStats({ wins: 2.9, losses: 1.2, streak: 0.8, bestStreak: 1.9 })).toEqual({
      wins: 2,
      losses: 1,
      streak: 0,
      bestStreak: 1,
    });
    expect(sanitizeStats({ wins: 1e12, losses: 0, streak: 0, bestStreak: 0 }).wins).toBe(999_999);
  });

  it('修正不一致的连胜数据', () => {
    expect(sanitizeStats({ wins: 2, losses: 1, streak: 9, bestStreak: 1 })).toEqual({
      wins: 2,
      losses: 1,
      streak: 2,
      bestStreak: 2,
    });
    expect(sanitizeStats({ wins: 4, losses: 0, streak: 1, bestStreak: 99 })).toEqual({
      wins: 4,
      losses: 0,
      streak: 1,
      bestStreak: 4,
    });
    expect(sanitizeStats({ wins: 10, losses: 2, streak: 5, bestStreak: 0 })).toEqual({
      wins: 10,
      losses: 2,
      streak: 5,
      bestStreak: 5,
    });
    expect(sanitizeStats({ wins: 0, losses: 3, streak: 4, bestStreak: 7 })).toEqual({
      wins: 0,
      losses: 3,
      streak: 0,
      bestStreak: 0,
    });
    expect(sanitizeStats({ wins: 7, losses: 3, streak: 2, bestStreak: 5 })).toEqual({
      wins: 7,
      losses: 3,
      streak: 2,
      bestStreak: 5,
    });
  });

  it('胜利累加连胜并刷新最高连胜，失败清零当前连胜但保留最高纪录', () => {
    let stats: HangmanStats = EMPTY_STATS;
    stats = applyRoundResult(stats, true);
    expect(stats).toEqual({ wins: 1, losses: 0, streak: 1, bestStreak: 1 });
    stats = applyRoundResult(stats, true);
    expect(stats).toEqual({ wins: 2, losses: 0, streak: 2, bestStreak: 2 });
    stats = applyRoundResult(stats, true);
    expect(stats).toEqual({ wins: 3, losses: 0, streak: 3, bestStreak: 3 });
    stats = applyRoundResult(stats, false);
    expect(stats).toEqual({ wins: 3, losses: 1, streak: 0, bestStreak: 3 });
    stats = applyRoundResult(stats, true);
    expect(stats).toEqual({ wins: 4, losses: 1, streak: 1, bestStreak: 3 });
    stats = applyRoundResult(stats, false);
    expect(stats).toEqual({ wins: 4, losses: 2, streak: 0, bestStreak: 3 });
    expect(EMPTY_STATS).toEqual({ wins: 0, losses: 0, streak: 0, bestStreak: 0 });
  });

  it('applyRoundResult 不修改传入对象，并先清洗损坏的输入', () => {
    const input: HangmanStats = { wins: 5, losses: 1, streak: 3, bestStreak: 4 };
    const next = applyRoundResult(input, true);
    expect(next).toEqual({ wins: 6, losses: 1, streak: 4, bestStreak: 4 });
    expect(input).toEqual({ wins: 5, losses: 1, streak: 3, bestStreak: 4 });

    const corrupted = { wins: 1, losses: 0, streak: 999, bestStreak: -2 } as HangmanStats;
    expect(applyRoundResult(corrupted, false)).toEqual({
      wins: 1,
      losses: 1,
      streak: 0,
      bestStreak: 1,
    });
    expect(applyRoundResult(null as unknown as HangmanStats, true)).toEqual({
      wins: 1,
      losses: 0,
      streak: 1,
      bestStreak: 1,
    });
  });
});
