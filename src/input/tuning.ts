/**
 * MODULE: tuning
 * Purpose: Player-adjustable gesture thresholds (per-sign confidence + hold time, finger/face/palm sensitivity),
 *          persisted in localStorage so every camera/hand/lighting setup can be tuned once and kept.
 * Use case: Controls + fingers read the live `TUNING` object every frame; the gesture debug panel mutates it.
 *
 * Why a mutable singleton: thresholds are read on the hot path (~30 vision frames/s × 2 hands); a plain object
 * lookup is free, and the panel can change values without re-wiring Controls/Vision.
 */
export const SIGNS = ['OPEN', 'FIST', 'ONE', 'TWO', 'THREE', 'SIX', 'EIGHT', 'THUMB_UP'] as const;
export type TunedSign = typeof SIGNS[number];

export interface SignTuning { minScore: number; holdMs: number; }
export interface Tuning {
  v: 2;
  sign: Record<TunedSign, SignTuning>;
  /** Index..pinky: straight below extAng°, folded above foldAng°. */
  extAng: number; foldAng: number;
  /** Thumb tip distance from index knuckle (× palm length) to count as extended; EIGHT needs eightAway. */
  thumbAway: number; eightAway: number;
  /** How far above the calibrated neutral face a blendshape must rise to trigger. */
  jawDelta: number; browDelta: number; smileDelta: number;
  /** Head-turn dead-zone (yaw units). */
  yawDead: number;
  /** Palm joystick dead-zone / full-speed radius (fraction of frame). */
  palmDead: number; palmFull: number;
  /** Score above which the fast hold path kicks in. */
  hiConf: number;
}

const S = (minScore: number, holdMs: number): SignTuning => ({ minScore, holdMs });
export const DEFAULT_TUNING: Tuning = {
  v: 2,
  sign: {
    OPEN: S(0.62, 120), FIST: S(0.62, 150), ONE: S(0.62, 230), TWO: S(0.62, 230),
    THREE: S(0.62, 260), SIX: S(0.62, 260), EIGHT: S(0.62, 300), THUMB_UP: S(0.62, 380),
  },
  extAng: 45, foldAng: 70, thumbAway: 0.62, eightAway: 0.75,
  jawDelta: 0.35, browDelta: 0.24, smileDelta: 0.35, yawDead: 0.16,
  palmDead: 0.08, palmFull: 0.24, hiConf: 0.85,
};

/** Slider metadata — single source for the panel UI and for clamping loaded values. */
export const RANGES: Record<string, [min: number, max: number, step: number]> = {
  minScore: [0.5, 0.95, 0.01], holdMs: [60, 700, 10],
  extAng: [30, 60, 1], foldAng: [55, 95, 1], thumbAway: [0.45, 0.85, 0.01], eightAway: [0.6, 1.05, 0.01],
  jawDelta: [0.12, 0.6, 0.01], browDelta: [0.12, 0.6, 0.01], smileDelta: [0.12, 0.6, 0.01], yawDead: [0.06, 0.32, 0.01],
  palmDead: [0.03, 0.16, 0.005], palmFull: [0.14, 0.4, 0.005], hiConf: [0.7, 0.98, 0.01],
};

const KEY = 'qt-gesture-tuning';
const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
const clamp = (k: string, x: unknown, d: number) => {
  const r = RANGES[k];
  return typeof x === 'number' && Number.isFinite(x) && r ? Math.min(r[1], Math.max(r[0], x)) : d;
};

/**
 * Merge stored values over defaults, clamping every field. Unknown/corrupt data → defaults (never throws).
 * @param raw parsed JSON or anything
 * @return a complete, valid Tuning
 * Time: O(fields)
 */
export function sanitize(raw: unknown): Tuning {
  const t = clone(DEFAULT_TUNING);
  if (!raw || typeof raw !== 'object') return t;
  const r = raw as Partial<Tuning>;
  for (const k of Object.keys(t) as (keyof Tuning)[]) {
    if (k === 'v' || k === 'sign') continue;
    // v1 saves hold the old 😲 default (0.38) that real-camera testing found too hard to reach; v2 changed what
    // browUp measures, so an old value no longer means the same thing → take the new default.
    if (k === 'browDelta' && (r.v ?? 1) < 2) continue;
    (t as any)[k] = clamp(k, (r as any)[k], t[k] as number);
  }
  if (t.foldAng < t.extAng + 10) t.foldAng = t.extAng + 10;       // keep a hysteresis band between the two
  if (t.palmFull < t.palmDead + 0.06) t.palmFull = t.palmDead + 0.06;
  for (const s of SIGNS) {
    const v = (r.sign as any)?.[s];
    t.sign[s].minScore = clamp('minScore', v?.minScore, t.sign[s].minScore);
    t.sign[s].holdMs = clamp('holdMs', v?.holdMs, t.sign[s].holdMs);
  }
  return t;
}

function read(): Tuning {
  try { return sanitize(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { return clone(DEFAULT_TUNING); }
}

/** Live thresholds. Mutate fields in place (never reassign) so every importer sees the change. */
export const TUNING: Tuning = read();

export function saveTuning() {
  Object.assign(TUNING, sanitize(TUNING));
  try { localStorage.setItem(KEY, JSON.stringify(TUNING)); } catch { /* private mode / quota: keep in-memory */ }
}
export function resetTuning() {
  Object.assign(TUNING, clone(DEFAULT_TUNING));
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
/** Fast-path hold keeps the default fast/normal ratio for each sign. */
const FAST_RATIO: Record<TunedSign, number> = { OPEN: 0.75, FIST: 0.67, ONE: 0.43, TWO: 0.43, THREE: 0.46, SIX: 0.46, EIGHT: 0.6, THUMB_UP: 0.58 };
export const holdMs = (s: string, fast: boolean) => {
  const t = TUNING.sign[s as TunedSign];
  if (!t) return 300;
  return fast ? Math.round(t.holdMs * FAST_RATIO[s as TunedSign]) : t.holdMs;
};
export const minScore = (s: string) => TUNING.sign[s as TunedSign]?.minScore ?? 0.62;
