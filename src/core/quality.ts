/**
 * MODULE: quality
 * Purpose: Graphics quality presets + the FPS-driven auto controller.
 *          Default = maximum (per design brief). In 自動 mode the game only steps down when it actually stutters,
 *          and cautiously steps back up when there is headroom again. `?q=low` pins the lowest preset (CI play-tests).
 * Use case: Renderer/World build at the boot preset (QUALITY); Game feeds `AutoQuality.sample()` each frame and
 *           applies whatever level it returns via Renderer.applyQuality / World.applyQuality.
 */
const q = new URLSearchParams(location.search).get('q');
export const LOW = q === 'low';
const DPR = Math.min(window.devicePixelRatio || 1, 2);

export interface QualityPreset {
  name: string;
  pixelRatio: number;
  shadows: boolean; shadowMap: number;
  bloom: boolean; smaa: boolean;
  /** Fraction of the grass instances drawn (grass buffer is always built at full size, so this is free to change). */
  grass: number;
}
/** 0 = best. Each step trades the thing with the worst cost/visual ratio first: resolution → AA → grass → shadows. */
export const PRESETS: QualityPreset[] = [
  { name: '極致', pixelRatio: DPR, shadows: true, shadowMap: 4096, bloom: true, smaa: true, grass: 1 },
  { name: '高', pixelRatio: Math.min(DPR, 1.5), shadows: true, shadowMap: 2048, bloom: true, smaa: true, grass: 0.75 },
  { name: '中', pixelRatio: Math.min(DPR, 1), shadows: true, shadowMap: 2048, bloom: true, smaa: false, grass: 0.45 },
  { name: '低', pixelRatio: Math.min(DPR, 1) * 0.75, shadows: false, shadowMap: 1024, bloom: false, smaa: false, grass: 0.2 },
];
export const LOWEST = PRESETS.length - 1;
if (LOW) Object.assign(PRESETS[LOWEST], { pixelRatio: 0.6, grass: 1 });

/** Boot-time values (grass buffer size is fixed for the session; the active fraction is applied later). */
export const QUALITY = {
  pixelRatio: LOW ? 0.6 : PRESETS[0].pixelRatio,
  shadows: !LOW, shadowMap: LOW ? 1024 : 4096,
  grass: LOW ? 12000 : 110000,
  post: !LOW,
};

export type QualityMode = 'auto' | number;
const KEY = 'qt-quality';
export function loadQualityMode(): QualityMode {
  if (LOW) return LOWEST;
  try {
    const s = localStorage.getItem(KEY);
    if (s === null || s === 'auto') return 'auto';
    const n = Number(s);
    return Number.isInteger(n) && n >= 0 && n <= LOWEST ? n : 'auto';
  } catch { return 'auto'; }
}
export function saveQualityMode(m: QualityMode) { try { localStorage.setItem(KEY, String(m)); } catch { /* ignore */ } }

/**
 * FPS watchdog. Feed one frame time per rendered frame while gameplay is running.
 *
 * Why these rules:
 * - 2 s windows, decisions need 2 bad windows in a row → a single hitch (map load, GC, shader compile) never drops quality.
 * - "Bad" = average FPS under the target OR >8 % of frames over 50 ms (visible stutter even when the average is fine).
 * - Target adapts to the display: a 30 Hz/50 Hz screen that never exceeds its refresh rate is not "stuttering"
 *   (but never below 26 FPS, so a weak GPU that never got fast in the first place still steps down).
 * - Upgrades need 10 s of clear headroom; if an upgrade is followed by a downgrade within 20 s, that level becomes
 *   the ceiling for the session (prevents flip-flopping every few seconds, which looks worse than either level).
 * - 3 s settle after any change (pipelines recompile when shadows toggle).
 */
export class AutoQuality {
  level = 0;
  /** Best level auto may climb back to this session. */
  ceiling = 0;
  mode: QualityMode;
  fps = 0;               // last window's average, for the settings panel
  private winT = 0; private winN = 0; private slow = 0;
  private bad = 0; private good = 0;
  private settleUntil = 0; private lastUpAt = -1e9; private peak = 0;
  onChange: ((level: number, why: string) => void) | null = null;
  /** Recent changes (newest last, max 6) for the settings panel. */
  history: { at: number; from: number; to: number; why: string }[] = [];

  constructor() {
    this.mode = loadQualityMode();
    this.level = this.mode === 'auto' ? 0 : this.mode;
  }

  setMode(m: QualityMode, now = performance.now()) {
    this.mode = m; saveQualityMode(m);
    this.ceiling = 0; this.bad = this.good = 0;
    this.set(m === 'auto' ? 0 : m, now, m === 'auto' ? '自動（從最高開始）' : '手動設定');
  }

  private set(level: number, now: number, why: string) {
    if (level === this.level) return;
    this.history.push({ at: now, from: this.level, to: level, why });
    if (this.history.length > 6) this.history.shift();
    this.level = level;
    this.settleUntil = now + 3000;
    this.winT = this.winN = this.slow = 0;
    this.onChange?.(level, why);
  }

  /**
   * @param dtMs frame time in ms
   * @param now performance.now()
   * Time: O(1) / Space: O(1)
   */
  sample(dtMs: number, now: number) {
    // >1.5 s = tab switch / breakpoint / OS sleep, not a stutter. (Not lower: a GPU doing 2 FPS must still be detected.)
    if (dtMs > 1500) { this.winT = this.winN = this.slow = 0; return; }
    this.winT += dtMs; this.winN++;
    if (dtMs > 50) this.slow++;
    if (this.winT < 2000) return;
    const fps = (this.winN * 1000) / this.winT, slowFrac = this.slow / this.winN;
    this.fps = Math.round(fps);
    this.winT = this.winN = this.slow = 0;
    this.peak = Math.max(this.peak * 0.995, fps);
    if (this.mode !== 'auto' || now < this.settleUntil) return;
    const target = Math.min(45, Math.max(26, this.peak * 0.72));   // floor 26: a GPU stuck at 20 FPS must still step down
    const isBad = fps < target || slowFrac > 0.08;
    const isGood = fps >= Math.min(57, this.peak * 0.93) && slowFrac < 0.02;
    this.bad = isBad ? this.bad + 1 : 0;
    this.good = isGood ? this.good + 1 : 0;
    if (this.bad >= 2 && this.level < LOWEST) {
      if (now - this.lastUpAt < 20000) this.ceiling = this.level + 1;
      this.bad = 0;
      this.set(this.level + 1, now, `畫面卡頓（${Math.round(fps)} FPS），自動降低畫質`);
    } else if (this.good >= 5 && this.level > this.ceiling) {
      this.good = 0; this.lastUpAt = now;
      this.set(this.level - 1, now, '效能有餘裕，自動提高畫質');
    }
  }
}
