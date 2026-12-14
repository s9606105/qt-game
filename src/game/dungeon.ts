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
import { MAPS, type MapDef, type RiftId } from '../world/maps';
export type { RiftId };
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
  /** set for a 秘境 run (fixed level, harder boss); absent for the level-matched tower */
  rift?: RiftDef;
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

// ───────────────────────── v2.3 秘境副本 (fixed-level dungeons) ─────────────────────────
/**
 * 秘境: one fixed-level dungeon per field boss. Harder than the open map on purpose (Ting's rule): the boss comes back
 * +3 levels, with ×1.35 HP / ×1.2 ATK, casts its 小招 / 大招 ~30 % more often and goes berserk (ATK ×1.3) in the last
 * minute of a 4:30 clock. In exchange every gear drop inside uses the 'dungeon' rarity table (see gear.ts DROP_TABLES)
 * and the chest gives 3 more. 2 chests per 秘境 per day, so chasing colours means visiting several 秘境, not one.
 */

export interface RiftDef {
  id: RiftId; name: string; icon: string;
  /** field map the waves (and the look of the arena) come from */
  source: string;
  boss: string;
  /** dungeon level = boss level + bonus; gear item level; entry needs level − 3 */
  level: number;
  hpMul: number; atkMul: number;
  /** boss 小招 / 大招 timers × this (lower = more often) */
  ultPace: number;
  desc: string;
}
export const RIFT_TIME = 270;
export const RIFT_WAVES = [5, 6, 7];
export const RIFT_CHESTS_PER_DAY = 2;
/** the boss turns berserk when this many seconds are left */
export const RIFT_ENRAGE_AT = 60;
export const RIFT_ENRAGE_ATK = 1.3;

const R = (id: RiftId, icon: string, source: string, boss: string, desc: string, extra: Partial<RiftDef> = {}): RiftDef => {
  const bl = monsterById(boss).level;
  return { id, name: MAPS[id].name, icon, source, boss, level: Math.min(MAX_LEVEL, bl + (bl >= 50 && bl < 60 ? 4 : 3)), hpMul: 1.35, atkMul: 1.2, ultPace: 0.7, desc, ...extra };
};
export const RIFTS: RiftDef[] = [
  R('rift_jelly', '🍮', 'meadow', 'boss_slime', '甜甜的迷宮裡，史萊姆女王變得更大更黏。'),
  R('rift_spore', '🍄', 'swamp', 'boss_mush', '孢子雨下得更密，一直移動！'),
  R('rift_crypt', '💀', 'graveyard', 'boss_skel', '墓穴最深處，騎士王再次舉起了劍。'),
  R('rift_frost', '❄️', 'snowfield', 'boss_golem', '兩段震地更快，第二段要翻滾穿過去。'),
  R('rift_mirror', '✨', 'starshrine', 'boss_witch', '流星雨更頻繁，魔女會不停瞬移。'),
  R('rift_coral', '🦀', 'coralbay', 'boss_crab', '蟹王縮殼時別硬打，等它衝出來。'),
  R('rift_shrine', '🦊', 'volcano', 'boss_fox', '地上到處是火，看清綠色安全區。'),
  R('rift_fort', '⚔️', 'skycity', 'boss_sky', '團長的劍氣更快，往側面翻滾。'),
  R('rift_eclipse', '🌙', 'abyss', 'boss_moon', '月蝕女王會輪流用所有 Boss 的招式。'),
  R('rift_tomb', '🏺', 'dunes', 'boss_pharaoh', '王墓裡的法老比沙丘上的更兇。'),
  R('rift_heart', '🌳', 'jungle', 'boss_treant', '古樹王守著世界樹的心臟。'),
  R('rift_core', '💎', 'crystal', 'boss_crystal', '晶甲蟹皇的殼更硬，泡泡炸彈更多。'),
  R('rift_styx', '🛶', 'underworld', 'boss_hades', '冥王在渡口等著每一個挑戰者。'),
  R('rift_genesis', '🌌', 'heaven', 'boss_goddess', '最終的秘境。女神的血量和攻擊再提高。', { hpMul: 1.6, atkMul: 1.3, ultPace: 0.65 }),
];
export const riftById = (id: string) => RIFTS.find(r => r.id === id);
export const riftMinLevel = (r: RiftDef) => Math.max(DUNGEON_MIN_LEVEL, r.level - 3);

/** Per-秘境 daily chest counter + best time (keyed by RiftId in the save). */
export type RiftStates = Partial<Record<RiftId, DungeonState>>;
export const riftChestsLeft = (s: DungeonState | undefined, day = today()) => (s && s.day === day ? Math.max(0, RIFT_CHESTS_PER_DAY - s.runs) : RIFT_CHESTS_PER_DAY);

/**
 * Build a 秘境 run (same shape as the tower's plan, so Game drives both with one loop).
 * @return waves from the source map at the 秘境's level, the boss, and a dungeon-table chest
 * Time: O(pool)
 */
export function planRift(r: RiftDef, rng: () => number = Math.random): DungeonPlan {
  const source = MAPS[r.source as keyof typeof MAPS];
  const pool = poolOf(source);
  const bonusFor = (id: string) => Math.max(0, Math.min(MAX_BONUS, r.level - monsterById(id).level));
  const waves = RIFT_WAVES.map(n => Array.from({ length: n }, () => { const id = pool[Math.floor(rng() * pool.length)]; return { id, bonus: bonusFor(id) }; }));
  return {
    source, waves,
    boss: { id: r.boss, bonus: bonusFor(r.boss) },
    reward: { xp: Math.round(xpToNext(Math.min(r.level, MAX_LEVEL - 1)) * 0.6), stones: 30 + r.level, potions: 3, gear: 3, ilvl: r.level, minRarity: Math.max(0, maxRarityAt(r.level) - 1) },
    rift: r,
  };
}
