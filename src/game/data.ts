/**
 * MODULE: data
 * Purpose: Pure design data — classes, skills, monsters, gesture bindings. No engine imports.
 * Use case: Balancing and content additions happen here without touching gameplay code.
 */

export type ClassId = 'knight' | 'barbarian' | 'mage' | 'rogue';
export type SkillKind = 'melee' | 'nova' | 'projectile' | 'dash' | 'buff' | 'heal' | 'rain' | 'chain' | 'meteor' | 'leap';

export interface SkillDef {
  id: string; cls: ClassId; name: string; icon: string; desc: string;
  kind: SkillKind; mp: number; cd: number;
  dmg?: number;            // multiplier of ATK per hit
  radius?: number; range?: number; count?: number; spread?: number; pierce?: boolean; speed?: number;
  ticks?: number;          // multi-hit (nova repeats / rain drops)
  duration?: number;       // buff duration
  buff?: { atk?: number; def?: number; speed?: number };
  heal?: number;           // fraction of max HP
  slow?: number;           // seconds of slow applied
  color: string; anim: string;
  starter?: boolean; tier: 0 | 1 | 2 | 3 | 4 | 5;   // drop tier (0 = starter only, 4 = Lv.30+ maps, 5 = granted by class advancement, never dropped)
  /** Tier-4 skills pick their weight explicitly: true = two-hand ultimate slot, otherwise a mid slot. */
  ult?: boolean;
  /** Class advancement (轉職): only heroes on this branch can learn/see it (tier 5). */
  branch?: string;
}

export interface ClassDef {
  id: ClassId; name: string; en: string; model: string; desc: string; color: string;
  weapons: string[];        // mesh names to keep visible; every other weapon mesh is hidden
  idle: string; run: string; hit: string; death: string;
  basic: SkillDef;          // fist gesture
  base: { hp: number; mp: number; atk: number; def: number; speed: number };
  grow: { hp: number; mp: number; atk: number; def: number };
}

const S = (s: SkillDef) => s;

export const SKILLS: SkillDef[] = [
  // ── 劍士 Knight ──
  S({ id: 'k_spin', cls: 'knight', name: '旋風斬', icon: '🌀', desc: '原地迴旋，斬擊周圍所有敵人。', kind: 'nova', mp: 10, cd: 4, dmg: 1.7, radius: 4.2, color: '#ffe680', anim: '2H_Melee_Attack_Spin', starter: true, tier: 0 }),
  S({ id: 'k_charge', cls: 'knight', name: '盾擊衝鋒', icon: '🛡️', desc: '舉盾向前衝刺，撞飛路徑上的敵人。', kind: 'dash', mp: 12, cd: 6, dmg: 1.5, range: 9, radius: 2.2, color: '#9fd4ff', anim: 'Block_Attack', starter: true, tier: 0 }),
  S({ id: 'k_wave', cls: 'knight', name: '聖光劍氣', icon: '✨', desc: '揮出貫穿的光之劍氣。', kind: 'projectile', mp: 14, cd: 3.5, dmg: 2.3, speed: 26, range: 22, radius: 1.8, pierce: true, color: '#fff3a0', anim: '1H_Melee_Attack_Slice_Horizontal', tier: 1 }),
  S({ id: 'k_guard', cls: 'knight', name: '鐵壁守護', icon: '🏰', desc: '8 秒內受到傷害減半，並回復少量生命。', kind: 'buff', mp: 18, cd: 15, duration: 8, buff: { def: 0.5 }, heal: 0.15, color: '#8fd0ff', anim: 'Blocking', tier: 1 }),
  S({ id: 'k_quake', cls: 'knight', name: '大地裂斬', icon: '⛰️', desc: '重劈地面，前方大範圍爆裂。', kind: 'meteor', mp: 22, cd: 8, dmg: 3.2, radius: 5.5, range: 5, color: '#ffb36b', anim: '2H_Melee_Attack_Chop', tier: 2 }),
  S({ id: 'k_judg', cls: 'knight', name: '天劍審判', icon: '⚔️', desc: '召喚聖劍從天而降，連續轟擊周圍。', kind: 'rain', mp: 40, cd: 20, dmg: 2.2, radius: 8, ticks: 10, color: '#fffbd0', anim: 'Cheer', tier: 3 }),
  S({ id: 'k_sanct', cls: 'knight', name: '聖域結界', icon: '🔆', desc: '展開聖光結界，連續 3 次淨化周圍並回復生命。', kind: 'nova', mp: 30, cd: 10, dmg: 1.7, radius: 7, ticks: 3, heal: 0.12, color: '#fff2a0', anim: 'Spellcast_Raise', tier: 4 }),
  S({ id: 'k_starsword', cls: 'knight', name: '星劍天降', icon: '🗡️', desc: '無數光之劍從天而降，覆蓋超大範圍。', kind: 'rain', mp: 60, cd: 24, dmg: 3.0, radius: 10, ticks: 14, color: '#fff8d8', anim: 'Cheer', tier: 4, ult: true }),
  // 轉職技能
  S({ id: 'k_aegis', cls: 'knight', branch: 'paladin', name: '聖盾領域', icon: '🛡️', desc: '10 秒內受到的傷害減半、攻擊 +20%，並回復 25% 生命。', kind: 'buff', mp: 35, cd: 16, duration: 10, buff: { def: 0.5, atk: 0.2 }, heal: 0.25, dmg: 1.5, radius: 6, color: '#fff2a0', anim: 'Blocking', tier: 5 }),
  S({ id: 'k_heaven', cls: 'knight', branch: 'paladin', name: '天堂審判', icon: '👼', desc: '天使之劍從天而降，覆蓋超大範圍。', kind: 'rain', mp: 70, cd: 26, dmg: 3.4, radius: 11, ticks: 16, color: '#fffbe0', anim: 'Cheer', tier: 5, ult: true }),
  S({ id: 'k_blades', cls: 'knight', branch: 'saint', name: '萬劍歸宗', icon: '⚔️', desc: '劍氣在最多 8 個敵人之間連斬。', kind: 'chain', mp: 30, cd: 6, dmg: 3.0, count: 8, range: 16, color: '#d8f0ff', anim: '1H_Melee_Attack_Slice_Horizontal', tier: 5 }),
  S({ id: 'k_issen', cls: 'knight', branch: 'saint', name: '一閃', icon: '🌙', desc: '瞬間斬過一直線，對路徑上所有敵人造成巨大傷害。', kind: 'dash', mp: 60, cd: 20, dmg: 9.0, range: 16, radius: 3, color: '#ffffff', anim: '1H_Melee_Attack_Stab', tier: 5, ult: true }),
  // ── 狂戰士 Barbarian ──
  S({ id: 'b_leap', cls: 'barbarian', name: '跳躍重擊', icon: '🦘', desc: '跳向敵人並砸地造成範圍傷害。', kind: 'leap', mp: 12, cd: 5, dmg: 2.0, range: 10, radius: 3.8, color: '#ff9a6b', anim: 'Jump_Full_Short', starter: true, tier: 0 }),
  S({ id: 'b_roar', cls: 'barbarian', name: '戰吼', icon: '📣', desc: '10 秒內攻擊力提升 40%，震退周圍敵人。', kind: 'buff', mp: 15, cd: 14, duration: 10, buff: { atk: 0.4 }, dmg: 0.6, radius: 5, color: '#ff6b6b', anim: 'Cheer', starter: true, tier: 0 }),
  S({ id: 'b_whirl', cls: 'barbarian', name: '迴旋斧暴', icon: '🌪️', desc: '連續旋轉 4 次，每次造成範圍傷害。', kind: 'nova', mp: 18, cd: 6, dmg: 1.0, radius: 4, ticks: 4, color: '#ffcf6b', anim: '2H_Melee_Attack_Spinning', tier: 1 }),
  S({ id: 'b_throw', cls: 'barbarian', name: '飛斧投擲', icon: '🪓', desc: '扇形擲出 3 把飛斧。', kind: 'projectile', mp: 12, cd: 3, dmg: 1.8, count: 3, spread: 0.5, speed: 22, range: 20, radius: 1.2, color: '#ffd59a', anim: 'Throw', tier: 1 }),
  S({ id: 'b_quake', cls: 'barbarian', name: '震地', icon: '💥', desc: '猛擊大地，大範圍傷害並使敵人緩速。', kind: 'nova', mp: 24, cd: 9, dmg: 2.8, radius: 6.5, slow: 3, color: '#ff8a4c', anim: '2H_Melee_Attack_Chop', tier: 2 }),
  S({ id: 'b_rage', cls: 'barbarian', name: '狂神降臨', icon: '🔥', desc: '12 秒攻擊力翻倍、移速提升，並爆發火焰。', kind: 'buff', mp: 40, cd: 25, duration: 12, buff: { atk: 1.0, speed: 0.35 }, dmg: 2.5, radius: 6, color: '#ff4040', anim: 'Cheer', tier: 3 }),
  S({ id: 'b_titan', cls: 'barbarian', name: '泰坦踏擊', icon: '🦶', desc: '高高躍起，落地震出巨大衝擊波並緩速。', kind: 'leap', mp: 30, cd: 9, dmg: 4.0, range: 14, radius: 6.5, slow: 3, color: '#ff9a4c', anim: 'Jump_Full_Short', tier: 4 }),
  S({ id: 'b_inferno', cls: 'barbarian', name: '煉獄迴旋', icon: '🌋', desc: '燃起烈焰連轉 8 圈，捲入周圍所有敵人。', kind: 'nova', mp: 60, cd: 24, dmg: 1.9, radius: 7.5, ticks: 8, color: '#ff5a2a', anim: '2H_Melee_Attack_Spinning', tier: 4, ult: true }),
  // 轉職技能
  S({ id: 'b_blood', cls: 'barbarian', branch: 'berserker', name: '血怒', icon: '🩸', desc: '12 秒攻擊 +60%、移速 +20%，並震傷周圍。', kind: 'buff', mp: 30, cd: 18, duration: 12, buff: { atk: 0.6, speed: 0.2 }, dmg: 2.0, radius: 5, color: '#ff3a3a', anim: 'Cheer', tier: 5 }),
  S({ id: 'b_ragnarok', cls: 'barbarian', branch: 'berserker', name: '諸神黃昏', icon: '☄️', desc: '躍向天空，帶著隕石之力砸向目標區域。', kind: 'meteor', mp: 65, cd: 24, dmg: 11, radius: 9, range: 14, color: '#ff6a2a', anim: '2H_Melee_Attack_Chop', tier: 5, ult: true }),
  S({ id: 'b_command', cls: 'barbarian', branch: 'warlord', name: '號令', icon: '🚩', desc: '12 秒受到傷害 −40%、攻擊 +20%，並擊退周圍敵人。', kind: 'buff', mp: 30, cd: 18, duration: 12, buff: { def: 0.4, atk: 0.2 }, dmg: 1.2, radius: 7, color: '#ffcf6b', anim: 'Cheer', tier: 5 }),
  S({ id: 'b_rift', cls: 'barbarian', branch: 'warlord', name: '大地崩裂', icon: '🌋', desc: '連續 5 次震裂大地，大範圍傷害並緩速。', kind: 'nova', mp: 65, cd: 24, dmg: 2.4, radius: 9, ticks: 5, slow: 4, color: '#ff9a4c', anim: '2H_Melee_Attack_Chop', tier: 5, ult: true }),
  // ── 魔法師 Mage ──
  S({ id: 'm_fire', cls: 'mage', name: '火球術', icon: '🔥', desc: '發射會爆炸的火球。', kind: 'projectile', mp: 10, cd: 2.5, dmg: 2.0, speed: 20, range: 24, radius: 2.8, color: '#ff8a3c', anim: 'Spellcast_Shoot', starter: true, tier: 0 }),
  S({ id: 'm_frost', cls: 'mage', name: '冰霜新星', icon: '❄️', desc: '冰環擴散，傷害並緩速周圍敵人。', kind: 'nova', mp: 14, cd: 6, dmg: 1.3, radius: 5.5, slow: 3, color: '#9fe7ff', anim: 'Spellcast_Raise', starter: true, tier: 0 }),
  S({ id: 'm_chain', cls: 'mage', name: '連鎖閃電', icon: '⚡', desc: '閃電在最多 5 個敵人之間跳躍。', kind: 'chain', mp: 16, cd: 4, dmg: 1.9, count: 5, range: 16, color: '#d4b8ff', anim: 'Spellcast_Shoot', tier: 1 }),
  S({ id: 'm_heal', cls: 'mage', name: '治癒之光', icon: '💖', desc: '回復 40% 最大生命。', kind: 'heal', mp: 20, cd: 12, heal: 0.4, color: '#a0ffb8', anim: 'Spellcast_Long', tier: 1 }),
  S({ id: 'm_meteor', cls: 'mage', name: '隕石術', icon: '☄️', desc: '召喚隕石砸向目標區域。', kind: 'meteor', mp: 28, cd: 9, dmg: 4.2, radius: 5.5, range: 16, color: '#ff6a3c', anim: 'Spellcast_Long', tier: 2 }),
  S({ id: 'm_star', cls: 'mage', name: '星辰風暴', icon: '🌠', desc: '無數星辰墜落，覆蓋大範圍。', kind: 'rain', mp: 45, cd: 22, dmg: 1.8, radius: 9, ticks: 16, color: '#b8a0ff', anim: 'Spellcasting', tier: 3 }),
  S({ id: 'm_blizzard', cls: 'mage', name: '暴風雪', icon: '🌨️', desc: '召喚暴風雪，冰晶持續落下並緩速敵人。', kind: 'rain', mp: 34, cd: 11, dmg: 1.3, radius: 8, ticks: 14, slow: 2, color: '#bfefff', anim: 'Spellcasting', tier: 4 }),
  S({ id: 'm_eclipse', cls: 'mage', name: '月蝕魔砲', icon: '🌑', desc: '凝聚月蝕之力，對目標區域造成毀滅性爆炸。', kind: 'meteor', mp: 65, cd: 24, dmg: 9.0, radius: 8.5, range: 18, color: '#c79bff', anim: 'Spellcast_Long', tier: 4, ult: true }),
  // 轉職技能
  S({ id: 'm_prism', cls: 'mage', branch: 'archmage', name: '稜光射線', icon: '🔷', desc: '射出貫穿一切的七彩光束。', kind: 'projectile', mp: 30, cd: 5, dmg: 5.5, speed: 50, range: 34, radius: 1.8, pierce: true, color: '#b8e8ff', anim: 'Spellcast_Shoot', tier: 5 }),
  S({ id: 'm_cosmos', cls: 'mage', branch: 'archmage', name: '宇宙終焉', icon: '🌌', desc: '撕開星空，無數流星覆蓋超大範圍。', kind: 'rain', mp: 80, cd: 26, dmg: 2.8, radius: 11.5, ticks: 26, color: '#c8a8ff', anim: 'Spellcasting', tier: 5, ult: true }),
  S({ id: 'm_stop', cls: 'mage', branch: 'chrono', name: '時間凍結', icon: '⏳', desc: '凍結周圍的時間：大範圍傷害並讓敵人緩速 5 秒。', kind: 'nova', mp: 30, cd: 9, dmg: 2.2, radius: 9, slow: 5, color: '#a8fff0', anim: 'Spellcast_Raise', tier: 5 }),
  S({ id: 'm_rewind', cls: 'mage', branch: 'chrono', name: '逆轉時光', icon: '🔄', desc: '回到幾秒前的自己：回復 60% 生命，10 秒移速 +30%、攻擊 +30%。', kind: 'buff', mp: 60, cd: 28, duration: 10, buff: { speed: 0.3, atk: 0.3 }, heal: 0.6, dmg: 2.0, radius: 7, color: '#8ff0ff', anim: 'Spellcast_Long', tier: 5, ult: true }),
  // ── 遊俠 Rogue ──
  S({ id: 'r_multi', cls: 'rogue', name: '散射箭', icon: '🏹', desc: '扇形射出 5 支箭。', kind: 'projectile', mp: 9, cd: 2.5, dmg: 1.2, count: 5, spread: 0.7, speed: 34, range: 24, radius: 1.0, color: '#b6ff9a', anim: '1H_Ranged_Shoot', starter: true, tier: 0 }),
  S({ id: 'r_roll', cls: 'rogue', name: '翻滾射擊', icon: '💨', desc: '向後翻滾拉開距離並反擊 3 箭。', kind: 'dash', mp: 10, cd: 5, dmg: 1.2, range: -7, radius: 0, count: 3, color: '#9affd8', anim: 'Dodge_Backward', starter: true, tier: 0 }),
  S({ id: 'r_poison', cls: 'rogue', name: '毒霧箭', icon: '☠️', desc: '命中後爆出毒霧，持續傷害。', kind: 'projectile', mp: 14, cd: 5, dmg: 1.0, speed: 28, range: 24, radius: 3.8, ticks: 5, color: '#a8ff5a', anim: '1H_Ranged_Shoot', tier: 1 }),
  S({ id: 'r_pierce', cls: 'rogue', name: '穿雲箭', icon: '🎯', desc: '貫穿一直線上所有敵人的強力箭矢。', kind: 'projectile', mp: 14, cd: 4, dmg: 3.4, speed: 46, range: 32, radius: 1.3, pierce: true, color: '#e8ffb0', anim: '1H_Ranged_Shoot', tier: 1 }),
  S({ id: 'r_shadow', cls: 'rogue', name: '影襲', icon: '🌑', desc: '化為殘影瞬斬附近 4 個敵人。', kind: 'chain', mp: 22, cd: 8, dmg: 2.6, count: 4, range: 14, color: '#8a6bff', anim: 'Dualwield_Melee_Attack_Stab', tier: 2 }),
  S({ id: 'r_rain', cls: 'rogue', name: '箭雨', icon: '🌧️', desc: '向天空齊射，箭雨覆蓋大範圍。', kind: 'rain', mp: 40, cd: 20, dmg: 1.6, radius: 8.5, ticks: 20, color: '#d0ffa0', anim: '1H_Ranged_Shooting', tier: 3 }),
  S({ id: 'r_phantom', cls: 'rogue', name: '幻影連射', icon: '🎇', desc: '分身同時射出 9 支追風箭，扇形覆蓋前方。', kind: 'projectile', mp: 26, cd: 6, dmg: 1.7, count: 9, spread: 1.3, speed: 40, range: 28, radius: 1.1, color: '#c8ffd8', anim: '1H_Ranged_Shoot', tier: 4 }),
  S({ id: 'r_meteor', cls: 'rogue', name: '流星箭雨', icon: '💫', desc: '射向天際的一箭化為流星箭雨，長時間轟炸大範圍。', kind: 'rain', mp: 60, cd: 24, dmg: 2.3, radius: 9.5, ticks: 24, color: '#e0ffb0', anim: '1H_Ranged_Shooting', tier: 4, ult: true }),
  // 轉職技能
  S({ id: 'r_snipe', cls: 'rogue', branch: 'sniper', name: '狙擊', icon: '🎯', desc: '超遠距離的一發貫穿箭，傷害極高。', kind: 'projectile', mp: 28, cd: 5, dmg: 7.5, speed: 75, range: 46, radius: 1.3, pierce: true, color: '#fff8c0', anim: '1H_Ranged_Shoot', tier: 5 }),
  S({ id: 'r_barrage', cls: 'rogue', branch: 'sniper', name: '彈幕支配', icon: '🎆', desc: '一口氣射出 15 支箭，覆蓋前方半圓。', kind: 'projectile', mp: 60, cd: 22, dmg: 3.0, count: 15, spread: 1.6, speed: 44, range: 30, radius: 1.2, pierce: true, color: '#e8ffb0', anim: '1H_Ranged_Shooting', tier: 5, ult: true }),
  S({ id: 'r_dance', cls: 'rogue', branch: 'shadow', name: '影舞', icon: '🌀', desc: '化為影子在 6 個敵人之間穿梭斬擊。', kind: 'chain', mp: 28, cd: 6, dmg: 3.2, count: 6, range: 15, color: '#9a7aff', anim: 'Dualwield_Melee_Attack_Stab', tier: 5 }),
  S({ id: 'r_thousand', cls: 'rogue', branch: 'shadow', name: '千影殺', icon: '🌑', desc: '千道殘影同時出手，斬擊附近 12 個敵人，傷害極高。', kind: 'chain', mp: 60, cd: 22, dmg: 5.0, count: 12, range: 18, color: '#6a4aff', anim: 'Dualwield_Melee_Attack_Stab', tier: 5, ult: true }),
];

const basic = (cls: ClassId, o: Partial<SkillDef>): SkillDef => ({ id: `${cls}_basic`, cls, name: '普通攻擊', icon: '✊', desc: '', mp: 0, tier: 0, color: '#ffffff', kind: 'melee', cd: 0.55, dmg: 1, ...o } as SkillDef);

export const CLASSES: Record<ClassId, ClassDef> = {
  knight: {
    id: 'knight', name: '劍士', en: 'Knight', model: 'Knight', color: '#7cc6ff',
    desc: '攻守兼備的前排。高生命、盾牌減傷，適合第一次遊玩。',
    weapons: ['1H_Sword', 'Round_Shield'], idle: 'Idle', run: 'Running_A', hit: 'Hit_A', death: 'Death_A',
    basic: basic('knight', { kind: 'melee', range: 2.8, radius: 2.8, anim: '1H_Melee_Attack_Slice_Diagonal', color: '#fff6c8' }),
    base: { hp: 150, mp: 60, atk: 12, def: 4, speed: 7.2 }, grow: { hp: 24, mp: 6, atk: 3, def: 1.2 },
  },
  barbarian: {
    id: 'barbarian', name: '狂戰士', en: 'Barbarian', model: 'Barbarian', color: '#ff8a6b',
    desc: '雙手巨斧的爆發型近戰，越戰越勇。',
    weapons: ['2H_Axe'], idle: '2H_Melee_Idle', run: 'Running_A', hit: 'Hit_A', death: 'Death_B',
    basic: basic('barbarian', { kind: 'melee', range: 3.2, radius: 3.2, cd: 0.75, dmg: 1.35, anim: '2H_Melee_Attack_Slice', color: '#ffcf9a' }),
    base: { hp: 170, mp: 50, atk: 15, def: 2.5, speed: 7.0 }, grow: { hp: 26, mp: 5, atk: 3.8, def: 0.8 },
  },
  mage: {
    id: 'mage', name: '魔法師', en: 'Mage', model: 'Mage', color: '#b89cff',
    desc: '遠距離範圍魔法，殺傷力最高但身板脆弱。',
    weapons: ['2H_Staff'], idle: 'Idle', run: 'Running_A', hit: 'Hit_B', death: 'Death_A',
    basic: basic('mage', { kind: 'projectile', range: 20, speed: 24, radius: 1.2, cd: 0.6, dmg: 1.0, anim: 'Spellcast_Shoot', color: '#c8b0ff' }),
    base: { hp: 105, mp: 100, atk: 14, def: 1.5, speed: 7.0 }, grow: { hp: 16, mp: 11, atk: 3.6, def: 0.6 },
  },
  rogue: {
    id: 'rogue', name: '遊俠', en: 'Ranger', model: 'Rogue_Hooded', color: '#8fe08a',
    desc: '十字弓遊擊手，射程最遠、機動性最高。',
    weapons: ['1H_Crossbow', 'Knife_Offhand'], idle: 'Idle', run: 'Running_B', hit: 'Hit_A', death: 'Death_B',
    basic: basic('rogue', { kind: 'projectile', range: 24, speed: 38, radius: 0.9, cd: 0.45, dmg: 0.9, anim: '1H_Ranged_Shoot', color: '#d8ffb0' }),
    base: { hp: 120, mp: 70, atk: 13, def: 2, speed: 8.0 }, grow: { hp: 19, mp: 7, atk: 3.4, def: 0.8 },
  },
};

export const skillById = (id: string) => SKILLS.find(s => s.id === id)!;
export const skillsOf = (cls: ClassId) => SKILLS.filter(s => s.cls === cls);

// ── Monsters ──
export type MonsterKind = 'slime' | 'skeleton' | 'mushroom' | 'ghost' | 'golem' | 'crab' | 'fox' | 'sheep';
export interface MonsterDef {
  id: string; name: string; kind: MonsterKind; model?: string; color?: string;
  level: number; hp: number; atk: number; xp: number; speed: number; scale: number;
  attackRange: number; attackCd: number; ranged?: boolean; aggro: number;
  dropTier: number[];      // skill tiers this monster may drop
  dropRate: number;        // chance for a skill scroll
  boss?: boolean;
  color2?: string;         // secondary colour (mushroom spots, ghost glow, golem crystal)
  tint?: string;           // recolour a skeleton model (e.g. icy / starlit variants)
  armor?: number;          // 0..1 damage reduction (golems)
  /** Signature move so each family plays differently, not just a recolour. */
  special?: 'spores' | 'blink' | 'quake' | 'volley'
    /** crab: every 3rd swing it hides in its shell (heavy armor), then rams the player */
    | 'shell'
    /** fox: leaves burning patches behind while chasing */
    | 'firetrail'
    /** sheep / sky knight: telegraphed charge that knocks the player back */
    | 'ram';
  bossSkill?: 'queen' | 'knight' | 'mushking' | 'golemking' | 'witch' | 'crabking' | 'foxqueen' | 'skylord' | 'eclipse';
}

export const MONSTERS: MonsterDef[] = [
  { id: 'slime_g', name: '草莓史萊姆', kind: 'slime', color: '#8be37a', level: 1, hp: 45, atk: 7, xp: 14, speed: 3.2, scale: 1, attackRange: 1.8, attackCd: 1.8, aggro: 11, dropTier: [1], dropRate: 0.10 },
  { id: 'slime_p', name: '櫻花史萊姆', kind: 'slime', color: '#ff9ec7', level: 3, hp: 80, atk: 11, xp: 24, speed: 3.6, scale: 1.15, attackRange: 2, attackCd: 1.6, aggro: 12, dropTier: [1], dropRate: 0.13 },
  { id: 'slime_b', name: '汽水史萊姆', kind: 'slime', color: '#7fd0ff', level: 5, hp: 130, atk: 15, xp: 38, speed: 4, scale: 1.3, attackRange: 2.2, attackCd: 1.5, aggro: 13, dropTier: [1, 2], dropRate: 0.14 },
  { id: 'skel_min', name: '骷髏小兵', kind: 'skeleton', model: 'Skeleton_Minion', level: 6, hp: 170, atk: 18, xp: 52, speed: 4.2, scale: 1, attackRange: 2.2, attackCd: 1.4, aggro: 14, dropTier: [1, 2], dropRate: 0.16 },
  { id: 'skel_rog', name: '骷髏盜賊', kind: 'skeleton', model: 'Skeleton_Rogue', level: 8, hp: 200, atk: 22, xp: 66, speed: 5.4, scale: 1, attackRange: 2.2, attackCd: 1.1, aggro: 16, dropTier: [1, 2], dropRate: 0.16 },
  { id: 'skel_mag', name: '骷髏法師', kind: 'skeleton', model: 'Skeleton_Mage', level: 10, hp: 210, atk: 26, xp: 84, speed: 3.8, scale: 1, attackRange: 13, attackCd: 2.4, ranged: true, aggro: 18, dropTier: [2], dropRate: 0.18 },
  { id: 'skel_war', name: '骷髏戰士', kind: 'skeleton', model: 'Skeleton_Warrior', level: 12, hp: 360, atk: 30, xp: 110, speed: 4.2, scale: 1.15, attackRange: 2.5, attackCd: 1.5, aggro: 16, dropTier: [2, 3], dropRate: 0.12 },
  // ── v1.4: 蘑菇溼地 ──
  { id: 'mush_s', name: '小蘑菇', kind: 'mushroom', color: '#ff6f7f', color2: '#ffffff', level: 12, hp: 300, atk: 28, xp: 120, speed: 4.4, scale: 1, attackRange: 2, attackCd: 1.5, aggro: 14, dropTier: [1, 2], dropRate: 0.14, special: 'spores' },
  { id: 'slime_tox', name: '毒沼史萊姆', kind: 'slime', color: '#a6e05a', level: 13, hp: 360, atk: 30, xp: 135, speed: 4.2, scale: 1.35, attackRange: 2.3, attackCd: 1.5, aggro: 14, dropTier: [1, 2], dropRate: 0.14 },
  { id: 'mush_big', name: '毒傘蘑菇', kind: 'mushroom', color: '#9b6bff', color2: '#e9ff8a', level: 15, hp: 520, atk: 36, xp: 175, speed: 3.6, scale: 1.45, attackRange: 2.6, attackCd: 1.7, aggro: 15, dropTier: [2], dropRate: 0.16, special: 'spores' },
  { id: 'ghost_wisp', name: '沼澤鬼火', kind: 'ghost', color: '#d9fff0', color2: '#6dffc8', level: 14, hp: 280, atk: 32, xp: 150, speed: 4.8, scale: 1, attackRange: 12, attackCd: 2.2, ranged: true, aggro: 17, dropTier: [2], dropRate: 0.16, special: 'blink' },
  // ── v1.4: 冰晶雪原 ──
  { id: 'slime_ice', name: '雪花史萊姆', kind: 'slime', color: '#bfe8ff', level: 16, hp: 520, atk: 38, xp: 190, speed: 4.4, scale: 1.3, attackRange: 2.3, attackCd: 1.4, aggro: 15, dropTier: [2], dropRate: 0.15 },
  { id: 'ghost_snow', name: '雪女幽靈', kind: 'ghost', color: '#ffffff', color2: '#8fd8ff', level: 18, hp: 480, atk: 44, xp: 230, speed: 5, scale: 1.15, attackRange: 13, attackCd: 2, ranged: true, aggro: 18, dropTier: [2], dropRate: 0.16, special: 'volley' },
  { id: 'golem_ice', name: '冰岩魔像', kind: 'golem', color: '#c7d6ea', color2: '#7fd4ff', level: 20, hp: 1100, atk: 58, xp: 520, speed: 2.8, scale: 1, attackRange: 3, attackCd: 2.3, aggro: 14, dropTier: [2, 3], dropRate: 0.14, armor: 0.3, special: 'quake' },
  { id: 'skel_frost', name: '霜骨騎士', kind: 'skeleton', model: 'Skeleton_Warrior', tint: '#cfe9ff', level: 21, hp: 900, atk: 60, xp: 300, speed: 4.6, scale: 1.15, attackRange: 2.6, attackCd: 1.4, aggro: 16, dropTier: [2, 3], dropRate: 0.12 },
  // ── v1.4: 星之神殿 ──
  { id: 'slime_star', name: '星光史萊姆', kind: 'slime', color: '#ffe27a', level: 24, hp: 900, atk: 62, xp: 340, speed: 4.8, scale: 1.35, attackRange: 2.4, attackCd: 1.3, aggro: 16, dropTier: [2, 3], dropRate: 0.14 },
  { id: 'ghost_star', name: '星夜幽靈', kind: 'ghost', color: '#d8c8ff', color2: '#ff9ef0', level: 25, hp: 820, atk: 66, xp: 360, speed: 5.4, scale: 1.2, attackRange: 14, attackCd: 1.8, ranged: true, aggro: 19, dropTier: [2, 3], dropRate: 0.15, special: 'volley' },
  { id: 'golem_star', name: '星晶魔像', kind: 'golem', color: '#8e86b8', color2: '#ffd36b', level: 26, hp: 1800, atk: 80, xp: 840, speed: 3, scale: 1.1, attackRange: 3.2, attackCd: 2.1, aggro: 15, dropTier: [3], dropRate: 0.13, armor: 0.35, special: 'quake' },
  { id: 'skel_star', name: '星辰法師', kind: 'skeleton', model: 'Skeleton_Mage', tint: '#ffe9a8', level: 27, hp: 1100, atk: 76, xp: 430, speed: 4, scale: 1.1, attackRange: 14, attackCd: 2, ranged: true, aggro: 19, dropTier: [3], dropRate: 0.14, special: 'blink' },
  // ── v1.6: 珊瑚海灣 ──
  { id: 'crab_s', name: '寄居小蟹', kind: 'crab', color: '#ff8a6b', color2: '#ffe0c0', level: 30, hp: 1300, atk: 86, xp: 520, speed: 4.6, scale: 1, attackRange: 2.4, attackCd: 1.5, aggro: 15, dropTier: [3, 4], dropRate: 0.12, special: 'shell' },
  { id: 'slime_sea', name: '海潮史萊姆', kind: 'slime', color: '#5fd8e0', level: 31, hp: 1250, atk: 88, xp: 530, speed: 4.8, scale: 1.35, attackRange: 2.4, attackCd: 1.3, aggro: 16, dropTier: [3], dropRate: 0.13 },
  { id: 'ghost_jelly', name: '水母幽靈', kind: 'ghost', color: '#ffd0f0', color2: '#7fe8ff', level: 33, hp: 1150, atk: 92, xp: 570, speed: 5, scale: 1.15, attackRange: 14, attackCd: 1.9, ranged: true, aggro: 19, dropTier: [3, 4], dropRate: 0.14, special: 'volley' },
  { id: 'crab_big', name: '珊瑚巨蟹', kind: 'crab', color: '#ff5f8a', color2: '#9ff0e0', level: 35, hp: 2100, atk: 102, xp: 900, speed: 4, scale: 1.45, attackRange: 2.8, attackCd: 1.7, aggro: 15, dropTier: [3, 4], dropRate: 0.14, armor: 0.2, special: 'shell' },
  // ── v1.6: 熔岩火山 ──
  { id: 'fox_s', name: '火狐', kind: 'fox', color: '#ff9a4a', color2: '#ffd060', level: 36, hp: 1600, atk: 106, xp: 690, speed: 6.2, scale: 1, attackRange: 2.3, attackCd: 1.2, aggro: 18, dropTier: [3, 4], dropRate: 0.13, special: 'firetrail' },
  { id: 'slime_lava', name: '熔岩史萊姆', kind: 'slime', color: '#ff6a3a', level: 37, hp: 1750, atk: 110, xp: 720, speed: 4.6, scale: 1.4, attackRange: 2.4, attackCd: 1.4, aggro: 16, dropTier: [3], dropRate: 0.13 },
  { id: 'ghost_fire', name: '火之精靈', kind: 'ghost', color: '#ffe0a0', color2: '#ff6a20', level: 39, hp: 1550, atk: 116, xp: 780, speed: 5.4, scale: 1.15, attackRange: 14, attackCd: 1.8, ranged: true, aggro: 19, dropTier: [3, 4], dropRate: 0.14, special: 'blink' },
  { id: 'golem_lava', name: '熔岩魔像', kind: 'golem', color: '#5a4040', color2: '#ff7a20', level: 40, hp: 3100, atk: 124, xp: 1650, speed: 3, scale: 1.1, attackRange: 3.2, attackCd: 2.1, aggro: 15, dropTier: [4], dropRate: 0.12, armor: 0.35, special: 'quake' },
  // ── v1.6: 雲上天空城 ──
  { id: 'sheep_s', name: '雲朵綿羊', kind: 'sheep', color: '#ffffff', color2: '#ffd8a8', level: 42, hp: 2300, atk: 128, xp: 870, speed: 4.4, scale: 1, attackRange: 2.6, attackCd: 1.7, aggro: 16, dropTier: [3, 4], dropRate: 0.13, special: 'ram' },
  { id: 'skel_sky', name: '天空騎士', kind: 'skeleton', model: 'Skeleton_Warrior', tint: '#fff0b0', level: 43, hp: 2500, atk: 134, xp: 910, speed: 5, scale: 1.15, attackRange: 2.6, attackCd: 1.4, aggro: 18, dropTier: [4], dropRate: 0.12, special: 'ram' },
  { id: 'ghost_wind', name: '風之精靈', kind: 'ghost', color: '#e8fff4', color2: '#7affc8', level: 44, hp: 2100, atk: 134, xp: 930, speed: 6, scale: 1.15, attackRange: 15, attackCd: 1.7, ranged: true, aggro: 20, dropTier: [3, 4], dropRate: 0.14, special: 'volley' },
  { id: 'sheep_big', name: '雷雲綿羊', kind: 'sheep', color: '#d8d8f0', color2: '#ffe86a', level: 46, hp: 3300, atk: 144, xp: 1010, speed: 4.2, scale: 1.45, attackRange: 3, attackCd: 1.9, aggro: 16, dropTier: [4], dropRate: 0.13, armor: 0.15, special: 'ram' },
  // ── v1.6: 月影深淵（各家族的菁英版）──
  { id: 'slime_moon', name: '月影史萊姆', kind: 'slime', color: '#9f7aff', level: 48, hp: 3000, atk: 150, xp: 1100, speed: 5.2, scale: 1.45, attackRange: 2.5, attackCd: 1.2, aggro: 18, dropTier: [4], dropRate: 0.13 },
  { id: 'crab_moon', name: '月影寄居蟹', kind: 'crab', color: '#7a6aff', color2: '#e0d0ff', level: 48, hp: 3200, atk: 152, xp: 1120, speed: 4.6, scale: 1.3, attackRange: 2.6, attackCd: 1.5, aggro: 17, dropTier: [4], dropRate: 0.13, armor: 0.2, special: 'shell' },
  { id: 'fox_moon', name: '月影妖狐', kind: 'fox', color: '#c8b8ff', color2: '#ff7ae0', level: 49, hp: 3100, atk: 158, xp: 1160, speed: 6.6, scale: 1.1, attackRange: 2.4, attackCd: 1.1, aggro: 20, dropTier: [4], dropRate: 0.13, special: 'firetrail' },
  { id: 'ghost_moon', name: '月影幽靈', kind: 'ghost', color: '#e0d0ff', color2: '#b07aff', level: 49, hp: 2800, atk: 158, xp: 1160, speed: 6, scale: 1.2, attackRange: 15, attackCd: 1.6, ranged: true, aggro: 20, dropTier: [4], dropRate: 0.14, special: 'volley' },
  { id: 'golem_moon', name: '月影魔像', kind: 'golem', color: '#3a3058', color2: '#c79bff', level: 50, hp: 4800, atk: 166, xp: 2250, speed: 3.2, scale: 1.15, attackRange: 3.3, attackCd: 2, aggro: 16, dropTier: [4], dropRate: 0.13, armor: 0.35, special: 'quake' },
  { id: 'dummy', name: '訓練布丁', kind: 'slime', color: '#ffd27a', level: 1, hp: 999999, atk: 0, xp: 0, speed: 0, scale: 1.4, attackRange: 0, attackCd: 999, aggro: 0, dropTier: [], dropRate: 0 },
  { id: 'boss_slime', name: '史萊姆女王', kind: 'slime', color: '#ffb0e0', level: 10, hp: 2600, atk: 34, xp: 900, speed: 3.6, scale: 4.2, attackRange: 5, attackCd: 2.6, aggro: 24, dropTier: [3], dropRate: 1, boss: true, bossSkill: 'queen' },
  { id: 'boss_skel', name: '亡靈騎士王', kind: 'skeleton', model: 'Skeleton_Warrior', level: 18, hp: 6000, atk: 48, xp: 2400, speed: 4.6, scale: 2.6, attackRange: 5, attackCd: 2.2, aggro: 26, dropTier: [3], dropRate: 1, boss: true, bossSkill: 'knight' },
  { id: 'boss_mush', name: '蘑菇大王', kind: 'mushroom', color: '#ff4f6d', color2: '#fff2a8', level: 17, hp: 5000, atk: 52, xp: 2600, speed: 3.4, scale: 3.6, attackRange: 5, attackCd: 2.4, aggro: 24, dropTier: [3], dropRate: 1, boss: true, bossSkill: 'mushking' },
  { id: 'boss_golem', name: '冰晶魔像王', kind: 'golem', color: '#dfeaff', color2: '#5fc8ff', level: 23, hp: 9000, atk: 78, xp: 4800, speed: 3.2, scale: 2.4, attackRange: 5.5, attackCd: 2.6, aggro: 26, dropTier: [3], dropRate: 1, boss: true, armor: 0.25, bossSkill: 'golemking' },
  { id: 'boss_witch', name: '星夜魔女', kind: 'skeleton', model: 'Skeleton_Mage', tint: '#ffb8f0', level: 29, hp: 13000, atk: 96, xp: 9000, speed: 4.4, scale: 2.4, attackRange: 16, attackCd: 2, ranged: true, aggro: 30, dropTier: [3], dropRate: 1, boss: true, bossSkill: 'witch' },
  { id: 'boss_crab', name: '珊瑚蟹王', kind: 'crab', color: '#ff4f7a', color2: '#7ff0d8', level: 35, hp: 18000, atk: 120, xp: 14000, speed: 3.6, scale: 3.2, attackRange: 5, attackCd: 2.4, aggro: 26, dropTier: [4], dropRate: 1, boss: true, armor: 0.2, bossSkill: 'crabking' },
  { id: 'boss_fox', name: '九尾焰狐', kind: 'fox', color: '#ffb060', color2: '#ff4a20', level: 41, hp: 24000, atk: 140, xp: 20000, speed: 6, scale: 2.8, attackRange: 5, attackCd: 2, aggro: 28, dropTier: [4], dropRate: 1, boss: true, bossSkill: 'foxqueen' },
  { id: 'boss_sky', name: '天空騎士團長', kind: 'skeleton', model: 'Skeleton_Warrior', tint: '#ffe27a', level: 47, hp: 32000, atk: 160, xp: 28000, speed: 5, scale: 2.6, attackRange: 5, attackCd: 2, aggro: 28, dropTier: [4], dropRate: 1, boss: true, armor: 0.15, bossSkill: 'skylord' },
  { id: 'boss_moon', name: '月蝕女王', kind: 'skeleton', model: 'Skeleton_Mage', tint: '#b48aff', level: 50, hp: 45000, atk: 180, xp: 40000, speed: 4.6, scale: 2.6, attackRange: 17, attackCd: 1.8, ranged: true, aggro: 32, dropTier: [4], dropRate: 1, boss: true, bossSkill: 'eclipse' },
];
export const monsterById = (id: string) => MONSTERS.find(m => m.id === id)!;

export const BOSS_SPAWNS = [
  { id: 'boss_slime', x: 150, z: -95, label: '史萊姆女王的花園' },
  { id: 'boss_skel', x: -150, z: 175, label: '亡靈墓地' },
];

/** Danger level by distance from village — picks which monsters roam where. */
export function monsterPoolAt(x: number, z: number): string[] {
  const r = Math.hypot(x, z);
  if (r < 70) return ['slime_g', 'slime_g', 'slime_p'];
  if (r < 115) return ['slime_p', 'slime_b', 'slime_g'];
  if (r < 165) return ['slime_b', 'skel_min', 'skel_rog'];
  if (r < 215) return ['skel_min', 'skel_rog', 'skel_mag'];
  return ['skel_mag', 'skel_war', 'skel_rog'];
}

export const MAX_LEVEL = 50;
/** Class advancement (轉職) unlocks at this level, after the trial quest. */
export const ADVANCE_LEVEL = 30;

/** One advanced class (轉職 branch). Stat multipliers stack on the base class's level growth. */
export interface AdvanceDef {
  id: string; cls: ClassId; name: string; icon: string; color: string; desc: string;
  mult: { hp?: number; mp?: number; atk?: number; def?: number; speed?: number };
  crit?: number;        // added crit chance (base 12%)
  lifesteal?: number;   // fraction of damage dealt healed back
  cdr?: number;         // cooldown reduction fraction
}
export const ADVANCES: AdvanceDef[] = [
  { id: 'paladin', cls: 'knight', name: '聖騎士', icon: '🛡️', color: '#ffe680', desc: '最硬的守護者：生命 +25%、防禦 +40%，技能能補血。', mult: { hp: 0.25, def: 0.4, atk: 0.05 } },
  { id: 'saint', cls: 'knight', name: '劍聖', icon: '⚔️', color: '#bfe8ff', desc: '極致的劍技：攻擊 +20%、暴擊率 +15%、移速 +5%。', mult: { atk: 0.2, speed: 0.05 }, crit: 0.15 },
  { id: 'berserker', cls: 'barbarian', name: '狂戰神', icon: '🩸', color: '#ff5a5a', desc: '越打越強：攻擊 +25%，造成傷害的 6% 轉為生命。', mult: { atk: 0.25 }, lifesteal: 0.06 },
  { id: 'warlord', cls: 'barbarian', name: '戰爭領主', icon: '🚩', color: '#ffcf6b', desc: '戰場的指揮官：生命 +30%、防禦 +30%、攻擊 +10%。', mult: { hp: 0.3, def: 0.3, atk: 0.1 } },
  { id: 'archmage', cls: 'mage', name: '大賢者', icon: '🔷', color: '#c8a8ff', desc: '純粹的破壞力：攻擊 +25%、魔力 +30%。', mult: { atk: 0.25, mp: 0.3 } },
  { id: 'chrono', cls: 'mage', name: '時空術士', icon: '⏳', color: '#8ff0ff', desc: '操控時間：技能冷卻 −20%、移速 +10%、生命 +10%。', mult: { speed: 0.1, hp: 0.1 }, cdr: 0.2 },
  { id: 'sniper', cls: 'rogue', name: '神射手', icon: '🎯', color: '#fff3a0', desc: '一箭必殺：攻擊 +20%、暴擊率 +20%。', mult: { atk: 0.2 }, crit: 0.2 },
  { id: 'shadow', cls: 'rogue', name: '影舞者', icon: '🌑', color: '#9a7aff', desc: '來去無蹤：移速 +15%、攻擊 +10%、暴擊率 +10%、冷卻 −10%。', mult: { speed: 0.15, atk: 0.1 }, crit: 0.1, cdr: 0.1 },
];
export const advanceById = (id: string | null | undefined) => (id ? ADVANCES.find(a => a.id === id) : undefined);
export const advancesOf = (cls: ClassId) => ADVANCES.filter(a => a.cls === cls);
/** XP to go from level L to L+1. */
export const xpToNext = (l: number) => Math.floor(40 * Math.pow(l, 1.55) + 20);

// ── Gesture bindings: the single place that documents the control scheme ──
/** Skill weight decides which slots it may occupy: light/mid → single-hand number slots, ult → two-hand slot only. */
export type Weight = 'light' | 'mid' | 'ult';
export const weightOf = (s: SkillDef): Weight => (s.tier === 3 || s.ult ? 'ult' : s.tier === 0 ? 'light' : 'mid');

/** Ordered easiest/most reliable → hardest (README §2.4). Light skills get the easy signs, the ultimate needs two hands. */
export const SLOT_BINDINGS = [
  { slot: 0, sign: 'ONE', label: '☝️ 比 1', short: '1', key: '1', weight: 'light' as Weight },
  { slot: 1, sign: 'TWO', label: '✌️ 比 2', short: '2', key: '2', weight: 'light' as Weight },
  { slot: 2, sign: 'THREE', label: '🖖 比 3', short: '3', key: '3', weight: 'mid' as Weight },
  { slot: 3, sign: 'SIX', label: '🤙 比 6', short: '6', key: '4', weight: 'mid' as Weight },
  { slot: 4, sign: 'BOTH_UP', label: '🙌 雙手舉高', short: '🙌', key: '5', weight: 'ult' as Weight },
];
