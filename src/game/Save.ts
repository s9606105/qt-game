/**
 * MODULE: Save
 * Purpose: Versioned, plain-JSON save format + a swappable store (localStorage today, a server API later).
 * Use case: Game.save() snapshots player/world/quests; main.ts reads it for "continue". Older formats are migrated
 *           on load so existing players keep their progress.
 */
import type { ClassId } from './data';
import type { MapId } from '../world/maps';
import type { QuestState } from './QuestLog';

export const SAVE_VERSION = 2;

/** Everything needed to resume. Deliberately JSON-only (no class instances, no Three.js types) so it can be POSTed as-is. */
export interface SaveV2 {
  v: 2;
  savedAt: number;                       // epoch ms, for conflict resolution once there is a server
  player: { cls: ClassId; level: number; xp: number; learned: Record<string, number>; equipped: (string | null)[]; potions: number; kills: number };
  world: { map: MapId; x: number; z: number };
  quests: QuestState;
  bossKills: string[];
}

/** Storage boundary. A future online version implements this against an HTTP API; nothing else changes. */
export interface SaveStore { load(): SaveV2 | null; save(d: SaveV2): void; clear(): void; }

const KEY = 'qt-gesture-rpg-save';
const V1_KEY = 'qt-gesture-rpg-save-v1';

interface SaveV1 { cls: ClassId; level: number; xp: number; learned: Record<string, number>; equipped: (string | null)[]; potions: number; quest: number; kills: number; }

/**
 * v1 had one linear quest index on a single open map → mark the matching main-story quests as done.
 * @param d SaveV1 @return SaveV2. Time: O(1)
 */
function migrateV1(d: SaveV1): SaveV2 {
  const done: string[] = [];
  if (d.quest >= 1) done.push('main1');
  if (d.quest >= 3) done.push('main2');
  if (d.quest >= 4) done.push('main3');
  if (d.quest >= 5) done.push('main4', 'main5');
  return {
    v: 2, savedAt: Date.now(),
    player: { cls: d.cls, level: d.level, xp: d.xp, learned: d.learned, equipped: d.equipped, potions: d.potions, kills: d.kills ?? 0 },
    world: { map: 'village', x: 0, z: 9 },
    quests: { active: {}, done, tracked: null },
    bossKills: [],
  };
}

/** Upgrade any known version to the current one; unknown/corrupt data → null (start fresh, never crash). */
export function migrate(raw: unknown): SaveV2 | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as any;
  if (o.v === 2 && o.player?.cls) return o as SaveV2;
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
