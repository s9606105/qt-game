/**
 * MODULE: Summon
 * Purpose: 召喚師's allied spirits (v2.3). Each one is a spectral copy of a monster family (fox / golem / ghost …)
 *          that runs to the hero's target, hits on a timer and fades after its life runs out.
 * Use case: Game.summonSpirits() creates them from a skill's SummonSpec; Game.updateSummons() ticks them and routes
 *           every hit through SummonHost, so damage uses the hero's ATK / crit / lifesteal like any other skill.
 *
 * Why spirits don't take damage: monsters only aim at the hero (Monster AI has a single target), so a health bar on
 * spirits would add nothing to read during a gesture fight. Their cost is the cast, the cooldown and the timer.
 */
import * as THREE from 'three';
import { heightAt } from '../world/terrain';
import { buildSlime, SHARED_GEO, type Monster } from './Monster';
import { buildMushroom, buildGhost, buildGolem, buildCrab, buildFox, buildSheep } from './creatures';
import type { SummonSpec } from './data';

export interface SummonHost {
  /** Damage one monster for `mul` × hero ATK; `splash` > 0 hits everything in that radius around `at`. */
  summonHit(target: Monster, mul: number, splash: number, at: THREE.Vector3, color: string, slow?: number): void;
  /** Ranged spirits: a small bolt that flies to the target, then calls summonHit. */
  summonBolt(from: THREE.Vector3, target: Monster, mul: number, color: string): void;
}

const ringGeo = new THREE.RingGeometry(0.55, 0.72, 32);
/** Hard cap so a long fight can't fill the scene (oldest spirit is dismissed first). */
export const MAX_SUMMONS = 9;

export class Summon {
  root = new THREE.Group();
  private model: THREE.Object3D;
  private ring: THREE.Mesh;
  private mats: THREE.Material[] = [];
  private t = 0; private attackT = 0; private lungeT = 0; private yaw = 0;
  /** extra damage from 狂靈咆哮 (frenzy) */
  bonus = 0;
  /** stable spread around the hero so a pack doesn't stack on one point */
  private slotA: number;

  constructor(public spec: SummonSpec, public until: number, slot: number, now: number) {
    const d = spec;
    const m = d.family === 'slime' ? buildSlime(d.color, false)
      : d.family === 'mushroom' ? buildMushroom(d.color, d.color2, false)
      : d.family === 'ghost' ? buildGhost(d.color, d.color2)
      : d.family === 'golem' ? buildGolem(d.color, d.color2, false)
      : d.family === 'crab' ? buildCrab(d.color, d.color2, false)
      : d.family === 'fox' ? buildFox(d.color, d.color2, false)
      : buildSheep(d.color, d.color2, false);
    // spectral look: a self-lit, slightly see-through copy (reads as "mine", never as an enemy)
    m.traverse((o: any) => {
      if (!o.isMesh) return;
      o.material = o.material.clone();
      if (o.material.emissive) { o.material.emissive.set(d.color2); o.material.emissiveIntensity = 0.35; }
      o.material.transparent = true; o.material.opacity = 0.88;
      this.mats.push(o.material);
    });
    m.scale.setScalar(d.scale ?? 0.7);
    this.model = m;
    this.root.add(m);
    const rm = new THREE.MeshBasicMaterial({ color: new THREE.Color(d.color2).multiplyScalar(1.4), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    this.ring = new THREE.Mesh(ringGeo, rm);
    this.ring.rotation.x = -Math.PI / 2; this.ring.position.y = 0.05;
    this.ring.scale.setScalar(d.scale ?? 0.7);
    this.mats.push(rm);
    this.root.add(this.ring);
    this.slotA = slot * 2.399;   // golden angle
    this.attackT = now + 0.4 + Math.random() * 0.3;
  }

  get pos() { return this.root.position; }
  get reach() { return this.spec.ranged ? 11 : 1.2 + 0.6 * (this.spec.scale ?? 0.7); }

  /** Place around the hero (cast, map change). */
  placeNear(hero: THREE.Vector3) {
    const r = 2 + (this.spec.scale ?? 0.7);
    this.pos.set(hero.x + Math.cos(this.slotA) * r, 0, hero.z + Math.sin(this.slotA) * r);
    this.pos.y = heightAt(this.pos.x, this.pos.z);
  }

  /**
   * Follow the hero; with a target, close to reach and hit on the spec's timer.
   * @param now game time @param target monster to fight (null = follow) @return nothing; hits go through host
   * Time: O(1)
   */
  update(dt: number, now: number, hero: THREE.Vector3, target: Monster | null, host: SummonHost) {
    this.t += dt;
    const d = this.spec;
    let goal: THREE.Vector3;
    if (target && target.alive) {
      const to = new THREE.Vector3(target.pos.x - this.pos.x, 0, target.pos.z - this.pos.z);
      const reach = this.reach + target.radius;
      goal = to.length() > reach ? target.pos.clone().addScaledVector(to.normalize(), -reach * 0.9) : this.pos.clone();
      if (to.length() <= reach + 0.5 && now >= this.attackT) this.attack(target, now, host);
    } else {
      const r = 2 + (d.scale ?? 0.7);
      goal = new THREE.Vector3(hero.x + Math.cos(this.slotA + this.t * 0.4) * r, 0, hero.z + Math.sin(this.slotA + this.t * 0.4) * r);
    }
    const dx = goal.x - this.pos.x, dz = goal.z - this.pos.z, dist = Math.hypot(dx, dz);
    if (Math.hypot(hero.x - this.pos.x, hero.z - this.pos.z) > 30) this.placeNear(hero);
    else if (dist > 0.3) {
      const sp = Math.min(dist * 3, 10);
      this.pos.x += (dx / dist) * sp * dt; this.pos.z += (dz / dist) * sp * dt;
      this.yaw = Math.atan2(dx, dz);
    } else if (target?.alive) this.yaw = Math.atan2(target.pos.x - this.pos.x, target.pos.z - this.pos.z);
    this.pos.y = heightAt(this.pos.x, this.pos.z);
    this.root.rotation.y += Math.atan2(Math.sin(this.yaw - this.root.rotation.y), Math.cos(this.yaw - this.root.rotation.y)) * Math.min(1, dt * 10);
    // look: hop / float, lunge on hit, fade in the last 2 s
    this.lungeT = Math.max(0, this.lungeT - dt);
    const moving = dist > 0.3;
    this.model.position.y = d.family === 'ghost' ? 0.5 + Math.sin(this.t * 2.4) * 0.15 : moving ? Math.abs(Math.sin(this.t * 11)) * 0.22 : 0;
    this.model.position.z = Math.sin(Math.min(1, this.lungeT / 0.25) * Math.PI) * 0.5 * (d.scale ?? 0.7);
    const left = this.until - now;
    const a = left < 2 ? Math.max(0.15, left / 2) * (0.75 + 0.25 * Math.sin(this.t * 20)) : 1;
    for (const m of this.mats) (m as THREE.MeshBasicMaterial).opacity = (m === this.ring.material ? 0.6 : 0.88) * a;
  }

  private attack(target: Monster, now: number, host: SummonHost) {
    const d = this.spec;
    this.attackT = now + d.every;
    this.lungeT = 0.25;
    const mul = d.atk * (1 + this.bonus);
    if (d.ranged) host.summonBolt(this.pos.clone().setY(this.pos.y + 1.2), target, mul, d.color2);
    else host.summonHit(target, mul, d.radius ?? 0, target.pos.clone(), d.color2, d.slow);
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.root);
    for (const m of this.mats) m.dispose();
    this.model.traverse((c: any) => { if (c.isMesh && !SHARED_GEO.has(c.geometry)) c.geometry.dispose(); });
  }
}
