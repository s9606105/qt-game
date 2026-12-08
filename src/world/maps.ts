/**
 * MODULE: maps
 * Purpose: Data-only definitions of every map: terrain shape, palette, foliage, monster bands, bosses, portals, NPCs.
 * Use case: World.load(def) builds the scene from this; Game reads spawns/portals; quests reference map + NPC ids.
 *           Adding a map = adding one entry here (no engine code), which is also the shape a server would send later.
 */

export type MapId = 'village' | 'meadow' | 'forest' | 'graveyard' | 'swamp' | 'snowfield' | 'starshrine';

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
  /** Level protection: the active class must be at least this level to walk through a portal into this map. */
  minLevel: number;
  seed: number;
  size: number;            // square side in metres
  playRadius: number;      // mountains rise beyond this
  base: number; amp: number; hills: number;
  flats: Flat[];
  lakes: Lake[];
  paths: Seg[];
  palette: { grassA: string; grassB: string; grassDark: string; path: string; plaza: string; rock: string; bladeBase: string; bladeTip: string };
  sky: { top: string; mid: string; bottom: string; fog: string; fogNear: number; fogFar: number; hemi: string; ground: string; sun: number };
  foliage: { trees: number; cluster: number; sakura: number; leaf: string; leafHue: [number, number, number]; rocks: number; flowers: number; petals: boolean; bareTrees?: number;
    /** floating particles drifting around the player */
    particles?: 'petal' | 'snow' | 'spore' | 'star';
    /** signature scenery so each map reads differently at a glance */
    props?: { kind: 'mushroom' | 'crystal'; count: number; color: string; color2: string }[];
    flowerColors?: string[] };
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
    id: 'village', name: '櫻花村', subtitle: '冒險者的起點・安全區域', recLevel: '—', minLevel: 1, seed: 11,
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
    id: 'meadow', name: '花園草原', subtitle: '史萊姆的樂園', recLevel: 'Lv.1–10', minLevel: 1, seed: 23,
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
    id: 'forest', name: '迷霧森林', subtitle: '骷髏開始出沒的地方', recLevel: 'Lv.6–14', minLevel: 4, seed: 37,
    size: 440, playRadius: 180, base: 1.4, amp: 13, hills: 5,
    flats: [{ x: 0, z: 168, r0: 10, r1: 24, h: 2.5 }, { x: 0, z: -168, r0: 10, r1: 24, h: 3 }, { x: 168, z: 0, r0: 10, r1: 24, h: 3 }],
    lakes: [{ x: 70, z: 60, r: 22 }],
    paths: [P(0, 170, -30, 80), P(-30, 80, 20, -20), P(20, -20, 0, -170), P(20, -20, 170, 0)],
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
      { id: 'east', x: 170, z: 0, to: 'swamp', toPortal: 'west', label: '→ 蘑菇溼地' },
    ],
    npcs: [],
    start: [0, 160],
  },

  graveyard: {
    id: 'graveyard', name: '亡靈墓地', subtitle: '亡靈騎士王沉睡之地', recLevel: 'Lv.12+', minLevel: 9, seed: 53,
    size: 400, playRadius: 160, base: 1.0, amp: 8, hills: 3,
    flats: [{ x: 0, z: 150, r0: 10, r1: 24, h: 2 }, { x: 0, z: -60, r0: 20, r1: 36, h: 2 }, { x: 148, z: -20, r0: 10, r1: 24, h: 2 }],
    lakes: [],
    paths: [P(0, 152, 0, 60), P(0, 60, 0, -60), P(0, 60, 150, -20)],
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
    portals: [
      { id: 'south', x: 0, z: 152, to: 'forest', toPortal: 'north', label: '→ 迷霧森林' },
      { id: 'east', x: 150, z: -20, to: 'snowfield', toPortal: 'south', label: '→ 冰晶雪原' },
    ],
    npcs: [],
    start: [0, 142],
  },

  swamp: {
    id: 'swamp', name: '蘑菇溼地', subtitle: '巨大蘑菇與鬼火的沼澤', recLevel: 'Lv.12–18', minLevel: 8, seed: 71,
    size: 420, playRadius: 170, base: 0.9, amp: 5, hills: 2,
    flats: [{ x: -160, z: 0, r0: 10, r1: 24, h: 2 }, { x: 80, z: 50, r0: 18, r1: 34, h: 1.8 }],
    lakes: [{ x: -60, z: -60, r: 20 }, { x: 10, z: 70, r: 18 }, { x: 60, z: -50, r: 24 }, { x: -90, z: 80, r: 16 }, { x: 120, z: -100, r: 18 }],
    paths: [P(-162, 0, -60, 10), P(-60, 10, 20, 0), P(20, 0, 80, 50)],
    palette: { grassA: '#7fa86a', grassB: '#98b874', grassDark: '#557a52', path: '#b59a74', plaza: '#c8b48e', rock: '#8f8aa3', bladeBase: '#35603a', bladeTip: '#9cc06a' },
    sky: { top: '#7aa7c8', mid: '#c8dccd', bottom: '#f2e6d0', fog: '#b9d1bf', fogNear: 40, fogFar: 200, hemi: '#e0f5e8', ground: '#6a8a5a', sun: 1.9 },
    foliage: { trees: 260, cluster: 0.05, sakura: 0, leaf: '#5d9a6a', leafHue: [0.33, 0.35, 0.42], rocks: 90, flowers: 2200, petals: false, particles: 'spore',
      flowerColors: ['#e9ff8a', '#bfffd8', '#d8b5ff'],
      props: [{ kind: 'mushroom', count: 70, color: '#ff6f7f', color2: '#ffffff' }, { kind: 'mushroom', count: 40, color: '#9b6bff', color2: '#e9ff8a' }] },
    ruins: [{ x: 80, z: 50, n: 8, glow: '#b6ff6b' }],
    spawnOrigin: [-162, 0],
    bands: [
      { d: 90, pool: ['mush_s', 'slime_tox', 'mush_s'] },
      { d: 180, pool: ['mush_s', 'slime_tox', 'ghost_wisp', 'mush_big'] },
      { d: 1e9, pool: ['mush_big', 'ghost_wisp', 'slime_tox'] },
    ],
    maxMonsters: 16,
    bosses: [{ id: 'boss_mush', x: 80, z: 50, label: '蘑菇王座' }],
    portals: [{ id: 'west', x: -162, z: 0, to: 'forest', toPortal: 'east', label: '→ 迷霧森林' }],
    npcs: [
      { id: 'botanist', name: '菇菇博士', title: '蘑菇研究家', model: 'Mage', x: -138, z: 8, yaw: -1.4, idle: '這裡的孢子會讓人頭昏，戰鬥時別站在黃色雲霧裡喔。' },
    ],
    start: [-150, 0],
  },

  snowfield: {
    id: 'snowfield', name: '冰晶雪原', subtitle: '冰岩魔像守護的永凍之地', recLevel: 'Lv.16–24', minLevel: 13, seed: 89,
    size: 460, playRadius: 185, base: 1.6, amp: 14, hills: 6,
    flats: [{ x: 0, z: 175, r0: 10, r1: 24, h: 3 }, { x: 0, z: -70, r0: 20, r1: 38, h: 4 }, { x: 0, z: -175, r0: 10, r1: 24, h: 4 }],
    lakes: [{ x: -80, z: 40, r: 26 }],
    paths: [P(0, 177, 20, 60), P(20, 60, 0, -70), P(0, -70, 0, -177)],
    palette: { grassA: '#eef5ff', grassB: '#dbe9fb', grassDark: '#c4d6ef', path: '#c9d3e6', plaza: '#e6edf8', rock: '#a7b4cc', bladeBase: '#9fb8d6', bladeTip: '#ffffff' },
    sky: { top: '#7fb6ff', mid: '#d6e8ff', bottom: '#fff4fb', fog: '#e4eeff', fogNear: 70, fogFar: 300, hemi: '#f0f6ff', ground: '#c6d8f0', sun: 2.2 },
    foliage: { trees: 300, cluster: 0.1, sakura: 0, leaf: '#f4f8ff', leafHue: [0.58, 0.35, 0.92], rocks: 160, flowers: 500, petals: false, particles: 'snow',
      flowerColors: ['#bfe8ff', '#ffffff'],
      props: [{ kind: 'crystal', count: 90, color: '#9fe3ff', color2: '#5fc8ff' }] },
    ruins: [{ x: 0, z: -70, n: 10, glow: '#7fd4ff' }],
    spawnOrigin: [0, 177],
    bands: [
      { d: 100, pool: ['slime_ice', 'slime_ice', 'ghost_snow'] },
      { d: 200, pool: ['slime_ice', 'ghost_snow', 'golem_ice'] },
      { d: 1e9, pool: ['golem_ice', 'skel_frost', 'ghost_snow'] },
    ],
    maxMonsters: 14,
    bosses: [{ id: 'boss_golem', x: 0, z: -70, label: '冰晶祭壇' }],
    portals: [
      { id: 'south', x: 0, z: 177, to: 'graveyard', toPortal: 'east', label: '→ 亡靈墓地' },
      { id: 'north', x: 0, z: -177, to: 'starshrine', toPortal: 'south', label: '→ 星之神殿' },
    ],
    npcs: [
      { id: 'traveler', name: '席拉', title: '雪地旅人', model: 'Rogue_Hooded', x: 12, z: 158, yaw: 3, idle: '好冷……北邊的祭壇一直傳來地鳴聲。' },
    ],
    start: [0, 165],
  },

  starshrine: {
    id: 'starshrine', name: '星之神殿', subtitle: '星夜魔女沉睡的天空遺跡', recLevel: 'Lv.24–30', minLevel: 20, seed: 97,
    size: 400, playRadius: 160, base: 2, amp: 9, hills: 4,
    flats: [{ x: 0, z: 152, r0: 10, r1: 24, h: 3 }, { x: 0, z: -60, r0: 24, r1: 40, h: 3 }],
    lakes: [{ x: 70, z: 50, r: 18 }, { x: -70, z: 40, r: 18 }],
    paths: [P(0, 152, 0, 20), P(0, 20, 0, -60)],
    palette: { grassA: '#6f78b8', grassB: '#8b8fd0', grassDark: '#4f5794', path: '#d8cdea', plaza: '#e8def5', rock: '#9b8fc4', bladeBase: '#3e4688', bladeTip: '#b8a8ff' },
    sky: { top: '#141a46', mid: '#4a3f8f', bottom: '#ff9fd0', fog: '#5a4f99', fogNear: 60, fogFar: 260, hemi: '#c0b4ff', ground: '#4a4f8a', sun: 1.5 },
    foliage: { trees: 120, cluster: 0.2, sakura: 0.6, leaf: '#b8a8ff', leafHue: [0.72, 0.5, 0.7], rocks: 120, flowers: 2600, petals: false, particles: 'star',
      flowerColors: ['#fff3a8', '#ffffff', '#ff9ef0', '#9fe3ff'],
      props: [{ kind: 'crystal', count: 110, color: '#ffe27a', color2: '#ff9ef0' }] },
    ruins: [{ x: 0, z: -60, n: 14, glow: '#ff9ef0' }, { x: 0, z: 20, n: 6, glow: '#ffe27a' }],
    spawnOrigin: [0, 152],
    bands: [
      { d: 90, pool: ['slime_star', 'ghost_star', 'slime_star'] },
      { d: 1e9, pool: ['ghost_star', 'golem_star', 'skel_star', 'slime_star'] },
    ],
    maxMonsters: 14,
    bosses: [{ id: 'boss_witch', x: 0, z: -60, label: '星之祭壇' }],
    portals: [{ id: 'south', x: 0, z: 152, to: 'snowfield', toPortal: 'north', label: '→ 冰晶雪原' }],
    npcs: [],
    start: [0, 140],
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
