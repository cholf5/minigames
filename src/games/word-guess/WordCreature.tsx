import type { RoundStatus } from './engine';

export type CreatureMood = 'happy' | 'calm' | 'worried' | 'scared' | 'cheer' | 'sad';

const MOOD_LABELS: Readonly<Record<CreatureMood, string>> = {
  happy: '心情很好',
  calm: '安静地看着单词',
  worried: '有点紧张',
  scared: '非常着急',
  cheer: '开心地欢呼',
  sad: '有点难过',
};

/** 剩余机会越少，词灵的表情越紧张；胜负决定欢呼或难过。 */
export function moodForRound(status: RoundStatus, lives: number, maxLives: number): CreatureMood {
  if (status === 'won') return 'cheer';
  if (status === 'lost') return 'sad';
  const ratio = maxLives > 0 ? lives / maxLives : 0;
  if (ratio >= 0.75) return 'happy';
  if (ratio >= 0.5) return 'calm';
  if (ratio >= 0.25) return 'worried';
  return 'scared';
}

/** 原创的抽象小生物「词灵」：圆滚滚的身体 + 叶片触角，随局面改变表情。 */
export function WordCreature({ mood }: { mood: CreatureMood }) {
  const fearful = mood === 'worried' || mood === 'scared';

  return (
    <svg
      className={`wg-creature mood-${mood}`}
      viewBox="0 0 124 112"
      role="img"
      aria-label={`词灵${MOOD_LABELS[mood]}`}
    >
      <defs>
        <linearGradient id="wg-fur" x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0" className="wg-fur-stop-1" />
          <stop offset="0.55" className="wg-fur-stop-2" />
          <stop offset="1" className="wg-fur-stop-3" />
        </linearGradient>
        <radialGradient id="wg-belly" cx="0.5" cy="0.4" r="0.7">
          <stop offset="0" className="wg-belly-stop-1" />
          <stop offset="1" className="wg-belly-stop-2" />
        </radialGradient>
      </defs>

      <ellipse className="wg-creature-shadow" cx="62" cy="105" rx="31" ry="5.5" />

      <g className="wg-creature-body">
        <path className="wg-creature-ear" d="M36 41 C25 32 22 17 33 14 C41 12 46 26 44 37 Z" />
        <path className="wg-creature-ear" d="M88 41 C99 32 102 17 91 14 C83 12 78 26 80 37 Z" />

        <path className="wg-creature-stem" d="M62 32 C61 25 61 18 63 11" />
        <path className="wg-creature-leaf" d="M63 13 C64 4 74 0 84 2 C82 12 74 17 63 13 Z" />

        <ellipse className="wg-creature-foot" cx="46" cy="95" rx="11" ry="5.5" />
        <ellipse className="wg-creature-foot" cx="78" cy="95" rx="11" ry="5.5" />

        <ellipse className="wg-creature-fill" cx="62" cy="62" rx="37" ry="34" />
        <ellipse className="wg-creature-belly" cx="62" cy="75" rx="21" ry="14" />
        <ellipse className="wg-creature-paw" cx="27" cy="75" rx="6.5" ry="8" />
        <ellipse className="wg-creature-paw" cx="97" cy="75" rx="6.5" ry="8" />

        {mood !== 'sad' && (
          <>
            <ellipse className="wg-creature-blush" cx="35" cy="68" rx="6" ry="3.4" />
            <ellipse className="wg-creature-blush" cx="89" cy="68" rx="6" ry="3.4" />
          </>
        )}

        {mood === 'cheer' ? (
          <>
            <path className="wg-creature-eye-line" d="M42 58 Q48 50 54 58" />
            <path className="wg-creature-eye-line" d="M70 58 Q76 50 82 58" />
            <path className="wg-creature-mouth-open" d="M52 67 Q62 84 72 67 Z" />
            <ellipse className="wg-creature-tongue" cx="62" cy="76" rx="5" ry="3" />
          </>
        ) : (
          <>
            <g className="wg-creature-eyes">
              <ellipse
                className="wg-creature-eye"
                cx="48"
                cy="57"
                rx={mood === 'scared' ? 6 : 5}
                ry={mood === 'scared' ? 7 : 5.6}
              />
              <ellipse
                className="wg-creature-eye"
                cx="76"
                cy="57"
                rx={mood === 'scared' ? 6 : 5}
                ry={mood === 'scared' ? 7 : 5.6}
              />
              <circle className="wg-creature-glint" cx="46.2" cy="54.8" r="1.7" />
              <circle className="wg-creature-glint" cx="74.2" cy="54.8" r="1.7" />
            </g>

            {fearful && (
              <>
                <path className="wg-creature-brow" d="M42 47 L54 49" />
                <path className="wg-creature-brow" d="M70 49 L82 47" />
              </>
            )}
            {mood === 'sad' && (
              <>
                <path className="wg-creature-brow" d="M42 49 L54 47" />
                <path className="wg-creature-brow" d="M70 47 L82 49" />
              </>
            )}

            {mood === 'happy' && <path className="wg-creature-mouth" d="M53 70 Q62 78 71 70" />}
            {mood === 'calm' && <path className="wg-creature-mouth" d="M56 72 Q62 75 68 72" />}
            {mood === 'worried' && (
              <path className="wg-creature-mouth" d="M53 73 Q57 69 61 73 Q65 77 69 73" />
            )}
            {mood === 'scared' && (
              <ellipse className="wg-creature-mouth-fill" cx="62" cy="73" rx="5" ry="6.5" />
            )}
            {mood === 'sad' && <path className="wg-creature-mouth" d="M53 76 Q62 67 71 76" />}
          </>
        )}

        {fearful && (
          <path
            className="wg-creature-sweat"
            d="M92 37 C96 42 98 45 95 48 C92 51 88 48 88 45 C88 42 90 40 92 37 Z"
          />
        )}
        {mood === 'sad' && (
          <path
            className="wg-creature-tear"
            d="M80 63 C83 67 84 70 81 72 C78 74 75 71 75 68 C75 66 77 65 80 63 Z"
          />
        )}

        {mood === 'cheer' && (
          <g className="wg-creature-sparkles">
            <path
              className="wg-creature-sparkle"
              d="M19 30 L21.4 36.6 L28 39 L21.4 41.4 L19 48 L16.6 41.4 L10 39 L16.6 36.6 Z"
            />
            <path
              className="wg-creature-sparkle wg-creature-sparkle-b"
              d="M104 26 L106 31.4 L111.4 33.4 L106 35.4 L104 41 L102 35.4 L96.6 33.4 L102 31.4 Z"
            />
          </g>
        )}
      </g>
    </svg>
  );
}
