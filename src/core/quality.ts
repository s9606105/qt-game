/**
 * MODULE: quality
 * Purpose: Single quality switch. Default = maximum (per design brief); `?q=low` for weak GPUs / headless CI play-tests.
 */
const q = new URLSearchParams(location.search).get('q');
export const LOW = q === 'low';
export const QUALITY = {
  pixelRatio: LOW ? 0.6 : Math.min(window.devicePixelRatio, 2),
  shadows: !LOW, shadowMap: 4096,
  grass: LOW ? 12000 : 110000,
  post: !LOW,
};
