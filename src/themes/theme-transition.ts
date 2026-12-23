/**
 * The 450ms fade between two palettes.
 *
 * It runs on the tokens themselves rather than as a `transition` on every
 * element: an inherited `color` would restart that transition at each level of
 * the tree and nested text would trail behind its own card. The palette
 * underneath switches at once, so anything reading a token before the fade is
 * started, the charts above all, gets the final colour.
 */
export const THEME_FADE_MS = 450;

export const THEME_COLOR_TOKENS = [
  '--bg',
  '--surface',
  '--surface-elevated',
  '--surface-hover',
  '--surface-selected',
  '--text',
  '--text-secondary',
  '--text-muted',
  '--border',
  '--border-strong',
  '--accent',
  '--accent-hover',
  '--accent-active',
  '--accent-soft',
  '--accent-fg',
  '--focus-ring',
  '--input-bg',
  '--dock-bg',
  '--dock-border',
  '--brand-word',
  '--brand-word-deep',
] as const;

let running: Animation | null = null;

/** The OS setting or the in-app one, with the app's explicit "normal" winning over the OS. */
export function motionReduced(): boolean {
  const root = document.documentElement;
  if (root.hasAttribute('data-reduce-motion')) return true;
  if (root.dataset.motionPreference === 'normal') return false;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function readTokens(): Record<string, string> {
  const styles = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    THEME_COLOR_TOKENS.map((token) => [token, styles.getPropertyValue(token).trim()]),
  );
}

/**
 * Applies a palette change and fades into it. `apply` runs synchronously. A
 * change arriving mid-fade starts from the colours on screen at that moment.
 */
export function fadeTheme(apply: () => void): void {
  const root = document.documentElement;
  if (typeof root.animate !== 'function' || motionReduced()) {
    running?.cancel();
    running = null;
    delete root.dataset.themeFading;
    apply();
    return;
  }
  const from = readTokens();
  running?.cancel();
  running = null;
  apply();
  const to = readTokens();
  // A token no stylesheet defines reads as '' and is not a valid keyframe value.
  const moving = THEME_COLOR_TOKENS.filter((token) => from[token] && to[token] && from[token] !== to[token]);
  if (moving.length === 0) return;
  const pick = (values: Record<string, string>) =>
    Object.fromEntries(moving.map((token) => [token, values[token]]));
  const fade = root.animate([pick(from), pick(to)], { duration: THEME_FADE_MS, easing: 'ease-in-out' });
  running = fade;
  root.dataset.themeFading = '';
  fade.onfinish = () => {
    if (running !== fade) return;
    running = null;
    delete root.dataset.themeFading;
  };
}
