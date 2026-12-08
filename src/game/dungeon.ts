/**
 * MODULE: dungeon
 * Purpose: 試煉之塔 (Trial Tower) — an instanced arena run that scales to the hero's level: 4 waves of monsters from
 *          the field map that fits the hero, then that map's boss (with its 小招 / 大招), against a 5-minute clock.
 *          Clearing it opens a reward chest (gear from the best two unlocked rarities, 強化石, potions, XP); 3 chests
 *          per day, after that the tower can still be run for the kill XP.
 * Use case: Game.startDungeon() asks planDungeon() what to spawn; Game.dungeonTick() drives waves; the save keeps
 *           `shared.dungeon` (day / runs / best time). Pure data + pure functions — no engine imports.
 *
 * Why a level-matched instance (instead of a fixed-level dungeon per map): one entrance that is always worth doing
 * gives every class — including a freshly switched Lv.1 class — a short, gesture-friendly session goal (≈3 min) and a
 * catch-up source of gear, which the open maps alone don't (they drop mostly the lower of the three tiers).
 */
import { MONSTERS, monsterById, xpToNext, MAX_LEVEL } from './data';
import { MAPS, type MapDef } from '../world/maps';
import { maxRarityAt } from './gear';

export const DUNGEON_RUNS_PER_DAY = 3;
/** 史萊姆女王 (the first boss) is Lv.10 — below that the run would end on a boss the hero can't survive. */
export const DUNGEON_MIN_LEVEL = 10;
export const DUNGEON_TIME = 300;           // seconds
export const DUNGEON_WAVES = [5, 6, 7, 8]; // monsters per wave before the boss
/** Never push a monster more than this many levels above its data (keeps ×1.18/level stat growth sane). */
const MAX_BONUS = 4;

export interface DungeonState { day: string; runs: number; best: number | null; }
export const emptyDungeon = (): DungeonState => ({ day: '', runs: 0, best: null });
/** Local calendar day, so "3 per day" resets at the player's midnight. */
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** @return chests left today. Time: O(1) */
export const runsLeft = (s: DungeonState, day = today()) => (s.day === day ? Math.max(0, DUNGEON_RUNS_PER_DAY - s.runs) : DUNGEON_RUNS_PER_DAY);

export interface DungeonPlan {
  /** field map the waves are drawn from (for the banner: 「今天的試煉：黃金沙丘」) */
  source: MapDef;
  waves: { id: string; bonus: number }[][];
  boss: { id: string; bonus: number };
  /** reward chest */
  reward: { xp: number; stones: number; potions: number; gear: number; ilvl: number; minRarity: number };
}

const FIELD = Object.values(MAPS).filter(m => m.bands.length && m.bosses.length);
const poolOf = (m: MapDef) => [...new Set(m.bands.flatMap(b => b.pool))];
const avgLv = (m: MapDef) => { const p = poolOf(m); return p.reduce((a, id) => a + monsterById(id).level, 0) / p.length; };

/**
 * Build a run for a hero of level L.
 * @param L hero level @param rng random source (tests pass a seeded one)
 * @return the waves, the boss and the reward chest
 * Time: O(maps × pool)
 */
export function planDungeon(L: number, rng: () => number = Math.random): DungeonPlan {
  // the highest map whose average monster is not above the hero (fallback: the first map)
  const fit = FIELD.filter(m => avgLv(m) <= L + 1);
  const source = fit.length ? fit.reduce((a, b) => (avgLv(b) > avgLv(a) ? b : a)) : FIELD[0];
  const pool = poolOf(source);
  const bonusFor = (id: string) => Math.max(0, Math.min(MAX_BONUS, L - monsterById(id).level));
  const waves = DUNGEON_WAVES.map((n, w) => Array.from({ length: n }, () => {
    const id = pool[Math.floor(rng() * pool.length)];
    // the last wave is a little tougher: +1 on top of matching the hero
    return { id, bonus: Math.min(MAX_BONUS, bonusFor(id) + (w === DUNGEON_WAVES.length - 1 ? 1 : 0)) };
  }));
  const bossId = source.bosses[0].id;
  const ilvl = Math.max(1, Math.min(MAX_LEVEL, L));
  const top = maxRarityAt(ilvl);
  return {
    source, waves,
    boss: { id: bossId, bonus: bonusFor(bossId) },
    reward: {
      xp: Math.round(xpToNext(Math.min(L, MAX_LEVEL - 1)) * 0.5),
      stones: 20 + Math.round(L * 0.8), potions: 3,
      gear: 3, ilvl, minRarity: Math.max(0, top - 1),
    },
  };
}

/** Every monster a plan can spawn exists (guards data typos; used by the play-test). */
export const planValid = (p: DungeonPlan) => [...p.waves.flat(), p.boss].every(e => MONSTERS.some(m => m.id === e.id));

/** @return "m:ss" */
export const clock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
