/**
 * MODULE: Player
 * Purpose: Hero state — class stats with level growth, learned/equipped skills, cooldowns, buffs, persistence.
 * Use case: Owned by Game; Game.snapshot() serialises it through Save.ts.
 */
import * as THREE from 'three';
import { gearStats, type Item, type Slot } from './gear';
import { CLASSES, skillsOf, xpToNext, MAX_LEVEL, type ClassId, type ClassDef, type SkillDef, type AdvanceDef, skillById, weightOf, SLOT_BINDINGS, advanceById } from './data';
import { instantiate, Animator } from '../core/assets';

export const ALL_WEAPONS = ['1H_Sword_Offhand', 'Badge_Shield', 'Rectangle_Shield', 'Round_Shield', 'Spike_Shield', '1H_Sword', '2H_Sword',
  '1H_Axe_Offhand', 'Barbarian_Round_Shield', '1H_Axe', '2H_Axe', 'Mug', 'Spellbook', 'Spellbook_open', '1H_Wand', '2H_Staff',
  'Knife_Offhand', '1H_Crossbow', '2H_Crossbow', 'Knife', 'Throwable'];

import type { ClassRecord } from './Save';

export interface Buff { id: string; icon: string; until: number; atk?: number; def?: number; speed?: number; }

export class Player {
  def: ClassDef;
  root = new THREE.Group();
  model!: THREE.Object3D;
  anim!: Animator;
  level = 1; xp = 0;
  hp = 1; mp = 1;
  learned: Record<string, number> = {};
  equipped: (string | null)[] = [null, null, null, null, null];
  potions = 3;
  cooldowns: Record<string, number> = {};   // absolute game time when ready
  buffs: Buff[] = [];
  yaw = 0;
  vel = new THREE.Vector3();
  dodgeUntil = 0; invulnUntil = 0; dodgeReady = 0; actionUntil = 0; cancelAt = 0;
  dead = false;
  kills = 0;
  /** Class advancement (轉職) branch id, or null before Lv.30 / the trial. */
  advance: string | null = null;
  /** Worn equipment (this class only) and its cached stat totals. */
  gear: Partial<Record<Slot, Item>> = {};
  gs = gearStats({});
  refreshGear() { this.gs = gearStats(this.gear); this.hp = Math.min(this.hp, this.maxHp); this.mp = Math.min(this.mp, this.maxMp); }

  constructor(public cls: ClassId) {
    this.def = CLASSES[cls];
    for (const s of skillsOf(cls).filter(s => s.starter)) this.learned[s.id] = 1;
    const starters = skillsOf(cls).filter(s => s.starter).map(s => s.id);
    this.equipped = [starters[0] ?? null, starters[1] ?? null, null, null, null];
    this.hp = this.maxHp; this.mp = this.maxMp;
    this.refreshAura();
  }

  /** Advanced classes wear a soft glowing ring at their feet in the branch colour. */
  private aura: THREE.Mesh | null = null;
  refreshAura() {
    const a = this.adv;
    if (!a) { if (this.aura) this.aura.visible = false; return; }
    if (!this.aura) {
      this.aura = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.95, 40), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      this.aura.rotation.x = -Math.PI / 2; this.aura.position.y = 0.06;
      this.root.add(this.aura);
    }
    (this.aura.material as THREE.MeshBasicMaterial).color.set(a.color).multiplyScalar(1.6);
    this.aura.visible = true;
  }

  async build() {
    const { root, clips } = await instantiate(this.def.model);
    for (const w of ALL_WEAPONS) {
      const o = root.getObjectByName(w);
      if (o && !this.def.weapons.includes(w)) o.visible = false;
    }
    this.model = root;
    this.anim = new Animator(root, clips);
    this.anim.loop(this.def.idle);
    this.root.add(root);
    return this;
  }

  get pos() { return this.root.position; }
  get adv(): AdvanceDef | undefined { return advanceById(this.advance); }
  /** Class name shown in the HUD: the advanced class once 轉職 is done. */
  get className() { return this.adv?.name ?? this.def.name; }
  get classColor() { return this.adv?.color ?? this.def.color; }
  private m(k: 'hp' | 'mp' | 'atk' | 'def' | 'speed') { return 1 + (this.adv?.mult[k] ?? 0); }
  get crit() { return 0.12 + (this.adv?.crit ?? 0) + this.gs.crit; }
  get lifesteal() { return (this.adv?.lifesteal ?? 0) + this.gs.lifesteal; }
  /** Effective cooldown of a skill after the branch's cooldown reduction. */
  cdOf(s: SkillDef) { return s.cd * (1 - Math.min(0.45, (this.adv?.cdr ?? 0) + this.gs.cdr)); }
  /** Skills this hero can ever have: own class, minus other branches' advancement skills. */
  get skillPool() { return skillsOf(this.cls).filter(s => !s.branch || s.branch === this.advance); }
  // Gear adds flat stats before the 轉職 multipliers (so an advanced class gets the same % out of its gear).
  get maxHp() { return Math.round((this.def.base.hp + this.def.grow.hp * (this.level - 1) + this.gs.hp) * this.m('hp')); }
  get maxMp() { return Math.round((this.def.base.mp + this.def.grow.mp * (this.level - 1) + this.gs.mp) * this.m('mp')); }
  get xpNext() { return xpToNext(this.level); }
  buffSum(k: 'atk' | 'def' | 'speed', now: number) { return this.buffs.filter(b => b.until > now).reduce((a, b) => a + (b[k] ?? 0), 0); }
  atk(now: number) { return (this.def.base.atk + this.def.grow.atk * (this.level - 1) + this.gs.atk) * this.m('atk') * (1 + this.buffSum('atk', now)); }
  defense() { return (this.def.base.def + this.def.grow.def * (this.level - 1) + this.gs.def) * this.m('def'); }
  speed(now: number) { return this.def.base.speed * this.m('speed') * (1 + this.buffSum('speed', now) + this.gs.speed); }
  equippedSkills(): (SkillDef | null)[] { return this.equipped.map(id => (id ? skillById(id) : null)); }

  /** @return number of levels gained. Time: O(levels gained) */
  gainXp(n: number): number {
    if (this.level >= MAX_LEVEL) return 0;
    this.xp += n;
    let ups = 0;
    while (this.level < MAX_LEVEL && this.xp >= this.xpNext) {
      this.xp -= this.xpNext; this.level++; ups++;
    }
    if (ups) { this.hp = this.maxHp; this.mp = this.maxMp; }
    return ups;
  }

  /** Learn or upgrade. @return 'new' | 'up' */
  learn(id: string): 'new' | 'up' {
    if (this.learned[id]) { this.learned[id] = Math.min(10, this.learned[id] + 1); return 'up'; }
    this.learned[id] = 1;
    this.autoEquip(id);
    return 'new';
  }

  /** Slot rule: ult ⇄ two-hand slot only; light/mid → any single-hand slot (preferring their own weight). */
  static fits(id: string, slot: number) {
    const w = weightOf(skillById(id)), sw = SLOT_BINDINGS[slot].weight;
    return w === 'ult' ? sw === 'ult' : sw !== 'ult';
  }

  autoEquip(id: string) {
    const w = weightOf(skillById(id));
    const order = SLOT_BINDINGS.filter(b => b.weight === w).concat(SLOT_BINDINGS.filter(b => b.weight !== w));
    for (const b of order) if (Player.fits(id, b.slot) && !this.equipped[b.slot]) { this.equipped[b.slot] = id; return; }
  }

  /** @return false when the slot can't hold this skill (e.g. an ultimate on a one-hand sign). */
  equip(id: string, slot: number): boolean {
    if (!this.learned[id] || !Player.fits(id, slot)) return false;
    const prev = this.equipped.indexOf(id);
    const displaced = this.equipped[slot];
    if (prev >= 0) this.equipped[prev] = displaced && Player.fits(displaced, prev) ? displaced : null;
    this.equipped[slot] = id;
    return true;
  }

  /** This class's own progress (potions are shared, see Game.snapshot). */
  toRecord(): ClassRecord { return { level: this.level, xp: this.xp, learned: { ...this.learned }, equipped: [...this.equipped], kills: this.kills, ...(this.advance ? { advance: this.advance } : {}), gear: structuredClone(this.gear) }; }

  /**
   * Take (or change) an advancement branch: drop the other branch's skills, learn this branch's two skills and
   * seat them — the ultimate on the two-hand slot, the other on a free single-hand slot (else the 比 6 slot).
   * Time: O(skills)
   */
  advanceTo(branch: string) {
    this.advance = branch;
    for (const s of skillsOf(this.cls)) if (s.branch && s.branch !== branch) {
      delete this.learned[s.id];
      this.equipped = this.equipped.map(e => (e === s.id ? null : e));
    }
    for (const s of skillsOf(this.cls).filter(x => x.branch === branch)) {
      if (!this.learned[s.id]) this.learned[s.id] = 1;
      if (this.equipped.includes(s.id)) continue;
      if (weightOf(s) === 'ult') this.equipped[4] = s.id;
      else { const free = [2, 3, 0, 1].find(i => !this.equipped[i]); this.equipped[free ?? 3] = s.id; }
    }
    this.hp = this.maxHp; this.mp = this.maxMp;
    this.refreshAura();
  }

  applyRecord(d: ClassRecord) {
    this.advance = d.advance ?? null;
    this.level = d.level; this.xp = d.xp; this.learned = { ...this.learned, ...d.learned };
    // v1 saves had 4 slots with no weight rules → re-seat everything that was equipped.
    this.equipped = [null, null, null, null, null];
    const prev = (d.equipped ?? []).filter((x): x is string => !!x && !!this.learned[x]);
    if (d.equipped?.length === 5) d.equipped.forEach((id, i) => { if (id && this.learned[id] && Player.fits(id, i)) this.equipped[i] = id; });
    else prev.forEach(id => this.autoEquip(id));
    // skills stored while playing another class fill any empty fitting slot
    for (const id of Object.keys(this.learned)) if (!this.equipped.includes(id)) this.autoEquip(id);
    this.kills = d.kills ?? 0;
    this.gear = structuredClone(d.gear ?? {});
    this.gs = gearStats(this.gear);
    this.hp = this.maxHp; this.mp = this.maxMp;
    this.refreshAura();
  }
}
