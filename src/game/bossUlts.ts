/**
 * MODULE: bossUlts
 * Purpose: Data for every boss's signature 小招 (small ultimate) and 大招 (big ultimate) — warning time, damage as a
 *          share of the hero's max HP, the hint shown in the warning banner, and the ground zones that will be hit.
 * Use case: Monster schedules them (small on a timer, big at HP thresholds + timer); Game.bossUlt() draws the zones,
 *           shows the warning and resolves the hit. Adding a boss move = adding data here.
 *
 * Design rules (fairness for webcam players, who play seated with 0.1–0.4 s gesture confirmation lag):
 * - Every ult tells you HOW to survive in its banner ("跑進綠圈", "靠近 Boss" …) — no hidden mechanics.
 * - Warning ≥ 1.6 s for 小招 and ≥ 2.6 s for 大招 (vs 0.75–1.4 s for ordinary attacks). Budget: ~0.3 s to notice,
 *   ≤ 0.4 s gesture confirmation, the rest is walking ~7 m/s → a 小招 can always be walked out of from its centre.
 * - Damage is a share of the hero's max HP so it stays lethal at every level, but it fades once the hero out-levels
 *   the boss (ultScale), so old bosses don't one-shot a Lv.50 hero.
 * - The 0.5 s roll i-frames still dodge any hit, so a well-timed 😲 always works as a last resort.
 */

/** Where a zone is anchored when the ult starts (positions are frozen at cast time, never track the player). */
export type Anchor = 'boss' | 'player';

export type Zone =
  /** filled disc */
  | { t: 'circle'; at: Anchor; r: number; delay?: number }
  /** ring between r0 and r1 — the inside is safe */
  | { t: 'donut'; at: Anchor; r0: number; r1: number; delay?: number }
  /** rectangle(s) from the boss, first one aimed at the player, `n` spokes evenly spread (n=2 → line both ways) */
  | { t: 'lines'; len: number; w: number; n: number; delay?: number }
  /** parallel strips across the arena, perpendicular to boss→player; strip `gap` (random if -1) is safe */
  | { t: 'lanes'; len: number; w: number; n: number; gap: number; delay?: number }
  /** whole arena around the boss except `safe` green circles (placed randomly in the arena ring) */
  | { t: 'arena'; r: number; safe: number; safeR: number; delay?: number }
  /** n discs on/around the player, landing one after another */
  | { t: 'rain'; n: number; r: number; spread: number; step: number; delay?: number };

export interface UltDef {
  name: string; icon: string;
  /** banner hint: how to survive */
  hint: string;
  /** seconds from cast to the (first) hit */
  warn: number;
  /** share of the hero's max HP at an even level match */
  pct: number;
  zones: Zone[];
  /** shove on hit (m) */
  knock?: number;
  color?: string;
}

export interface BossUlts { small: UltDef; big: UltDef; }

export const SMALL_PCT = 0.6, BIG_PCT = 0.9;

export const BOSS_ULTS: Record<string, BossUlts> = {
  boss_slime: {
    small: { name: '果凍重壓', icon: '🍮', hint: '女王要跳到你身上了，離開紅圈！', warn: 1.7, pct: SMALL_PCT, zones: [{ t: 'circle', at: 'player', r: 5 }] },
    big: { name: '史萊姆大洪水', icon: '🌊', hint: '整片花園都會淹沒，快躲進綠色的安全圈！', warn: 2.8, pct: BIG_PCT, zones: [{ t: 'arena', r: 20, safe: 3, safeR: 3.6 }] },
  },
  boss_skel: {
    small: { name: '斷罪十字', icon: '✝️', hint: '十字斬！往斜角方向閃開', warn: 1.7, pct: SMALL_PCT, zones: [{ t: 'lines', len: 24, w: 4.5, n: 4 }] },
    big: { name: '亡者領域', icon: '💀', hint: '外圈會被亡靈吞沒，衝到騎士王身邊！', warn: 2.8, pct: BIG_PCT, zones: [{ t: 'donut', at: 'boss', r0: 4.5, r1: 22 }] },
  },
  boss_mush: {
    small: { name: '毒孢三連爆', icon: '🍄', hint: '毒孢會連續落在你腳下，一直移動！', warn: 1.6, pct: SMALL_PCT, zones: [{ t: 'rain', n: 3, r: 4, spread: 4, step: 0.55 }] },
    big: { name: '劇毒蘑菇雲', icon: '☁️', hint: '毒雲覆蓋全場，躲進綠色的蘑菇傘下！', warn: 2.9, pct: BIG_PCT, zones: [{ t: 'arena', r: 22, safe: 2, safeR: 3.4 }] },
  },
  boss_golem: {
    small: { name: '冰柱突刺', icon: '🧊', hint: '冰柱朝你直線刺來，往旁邊閃！', warn: 1.6, pct: SMALL_PCT, zones: [{ t: 'lines', len: 26, w: 5, n: 1 }] },
    big: { name: '絕對零度', icon: '❄️', hint: '魔像身邊會全部結凍，往外跑出紅圈！', warn: 2.8, pct: BIG_PCT, zones: [{ t: 'circle', at: 'boss', r: 14 }] },
  },
  boss_witch: {
    small: { name: '流星直落', icon: '☄️', hint: '流星砸向你，連續閃開兩次！', warn: 1.6, pct: SMALL_PCT, zones: [{ t: 'rain', n: 2, r: 5.5, spread: 5, step: 0.8 }] },
    big: { name: '星辰崩落', icon: '🌠', hint: '星空塌下來了，只有綠圈是安全的！', warn: 2.9, pct: BIG_PCT, zones: [{ t: 'arena', r: 22, safe: 2, safeR: 3.2 }] },
  },
  boss_crab: {
    small: { name: '巨鉗橫掃', icon: '🦀', hint: '前方大範圍橫掃，繞到蟹王側面！', warn: 1.6, pct: SMALL_PCT, zones: [{ t: 'lines', len: 15, w: 10, n: 1 }], knock: 5 },
    big: { name: '珊瑚海嘯', icon: '🌊', hint: '海嘯一排排打過來，站到沒有紅色的那一條！', warn: 2.8, pct: BIG_PCT, zones: [{ t: 'lanes', len: 44, w: 5.5, n: 7, gap: -1 }] },
  },
  boss_fox: {
    small: { name: '狐火九連', icon: '🔥', hint: '狐火一顆顆追著你落下，跑起來！', warn: 1.6, pct: SMALL_PCT, zones: [{ t: 'rain', n: 5, r: 3, spread: 3, step: 0.35 }] },
    big: { name: '九尾焰獄', icon: '🦊', hint: '先跑出內圈，第二波會燒外圈，再衝回狐狸身邊！', warn: 2.7, pct: BIG_PCT, zones: [{ t: 'circle', at: 'boss', r: 9 }, { t: 'donut', at: 'boss', r0: 9, r1: 22, delay: 2.0 }] },
  },
  boss_sky: {
    small: { name: '天翔斬', icon: '⚔️', hint: '團長要衝過來了，往側面閃！', warn: 1.6, pct: SMALL_PCT, zones: [{ t: 'lines', len: 28, w: 5, n: 1 }], knock: 6 },
    big: { name: '聖劍審判', icon: '🗡️', hint: '八道聖劍斬向四方，站在兩道劍光中間的空隙！', warn: 2.8, pct: BIG_PCT, zones: [{ t: 'lines', len: 26, w: 4.5, n: 8 }] },
  },
  boss_moon: {
    small: { name: '月影鐮刀', icon: '🌙', hint: '鐮刀會掃過你周圍一圈，站在正中央或跑遠！', warn: 1.7, pct: SMALL_PCT, zones: [{ t: 'donut', at: 'player', r0: 2.4, r1: 8 }] },
    big: { name: '皆既月蝕', icon: '🌑', hint: '月蝕吞噬一切，只有一個綠圈能活下來！', warn: 3.0, pct: BIG_PCT, zones: [{ t: 'arena', r: 24, safe: 1, safeR: 3.8 }] },
  },
};

/**
 * Damage multiplier by level gap. Even fight (hero ≤ boss + 3) → full; every level above that −12 %, floor 20 %.
 * @param heroLv hero level @param bossLv boss level
 * @return 0.2..1
 * Time: O(1)
 */
export function ultScale(heroLv: number, bossLv: number) {
  const gap = heroLv - bossLv;
  return gap <= 3 ? 1 : Math.max(0.2, 1 - (gap - 3) * 0.12);
}

/** Latest hit time of an ult (for holding the boss in its cast pose). */
export function ultDuration(u: UltDef) {
  let end = u.warn;
  for (const z of u.zones) {
    const d = z.delay ?? 0;
    end = Math.max(end, u.warn + d + (z.t === 'rain' ? (z.n - 1) * z.step : 0));
  }
  return end;
}
