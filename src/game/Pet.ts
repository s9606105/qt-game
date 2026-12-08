/**
 * MODULE: Pet
 * Purpose: A small companion that follows the hero, fights automatically (no gesture needed), levels up from a
 *          share of the hero's XP and evolves (bigger + accessory) at Lv.20 and Lv.40.
 * Use case: Game owns one active Pet. Effects that touch the world (damage, heal, shield, slow, burn) go through
 *           PetHost so the pet never reaches into Game's internals.
 */
import * as THREE from 'three';
import { toon } from '../render/toon';
import { heightAt } from '../world/terrain';
import { buildSlime, SHARED_GEO, type Monster } from './Monster';
import { buildMushroom, buildGhost, buildGolem, buildCrab, buildFox, buildSheep } from './creatures';
import { buildCat } from './NPC';
import { xpToNext } from './data';
import { type PetDef, PET_MAX_LEVEL, petStage, petAtk } from './pets';

export interface PetRecord { level: number; xp: number }

export interface PetHost {
  /** Deal pet damage to a monster (no crit, armor applies). */
  petHit(m: Monster, dmg: number): void;
  healHero(frac: number): void;
  /** Bubble shield that blocks the hero's next hit. */
  shieldHero(): void;
  slow(m: Monster, seconds: number): void;
  /** Damage over time on one monster, or on every monster in a radius when `radius` is set. */
  dot(at: Monster, dmg: number, ticks: number, radius?: number): void;
  knock(m: Monster, from: THREE.Vector3, force: number): void;
  puff(at: THREE.Vector3, color: string): void;
}

const ribbonGeo = new THREE.TorusGeometry(0.22, 0.07, 8, 18);
const haloGeo = new THREE.TorusGeometry(0.34, 0.04, 8, 28);
const PET_GEO = new Set<THREE.BufferGeometry>([ribbonGeo, haloGeo]);

export class Pet {
  root = new THREE.Group();
  level: number; xp: number;
  /** 0..1. Each monster area hit takes 12%; regenerates 6%/s; at 0 the pet rests for 10 s, then comes back full. */
  hp = 1;
  restUntil = 0;
  private model: THREE.Object3D | null = null;
  private t = 0; private attackT = 0; private skillT = 3; private lungeT = 0;
  private yaw = 0;
  private builtStage = -1;

  constructor(public def: PetDef, rec: PetRecord) {
    this.level = rec.level; this.xp = rec.xp;
  }

  get pos() { return this.root.position; }
  get stage() { return petStage(this.level); }
  get resting() { return this.t < this.restUntil; }
  /** Hero ATK, refreshed every update (pet damage scales with it). */
  private heroAtk = 10;
  get atk() { return petAtk(this.def, this.level, this.heroAtk); }
  get xpNext() { return xpToNext(this.level); }
  toRecord(): PetRecord { return { level: this.level, xp: this.xp }; }

  /** (Re)build the model for the current evolution stage. Time: O(1) */
  build() {
    if (this.model) { this.root.remove(this.model); disposeTree(this.model); }
    const d = this.def, boss = !!d.boss;
    const m = d.family === 'cat' ? buildCat()
      : d.family === 'slime' ? buildSlime(d.color, boss)
      : d.family === 'mushroom' ? buildMushroom(d.color, d.color2, boss)
      : d.family === 'ghost' ? buildGhost(d.color, d.color2)
      : d.family === 'golem' ? buildGolem(d.color, d.color2, boss)
      : d.family === 'crab' ? buildCrab(d.color, d.color2, boss)
      : d.family === 'fox' ? buildFox(d.color, d.color2, boss)
      : buildSheep(d.color, d.color2, boss);
    // builders share materials with nothing else, but some reuse module-level ones (eyes); clone so dispose is safe
    m.traverse((o: any) => { if (o.isMesh) { o.material = o.material.clone(); o.castShadow = true; } });
    const stage = this.stage;
    const top = new THREE.Box3().setFromObject(m).max.y;
    if (stage >= 1) {
      const r = new THREE.Mesh(ribbonGeo, toon({ color: '#ff7aa8', emissive: '#ff4f8a', emissiveIntensity: 0.3, rim: 0.6 }));
      r.position.set(0.18, top - 0.02, 0.05); r.rotation.set(0.3, 0.6, 0.8); r.scale.set(1, 0.6, 1);
      m.add(r);
    }
    if (stage >= 2) {
      const h = new THREE.Mesh(haloGeo, toon({ color: '#ffe680', emissive: '#ffcf40', emissiveIntensity: 1.6, rim: 0 }));
      h.position.y = top + 0.28; h.rotation.x = Math.PI / 2; h.name = 'halo';
      m.add(h);
    }
    // evolution reads as "grew up": 0.6 → 0.72 → 0.86 of a monster's size
    const s = [0.6, 0.72, 0.86][stage] + (d.boss ? 0.06 : 0);
    m.scale.setScalar(d.family === 'cat' ? s * 1.6 : s);
    this.model = m;
    this.builtStage = stage;
    this.root.add(m);
    return this;
  }

  /** @return levels gained and whether the pet evolved. Time: O(levels gained) */
  gainXp(n: number): { ups: number; evolved: boolean } {
    if (this.level >= PET_MAX_LEVEL) return { ups: 0, evolved: false };
    const before = this.stage;
    this.xp += Math.round(n);
    let ups = 0;
    while (this.level < PET_MAX_LEVEL && this.xp >= this.xpNext) { this.xp -= this.xpNext; this.level++; ups++; }
    if (this.level >= PET_MAX_LEVEL) this.xp = 0;
    const evolved = this.stage !== before;
    if (evolved) this.build();
    return { ups, evolved };
  }

  /** A monster's area attack caught the pet. Pets never die: at 0 HP they rest 10 s. */
  hurt(frac: number) {
    if (this.resting) return;
    this.hp = Math.max(0, this.hp - frac);
    if (this.hp <= 0) this.restUntil = this.t + 10;
  }

  /** Place next to the hero instantly (map change, summon). */
  snapTo(hero: THREE.Vector3, yaw: number) {
    const off = new THREE.Vector3(1.6, 0, -0.5).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.pos.set(hero.x + off.x, 0, hero.z + off.z);
    this.pos.y = heightAt(this.pos.x, this.pos.z);
  }

  /**
   * Follow the hero; when there is a target, run to it and attack on a timer.
   * @param target monster the hero is fighting (null = just follow) @param heroHpFrac for heal timing @param heroAtk hero ATK
   * Time: O(1)
   */
  update(dt: number, hero: THREE.Vector3, heroYaw: number, heroHpFrac: number, heroAtk: number, target: Monster | null, host: PetHost) {
    this.t += dt; this.heroAtk = heroAtk;
    if (this.builtStage !== this.stage) this.build();
    if (!this.resting && this.hp < 1) this.hp = Math.min(1, this.hp + dt * 0.06);
    if (this.restUntil && !this.resting && this.hp === 0) this.hp = 1;
    const d = this.def;
    let goal: THREE.Vector3;
    let fighting = false;
    if (target && target.alive && !this.resting) {
      const to = new THREE.Vector3(target.pos.x - this.pos.x, 0, target.pos.z - this.pos.z);
      const reach = 1.4 + target.radius;
      goal = to.length() > reach ? target.pos.clone().addScaledVector(to.normalize(), -reach) : this.pos.clone();
      fighting = to.length() < reach + 0.6;
      if (fighting && this.t >= this.attackT) this.attack(target, host);
    } else {
      goal = hero.clone().add(new THREE.Vector3(1.6, 0, -0.5).applyAxisAngle(new THREE.Vector3(0, 1, 0), heroYaw));
    }
    // timed support skills work even while just following
    this.skillT -= dt;
    if (this.skillT <= 0 && !this.resting) this.support(heroHpFrac, target, host);

    const dx = goal.x - this.pos.x, dz = goal.z - this.pos.z, dist = Math.hypot(dx, dz);
    if (dist > 28) { this.snapTo(hero, heroYaw); host.puff(this.pos, d.color2); }
    const moving = dist > 0.3;
    if (moving) {
      const sp = Math.min(dist * 3, this.resting ? 5 : 10);
      this.pos.x += (dx / dist) * sp * dt; this.pos.z += (dz / dist) * sp * dt;
      this.yaw = Math.atan2(dx, dz);
    } else if (target && target.alive) this.yaw = Math.atan2(target.pos.x - this.pos.x, target.pos.z - this.pos.z);
    this.pos.y = heightAt(this.pos.x, this.pos.z);
    this.root.rotation.y += Math.atan2(Math.sin(this.yaw - this.root.rotation.y), Math.cos(this.yaw - this.root.rotation.y)) * Math.min(1, dt * 10);

    // look: hop while moving, lunge on attack, droop while resting, ghosts float
    const m = this.model!;
    this.lungeT = Math.max(0, this.lungeT - dt);
    const hop = moving ? Math.abs(Math.sin(this.t * 11)) * 0.25 : Math.abs(Math.sin(this.t * 2.5)) * 0.06;
    m.position.y = (d.family === 'ghost' ? 0.5 + Math.sin(this.t * 2.2) * 0.15 : hop) * (this.resting ? 0.2 : 1);
    m.position.z = Math.sin(Math.min(1, this.lungeT / 0.25) * Math.PI) * 0.6;
    m.rotation.z = this.resting ? 0.5 : 0;
    const halo = m.getObjectByName('halo'); if (halo) halo.rotation.z += dt * 2;
  }

  private attack(target: Monster, host: PetHost) {
    const d = this.def;
    this.attackT = this.t + 1.3;
    this.lungeT = 0.25;
    host.petHit(target, this.atk);
    if (d.skill === 'slow') host.slow(target, d.boss ? 3 : 2);
    else if (d.skill === 'burn') host.dot(target, Math.round(this.atk * (d.id === 'tsuki' ? 0.6 : d.boss ? 0.5 : 0.35)), 3);
    else if (d.skill === 'wind') host.knock(target, this.pos, 1.5);
  }

  private support(heroHpFrac: number, target: Monster | null, host: PetHost) {
    const d = this.def;
    switch (d.skill) {
      case 'heal':
        this.skillT = 8;
        if (heroHpFrac < 1) host.healHero(d.boss ? 0.08 : 0.05);
        break;
      case 'bubble': this.skillT = d.boss ? 9 : 12; host.shieldHero(); break;
      case 'poison':
        this.skillT = d.boss ? 5 : 6;
        if (target && target.alive) host.dot(target, Math.round(this.atk * 0.6), 4, d.boss ? 4.5 : 3.2);
        break;
      case 'claw':
        this.skillT = 4;
        if (target && target.alive && this.pos.distanceTo(target.pos) < 3 + target.radius) { host.petHit(target, this.atk); this.lungeT = 0.25; }
        break;
      default: this.skillT = 5;
    }
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.root);
    if (this.model) disposeTree(this.model);
    this.model = null;
  }
}

/** Free a pet model: every material is a per-pet clone; geometry is freed unless it is a shared module geometry. */
function disposeTree(o: THREE.Object3D) {
  o.traverse((c: any) => {
    if (!c.isMesh) return;
    c.material.dispose();
    if (!SHARED_GEO.has(c.geometry) && !PET_GEO.has(c.geometry)) c.geometry.dispose();
  });
}
