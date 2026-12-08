/**
 * MODULE: maps
 * Purpose: Data-only definitions of every map: terrain shape, palette, foliage, monster bands, bosses, portals, NPCs.
 * Use case: World.load(def) builds the scene from this; Game reads spawns/portals; quests reference map + NPC ids.
 *           Adding a map = adding one entry here (no engine code), which is also the shape a server would send later.
 */

export type MapId = 'village' | 'meadow' | 'forest' | 'graveyard';

export interface Seg { a: [number, number]; b: [number, number]; }
export interface Flat { x: number; z: number; r0: number; r1: number; h: number; }
export interface Lake { x: number; z: number; r: number; }

export interface Portal {
  id: string;            // unique within the map
  x: number; z: number;
  to: MapId; toPortal: string;
  label: string;
}

export type NpcModel = 'Knight' | 'Barbarian' | 'Mage' | 'Rogue_Hooded' | 'cat';
export interface NpcDef {
  id: string; name: string; title: string;
  model: NpcModel; scale?: number;
  x: number; z: number; yaw: number;
  /** Line shown when the NPC has nothing quest-related to say. */
  idle: string;
}

export interface MapDef {
  id: MapId;
  name: string; subtitle: string;
  recLevel: string;
  seed: number;
  size: number;            // square side in metres
  playRadius: number;      // mountains rise beyond this
  base: number; amp: number; hills: number;
  flats: Flat[];
  lakes: Lake[];
  paths: Seg[];
  palette: { grassA: string; grassB: string; grassDark: string; path: string; plaza: string; rock: string; bladeBase: string; bladeTip: string };
  sky: { top: string; mid: string; bottom: string; fog: string; fogNear: number; fogFar: number; hemi: string; ground: string; sun: number };
  foliage: { trees: number; cluster: number; sakura: number; leaf: string; leafHue: [number, number, number]; rocks: number; flowers: number; petals: boolean; bareTrees?: number };
  village?: boolean;
  ruins?: { x: number; z: number; n: number; glow: string }[];
  /** Monster pools by distance from `spawnOrigin` (first band whose d is larger wins). Empty = safe zone. */
  spawnOrigin: [number, number];
  bands: { d: number; pool: string[] }[];
  maxMonsters: number;
  bosses: { id: string; x: number; z: number; label: string }[];
  portals: Portal[];
  npcs: NpcDef[];
  /** Where a new game / death without an arrival portal puts the player. */
  start: [number, number];
}

const P = (ax: number, az: number, bx: number, bz: number): Seg => ({ a: [ax, az], b: [bx, bz] });

export const MAPS: Record<MapId, MapDef> = {
  village: {
    id: 'village', name: '櫻花村', subtitle: '冒險者的起點・安全區域', recLevel: '—', seed: 11,
    size: 220, playRadius: 68, base: 1.0, amp: 5, hills: 2,
    flats: [{ x: 0, z: 0, r0: 44, r1: 66, h: 1.0 }],
    lakes: [],
    paths: [P(0, 0, 62, 0), P(0, 0, 0, -62), P(0, 0, -20, 22)],
    palette: { grassA: '#8fd16a', grassB: '#b9e37a', grassDark: '#5aa85a', path: '#e2c08a', plaza: '#e9d7b8', rock: '#a9a3b8', bladeBase: '#42853a', bladeTip: '#bcdb66' },
    sky: { top: '#5fb4ff', mid: '#bfe3ff', bottom: '#ffe9f2', fog: '#cfe6ff', fogNear: 90, fogFar: 260, hemi: '#e5f3ff', ground: '#8cc46c', sun: 2.4 },
    foliage: { trees: 110, cluster: 0.0, sakura: 0.7, leaf: '#6cc46a', leafHue: [0.28, 0.5, 0.5], rocks: 30, flowers: 1800, petals: true },
    village: true,
    spawnOrigin: [0, 0], bands: [], maxMonsters: 0,
    bosses: [],
    portals: [
      { id: 'east', x: 58, z: 0, to: 'meadow', toPortal: 'west', label: '→ 花園草原' },
      { id: 'north', x: 0, z: -58, to: 'forest', toPortal: 'south', label: '→ 迷霧森林' },
    ],
    npcs: [
      { id: 'elder', name: '莉莉婆婆', title: '村長', model: 'Mage', x: -7, z: -7, yaw: 0.6, idle: '村子有櫻花水晶守護，在這裡不會有怪物喔。' },
      { id: 'guard', name: '雷歐', title: '村莊守衛', model: 'Knight', x: 8, z: -46, yaw: 0, idle: '北邊是迷霧森林，再往裡面就是亡靈墓地。等級不夠可別亂闖！' },
      { id: 'florist', name: '小櫻', title: '花店老闆', model: 'Rogue_Hooded', x: 15, z: -8, yaw: -0.9, idle: '今天的櫻花也開得好漂亮～' },
      { id: 'hunter', name: '巴魯', title: '獵人', model: 'Barbarian', x: 44, z: 9, yaw: -1.6, idle: '東邊的草原史萊姆最多，練功就去那裡。' },
      { id: 'kid', name: '小葵', title: '村裡的小孩', model: 'Rogue_Hooded', scale: 0.72, x: -12, z: 10, yaw: 2.4, idle: '我長大也要當冒險者！' },
    ],
    start: [0, 9],
  },

  meadow: {
    id: 'meadow', name: '花園草原', subtitle: '史萊姆的樂園', recLevel: 'Lv.1–10', seed: 23,
    size: 460, playRadius: 190, base: 1.2, amp: 11, hills: 4,
    flats: [{ x: -170, z: 0, r0: 10, r1: 26, h: 2 }, { x: 105, z: -60, r0: 18, r1: 34, h: 3 }],
    lakes: [{ x: -40, z: 70, r: 24 }, { x: 90, z: 95, r: 28 }],
    paths: [P(-178, 0, -80, -10), P(-80, -10, 20, -30), P(20, -30, 105, -60), P(-80, -10, 40, 92)],
    palette: { grassA: '#8fd16a', grassB: '#c3e87d', grassDark: '#5aa85a', path: '#e2c08a', plaza: '#e9d7b8', rock: '#a9a3b8', bladeBase: '#42853a', bladeTip: '#bcdb66' },
    sky: { top: '#5fb4ff', mid: '#bfe3ff', bottom: '#ffe9f2', fog: '#cfe6ff', fogNear: 120, fogFar: 380, hemi: '#e5f3ff', ground: '#8cc46c', sun: 2.4 },
    foliage: { trees: 420, cluster: 0.15, sakura: 0.45, leaf: '#6cc46a', leafHue: [0.28, 0.5, 0.5], rocks: 140, flowers: 5200, petals: true },
    ruins: [{ x: 105, z: -60, n: 9, glow: '#7fffd4' }],
    spawnOrigin: [-178, 0],
    bands: [
      { d: 80, pool: ['slime_g', 'slime_g', 'slime_p'] },
      { d: 170, pool: ['slime_p', 'slime_b', 'slime_g'] },
      { d: 1e9, pool: ['slime_b', 'slime_p', 'slime_b'] },
    ],
    maxMonsters: 18,
    bosses: [{ id: 'boss_slime', x: 105, z: -60, label: '史萊姆女王的花園' }],
    portals: [{ id: 'west', x: -178, z: 0, to: 'village', toPortal: 'east', label: '→ 櫻花村' }],
    npcs: [
      { id: 'cat', name: '麻糬', title: '走失的貓咪', model: 'cat', x: 40, z: 96, yaw: 3, idle: '喵～' },
    ],
    start: [-168, 0],
  },

  forest: {
    id: 'forest', name: '迷霧森林', subtitle: '骷髏開始出沒的地方', recLevel: 'Lv.6–14', seed: 37,
    size: 440, playRadius: 180, base: 1.4, amp: 13, hills: 5,
    flats: [{ x: 0, z: 168, r0: 10, r1: 24, h: 2.5 }, { x: 0, z: -168, r0: 10, r1: 24, h: 3 }],
    lakes: [{ x: 70, z: 20, r: 22 }],
    paths: [P(0, 170, -30, 80), P(-30, 80, 20, -20), P(20, -20, 0, -170)],
    palette: { grassA: '#6fb45e', grassB: '#93c96b', grassDark: '#3f8a4c', path: '#c9a77a', plaza: '#d8c4a2', rock: '#9b97ad', bladeBase: '#2f6b35', bladeTip: '#8fc25a' },
    sky: { top: '#6aa8e6', mid: '#c4dcef', bottom: '#e8f2ec', fog: '#c8dcd6', fogNear: 50, fogFar: 230, hemi: '#dcefff', ground: '#6aa860', sun: 2.0 },
    foliage: { trees: 900, cluster: -0.2, sakura: 0.08, leaf: '#4fa860', leafHue: [0.3, 0.45, 0.4], rocks: 160, flowers: 1600, petals: false },
    spawnOrigin: [0, 170],
    bands: [
      { d: 90, pool: ['slime_b', 'skel_min', 'slime_p'] },
      { d: 220, pool: ['skel_min', 'skel_rog', 'slime_b'] },
      { d: 1e9, pool: ['skel_rog', 'skel_mag', 'skel_min'] },
    ],
    maxMonsters: 16,
    bosses: [],
    portals: [
      { id: 'south', x: 0, z: 170, to: 'village', toPortal: 'north', label: '→ 櫻花村' },
      { id: 'north', x: 0, z: -170, to: 'graveyard', toPortal: 'south', label: '→ 亡靈墓地' },
    ],
    npcs: [],
    start: [0, 160],
  },

  graveyard: {
    id: 'graveyard', name: '亡靈墓地', subtitle: '亡靈騎士王沉睡之地', recLevel: 'Lv.12+', seed: 53,
    size: 400, playRadius: 160, base: 1.0, amp: 8, hills: 3,
    flats: [{ x: 0, z: 150, r0: 10, r1: 24, h: 2 }, { x: 0, z: -60, r0: 20, r1: 36, h: 2 }],
    lakes: [],
    paths: [P(0, 152, 0, 60), P(0, 60, 0, -60)],
    palette: { grassA: '#8f9a78', grassB: '#a7a88a', grassDark: '#6b7464', path: '#b8a98f', plaza: '#c5bccc', rock: '#8c87a0', bladeBase: '#4d5a45', bladeTip: '#a9a37a' },
    sky: { top: '#5a4f8f', mid: '#a593c4', bottom: '#f0c9d8', fog: '#b9a9cf', fogNear: 60, fogFar: 240, hemi: '#d8ccff', ground: '#7a7a6a', sun: 1.7 },
    foliage: { trees: 160, cluster: 0.1, sakura: 0.1, leaf: '#6c8a7a', leafHue: [0.42, 0.18, 0.42], rocks: 260, flowers: 600, petals: false, bareTrees: 0.5 },
    ruins: [{ x: 0, z: -60, n: 11, glow: '#c08bff' }],
    spawnOrigin: [0, 152],
    bands: [
      { d: 80, pool: ['skel_min', 'skel_rog', 'skel_mag'] },
      { d: 1e9, pool: ['skel_mag', 'skel_war', 'skel_rog'] },
    ],
    maxMonsters: 16,
    bosses: [{ id: 'boss_skel', x: 0, z: -60, label: '亡靈墓地' }],
    portals: [{ id: 'south', x: 0, z: 152, to: 'forest', toPortal: 'north', label: '→ 迷霧森林' }],
    npcs: [],
    start: [0, 142],
  },
};

/** Arrival point: a few metres inward from the portal so the player doesn't instantly walk back through it. */
export function arrivalAt(map: MapDef, portalId: string): [number, number] {
  const p = map.portals.find(q => q.id === portalId);
  if (!p) return map.start;
  const len = Math.hypot(p.x, p.z) || 1;
  return [p.x - (p.x / len) * 16, p.z - (p.z / len) * 16];
}

/**
 * Next portal to take from `from` toward `to` (BFS over the portal graph) — drives the cross-map quest arrow.
 * @return Portal | null. Time: O(maps + portals)
 */
export function routeTo(from: MapId, to: MapId): Portal | null {
  if (from === to) return null;
  const prev = new Map<MapId, { map: MapId; portal: Portal }>();
  const q: MapId[] = [from];
  const seen = new Set<MapId>([from]);
  while (q.length) {
    const m = q.shift()!;
    for (const p of MAPS[m].portals) {
      if (seen.has(p.to)) continue;
      seen.add(p.to); prev.set(p.to, { map: m, portal: p }); q.push(p.to);
    }
  }
  let cur: MapId = to;
  if (!prev.has(cur)) return null;
  while (prev.get(cur)!.map !== from) cur = prev.get(cur)!.map;
  return prev.get(cur)!.portal;
}

/** Background prefetch list: model files used by a map's monsters/NPCs (HTTP cache keeps them across loads). */
export function modelsOf(map: MapDef, monsterModel: (id: string) => string | undefined): string[] {
  const s = new Set<string>();
  for (const b of map.bands) for (const id of b.pool) { const m = monsterModel(id); if (m) s.add(m); }
  for (const b of map.bosses) { const m = monsterModel(b.id); if (m) s.add(m); }
  for (const n of map.npcs) if (n.model !== 'cat') s.add(n.model);
  return [...s];
}
