/**
 * Original English typing passages for Typing Speed.
 *
 * Every line is written for this game (no borrowed quotes), uses printable ASCII only so
 * it can be typed on a standard keyboard, and grows in length and punctuation with the
 * difficulty tier. The bank is pure data: no DOM, no platform imports.
 */

export const PASSAGE_DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
export type PassageDifficulty = (typeof PASSAGE_DIFFICULTIES)[number];

/** Minimum length of a generated passage, in characters, per difficulty. */
export const PASSAGE_MIN_CHARS: Readonly<Record<PassageDifficulty, number>> = {
  easy: 160,
  normal: 240,
  hard: 340,
};

export const PASSAGES: Readonly<Record<PassageDifficulty, readonly string[]>> = {
  easy: [
    'the sun warms the quiet street',
    'a small bird sings by the window',
    'we drink tea and watch the rain',
    'the cat naps on the wooden chair',
    'two boats drift across the lake',
    'she draws a map of the garden',
    'warm bread cools on the kitchen shelf',
    'the old bell rings at noon',
    'a blue kite climbs above the field',
    'the lamp glows in the dark hall',
    'he packs a book and a green apple',
    'the river turns past the stone bridge',
    'fresh wind moves the tall grass',
    'kids run home before the storm',
    'the train hums through the valley',
    'a paper plane lands on the desk',
    'the clock ticks in the silent room',
    'we plant seeds in the soft soil',
  ],
  normal: [
    'The morning market opens early, and the first carts arrive with fresh bread and ripe fruit.',
    'A narrow path winds through the pines, leading hikers to a quiet lake near the summit.',
    'She keeps a small notebook in her pocket and writes down every idea that passes by.',
    'The old clock in the hall keeps steady time, though its hands have faded with age.',
    'On rainy afternoons, the library fills with the soft sound of turning pages and distant thunder.',
    'We packed a simple lunch, filled two bottles with water, and set off before the sun grew hot.',
    'The bakery on the corner sells warm rolls, dark coffee, and a single kind of almond cake.',
    'A cold wind swept across the field, bending the tall grass and carrying the scent of rain.',
    "He learned to fix bicycles in his grandfather's workshop, one careful repair at a time.",
    'The train slowed as it entered the valley, and everyone turned to watch the river below.',
    'Our neighbor plants tomatoes along the fence and shares the extra baskets every August.',
    'The map showed three trails, two streams, and a small cabin hidden among the cedar trees.',
  ],
  hard: [
    'At exactly 6:45 in the morning, the harbor crew unties the ropes, checks the tide chart twice, and steers past the old stone pier.',
    'The workshop shelves hold 32 jars of paint, a rusted compass, and a map drawn by someone who never signed a name.',
    'After the storm passed, we counted 18 fallen branches, swept the wet steps, and found a small bird resting under the bench.',
    'The orchestra rehearsed for nearly three hours, repeating the second movement until the violins, cellos, and flutes moved as one.',
    'In the archive, row after row of boxes wait in the dark; each one holds letters, receipts, and photos nobody has opened for decades.',
    'Measure twice and cut once, the carpenter said, tapping the timber with a chalk line before making the first careful cut.',
    'The night train leaves platform 9 at 11:20, carrying mail sacks, sleepy passengers, and one carriage reserved for quiet reading.',
    'She mapped the trail herself: 14 kilometers uphill, three stream crossings, and a final ridge that opens onto the whole valley.',
    'Under the market awning, vendors call out prices, weigh bright peppers, and wrap each purchase in brown paper tied with string.',
    'The old radio crackled, then found the station: a slow piano piece, a weather report, and the distant hum of a city waking up.',
    'By 8:30 the bakery had sold 96 loaves, wiped the last crumbs from the counter, and turned the sign to closed for the day.',
    'We labeled every box with a number, stacked them against the north wall, and left a narrow path to the door in case of rain.',
  ],
};

function shuffledIndexes(length: number, rng: () => number): number[] {
  const order = Array.from({ length }, (_, index) => index);
  for (let index = order.length - 1; index > 0; index -= 1) {
    const raw = Math.floor(rng() * (index + 1));
    const swapIndex = Math.max(0, Math.min(index, raw));
    const current = order[index]!;
    order[index] = order[swapIndex]!;
    order[swapIndex] = current;
  }
  return order;
}

/**
 * Assembles a passage of at least the difficulty's minimum length by shuffling the bank
 * and appending whole sentences. The same `rng` sequence always yields the same passage,
 * which keeps tests and replays deterministic.
 */
export function buildPassage(
  difficulty: PassageDifficulty,
  rng: () => number = Math.random,
): string {
  const bank = PASSAGES[difficulty];
  const minimum = PASSAGE_MIN_CHARS[difficulty];
  if (bank.length === 0) throw new Error(`No passages for difficulty: ${difficulty}`);

  const parts: string[] = [];
  let length = 0;
  // A full shuffle covers the whole bank before another cycle starts; the guard only
  // matters for pathological banks smaller than the requested minimum.
  for (let cycle = 0; cycle < 8 && length < minimum; cycle += 1) {
    const order = shuffledIndexes(bank.length, rng);
    for (const index of order) {
      const text = bank[index]!;
      const previous = parts[parts.length - 1];
      if (previous === text) continue;
      parts.push(text);
      length += text.length + (parts.length > 1 ? 1 : 0);
      if (length >= minimum) break;
    }
  }
  return parts.join(' ');
}
