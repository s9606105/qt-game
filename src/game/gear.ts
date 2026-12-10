/**
 * MODULE: gear
 * Purpose: Equipment rules in the style of Diablo / Lineage M: 6 slots, 6 rarities that unlock by item level
 *          (planned up to Lv.100), random affixes, enhancement (+1..+10) and disassembly into 強化石.
 *          Pure data + pure functions (no engine imports), so balance scripts and the save validator can use it.
 * Use case: Game rolls drops with rollItem(); Player sums gearStats(); the backpack UI shows describe()/score().
 *
 * Why rarity is gated by ITEM level (= the monster's level), not by luck alone: the player should "graduate" into
 * better gear by reaching new maps, exactly like the reference games. Since v2.0 (cap Lv.100) every rarity drops:
 * 傳說 from Lv.50 monsters (月影深淵 onward), 神話 from Lv.80 (冥界幽谷 onward).
 */
import type { ClassId } from './data';

export type Slot = 'weapon' | 'helm' | 'armor' | 'gloves' | 'boots' | 'trinket';
export type StatKey = 'atk' | 'def' | 'hp' | 'mp' | 'crit' | 'cdr' | 'speed' | 'lifesteal';
export type Stats = Partial<Record<StatKey, number>>;

export interface Item {
  uid: string;
  slot: Slot;
  /** weapons are class-bound; armour fits everyone */
  cls?: ClassId;
  name: string;
  ilvl: number;
  rarity: number;
  /** enhancement level 0..10 */
  plus: number;
  /** base stats (scaled by rarity, before enhancement) */
  base: Stats;
  /** random extra lines */
  affixes: [StatKey, number][];
}

export const MAX_ILVL = 100;
export const BAG_SIZE = 40;
export const MAX_PLUS = 10;

export const SLOTS: { id: Slot; name: string; icon: string }[] = [
  { id: 'weapon', name: '武器', icon: '⚔️' }, { id: 'helm', name: '頭盔', icon: '🪖' }, { id: 'armor', name: '鎧甲', icon: '🛡️' },
  { id: 'gloves', name: '手套', icon: '🧤' }, { id: 'boots', name: '靴子', icon: '🥾' }, { id: 'trinket', name: '飾品', icon: '💍' },
];
export const SLOT_IDS = SLOTS.map(s => s.id);

/** 6 rarities. `unlock` = lowest item level that can roll it (planned for a Lv.100 cap). */
export const RARITIES = [
  { name: '普通', color: '#e9e4f0', unlock: 1, mult: 1.0, affixes: 0, weight: 60 },
  { name: '高級', color: '#6fe08a', unlock: 5, mult: 1.12, affixes: 1, weight: 28 },
  { name: '稀有', color: '#5fb4ff', unlock: 15, mult: 1.28, affixes: 2, weight: 9 },
  { name: '英雄', color: '#b884ff', unlock: 30, mult: 1.5, affixes: 3, weight: 2.5 },
  { name: '傳說', color: '#ffa53a', unlock: 50, mult: 1.8, affixes: 4, weight: 0.5 },
  { name: '神話', color: '#ff4d6d', unlock: 80, mult: 2.2, affixes: 5, weight: 0.12 },
];

export const STAT_NAME: Record<StatKey, string> = { atk: '攻擊', def: '防禦', hp: '生命', mp: '魔力', crit: '暴擊率', cdr: '冷卻縮減', speed: '移動速度', lifesteal: '吸血' };
export const PCT_STATS = new Set<StatKey>(['crit', 'cdr', 'speed', 'lifesteal']);
/** Caps on the summed gear bonus (gear must not break the skill/cooldown game). */
export const STAT_CAP: Partial<Record<StatKey, number>> = { crit: 0.25, cdr: 0.3, speed: 0.25, lifesteal: 0.08 };

/** Base-name bands every 10 levels (index = floor((ilvl-1)/10)), Lv.1–100. */
const BANDS = 10;
const WEAPON_NAMES: Record<ClassId, string[]> = {
  knight: ['木劍', '鐵劍', '騎士長劍', '銀月劍', '聖光劍', '龍鱗劍', '星辰劍', '天使之劍', '神諭聖劍', '創世之劍'],
  barbarian: ['石斧', '鐵斧', '戰斧', '雙刃巨斧', '熔岩巨斧', '龍骨巨斧', '雷霆戰斧', '泰坦巨斧', '狂神之斧', '終焉巨斧'],
  mage: ['見習法杖', '橡木法杖', '水晶法杖', '星光法杖', '月影法杖', '龍心法杖', '虹彩法杖', '賢者之杖', '時空法杖', '創世之杖'],
  rogue: ['木弩', '獵人弩', '連發弩', '銀羽弩', '疾風弩', '龍翼弩', '流星弩', '天弓弩', '神射弩', '終焉之弩'],
  summoner: ['見習魔導書', '契約之書', '狐火靈典', '精靈之書', '星界魔典', '龍魂契約書', '萬靈之書', '天狐神典', '冥府魔典', '創世契約書'],
  healer: ['見習聖杖', '祈禱之杖', '白樺聖杖', '銀鈴聖杖', '月光聖杖', '龍心聖杖', '天使聖杖', '大主教之杖', '神諭聖杖', '創世聖杖'],
};
const ARMOR_NAMES: Record<Exclude<Slot, 'weapon'>, string[]> = {
  helm: ['布帽', '皮帽', '鐵盔', '騎士盔', '銀月頭冠', '龍鱗頭盔', '星辰頭冠', '天使光環', '神諭之冠', '創世之冠'],
  armor: ['布衣', '皮甲', '鎖子甲', '騎士鎧', '銀月鎧甲', '龍鱗鎧', '星辰戰袍', '天使羽衣', '神諭聖鎧', '創世之鎧'],
  gloves: ['布手套', '皮手套', '鐵護手', '騎士護手', '銀月手甲', '龍爪手甲', '星辰手套', '天使之手', '神諭護手', '創世之手'],
  boots: ['草鞋', '皮靴', '鐵靴', '騎士長靴', '銀月之靴', '龍鱗戰靴', '流星之靴', '天使之翼靴', '神諭之靴', '創世之靴'],
  trinket: ['幸運草', '銅戒指', '銀戒指', '月光項鍊', '星砂護符', '龍眼寶石', '虹彩項鍊', '天使之淚', '神諭之心', '創世之星'],
};

/** Base stats per slot at item level L (before rarity). A full on-level 稀有/英雄 set ≈ +40 % ATK / +45 % HP. */
function baseOf(slot: Slot, L: number): Stats {
  switch (slot) {
    case 'weapon': return { atk: 2 + 0.5 * L };
    case 'helm': return { hp: 5 + 2.4 * L, def: 0.4 + 0.2 * L };
    case 'armor': return { def: 0.8 + 0.35 * L, hp: 6 + 3 * L };
    case 'gloves': return { atk: 1 + 0.2 * L, crit: 0.01 };
    case 'boots': return { def: 0.4 + 0.2 * L, speed: 0.04 };
    case 'trinket': return { mp: 4 + 1.6 * L, hp: 3 + 1.8 * L };
  }
}
/** Max roll of one affix line at item level L. Rolls land in 60–100 % of this. */
function affixMax(k: StatKey, L: number) {
  switch (k) {
    case 'atk': return 1 + 0.18 * L;
    case 'def': return 0.5 + 0.18 * L;
    case 'hp': return 4 + 2 * L;
    case 'mp': return 4 + 1.4 * L;
    case 'crit': return 0.015 + 0.0003 * L;
    case 'cdr': return 0.02 + 0.0004 * L;
    case 'speed': return 0.02 + 0.0003 * L;
    case 'lifesteal': return 0.008 + 0.0002 * L;
  }
}
const AFFIX_POOL: StatKey[] = ['atk', 'def', 'hp', 'mp', 'crit', 'cdr', 'speed'];

/** Highest rarity that may roll at item level L. */
export const maxRarityAt = (L: number) => RARITIES.reduce((a, r, i) => (L >= r.unlock ? i : a), 0);
export const reqLevel = (it: Item) => Math.max(1, it.ilvl - 3);

type Rng = () => number;
let uidN = 0;
const newUid = (rng: Rng) => `${Date.now().toString(36)}${(uidN++).toString(36)}${Math.floor(rng() * 1e6).toString(36)}`;

/**
 * Where an item comes from decides its rarity odds (v2.3, Ting's rule): open maps give gear *at that map's level* but
 * rarely the best colour; dungeons are harder and timed, so they pay out the better colours far more often.
 *   field   → the three best unlocked tiers at 78 : 19 : 3        (e.g. Lv.80+: 英雄 78 %, 傳說 19 %, 神話 3 %)
 *   dungeon → the two best unlocked tiers at 55 : 37, plus an 8 % 「越級」 roll one tier above what the item level unlocks
 *             (秘境 boss drops and every dungeon chest; e.g. a Lv.38 秘境 can drop 傳說 before Lv.50)
 * `minRarity` still floors the result (field bosses roll ≥ 稀有, as before).
 */
export type DropSource = 'field' | 'dungeon';
export const DROP_TABLES: Record<DropSource, { offset: number; w: number }[]> = {
  field: [{ offset: -2, w: 78 }, { offset: -1, w: 19 }, { offset: 0, w: 3 }],
  dungeon: [{ offset: -1, w: 55 }, { offset: 0, w: 37 }, { offset: 1, w: 8 }],
};

/**
 * @return rarity index for an item of level L from `source`. Tiers that don't exist (below 普通 / above 神話) fold into
 * the nearest existing one, so early levels with fewer unlocked tiers still sum to 100 %.
 * Time: O(1)
 */
export function rollRarity(L: number, source: DropSource, minRarity = 0, rng: Rng = Math.random): number {
  let x = rng() * 100;
  for (const t of DROP_TABLES[source]) { x -= t.w; if (x <= 0) return tierFor(L, source, t.offset, minRarity); }
  return tierFor(L, source, 0, minRarity);
}
/** One table row → rarity. The floor never exceeds what the source may give (field: what ilvl unlocks; dungeon: +1). */
function tierFor(L: number, source: DropSource, offset: number, minRarity: number) {
  const top = maxRarityAt(L), last = RARITIES.length - 1;
  const cap = Math.min(last, source === 'dungeon' ? top + 1 : top);
  return Math.max(Math.min(minRarity, cap), Math.min(cap, Math.max(0, top + offset)));
}
/** Exact odds per rarity (UI + tests). Time: O(rarities) */
export function rarityOdds(L: number, source: DropSource, minRarity = 0): number[] {
  const out = RARITIES.map(() => 0);
  for (const t of DROP_TABLES[source]) out[tierFor(L, source, t.offset, minRarity)] += t.w / 100;
  return out;
}

/**
 * Roll a random item.
 * @param ilvl item level (monster level) @param cls the hero's class (weapons mostly drop for it)
 * @param minRarity floor, e.g. bosses roll ≥ 稀有 @param source 'field' (open maps) or 'dungeon' (better colours)
 * @return a complete Item
 * Time: O(affixes)
 */
export function rollItem(ilvl: number, cls: ClassId, minRarity = 0, rng: Rng = Math.random, slot?: Slot, otherCls?: ClassId[], source: DropSource = 'field'): Item {
  const L = Math.max(1, Math.min(MAX_ILVL, Math.round(ilvl)));
  const rarity = rollRarity(L, source, minRarity, rng);
  const s = slot ?? SLOT_IDS[Math.floor(rng() * SLOT_IDS.length)];
  // 85 % of weapons are for the class you're playing (the rest can be stored for your other classes)
  const wcls = s === 'weapon' ? (rng() < 0.85 || !otherCls?.length ? cls : otherCls[Math.floor(rng() * otherCls.length)]) : undefined;
  const band = Math.min(BANDS - 1, Math.floor((L - 1) / 10));
  const r = RARITIES[rarity];
  const base: Stats = {};
  for (const [k, v] of Object.entries(baseOf(s, L)) as [StatKey, number][]) base[k] = PCT_STATS.has(k) ? +(v * r.mult).toFixed(3) : Math.round(v * r.mult);
  const keys = [...AFFIX_POOL, ...(rarity >= 3 ? ['lifesteal' as StatKey] : [])];
  const affixes: [StatKey, number][] = [];
  for (let i = 0; i < r.affixes && keys.length; i++) {
    const k = keys.splice(Math.floor(rng() * keys.length), 1)[0];
    const v = affixMax(k, L) * (0.6 + 0.4 * rng());
    affixes.push([k, PCT_STATS.has(k) ? +v.toFixed(3) : Math.max(1, Math.round(v))]);
  }
  const baseName = s === 'weapon' ? WEAPON_NAMES[wcls!][band] : ARMOR_NAMES[s][band];
  return { uid: newUid(rng), slot: s, cls: wcls, name: baseName, ilvl: L, rarity, plus: 0, base, affixes };
}

/** Item's total stats including enhancement (+8 % base per level; affixes unaffected). Time: O(lines) */
export function itemStats(it: Item): Stats {
  const out: Stats = {};
  const k = 1 + 0.08 * it.plus;
  for (const [s, v] of Object.entries(it.base) as [StatKey, number][]) out[s] = (out[s] ?? 0) + (PCT_STATS.has(s) ? v : Math.round(v * k));
  for (const [s, v] of it.affixes) out[s] = (out[s] ?? 0) + v;
  return out;
}

/** Sum of everything worn, with caps applied. */
export function gearStats(gear: Partial<Record<Slot, Item>>): Required<Stats> {
  const t: Required<Stats> = { atk: 0, def: 0, hp: 0, mp: 0, crit: 0, cdr: 0, speed: 0, lifesteal: 0 };
  for (const it of Object.values(gear)) if (it) for (const [k, v] of Object.entries(itemStats(it)) as [StatKey, number][]) t[k] += v;
  for (const [k, c] of Object.entries(STAT_CAP) as [StatKey, number][]) t[k] = Math.min(c, t[k]);
  return t;
}

/** One number to compare items ("一鍵穿上更好的"). Weights ≈ how much each stat is worth in a fight. */
export function score(it: Item) {
  const s = itemStats(it), w: Record<StatKey, number> = { atk: 3, def: 2, hp: 0.25, mp: 0.08, crit: 300, cdr: 250, speed: 120, lifesteal: 400 };
  return (Object.entries(s) as [StatKey, number][]).reduce((a, [k, v]) => a + v * w[k], 0);
}

export const canWear = (it: Item, cls: ClassId, level: number) => (!it.cls || it.cls === cls) && level >= reqLevel(it);

/** 強化石 from disassembling. */
export const stonesFrom = (it: Item) => [1, 2, 4, 8, 16, 32][it.rarity] + Math.floor(it.ilvl / 10) + it.plus;
/** Cost and success chance of the next enhancement. +1..+5 always succeed; failures keep the item, only the stones are lost. */
export function enhanceCost(it: Item) {
  const cost = (it.plus + 1) * (1 + Math.floor(it.ilvl / 20));
  const chance = it.plus < 5 ? 1 : [0.8, 0.7, 0.6, 0.5, 0.4][it.plus - 5] ?? 0;
  return { cost, chance };
}

export const fmtStat = (k: StatKey, v: number) => (PCT_STATS.has(k) ? `${(v * 100).toFixed(1)}%` : `${Math.round(v)}`);
export const displayName = (it: Item) => `${it.plus ? `+${it.plus} ` : ''}${it.name}`;

/** Upper bound of any single stat line for (slot, ilvl, rarity) — used to clamp imported saves. */
export function statBound(k: StatKey, L: number, rarity: number) {
  const m = RARITIES[Math.max(0, Math.min(5, rarity))].mult;
  const b = Math.max(...SLOT_IDS.map(s => baseOf(s, L)[k] ?? 0)) * m;
  return Math.max(b, affixMax(k, L)) * 1.001 + (PCT_STATS.has(k) ? 0.001 : 1);
}

/**
 * Rarity a player at level L typically wears: the best tier that drops commonly on their maps.
 * (普通 → 高級 from Lv.5 → 稀有 from Lv.15 (boss drops) → half 稀有 / half 英雄 from Lv.30 → 英雄 at Lv.50 →
 * half 英雄 / half 傳說 from Lv.80. Deliberately conservative: 傳說 / 神話 and enhancement are what make you feel strong.)
 */
function typicalRarityMult(L: number) {
  if (L < 5) return RARITIES[0].mult;
  if (L < 15) return RARITIES[1].mult;
  if (L < 30) return RARITIES[2].mult;
  if (L < 50) return (RARITIES[2].mult + RARITIES[3].mult) / 2;
  if (L < 80) return RARITIES[3].mult;
  return (RARITIES[3].mult + RARITIES[4].mult) / 2;
}
function typicalAffixes(L: number) { return L < 5 ? 0 : L < 15 ? 1 : L < 30 ? 2 : L < 50 ? 2.5 : L < 80 ? 3 : 3.5; }

/**
 * Expected flat ATK / DEF / HP from a full set of typical gear at hero level L (item level L − 2, no enhancement,
 * affixes at their average roll). Monsters are scaled by this so gear makes you *keep up*, not outclass the world.
 * @return flat bonuses. Time: O(slots)
 */
export function expectedGear(L: number) {
  const il = Math.max(1, L - 2), m = typicalRarityMult(L), na = typicalAffixes(L);
  const out = { atk: 0, def: 0, hp: 0 };
  for (const s of SLOT_IDS) {
    const b = baseOf(s, il);
    out.atk += (b.atk ?? 0) * m; out.def += (b.def ?? 0) * m; out.hp += (b.hp ?? 0) * m;
  }
  // each affix line picks one of 7 stats; an average roll is 80 % of the max
  const lines = na * SLOT_IDS.length / AFFIX_POOL.length * 0.8;
  out.atk += lines * affixMax('atk', il); out.def += lines * affixMax('def', il); out.hp += lines * affixMax('hp', il);
  return out;
}
