/**
 * MODULE: Save
 * Purpose: Versioned, plain-JSON save format + a swappable store (localStorage today, a server API later).
 * Use case: Game.save() snapshots player/world/quests; main.ts reads it for "continue". Older formats are migrated
 *           on load so existing players keep their progress.
 */
import type { DungeonState, RiftStates } from './dungeon';
import type { ClassId } from './data';
import type { MapId } from '../world/maps';
import type { QuestState } from './QuestLog';
import type { Item, Slot } from './gear';

export const SAVE_VERSION = 5;

/** One class's own progress. Kept per class so a future "one fixed class per account" model can just pick one. */
export interface ClassRecord { level: number; xp: number; learned: Record<string, number>; equipped: (string | null)[]; kills: number;
  /** 轉職 branch id (v1.7). Optional, so v4 saves stay valid without a version bump. */
  advance?: string;
  /** Equipped items (v1.9). Each class wears its own set; the backpack is shared. */
  gear?: Partial<Record<Slot, Item>> }

/** Pets belong to the player, not to a class: switching class keeps the same pets. */
export interface PetsState {
  owned: Record<string, { level: number; xp: number }>;
  active: string | null;
  /** Unhatched eggs (pet ids), hatched at the village pet house. */
  eggs: string[];
}

/** v5 (current): v4 + shared backpack and 強化石; per-class `gear`. */
export interface SaveV5 extends Omit<SaveV4, 'v' | 'shared'> {
  v: 5;
  shared: { potions: number; pets: PetsState; bag: Item[]; stones: number;
    /** v2.1, optional (older v5 saves don't have them): 試煉之塔 daily chests, auto-salvage level (-1 = off). */
    dungeon?: DungeonState; autoSalvage?: number;
    /** v2.3 秘境: per-dungeon daily chests + best time (optional, older saves have none) */
    rifts?: RiftStates };
}
/** v4: v3 + `shared.pets`. */
export interface SaveV4 extends Omit<SaveV3, 'v' | 'shared'> {
  v: 4;
  shared: { potions: number; pets: PetsState };
}
export type SaveData = SaveV5;

/**
 * v3. Deliberately JSON-only (no class instances, no Three.js types) so it can be POSTed as-is.
 * Per class: level, XP, learned skills, equipped slots, kills. Shared by the whole save: quests, potions, bosses, position.
 */
export interface SaveV3 {
  v: 3;
  savedAt: number;                       // epoch ms, for conflict resolution once there is a server
  active: ClassId;                       // class currently played
  classes: Partial<Record<ClassId, ClassRecord>>;
  shared: { potions: number };
  world: { map: MapId; x: number; z: number };
  quests: QuestState;
  bossKills: string[];
}

/** v2: one class per save. */
interface SaveV2 {
  v: 2; savedAt: number;
  player: { cls: ClassId; level: number; xp: number; learned: Record<string, number>; equipped: (string | null)[]; potions: number; kills: number };
  world: { map: MapId; x: number; z: number }; quests: QuestState; bossKills: string[];
}

/** Storage boundary. A future online version implements this against an HTTP API; nothing else changes. */
export interface SaveStore { load(): SaveData | null; save(d: SaveData): void; clear(): void; }

const KEY = 'qt-gesture-rpg-save';
const V1_KEY = 'qt-gesture-rpg-save-v1';

interface SaveV1 { cls: ClassId; level: number; xp: number; learned: Record<string, number>; equipped: (string | null)[]; potions: number; quest: number; kills: number; }

/**
 * v1 had one linear quest index on a single open map → mark the matching main-story quests as done.
 * @param d SaveV1 @return SaveV2. Time: O(1)
 */
function migrateV1(d: SaveV1): SaveV5 {
  const done: string[] = [];
  if (d.quest >= 1) done.push('main1');
  if (d.quest >= 3) done.push('main2');
  if (d.quest >= 4) done.push('main3');
  if (d.quest >= 5) done.push('main4', 'main5');
  return migrateV2({
    v: 2, savedAt: Date.now(),
    player: { cls: d.cls, level: d.level, xp: d.xp, learned: d.learned, equipped: d.equipped, potions: d.potions, kills: d.kills ?? 0 },
    world: { map: 'village', x: 0, z: 9 },
    quests: { active: {}, done, tracked: null },
    bossKills: [],
  });
}

/** v2 → v3: the single class becomes the first entry of `classes`; potions move to shared. Time: O(1) */
function migrateV2(d: SaveV2): SaveV5 {
  const { cls, potions, ...rec } = d.player;
  return migrateV3({ v: 3, savedAt: d.savedAt, active: cls, classes: { [cls]: rec }, shared: { potions }, world: d.world, quests: d.quests, bossKills: d.bossKills ?? [] });
}

/**
 * v3 → v4: add the pet box. Players who already found 麻糬 (side quest done) get her as their first pet.
 * Time: O(done quests)
 */
function migrateV3(d: SaveV3): SaveV5 {
  const cat = d.quests?.done?.includes('side_cat');
  return migrateV4({ ...d, v: 4, shared: { potions: d.shared.potions, pets: { owned: cat ? { mochi: { level: 1, xp: 0 } } : {}, active: cat ? 'mochi' : null, eggs: [] } } });
}

/** v4 → v5: empty backpack, no stones, nothing equipped. Time: O(1) */
function migrateV4(d: SaveV4): SaveV5 {
  return { ...d, v: 5, shared: { ...d.shared, bag: [], stones: 0 } };
}

/** Upgrade any known version to the current one; unknown/corrupt data → null (start fresh, never crash). */
export function migrate(raw: unknown): SaveData | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as any;
  if (o.v === 5 && o.active && o.classes?.[o.active] && o.shared?.pets && Array.isArray(o.shared?.bag)) return o as SaveV5;
  if (o.v === 4 && o.active && o.classes?.[o.active] && o.shared?.pets) return migrateV4(o as SaveV4);
  if (o.v === 3 && o.active && o.classes?.[o.active]) return migrateV3(o as SaveV3);
  if (o.v === 2 && o.player?.cls) return migrateV2(o as SaveV2);
  if (o.v === undefined && o.cls) return migrateV1(o as SaveV1);
  return null;
}

export const localStore: SaveStore = {
  load() {
    try {
      const s = localStorage.getItem(KEY);
      if (s) return migrate(JSON.parse(s));
      const old = localStorage.getItem(V1_KEY);
      return old ? migrate(JSON.parse(old)) : null;
    } catch { return null; }
  },
  save(d) {
    try { localStorage.setItem(KEY, JSON.stringify(d)); localStorage.removeItem(V1_KEY); }
    catch { /* private mode / quota: progress is session-only */ }
  },
  clear() { try { localStorage.removeItem(KEY); localStorage.removeItem(V1_KEY); } catch { /* ignore */ } },
};
