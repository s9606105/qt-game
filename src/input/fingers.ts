/**
 * MODULE: fingers
 * Purpose: Classify Taiwanese number hand-signs from 21 MediaPipe hand landmarks by per-finger extension state.
 * Use case: Replaces the 7 canned MediaPipe gestures so the game can use 1/2/3/5/6/8 + fist with explicit,
 *           auditable confusion rules (see README §2.4).
 *
 * Why per-finger states: a sign is a 5-bit pattern (thumb, index, middle, ring, pinky). Patterns that differ only
 * in the thumb are unsafe because the thumb is the most often occluded/misread digit — those pairs are merged
 * (4 ≡ 5) or require a *strong* thumb signal (8 vs 1).
 */
import type { NormalizedLandmark } from '@mediapipe/tasks-vision';
import { TUNING } from './tuning';

export type FingerState = 1 | 0 | -1;   // extended / folded / unclear
export type Sign = 'OPEN' | 'FIST' | 'ONE' | 'TWO' | 'THREE' | 'SIX' | 'EIGHT' | 'THUMB_UP' | 'NONE';

type V = { x: number; y: number; z: number };
const sub = (a: V, b: V) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (a: V) => Math.hypot(a.x, a.y, a.z);
const dist = (a: V, b: V) => len(sub(a, b));
/** Angle (deg) between bone a→b and b→c: 0 = perfectly straight. Time: O(1) */
function bend(a: V, b: V, c: V) {
  const u = sub(b, a), v = sub(c, b);
  const d = (u.x * v.x + u.y * v.y + u.z * v.z) / (len(u) * len(v) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}

export interface HandRead { states: FingerState[]; margin: number; sign: Sign; }

/**
 * @param lm 21 normalised landmarks (x,y in [0,1], z relative depth)
 * @return finger states [T,I,M,R,P], a margin in [0,1] (how far from decision thresholds), and the sign
 * Time: O(1) / Space: O(1)
 */
export function readHand(lm: NormalizedLandmark[]): HandRead {
  const P = lm as unknown as V[];
  const palm = dist(P[0], P[9]) || 1e-3;
  const states: FingerState[] = [];
  const margins: number[] = [];
  const { extAng: EXT, foldAng: FOLD, thumbAway: TA, eightAway: EA } = TUNING;
  const TF = TA - 0.2;   // thumb "folded" keeps the default 0.2 hysteresis gap below "extended"
  // Index..pinky: MCP, PIP, DIP, TIP = [5,6,7,8], [9..12], [13..16], [17..20]
  for (const base of [5, 9, 13, 17]) {
    const ang = bend(P[base], P[base + 1], P[base + 3]);          // MCP→PIP vs PIP→TIP
    const reach = dist(P[0], P[base + 3]) / (dist(P[0], P[base + 1]) || 1e-3);
    let s: FingerState = -1;
    if (ang < EXT && reach > 1.12) s = 1;
    else if (ang > FOLD || reach < 1.0) s = 0;
    states.push(s);
    margins.push(s === 1 ? Math.min(1, (EXT - ang) / 25) : s === 0 ? Math.min(1, Math.max((ang - FOLD) / 40, (1.0 - reach) / 0.25)) : 0);
  }
  // Thumb: extended = tip clearly away from the index knuckle AND the thumb chain fairly straight.
  const tAway = dist(P[4], P[5]) / palm;
  const tBend = bend(P[2], P[3], P[4]);
  let t: FingerState = -1;
  if (tAway > TA && tBend < 40) t = 1;
  else if (tAway < TF) t = 0;
  states.unshift(t);
  margins.unshift(t === 1 ? Math.min(1, (tAway - TA) / 0.3) : t === 0 ? Math.min(1, (TF - tAway) / 0.2) : 0);

  const [T, I, M, R, Pk] = states;
  let sign: Sign = 'NONE';
  const is = (want: (FingerState | 'x')[]) => want.every((w, k) => w === 'x' || states[k] === w);
  if (is(['x', 1, 1, 1, 1])) sign = 'OPEN';                                   // 4 and 5 merged on purpose
  else if (is(['x', 0, 0, 0, 0])) {
    // thumb clearly up & above the knuckles = 👍, otherwise a fist
    const up = T === 1 && P[4].y < P[5].y - palm * 0.35;
    sign = up ? 'THUMB_UP' : 'FIST';
  }
  else if (is([1, 1, 0, 0, 0]) && tAway > EA) sign = 'EIGHT';               // 8 needs a *strong* thumb
  else if (is(['x', 1, 0, 0, 0]) && T !== 1) sign = 'ONE';
  else if (is(['x', 1, 1, 0, 0])) sign = 'TWO';
  else if (is(['x', 1, 1, 1, 0]) || is(['x', 0, 1, 1, 1])) sign = 'THREE';    // both Taiwanese ways of 3
  else if (is([1, 0, 0, 0, 1])) sign = 'SIX';
  void I; void M; void R; void Pk;
  // margin only over fingers the sign actually depends on
  const margin = sign === 'NONE' ? 0 : Math.min(...margins.slice(1)) * 0.7 + (T === -1 ? 0 : margins[0]) * 0.3;
  return { states, margin, sign };
}
