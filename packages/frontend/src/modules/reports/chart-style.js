// Shared look of the reports charts: one blue for a single series, a one-hue blue ramp for
// magnitude (heatmap), recessive grid and axes. The app has no dark theme, so only light values.

/** The single-series colour (lines, bars). */
export const SERIES = '#257de0';

/** Sequential ramp, light (low) → dark (high), for the heatmap. */
export const RAMP = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];

export const GRID = '#eceef1';
export const AXIS = '#dfdfdf';
export const TICK = { fill: '#6b7280', fontSize: 12 };

/**
 * The ramp step for a rate (0–100), and a text colour that stays readable on it.
 * @param {number} rate
 */
export function rampFor(rate) {
  const index = Math.min(RAMP.length - 1, Math.floor((rate / 100) * RAMP.length));
  return { background: RAMP[index], color: index >= 3 ? '#fff' : '#112d4e' };
}
