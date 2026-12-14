/**
 * MODULE: maps
 * Purpose: Data-only definitions of every map: terrain shape, palette, foliage, monster bands, bosses, portals, NPCs.
 * Use case: World.load(def) builds the scene from this; Game reads spawns/portals; quests reference map + NPC ids.
 *           Adding a map = adding one entry here (no engine code), which is also the shape a server would send later.
 */

export type MapId = 'village' | 'meadow' | 'forest' | 'graveyard' | 'swamp' | 'snowfield' | 'starshrine'
  | 'coralbay' | 'volcano' | 'skycity' | 'abyss'
  | 'dunes' | 'jungle' | 'crystal' | 'underworld' | 'heaven'
  | 'tower' | RiftId;

/** v2.3 秘境 arenas: one per field boss (rules + rewards in game/dungeon.ts). */
export type RiftId = 'rift_jelly' | 'rift_spore' | 'rift_crypt' | 'rift_frost' | 'rift_mirror' | 'rift_coral' | 'rift_shrine'
  | 'rift_fort' | 'rift_eclipse' | 'rift_tomb' | 'rift_heart' | 'rift_core' | 'rift_styx' | 'rift_genesis';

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
    particles?: 'petal' | 'snow' | 'spore' | 'star' | 'bubble' | 'ember' | 'feather' | 'moon';
    /** signature scenery so each map reads differently at a glance */
    props?: { kind: 'mushroom' | 'crystal' | 'coral' | 'cloud'; count: number; color: string; color2: string }[];
    flowerColors?: string[] };
  village?: boolean;
  /** Lake look: deep/shallow colours (sea, lava, void). Defaults to clear blue. */
  water?: { deep: string; light: string };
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
  /** Instanced map (試煉之塔): no portals in, entered from an NPC; Game drives its spawns. */
  instance?: boolean;
}

const P = (ax: number, az: number, bx: number, bz: number): Seg => ({ a: [ax, az], b: [bx, bz] });

const FIELD_MAPS: Record<Exclude<MapId, RiftId>, MapDef> = {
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
      { id: 'petkeeper', name: '小桃', title: '寵物屋', model: 'Rogue_Hooded', scale: 0.85, x: -16, z: -2, yaw: 1.3, idle: '寵物屋歡迎你～' },
      { id: 'kid', name: '小葵', title: '村裡的小孩', model: 'Rogue_Hooded', scale: 0.72, x: -12, z: 10, yaw: 2.4, idle: '我長大也要當冒險者！' },
      { id: 'tower', name: '諾娃', title: '試煉之塔', model: 'Mage', x: 16, z: 12, yaw: -2.2, idle: '試煉之塔會配合你的等級，準備好再來找我。' },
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
    id: 'graveyard', name: '亡靈墓地', subtitle: '亡靈騎士王沉睡之地', recLevel: 'Lv.9–14', minLevel: 9, seed: 53,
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
    portals: [
      { id: 'south', x: 0, z: 152, to: 'snowfield', toPortal: 'north', label: '→ 冰晶雪原' },
      { id: 'north', x: 0, z: -150, to: 'coralbay', toPortal: 'south', label: '→ 珊瑚海灣' },
    ],
    npcs: [],
    start: [0, 140],
  },

  // ───────── v1.6: Lv.30–50 ─────────
  coralbay: {
    id: 'coralbay', name: '珊瑚海灣', subtitle: '寄居蟹與水母漂流的南國海岸', recLevel: 'Lv.30–36', minLevel: 28, seed: 113,
    size: 460, playRadius: 180, base: 1.2, amp: 6, hills: 3,
    flats: [{ x: 0, z: 168, r0: 10, r1: 24, h: 2 }, { x: -30, z: -80, r0: 22, r1: 38, h: 2 }, { x: 0, z: -168, r0: 10, r1: 24, h: 2 }],
    lakes: [{ x: 115, z: -10, r: 55 }, { x: 70, z: 100, r: 30 }, { x: -120, z: 60, r: 22 }],
    paths: [P(0, 170, -20, 60), P(-20, 60, -30, -80), P(-30, -80, 0, -170)],
    palette: { grassA: '#f9dcae', grassB: '#f4cf98', grassDark: '#e2b47c', path: '#fff0d6', plaza: '#fff4e2', rock: '#d8ac84', bladeBase: '#5cb886', bladeTip: '#c8f5a8' },
    sky: { top: '#2f9cff', mid: '#9fe0ff', bottom: '#fff1d6', fog: '#bfe6ff', fogNear: 90, fogFar: 340, hemi: '#fff2dc', ground: '#e8c898', sun: 2.2 },
    foliage: { trees: 150, cluster: 0.15, sakura: 0, leaf: '#4fcf8a', leafHue: [0.38, 0.55, 0.5], rocks: 110, flowers: 700, petals: false, particles: 'bubble',
      flowerColors: ['#ff9ec7', '#ffffff', '#7fe8ff'],
      props: [{ kind: 'coral', count: 110, color: '#ff7aa8', color2: '#ffb8d0' }, { kind: 'coral', count: 60, color: '#5fe0d0', color2: '#b8fff0' }] },
    water: { deep: '#1a8fd8', light: '#6fe8e8' },
    ruins: [{ x: -30, z: -80, n: 10, glow: '#7fffe0' }],
    spawnOrigin: [0, 170],
    bands: [
      { d: 110, pool: ['crab_s', 'slime_sea', 'crab_s'] },
      { d: 220, pool: ['crab_s', 'ghost_jelly', 'slime_sea', 'crab_big'] },
      { d: 1e9, pool: ['crab_big', 'ghost_jelly', 'crab_s'] },
    ],
    maxMonsters: 14,
    bosses: [{ id: 'boss_crab', x: -30, z: -80, label: '珊瑚王座' }],
    portals: [
      { id: 'south', x: 0, z: 170, to: 'starshrine', toPortal: 'north', label: '→ 星之神殿' },
      { id: 'north', x: 0, z: -170, to: 'volcano', toPortal: 'south', label: '→ 熔岩火山' },
    ],
    npcs: [
      { id: 'diver', name: '珊娜', title: '海女', model: 'Rogue_Hooded', x: -14, z: 150, yaw: 2.6, idle: '浪花好舒服～不過小心寄居蟹，牠們縮進殼裡時什麼都打不動。' },
    ],
    start: [0, 158],
  },

  volcano: {
    id: 'volcano', name: '熔岩火山', subtitle: '九尾焰狐盤踞的灼熱山脈', recLevel: 'Lv.36–42', minLevel: 33, seed: 131,
    size: 440, playRadius: 172, base: 2.4, amp: 18, hills: 7,
    flats: [{ x: 0, z: 162, r0: 10, r1: 24, h: 4 }, { x: 0, z: -80, r0: 22, r1: 40, h: 6 }, { x: 0, z: -162, r0: 10, r1: 24, h: 6 }],
    lakes: [{ x: -85, z: 20, r: 26 }, { x: 80, z: -20, r: 22 }, { x: 60, z: 100, r: 14 }],
    paths: [P(0, 164, -10, 60), P(-10, 60, 0, -80), P(0, -80, 0, -164)],
    palette: { grassA: '#8a6a5e', grassB: '#9a7462', grassDark: '#5e4642', path: '#b88e70', plaza: '#c49a7c', rock: '#5e4848', bladeBase: '#4e3a34', bladeTip: '#ffa860' },
    sky: { top: '#2a0e14', mid: '#8a3020', bottom: '#ffb070', fog: '#7a3a28', fogNear: 60, fogFar: 260, hemi: '#ffd0b0', ground: '#6a4a3c', sun: 1.9 },
    foliage: { trees: 90, cluster: 0.1, sakura: 0, leaf: '#ff8a4a', leafHue: [0.05, 0.7, 0.55], rocks: 300, flowers: 400, petals: false, bareTrees: 0.7, particles: 'ember',
      flowerColors: ['#ff6a20', '#ffd060'],
      props: [{ kind: 'crystal', count: 100, color: '#3a2030', color2: '#ff6a20' }] },
    water: { deep: '#ff3a10', light: '#ffd040' },
    ruins: [{ x: 0, z: -80, n: 12, glow: '#ff7a30' }],
    spawnOrigin: [0, 164],
    bands: [
      { d: 100, pool: ['fox_s', 'slime_lava', 'fox_s'] },
      { d: 200, pool: ['fox_s', 'ghost_fire', 'slime_lava', 'golem_lava'] },
      { d: 1e9, pool: ['golem_lava', 'ghost_fire', 'fox_s'] },
    ],
    maxMonsters: 14,
    bosses: [{ id: 'boss_fox', x: 0, z: -80, label: '狐火神社' }],
    portals: [
      { id: 'south', x: 0, z: 164, to: 'coralbay', toPortal: 'north', label: '→ 珊瑚海灣' },
      { id: 'north', x: 0, z: -164, to: 'skycity', toPortal: 'south', label: '→ 雲上天空城' },
    ],
    npcs: [
      { id: 'smith', name: '葛倫', title: '火山鍛冶師', model: 'Barbarian', x: 14, z: 146, yaw: -2.6, idle: '這裡的火狐跑過的地方都會燒起來，別跟在牠屁股後面追！' },
    ],
    start: [0, 152],
  },

  skycity: {
    id: 'skycity', name: '雲上天空城', subtitle: '漂浮在雲海上的騎士之城', recLevel: 'Lv.42–48', minLevel: 39, seed: 149,
    size: 440, playRadius: 172, base: 3, amp: 7, hills: 4,
    flats: [{ x: 0, z: 162, r0: 10, r1: 24, h: 4 }, { x: 0, z: -75, r0: 26, r1: 44, h: 5 }, { x: 0, z: 40, r0: 14, r1: 26, h: 4 }, { x: 0, z: -162, r0: 10, r1: 24, h: 5 }],
    lakes: [{ x: -90, z: -30, r: 20 }, { x: 95, z: 30, r: 20 }],
    paths: [P(0, 164, 0, 40), P(0, 40, 0, -75), P(0, -75, 0, -164)],
    palette: { grassA: '#a8e8b4', grassB: '#98dcc4', grassDark: '#74bf9a', path: '#fff0c4', plaza: '#fff8e6', rock: '#d8ccf4', bladeBase: '#5cbf88', bladeTip: '#e8fff0' },
    sky: { top: '#3a9cff', mid: '#bfe2ff', bottom: '#fff8ea', fog: '#d4ecff', fogNear: 100, fogFar: 380, hemi: '#f0f8ff', ground: '#c8e4f4', sun: 2.1 },
    foliage: { trees: 140, cluster: 0.25, sakura: 0.35, leaf: '#9fe8b8', leafHue: [0.4, 0.45, 0.72], rocks: 80, flowers: 2200, petals: false, particles: 'feather',
      flowerColors: ['#fff3a8', '#ffffff', '#ffd0e8'],
      props: [{ kind: 'cloud', count: 70, color: '#ffffff', color2: '#ffe8b0' }] },
    water: { deep: '#7fc8ff', light: '#ffffff' },
    ruins: [{ x: 0, z: -75, n: 14, glow: '#ffe27a' }, { x: 0, z: 40, n: 8, glow: '#ffffff' }],
    spawnOrigin: [0, 164],
    bands: [
      { d: 100, pool: ['sheep_s', 'ghost_wind', 'sheep_s'] },
      { d: 210, pool: ['sheep_s', 'skel_sky', 'ghost_wind'] },
      { d: 1e9, pool: ['skel_sky', 'sheep_big', 'ghost_wind'] },
    ],
    maxMonsters: 14,
    bosses: [{ id: 'boss_sky', x: 0, z: -75, label: '天空王座' }],
    portals: [
      { id: 'south', x: 0, z: 164, to: 'volcano', toPortal: 'north', label: '→ 熔岩火山' },
      { id: 'north', x: 0, z: -164, to: 'abyss', toPortal: 'south', label: '→ 月影深淵' },
    ],
    npcs: [
      { id: 'squire', name: '艾琳', title: '見習天空騎士', model: 'Knight', x: 12, z: 146, yaw: -2.8, idle: '騎士團長大人他……自從月蝕那天起就變得好奇怪。' },
    ],
    start: [0, 152],
  },

  abyss: {
    id: 'abyss', name: '月影深淵', subtitle: '月蝕女王沉睡的世界盡頭', recLevel: 'Lv.48–50', minLevel: 45, seed: 167,
    size: 400, playRadius: 158, base: 2, amp: 10, hills: 5,
    flats: [{ x: 0, z: 148, r0: 10, r1: 24, h: 3 }, { x: 0, z: -60, r0: 26, r1: 44, h: 3 }, { x: 0, z: -148, r0: 10, r1: 24, h: 3 }],
    lakes: [{ x: -75, z: 40, r: 22 }, { x: 75, z: 40, r: 22 }, { x: 0, z: 60, r: 14 }],
    paths: [P(0, 150, 20, 60), P(20, 60, 0, -60), P(0, -60, 0, -150)],
    palette: { grassA: '#5a4a8a', grassB: '#6a58a0', grassDark: '#3a2f60', path: '#8a7ab8', plaza: '#9a8ac8', rock: '#4a3f70', bladeBase: '#3a2e68', bladeTip: '#b89aff' },
    sky: { top: '#0a0420', mid: '#3a1a6a', bottom: '#a050c0', fog: '#3a2a62', fogNear: 60, fogFar: 250, hemi: '#c8b4ff', ground: '#4a3a78', sun: 1.5 },
    foliage: { trees: 100, cluster: 0.2, sakura: 0.3, leaf: '#8a6aff', leafHue: [0.74, 0.55, 0.55], rocks: 160, flowers: 1600, petals: false, bareTrees: 0.4, particles: 'moon',
      flowerColors: ['#c79bff', '#ffffff', '#ff9ef0'],
      props: [{ kind: 'crystal', count: 120, color: '#5a3a9a', color2: '#c79bff' }] },
    water: { deep: '#1a0848', light: '#9a6aff' },
    ruins: [{ x: 0, z: -60, n: 16, glow: '#c79bff' }],
    spawnOrigin: [0, 150],
    bands: [
      { d: 90, pool: ['slime_moon', 'crab_moon', 'ghost_moon'] },
      { d: 1e9, pool: ['fox_moon', 'ghost_moon', 'golem_moon', 'crab_moon', 'slime_moon'] },
    ],
    maxMonsters: 15,
    bosses: [{ id: 'boss_moon', x: 0, z: -60, label: '月蝕祭壇' }],
    portals: [
      { id: 'south', x: 0, z: 150, to: 'skycity', toPortal: 'north', label: '→ 雲上天空城' },
      { id: 'north', x: 0, z: -150, to: 'dunes', toPortal: 'south', label: '→ 黃金沙丘' },
    ],
    npcs: [
      { id: 'miko', name: '月見', title: '月之巫女', model: 'Mage', x: -12, z: 134, yaw: 2.4, idle: '月亮被吃掉的那天，封印就鬆動了……' },
    ],
    start: [0, 138],
  },

  // ── v2.0: Lv.50 → 100. Same layout rule as 月影深淵: arrive in the south, boss arena in the middle-north,
  //    next map through the north gate. Each map has its own palette, particles and props so it reads at a glance.
  dunes: {
    id: 'dunes', name: '黃金沙丘', subtitle: '法老沉睡的沙之王國', recLevel: 'Lv.50–60', minLevel: 50, seed: 181,
    size: 420, playRadius: 166, base: 2, amp: 14, hills: 6,
    flats: [{ x: 0, z: 152, r0: 10, r1: 24, h: 3 }, { x: 0, z: -70, r0: 26, r1: 44, h: 4 }, { x: 0, z: -152, r0: 10, r1: 24, h: 4 }],
    lakes: [{ x: 70, z: 40, r: 16 }],
    paths: [P(0, 154, -20, 50), P(-20, 50, 0, -70), P(0, -70, 0, -154)],
    palette: { grassA: '#e8c88a', grassB: '#f0d49a', grassDark: '#c8a068', path: '#d8b070', plaza: '#f0dcb0', rock: '#b89068', bladeBase: '#a88850', bladeTip: '#ffe8a0' },
    sky: { top: '#3a8aff', mid: '#a8d8ff', bottom: '#ffe0b0', fog: '#f0d8b0', fogNear: 80, fogFar: 300, hemi: '#fff0d0', ground: '#d8b880', sun: 2.6 },
    foliage: { trees: 30, cluster: 0.4, sakura: 0, leaf: '#8ac85a', leafHue: [0.25, 0.5, 0.45], rocks: 220, flowers: 300, petals: false, bareTrees: 0.6, particles: 'ember',
      flowerColors: ['#ffd06a', '#ff8a4a'],
      props: [{ kind: 'crystal', count: 90, color: '#c89a5a', color2: '#ffe27a' }] },
    water: { deep: '#2ab8c8', light: '#b8fff0' },
    ruins: [{ x: 0, z: -70, n: 16, glow: '#ffd36b' }, { x: -80, z: 60, n: 8, glow: '#ffe8a0' }],
    spawnOrigin: [0, 152],
    bands: [
      { d: 90, pool: ['slime_sand', 'crab_scorp', 'fox_sand'] },
      { d: 190, pool: ['fox_sand', 'skel_mummy', 'ghost_mirage', 'crab_scorp'] },
      { d: 1e9, pool: ['skel_mummy', 'ghost_mirage', 'golem_sand'] },
    ],
    maxMonsters: 15,
    bosses: [{ id: 'boss_pharaoh', x: 0, z: -70, label: '黃金金字塔' }],
    portals: [
      { id: 'south', x: 0, z: 154, to: 'abyss', toPortal: 'north', label: '→ 月影深淵' },
      { id: 'north', x: 0, z: -154, to: 'jungle', toPortal: 'south', label: '→ 翡翠密林' },
    ],
    npcs: [
      { id: 'merchant', name: '莎拉', title: '沙漠商人', model: 'Rogue_Hooded', x: 14, z: 140, yaw: -2.6, idle: '金字塔裡的寶物？想都別想，法老的詛咒可不是開玩笑的。' },
    ],
    start: [0, 142],
  },

  jungle: {
    id: 'jungle', name: '翡翠密林', subtitle: '古樹之王守護的原始森林', recLevel: 'Lv.60–70', minLevel: 58, seed: 193,
    size: 420, playRadius: 166, base: 2, amp: 12, hills: 7,
    flats: [{ x: 0, z: 152, r0: 10, r1: 24, h: 3 }, { x: 0, z: -70, r0: 26, r1: 44, h: 3 }, { x: 0, z: -152, r0: 10, r1: 24, h: 3 }],
    lakes: [{ x: -80, z: 30, r: 20 }, { x: 85, z: -30, r: 16 }],
    paths: [P(0, 154, 25, 60), P(25, 60, 0, -70), P(0, -70, 0, -154)],
    palette: { grassA: '#3aa85a', grassB: '#4ac06a', grassDark: '#1e6a3a', path: '#8a7a4a', plaza: '#a8a070', rock: '#5a6a5a', bladeBase: '#1e5a2a', bladeTip: '#9aff6a' },
    sky: { top: '#2a7a6a', mid: '#8ad8b0', bottom: '#e0ffd0', fog: '#7ac89a', fogNear: 50, fogFar: 220, hemi: '#d0ffe0', ground: '#3a8a4a', sun: 2.0 },
    foliage: { trees: 260, cluster: 0.6, sakura: 0, leaf: '#3ac85a', leafHue: [0.33, 0.6, 0.45], rocks: 80, flowers: 1800, petals: false, particles: 'spore',
      flowerColors: ['#ff6aa8', '#ffe36b', '#7affff'],
      props: [{ kind: 'mushroom', count: 80, color: '#ff8a4a', color2: '#fff0a8' }] },
    water: { deep: '#1a6a5a', light: '#7affc8' },
    ruins: [{ x: 0, z: -70, n: 12, glow: '#7aff9a' }],
    spawnOrigin: [0, 152],
    bands: [
      { d: 90, pool: ['mush_jungle', 'slime_vine', 'fox_leaf'] },
      { d: 190, pool: ['fox_leaf', 'ghost_firefly', 'sheep_moss', 'slime_vine'] },
      { d: 1e9, pool: ['ghost_firefly', 'sheep_moss', 'golem_moss'] },
    ],
    maxMonsters: 15,
    bosses: [{ id: 'boss_treant', x: 0, z: -70, label: '古樹之心' }],
    portals: [
      { id: 'south', x: 0, z: 154, to: 'dunes', toPortal: 'north', label: '→ 黃金沙丘' },
      { id: 'north', x: 0, z: -154, to: 'crystal', toPortal: 'south', label: '→ 水晶洞窟' },
    ],
    npcs: [
      { id: 'ranger', name: '綠葉', title: '精靈獵人', model: 'Rogue_Hooded', x: -14, z: 140, yaw: 2.6, idle: '古樹王以前很溫柔的……是黑暗的力量讓它發狂了。' },
    ],
    start: [0, 142],
  },

  crystal: {
    id: 'crystal', name: '水晶洞窟', subtitle: '閃耀著七彩光芒的地底世界', recLevel: 'Lv.70–80', minLevel: 68, seed: 211,
    size: 400, playRadius: 158, base: 2, amp: 16, hills: 8,
    flats: [{ x: 0, z: 148, r0: 10, r1: 24, h: 3 }, { x: 0, z: -60, r0: 26, r1: 44, h: 3 }, { x: 0, z: -148, r0: 10, r1: 24, h: 3 }],
    lakes: [{ x: 70, z: 50, r: 20 }, { x: -70, z: -10, r: 18 }],
    paths: [P(0, 150, -15, 50), P(-15, 50, 0, -60), P(0, -60, 0, -150)],
    palette: { grassA: '#4a5a8a', grassB: '#5a6aa0', grassDark: '#2a3460', path: '#8a9ac8', plaza: '#a8b8e0', rock: '#3a4070', bladeBase: '#2a3468', bladeTip: '#8ae8ff' },
    sky: { top: '#0a1030', mid: '#2a3a7a', bottom: '#7a9aff', fog: '#2a3a6a', fogNear: 50, fogFar: 230, hemi: '#c0d8ff', ground: '#3a4a7a', sun: 1.6 },
    foliage: { trees: 40, cluster: 0.2, sakura: 0, leaf: '#8ab8ff', leafHue: [0.6, 0.6, 0.6], rocks: 200, flowers: 900, petals: false, bareTrees: 0.8, particles: 'star',
      flowerColors: ['#8ae8ff', '#d08aff', '#ffffff'],
      props: [{ kind: 'crystal', count: 220, color: '#5a7aff', color2: '#c8f0ff' }, { kind: 'crystal', count: 80, color: '#8a4aff', color2: '#ff9af0' }] },
    water: { deep: '#1a2a8a', light: '#8ae8ff' },
    ruins: [{ x: 0, z: -60, n: 14, glow: '#8ae8ff' }],
    spawnOrigin: [0, 148],
    bands: [
      { d: 90, pool: ['slime_crystal', 'crab_crystal', 'ghost_prism'] },
      { d: 180, pool: ['ghost_prism', 'skel_miner', 'mush_glow', 'crab_crystal'] },
      { d: 1e9, pool: ['skel_miner', 'mush_glow', 'golem_crystal'] },
    ],
    maxMonsters: 15,
    bosses: [{ id: 'boss_crystal', x: 0, z: -60, label: '水晶王座' }],
    portals: [
      { id: 'south', x: 0, z: 150, to: 'jungle', toPortal: 'north', label: '→ 翡翠密林' },
      { id: 'north', x: 0, z: -150, to: 'underworld', toPortal: 'south', label: '→ 冥界幽谷' },
    ],
    npcs: [
      { id: 'miner', name: '鐵錘', title: '老礦工', model: 'Barbarian', x: 14, z: 136, yaw: -2.6, idle: '這裡的水晶會吸收魔力，越深處的怪物越強。' },
    ],
    start: [0, 138],
  },

  underworld: {
    id: 'underworld', name: '冥界幽谷', subtitle: '亡魂徘徊的冥河彼岸', recLevel: 'Lv.80–90', minLevel: 78, seed: 223,
    size: 400, playRadius: 158, base: 2, amp: 12, hills: 6,
    flats: [{ x: 0, z: 148, r0: 10, r1: 24, h: 3 }, { x: 0, z: -60, r0: 26, r1: 44, h: 3 }, { x: 0, z: -148, r0: 10, r1: 24, h: 3 }],
    lakes: [{ x: -60, z: 60, r: 24 }, { x: 70, z: 0, r: 22 }, { x: -40, z: -100, r: 14 }],
    paths: [P(0, 150, 10, 60), P(10, 60, 0, -60), P(0, -60, 0, -150)],
    palette: { grassA: '#3a2a3a', grassB: '#4a3048', grassDark: '#20141e', path: '#6a4a5a', plaza: '#7a5a6a', rock: '#2a1e2a', bladeBase: '#2a1a28', bladeTip: '#ff5a7a' },
    sky: { top: '#0a0208', mid: '#3a0a20', bottom: '#8a2a4a', fog: '#2a0a1a', fogNear: 45, fogFar: 220, hemi: '#ffb0c8', ground: '#3a1a2a', sun: 1.3 },
    foliage: { trees: 80, cluster: 0.2, sakura: 0, leaf: '#6a2a4a', leafHue: [0.92, 0.5, 0.35], rocks: 220, flowers: 700, petals: false, bareTrees: 0.9, particles: 'ember',
      flowerColors: ['#ff3a5a', '#7affc8'],
      props: [{ kind: 'crystal', count: 120, color: '#2a1a2a', color2: '#7affc8' }] },
    water: { deep: '#0a3a2a', light: '#7affc8' },
    ruins: [{ x: 0, z: -60, n: 18, glow: '#7affc8' }],
    spawnOrigin: [0, 148],
    bands: [
      { d: 90, pool: ['skel_dark', 'ghost_soul', 'fox_hell'] },
      { d: 180, pool: ['fox_hell', 'slime_dark', 'skel_lich', 'ghost_soul'] },
      { d: 1e9, pool: ['slime_dark', 'skel_lich', 'golem_bone'] },
    ],
    maxMonsters: 16,
    bosses: [{ id: 'boss_hades', x: 0, z: -60, label: '冥王殿' }],
    portals: [
      { id: 'south', x: 0, z: 150, to: 'crystal', toPortal: 'north', label: '→ 水晶洞窟' },
      { id: 'north', x: 0, z: -150, to: 'heaven', toPortal: 'south', label: '→ 天界神殿' },
    ],
    npcs: [
      { id: 'ferry', name: '卡戎', title: '冥河擺渡人', model: 'Mage', x: -14, z: 136, yaw: 2.6, idle: '活人來到冥界？……有意思。冥王可不會讓你輕易過去。' },
    ],
    start: [0, 138],
  },

  heaven: {
    id: 'heaven', name: '天界神殿', subtitle: '世界誕生之地・最終試煉', recLevel: 'Lv.90–100', minLevel: 88, seed: 239,
    size: 400, playRadius: 158, base: 2, amp: 8, hills: 4,
    flats: [{ x: 0, z: 148, r0: 10, r1: 24, h: 3 }, { x: 0, z: -60, r0: 28, r1: 46, h: 3 }],
    lakes: [{ x: -80, z: 20, r: 22 }, { x: 80, z: 20, r: 22 }],
    paths: [P(0, 150, 0, -60)],
    palette: { grassA: '#d8d0ff', grassB: '#ffe8c8', grassDark: '#a8a0d8', path: '#ffd27a', plaza: '#fff2c8', rock: '#b8b0d8', bladeBase: '#9a90d0', bladeTip: '#fff4d0' },
    sky: { top: '#5a9aff', mid: '#c8e0ff', bottom: '#fff0d0', fog: '#d8e4ff', fogNear: 90, fogFar: 320, hemi: '#ffffff', ground: '#e8e8f8', sun: 2.8 },
    foliage: { trees: 60, cluster: 0.1, sakura: 0.5, leaf: '#ffffff', leafHue: [0.15, 0.3, 0.9], rocks: 40, flowers: 2000, petals: true, particles: 'feather',
      flowerColors: ['#ffffff', '#ffe27a', '#8ae0ff'],
      props: [{ kind: 'cloud', count: 90, color: '#ffffff', color2: '#ffe8b0' }] },
    water: { deep: '#8ad8ff', light: '#ffffff' },
    ruins: [{ x: 0, z: -60, n: 20, glow: '#ffe27a' }, { x: 0, z: 60, n: 10, glow: '#ffffff' }],
    spawnOrigin: [0, 148],
    bands: [
      { d: 90, pool: ['sheep_angel', 'slime_holy', 'fox_celest'] },
      { d: 170, pool: ['fox_celest', 'ghost_seraph', 'skel_valk', 'slime_holy'] },
      { d: 1e9, pool: ['ghost_seraph', 'skel_valk', 'golem_titan'] },
    ],
    maxMonsters: 16,
    bosses: [{ id: 'boss_goddess', x: 0, z: -60, label: '創世祭壇' }],
    portals: [{ id: 'south', x: 0, z: 150, to: 'underworld', toPortal: 'north', label: '→ 冥界幽谷' }],
    npcs: [
      { id: 'angel', name: '艾爾', title: '守門天使', model: 'Knight', x: 14, z: 136, yaw: -2.6, idle: '這裡是一切的起點，也是一切的終點。' },
    ],
    start: [0, 138],
  },

  // ── v2.1: 試煉之塔 — a round arena floating in the sky; entered from 諾娃 in the village, spawns driven by Game ──
  tower: {
    id: 'tower', name: '試煉之塔', subtitle: '配合你的等級的副本', recLevel: '—', minLevel: 10, seed: 251, instance: true,
    size: 160, playRadius: 40, base: 3, amp: 2, hills: 1,
    flats: [{ x: 0, z: 0, r0: 34, r1: 46, h: 3 }],
    lakes: [],
    paths: [P(0, 30, 0, -30), P(-30, 0, 30, 0)],
    palette: { grassA: '#c8b8f0', grassB: '#e0d0ff', grassDark: '#8a78c0', path: '#ffd8a8', plaza: '#f0e0ff', rock: '#7a6aa8', bladeBase: '#6a5aa0', bladeTip: '#ffe0f8' },
    sky: { top: '#2a1a5a', mid: '#7a5ac8', bottom: '#ffb8e0', fog: '#a890d8', fogNear: 50, fogFar: 160, hemi: '#f0e0ff', ground: '#9a88d0', sun: 2.0 },
    foliage: { trees: 0, cluster: 0, sakura: 0.6, leaf: '#ffb8e0', leafHue: [0.9, 0.5, 0.7], rocks: 20, flowers: 500, petals: true, particles: 'star',
      flowerColors: ['#ffe27a', '#ffb8e0', '#ffffff'],
      props: [{ kind: 'crystal', count: 40, color: '#7a5ac8', color2: '#ffe27a' }] },
    ruins: [{ x: 0, z: 0, n: 16, glow: '#ffe27a' }],
    spawnOrigin: [0, 0], bands: [], maxMonsters: 0, bosses: [],
    portals: [{ id: 'exit', x: 0, z: 34, to: 'village', toPortal: 'tower', label: '→ 離開試煉之塔' }],
    npcs: [],
    start: [0, 22],
  },
};

/**
 * 秘境 arena = the tower's round floating arena dressed in its source map's palette, sky, particles and props, so each
 * one reads as "the inner sanctum of that map". Data only, like every other map.
 */
const RIFT_ARENAS: [RiftId, keyof typeof FIELD_MAPS, string, string][] = [
  ['rift_jelly', 'meadow', '果凍女王的甜點迷宮', '史萊姆女王的秘境'],
  ['rift_spore', 'swamp', '孢子王的地底菌窟', '蘑菇大王的秘境'],
  ['rift_crypt', 'graveyard', '亡靈騎士王的地下墓穴', '亡靈騎士王的秘境'],
  ['rift_frost', 'snowfield', '永凍冰晶迴廊', '冰晶魔像王的秘境'],
  ['rift_mirror', 'starshrine', '星夜魔女的鏡之迴廊', '星夜魔女的秘境'],
  ['rift_coral', 'coralbay', '沉沒的珊瑚神殿', '珊瑚蟹王的秘境'],
  ['rift_shrine', 'volcano', '焰狐神社・奧之院', '九尾焰狐的秘境'],
  ['rift_fort', 'skycity', '天空騎士團要塞', '天空騎士團長的秘境'],
  ['rift_eclipse', 'abyss', '月蝕王座・裏', '月蝕女王的秘境'],
  ['rift_tomb', 'dunes', '黃金法老的王墓', '黃金法老的秘境'],
  ['rift_heart', 'jungle', '世界樹之心', '翡翠古樹王的秘境'],
  ['rift_core', 'crystal', '晶核深淵', '晶甲蟹皇的秘境'],
  ['rift_styx', 'underworld', '冥河渡口', '冥王的秘境'],
  ['rift_genesis', 'heaven', '創世神域', '創世女神的秘境'],
];
function riftArena(id: RiftId, src: MapDef, name: string, subtitle: string, i: number): MapDef {
  const t = FIELD_MAPS.tower;
  return {
    ...t, id, name, subtitle, seed: 300 + i * 7,
    palette: src.palette, sky: { ...src.sky, fogNear: 50, fogFar: 160 }, water: src.water,
    foliage: { ...t.foliage, leaf: src.foliage.leaf, leafHue: src.foliage.leafHue, particles: src.foliage.particles ?? t.foliage.particles,
      flowerColors: src.foliage.flowerColors ?? t.foliage.flowerColors, props: src.foliage.props?.map(p => ({ ...p, count: Math.min(p.count, 40) })) ?? t.foliage.props },
    ruins: [{ x: 0, z: 0, n: 16, glow: src.ruins?.[0]?.glow ?? '#ffe27a' }],
    portals: [{ id: 'exit', x: 0, z: 34, to: 'village', toPortal: 'tower', label: `→ 離開${name}` }],
  };
}

export const MAPS: Record<MapId, MapDef> = {
  ...FIELD_MAPS,
  ...Object.fromEntries(RIFT_ARENAS.map(([id, src, name, sub], i) => [id, riftArena(id, FIELD_MAPS[src] as MapDef, name, sub, i)])) as Record<RiftId, MapDef>,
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
