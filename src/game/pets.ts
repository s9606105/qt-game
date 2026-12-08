/**
 * MODULE: pets
 * Purpose: Data-only pet definitions — family look, colours, auto-battle skill and where each pet comes from.
 * Use case: Pet builds its model from `family`; Game reads `skill` for the auto-battle effect and `egg` for drops.
 *           Adding a pet = adding one entry here.
 */
import type { MonsterKind } from './data';

export type PetFamily = Exclude<MonsterKind, 'skeleton'> | 'cat';
/**
 * Auto-battle skills (no gesture needed):
 * heal = heals the hero, slow = slows the target, poison = poison cloud, guard = hero takes less damage,
 * bubble = shield that blocks one hit, burn = damage over time, wind = knockback and hero speed, claw = double hit.
 */
export type PetSkill = 'heal' | 'slow' | 'poison' | 'guard' | 'bubble' | 'burn' | 'wind' | 'claw';

export interface PetDef {
  id: string; name: string; family: PetFamily;
  color: string; color2: string;
  skill: PetSkill; skillName: string; desc: string;
  /** Boss pets wear a crown and hit 30% harder. */
  boss?: boolean;
  /** How to get it: a quest id, or the monster ids whose eggs hatch into it. */
  quest?: string;
  egg?: string[];
}

export const PETS: PetDef[] = [
  { id: 'mochi', name: '麻糬', family: 'cat', color: '#ffd6a0', color2: '#ff9ec7', skill: 'claw', skillName: '貓貓連擊', desc: '每 4 秒連抓兩下。', quest: 'side_cat' },
  { id: 'pudding', name: '布丁', family: 'slime', color: '#ffd27a', color2: '#ffffff', skill: 'heal', skillName: '果凍治療', desc: '每 8 秒替你回復 5% 生命。', egg: ['slime_g', 'slime_p', 'slime_b', 'slime_tox', 'slime_ice', 'slime_star', 'slime_sea', 'slime_lava', 'slime_moon'] },
  { id: 'kinoko', name: '小菇', family: 'mushroom', color: '#ff8fa0', color2: '#ffffff', skill: 'poison', skillName: '孢子毒霧', desc: '每 6 秒在目標腳下放毒霧，持續傷害周圍敵人。', egg: ['mush_s', 'mush_big'] },
  { id: 'yurei', name: '小幽', family: 'ghost', color: '#eaf6ff', color2: '#9fd8ff', skill: 'slow', skillName: '寒氣', desc: '攻擊會讓目標緩速 2 秒。', egg: ['ghost_wisp', 'ghost_snow', 'ghost_star', 'ghost_jelly', 'ghost_fire', 'ghost_wind', 'ghost_moon'] },
  { id: 'ishi', name: '小石', family: 'golem', color: '#c7d6ea', color2: '#ffd36b', skill: 'guard', skillName: '岩之守護', desc: '跟著你時，你受到的傷害減少 10%。', egg: ['golem_ice', 'golem_star', 'golem_lava', 'golem_moon'] },
  { id: 'hasami', name: '小螯', family: 'crab', color: '#ff9a7a', color2: '#fff0d8', skill: 'bubble', skillName: '泡泡護盾', desc: '每 12 秒給你一層泡泡，擋下一次攻擊。', egg: ['crab_s', 'crab_big', 'crab_moon'] },
  { id: 'kitsune', name: '小焰', family: 'fox', color: '#ffb070', color2: '#ffd060', skill: 'burn', skillName: '狐火', desc: '攻擊會讓目標燃燒，3 秒內持續受傷。', egg: ['fox_s', 'fox_moon'] },
  { id: 'wata', name: '綿綿', family: 'sheep', color: '#ffffff', color2: '#ffcfe0', skill: 'wind', skillName: '順風', desc: '攻擊會擊退目標；跟著你時移動速度 +8%。', egg: ['sheep_s', 'sheep_big'] },
  // ── first-kill boss eggs: guaranteed once per boss ──
  { id: 'queen', name: '小女王', family: 'slime', color: '#ffb0e0', color2: '#ffffff', skill: 'heal', skillName: '女王的祝福', desc: '每 8 秒替你回復 8% 生命。', boss: true, egg: ['boss_slime'] },
  { id: 'wisp', name: '亡靈小火', family: 'ghost', color: '#d8c8ff', color2: '#b07aff', skill: 'slow', skillName: '冥火', desc: '攻擊讓目標緩速 3 秒。', boss: true, egg: ['boss_skel'] },
  { id: 'mushking', name: '菇菇王子', family: 'mushroom', color: '#ff4f6d', color2: '#fff2a8', skill: 'poison', skillName: '王之孢子', desc: '每 5 秒放出大範圍毒霧。', boss: true, egg: ['boss_mush'] },
  { id: 'golemking', name: '冰晶小王', family: 'golem', color: '#dfeaff', color2: '#5fc8ff', skill: 'guard', skillName: '冰晶壁', desc: '你受到的傷害減少 15%。', boss: true, egg: ['boss_golem'] },
  { id: 'starling', name: '星星', family: 'ghost', color: '#fff3c0', color2: '#ff9ef0', skill: 'slow', skillName: '星屑', desc: '攻擊讓目標緩速 3 秒。', boss: true, egg: ['boss_witch'] },
  { id: 'crabking', name: '珊瑚小王', family: 'crab', color: '#ff4f7a', color2: '#7ff0d8', skill: 'bubble', skillName: '珊瑚護盾', desc: '每 9 秒給你一層泡泡護盾。', boss: true, egg: ['boss_crab'] },
  { id: 'nine', name: '九尾', family: 'fox', color: '#ffcf80', color2: '#ff4a20', skill: 'burn', skillName: '九尾狐火', desc: '攻擊讓目標燃燒，傷害更高。', boss: true, egg: ['boss_fox'] },
  { id: 'kumo', name: '金雲', family: 'sheep', color: '#fff4c8', color2: '#ffd84a', skill: 'wind', skillName: '天空之風', desc: '擊退目標；你的移動速度 +12%。', boss: true, egg: ['boss_sky'] },
  { id: 'tsuki', name: '小月', family: 'fox', color: '#d8c8ff', color2: '#b48aff', skill: 'burn', skillName: '月蝕之火', desc: '攻擊讓目標燃燒，傷害最高。', boss: true, egg: ['boss_moon'] },
];

export const petById = (id: string) => PETS.find(p => p.id === id);
/** Which pet an egg dropped by this monster hatches into. */
export const petForMonster = (monsterId: string) => PETS.find(p => p.egg?.includes(monsterId));

export const PET_MAX_LEVEL = 100;
/** Evolution stages: size and accessory change at these levels. */
export const PET_EVOLVE = [20, 40];
/** Share of the hero's XP that the pet also gains (not taken away from the hero). */
export const PET_XP_SHARE = 0.3;
/** Chance for a non-boss monster to drop an egg of a pet the player doesn't have yet. */
export const EGG_CHANCE = 0.012;
export const petStage = (level: number) => (level >= PET_EVOLVE[1] ? 2 : level >= PET_EVOLVE[0] ? 1 : 0);
/**
 * Pet attack damage. Scales with the hero's attack so a freshly hatched pet is still useful at any hero level,
 * and with its own level so raising it matters: 20% of hero ATK at Lv.1 → 49% at Lv.50 → 64% at Lv.100 (Boss pets ×1.3).
 * Growth halves after Lv.50 so a maxed pet stays a helper, not a second hero.
 * Time: O(1)
 */
export const petAtk = (def: PetDef, level: number, heroAtk: number) => Math.round(heroAtk * (0.2 + 0.006 * (Math.min(level, 50) - 1) + 0.003 * Math.max(0, level - 50)) * (def.boss ? 1.3 : 1));
