/**
 * The scene behind the authentication pages: a meadow where the candlesticks
 * grow like plants. Daytime in the light appearance, night in the dark one;
 * both come from the same markup, painted by the tokens in auth.css.
 *
 * Hand-written SVG with literal geometry: it draws no data, and server and
 * client must render identical markup. `aria-hidden`: it carries no
 * information a screen reader user would be missing.
 */

/** [x, wick top, body top, foot] in the 1440 × 360 meadow; each foot is behind the front hill. */
const CANDLES: readonly (readonly [number, number, number, number])[] = [
  [70, 150, 176, 270], [128, 116, 140, 270], [186, 134, 156, 270], [244, 76, 102, 270],
  [1180, 112, 138, 270], [1240, 128, 150, 270], [1300, 64, 90, 270], [1360, 28, 54, 270],
];

const STARS: readonly (readonly [number, number, number])[] = [
  [6, 12, 3], [14, 30, 2], [23, 8, 2], [31, 22, 3], [43, 6, 2], [57, 14, 2], [66, 28, 3], [72, 7, 2], [90, 34, 2], [95, 12, 3],
];

const CLOUD = 'M30 78 a26 26 0 0 1 4 -51 a38 38 0 0 1 70 -6 a30 30 0 0 1 48 20 a19 19 0 0 1 -4 37Z';

export function AuthBackdrop() {
  return (
    <div aria-hidden="true" className="auth-scene">
      {STARS.map(([x, y, size]) => (
        <span key={x} className="auth-scene__star" style={{ left: `${x}%`, top: `${y}%`, width: size, height: size }} />
      ))}
      <span className="auth-scene__orb" />
      {['a', 'b', 'c'].map((name) => (
        <svg key={name} viewBox="0 0 180 80" className={`auth-scene__cloud auth-scene__cloud--${name}`} data-auth-decor-drift>
          <path d={CLOUD} fill="currentColor" />
        </svg>
      ))}
      <svg viewBox="0 0 1440 360" preserveAspectRatio="xMidYMax slice" className="auth-scene__meadow">
        <path d="M0 190 Q260 90 560 190 T1080 170 T1440 130 V360 H0Z" fill="var(--auth-hill-back)" />
        {CANDLES.map(([x, wick, top, foot], index) => (
          <g key={x} data-auth-grow style={{ animationDelay: `${index * 70}ms` }}>
            <path d={`M${x} ${wick} V${foot}`} stroke="var(--auth-candle-edge)" strokeWidth="5" strokeLinecap="round" />
            <rect x={x - 17} y={top} width="34" height={foot - top - 24} rx="11" fill="var(--auth-candle)" stroke="var(--auth-candle-edge)" strokeWidth="4" />
            <rect x={x - 9} y={top + 10} width="6" height={(foot - top) * 0.35} rx="3" fill="#FFF" opacity="0.55" />
          </g>
        ))}
        <path d="M0 250 Q220 200 480 252 T960 250 T1440 236 V360 H0Z" fill="var(--auth-hill-front)" />
      </svg>
    </div>
  );
}
