/**
 * MODULE: Monster
 * Purpose: Monster visuals (procedural chibi slimes, toon-shaded KayKit skeletons) + a small telegraphing AI FSM.
 * Use case: Spawned by Game around the player; Game owns damage resolution via the MonsterHost interface.
 */
import * as THREE from 'three';
import { gearScale } from './scaling';
import { toon, cloneToon } from '../render/toon';
import { instantiate, Animator } from '../core/assets';
import type { MonsterDef } from './data';
import { heightAt } from '../world/terrain';
import { buildMushroom, buildGhost, buildGolem, buildCrab, buildFox, buildSheep, CREATURE_GEO } from './creatures';

export interface MonsterHost {
  playerPos: THREE.Vector3;
  playerAlive: boolean;
  /** Schedules an area hit on the player after `delay` seconds, showing a telegraph. */
  /** @param knock metres to shove the player away from the centre on hit (rams, boss slams) */
  telegraphHit(m: Monster, center: THREE.Vector3, radius: number, delay: number, dmg: number, knock?: number): void;
  shootAtPlayer(m: Monster, from: THREE.Vector3, dmg: number, angle?: number, delay?: number): void;
  summon(m: Monster, id: string, n: number): void;
  playerSpot(spread: number): THREE.Vector3;
  puff(at: THREE.Vector3, color: string): void;
  shake(a: number): void;
  /** Boss 小招/大招: shows the warning + zones and resolves the hit. @return seconds the boss should hold its cast pose */
  bossUlt(m: Monster, kind: 'small' | 'big'): number;
}

type State = 'idle' | 'wander' | 'chase' | 'windup' | 'cast' | 'dead' | 'spawn';

const slimeBodyGeo = new THREE.SphereGeometry(1, 32, 24);
const eyeGeo = new THREE.SphereGeometry(0.13, 16, 12);
const shineGeo = new THREE.SphereGeometry(0.05, 8, 6);
const cheekGeo = new THREE.CircleGeometry(0.12, 16);
const eyeMat = toon({ color: '#2a1b3d', rim: 0 });
export const SHARED_GEO = new Set<THREE.BufferGeometry>([slimeBodyGeo, eyeGeo, shineGeo, cheekGeo, ...CREATURE_GEO]);
const shineMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
const cheekMat = new THREE.MeshBasicMaterial({ color: '#ff7fa8', transparent: true, opacity: 0.7, depthWrite: false });
const crownMat = toon({ color: '#ffd84a', emissive: '#ffb800', emissiveIntensity: 0.6, rim: 0.6 });

/** Chibi slime: glossy squishy body, big sparkly eyes, blush. Time: O(1) */
export function buildSlime(color: string, boss: boolean): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(slimeBodyGeo, toon({ color, rim: 0.7, rimColor: '#ffffff', transparent: true, opacity: 0.93 }));
  body.scale.set(0.75, 0.66, 0.75); body.position.y = 0.62; body.castShadow = true; body.name = 'body';
  // inner core gives a jelly depth cue
  const core = new THREE.Mesh(slimeBodyGeo, toon({ color: new THREE.Color(color).offsetHSL(0, 0.1, 0.12).getStyle(), rim: 0 }));
  core.scale.setScalar(0.45); core.position.set(0.1, 0.45, -0.1);
  const face = new THREE.Group(); face.name = 'face';
  for (const sx of [-1, 1]) {
    const e = new THREE.Mesh(eyeGeo, eyeMat); e.scale.set(0.8, 1.15, 0.6); e.position.set(sx * 0.22, 0.68, 0.63);
    const s = new THREE.Mesh(shineGeo, shineMat); s.position.set(sx * 0.22 + 0.04, 0.75, 0.71);
    const c = new THREE.Mesh(cheekGeo, cheekMat); c.position.set(sx * 0.38, 0.55, 0.62); c.rotation.y = sx * 0.5;
    face.add(e, s, c);
  }
  const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.018, 6, 12, Math.PI), eyeMat);
  mouth.position.set(0, 0.56, 0.69); mouth.rotation.z = Math.PI;
  face.add(mouth);
  g.add(body, core, face);
  if (boss) {
    const crown = new THREE.Group();
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.12, 16, 1, true), crownMat);
    crown.add(band);
    for (let i = 0; i < 5; i++) {
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.18, 6), crownMat);
      const a = (i / 5) * Math.PI * 2; sp.position.set(Math.cos(a) * 0.28, 0.14, Math.sin(a) * 0.28);
      crown.add(sp);
    }
    crown.position.y = 1.22; crown.rotation.z = 0.15;
    g.add(crown);
  }
  return g;
}

export class Monster {
  root = new THREE.Group();
  hp: number; maxHp: number; atk: number; level: number;
  state: State = 'spawn';
  yaw = Math.random() * Math.PI * 2;
  private t = 0; private stateT = 0; private attackT = 0; private wanderTarget = new THREE.Vector3();
  slowUntil = 0; hitFlash = 0; deadT = 0; removed = false;
  anim: Animator | null = null;
  private model: THREE.Object3D | null = null;
  home: THREE.Vector3;
  phase = 0;           // boss phase counter
  private bossSpecialT = 6;
  /** Boss ultimates: 小招 on a timer, 大招 at 70 % / 35 % HP and on a longer timer. */
  private ultSmallT = 11; private ultBigT = 38; private ultMarks = [0.7, 0.35];
  castUntil = 0;
  id = Math.random().toString(36).slice(2);
  lastHitBy = 0;
  /** Estimated ground velocity (m/s), used for projectile lead. */
  vel = new THREE.Vector3();
  private flashMats: THREE.MeshToonMaterial[] = [];
  private baseEm: THREE.Color[] = [];

  /** 秘境 bosses cast their 小招 / 大招 more often (timers × this). */
  ultPace = 1;
  /** 秘境 berserk (last minute of the clock) has been applied. */
  enraged = false;

  constructor(public def: MonsterDef, pos: THREE.Vector3, levelBonus = 0, hard?: { hpMul?: number; atkMul?: number; ultPace?: number }) {
    this.level = def.level + levelBonus;
    const k = 1 + levelBonus * 0.18;
    // Equipment compensation (scaling.ts): the training dummy and non-combat data stay untouched.
    const g = def.xp > 0 ? gearScale(this.level) : null;
    this.maxHp = this.hp = Math.round(def.hp * k * (g?.hp ?? 1) * (hard?.hpMul ?? 1));
    this.atk = Math.round((g ? g.atk(def.atk) : def.atk) * k * (hard?.atkMul ?? 1));
    if (hard?.ultPace) { this.ultPace = hard.ultPace; this.ultSmallT *= hard.ultPace; this.ultBigT *= hard.ultPace; }
    this.root.position.copy(pos);
    this.home = pos.clone();
    this.root.scale.setScalar(0.01);
  }

  get pos() { return this.root.position; }
  get radius() { return 0.6 * this.def.scale; }
  get alive() { return this.state !== 'dead'; }
  get height() { return ({ slime: 1.3, mushroom: 1.3, ghost: 2.1, golem: 2.6, skeleton: 2.4, crab: 1.3, fox: 1.5, sheep: 1.4 })[this.def.kind] * this.def.scale; }
  /** Damage reduction right now: base armor, or heavy armor while a crab hides in its shell. */
  armorNow(now: number) { return now < this.shellUntil ? 0.85 : (this.def.armor ?? 0); }
  /** Procedural families squash/float instead of playing skeletal clips. */
  get procedural() { return this.def.kind !== 'skeleton'; }
  private specialN = 0;
  private blinkT = 0;
  private trailT = 0;
  /** Fire patches dropped so far (play-test hook). */
  trails = 0;
  shellUntil = 0;
  private lastNow = 0;
  /** Active charge (ram/shell): hold in place until `start`, then slide to `to` over T seconds. */
  private dash: { from: THREE.Vector3; to: THREE.Vector3; start: number; T: number } | null = null;

  async build() {
    const d = this.def;
    if (d.kind === 'slime') this.model = buildSlime(d.color!, !!d.boss);
    else if (d.kind === 'mushroom') this.model = buildMushroom(d.color!, d.color2!, !!d.boss);
    else if (d.kind === 'ghost') this.model = buildGhost(d.color!, d.color2!);
    else if (d.kind === 'golem') this.model = buildGolem(d.color!, d.color2!, !!d.boss);
    else if (d.kind === 'crab') this.model = buildCrab(d.color!, d.color2!, !!d.boss);
    else if (d.kind === 'fox') this.model = buildFox(d.color!, d.color2!, !!d.boss);
    else if (d.kind === 'sheep') this.model = buildSheep(d.color!, d.color2!, !!d.boss);
    else {
      const { root, clips } = await instantiate(this.def.model!);
      this.model = root;
      this.anim = new Animator(root, clips);
      this.anim.once('Spawn_Ground_Skeletons', 1.4);
      if (this.def.boss || this.def.tint) root.traverse((o: any) => {
        if (!o.isMesh) return;
        o.material = cloneToon(o.material); o.userData.ownMat = true;
        o.material.color = new THREE.Color(this.def.tint ?? '#d8c8ff');
        o.material.emissive = new THREE.Color(this.def.tint ? new THREE.Color(this.def.tint).multiplyScalar(0.18) : '#4a2a7a');
      });
    }
    // Per-instance materials so hit-flash on one monster doesn't light up every clone.
    this.model.traverse((o: any) => {
      if (!o.isMesh || !o.material?.emissive) return;
      if (!o.userData.ownMat) { o.material = cloneToon(o.material); o.userData.ownMat = true; }
      o.userData.baseEmissive = o.material.emissive.clone();
      this.flashMats.push(o.material);
    });
    this.root.add(this.model);
    return this;
  }

  /**
   * AI tick. @param dt seconds @param host world interface @param now game time
   * Time: O(1)
   */
  update(dt: number, host: MonsterHost, now: number) {
    this.t += dt; this.stateT += dt; this.lastNow = now;
    this.anim?.update(dt);
    const s = this.def.scale;
    if (this.state === 'spawn') {
      const k = Math.min(1, this.stateT / 0.6);
      this.root.scale.setScalar(s * (k < 1 ? 1 - Math.pow(1 - k, 3) * 1.0 + Math.sin(k * Math.PI) * 0.25 : 1));
      if (k >= 1) { this.root.scale.setScalar(s); this.setState('idle'); }
      return;
    }
    if (this.state === 'dead') {
      this.deadT += dt;
      if (this.procedural) {
        const k = Math.min(1, this.deadT / 0.5);
        this.root.scale.set(s * (1 + k * 0.8), s * (1 - k), s * (1 + k * 0.8));
        if (k >= 1) this.removed = true;
      } else if (this.deadT > 2.2) {
        this.root.position.y -= dt * 1.5;
        if (this.deadT > 3.5) this.removed = true;
      }
      return;
    }

    const slow = now < this.slowUntil ? 0.45 : 1;
    const toP = new THREE.Vector3().subVectors(host.playerPos, this.pos); toP.y = 0;
    const dist = toP.length();
    let moving = false;
    const speed = this.def.speed * slow;

    if (this.dash) {
      // committed charge: no steering, so a sidestep or roll beats it
      const k = (now - this.dash.start) / this.dash.T;
      if (k >= 0) {
        this.pos.lerpVectors(this.dash.from, this.dash.to, Math.min(1, k));
        moving = true;
        if (k >= 1) { this.dash = null; this.setState('chase'); }
      }
      this.faceTo(new THREE.Vector3().subVectors(this.dash?.to ?? host.playerPos, this.pos), dt);
    } else if (this.state === 'idle' || this.state === 'wander') {
      if (host.playerAlive && dist < this.def.aggro) this.setState('chase');
      else if (this.state === 'idle' && this.stateT > 2 + Math.random() * 3) {
        this.wanderTarget.set(this.home.x + (Math.random() - 0.5) * 14, 0, this.home.z + (Math.random() - 0.5) * 14);
        this.setState('wander');
      } else if (this.state === 'wander') {
        const d = new THREE.Vector3(this.wanderTarget.x - this.pos.x, 0, this.wanderTarget.z - this.pos.z);
        if (d.length() < 0.8 || this.stateT > 6) this.setState('idle');
        else { d.normalize(); this.move(d, speed * 0.4, dt); moving = true; }
      }
    } else if (this.state === 'chase') {
      const leash = this.def.boss ? 45 : 40;
      if (!host.playerAlive || dist > this.def.aggro * 2.2 || this.pos.distanceTo(this.home) > leash) {
        this.home.copy(this.pos); this.setState('idle');
      } else if (this.def.special === 'blink' && dist < 4.5 && now >= this.blinkT) {
        // Kiting caster: hop away when the player closes in, so melee classes have to chase/dodge-in.
        this.blinkT = now + 5;
        host.puff(this.pos, this.def.color2 ?? '#ffffff');
        const away = toP.clone().normalize().multiplyScalar(-8).applyAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * 1.4);
        this.pos.add(away);
        host.puff(this.pos, this.def.color2 ?? '#ffffff');
      } else if (this.def.special === 'ram' && dist > 5 && dist < 12 && now >= this.attackT) {
        this.attackT = now + this.def.attackCd * 1.6;
        this.setState('windup');
        this.charge(host, host.playerPos.clone(), now, 0.7);
      } else if (dist <= this.def.attackRange && now >= this.attackT) {
        this.beginAttack(host, toP, dist, now);
      } else if (dist > this.def.attackRange * 0.8) {
        this.move(toP.normalize(), speed, dt); moving = true;

      } else {
        this.faceTo(toP, dt);
      }
      // fire foxes leave burning ground wherever they run or stand: never chase a fox in a straight line
      if (this.def.special === 'firetrail' || this.def.bossSkill === 'foxqueen') {
        if (now >= this.trailT) {
          this.trailT = now + (this.def.boss ? 1.2 : 1.8);
          this.trails++;
          host.telegraphHit(this, this.pos.clone(), 1.8 * Math.min(2, this.def.scale), 1.0, Math.round(this.atk * 0.5));
        }
      }
      if (this.def.boss) {
        const low = this.hp < this.maxHp * 0.5;
        this.bossSpecialT -= dt; this.ultSmallT -= dt; this.ultBigT -= dt;
        const mark = this.ultMarks.length && this.hp < this.maxHp * this.ultMarks[0];
        // Ultimates take priority over ordinary specials; at most one thing is cast at a time.
        if (dist < 24 && (mark || this.ultBigT <= 0)) {
          if (mark) this.ultMarks.shift();
          this.ultBigT = (low ? 28 : 38) * this.ultPace;
          this.cast(host, 'big', now);
        } else if (dist < 24 && this.ultSmallT <= 0) {
          this.ultSmallT = (low ? 9 : 13) * this.ultPace;
          this.cast(host, 'small', now);
        } else if (this.bossSpecialT <= 0 && dist < 22) { this.bossSpecial(host); this.bossSpecialT = low ? 6 : 9; }
      }
    } else if (this.state === 'cast') {
      this.faceTo(toP, dt * 0.3);
      if (now >= this.castUntil && !this.dash) this.setState('chase');
    } else if (this.state === 'windup') {
      if (this.stateT > (this.def.boss ? 1.4 : 0.9) && !this.dash) this.setState('chase');
    }

    // Visual life: slimes squash & bounce, skeletons blend run/idle.
    if (this.def.kind === 'slime') {
      const body = this.model!.getObjectByName('body')!;
      const bounce = moving ? Math.abs(Math.sin(this.t * 9)) : Math.abs(Math.sin(this.t * 3)) * 0.25;
      this.model!.position.y = bounce * 0.45 * (moving ? 1 : 0.4);
      const sq = this.state === 'windup' ? 1 - Math.min(1, this.stateT * 2) * 0.35 : 1;
      body.scale.set(0.75 * (1 + (1 - bounce) * 0.12) / sq, 0.66 * (0.9 + bounce * 0.2) * sq, 0.75 * (1 + (1 - bounce) * 0.12) / sq);
    } else if (this.def.kind === 'mushroom') {
      const body = this.model!.getObjectByName('body')!;
      const hop = moving ? Math.abs(Math.sin(this.t * 7)) : Math.abs(Math.sin(this.t * 2)) * 0.15;
      body.position.y = hop * 0.5;
      const sq = this.state === 'windup' ? 1 - Math.min(1, this.stateT * 2) * 0.3 : 1;
      body.scale.set((1 + (1 - hop) * 0.08) / sq, (0.92 + hop * 0.14) * sq, (1 + (1 - hop) * 0.08) / sq);
    } else if (this.def.kind === 'ghost') {
      const body = this.model!.getObjectByName('body')!;
      body.position.y = 0.6 + Math.sin(this.t * 2.2) * 0.25;
      body.rotation.z = Math.sin(this.t * 1.7) * 0.08;
      const wave = this.state === 'windup' ? -1.8 : Math.sin(this.t * 4) * 0.3;
      const aL = body.getObjectByName('armL'), aR = body.getObjectByName('armR');
      if (aL) aL.rotation.z = -1.1 + wave * 0.5; if (aR) aR.rotation.z = 1.1 - wave * 0.5;
    } else if (this.def.kind === 'golem') {
      const body = this.model!.getObjectByName('body')!;
      const step = moving ? Math.sin(this.t * 5) : 0;
      body.position.y = Math.abs(step) * 0.12;
      body.rotation.z = step * 0.06;
      const raise = this.state === 'windup' ? Math.min(1, this.stateT * 2.2) * 2.6 : 0;
      const aL = body.getObjectByName('armL'), aR = body.getObjectByName('armR');
      if (aL) aL.rotation.x = -raise + step * 0.5; if (aR) aR.rotation.x = -raise - step * 0.5;
      const core = body.getObjectByName('core'); if (core) core.rotation.y += dt * 2;
    } else if (this.def.kind === 'crab') {
      const body = this.model!.getObjectByName('body')!;
      const hidden = now < this.shellUntil;
      body.position.y = hidden ? -0.25 : (moving ? Math.abs(Math.sin(this.t * 14)) * 0.06 : 0);
      body.rotation.z = moving && !hidden ? Math.sin(this.t * 14) * 0.08 : 0;
      const shell = body.getObjectByName('shell')!; shell.scale.setScalar(hidden ? 1.25 : 1);
      const snap = this.state === 'windup' ? Math.abs(Math.sin(this.stateT * 18)) * 0.6 : Math.sin(this.t * 3) * 0.1;
      const aL = body.getObjectByName('armL'), aR = body.getObjectByName('armR');
      if (aL) { aL.rotation.x = -snap; aL.visible = !hidden; } if (aR) { aR.rotation.x = -snap; aR.visible = !hidden; }
    } else if (this.def.kind === 'fox') {
      const body = this.model!.getObjectByName('body')!;
      const bound = moving ? Math.abs(Math.sin(this.t * 10)) : Math.abs(Math.sin(this.t * 2)) * 0.1;
      body.position.y = bound * 0.35;
      body.rotation.x = moving ? Math.sin(this.t * 10) * 0.12 : 0;
      const tails = body.getObjectByName('tails')!;
      tails.rotation.y = Math.sin(this.t * 3) * 0.35; tails.rotation.x = this.state === 'windup' ? -0.5 : 0;
    } else if (this.def.kind === 'sheep') {
      const body = this.model!.getObjectByName('body')!;
      const hop = moving ? Math.abs(Math.sin(this.t * 8)) : Math.abs(Math.sin(this.t * 1.8)) * 0.1;
      body.position.y = hop * 0.3;
      body.rotation.x = this.dash ? 0.35 : 0;
      const wool = body.getObjectByName('wool')!;
      wool.scale.setScalar(this.state === 'windup' && !this.dash ? 1 + Math.min(1, this.stateT * 2) * 0.25 : 1 + Math.sin(this.t * 2) * 0.03);
    } else if (this.anim) {
      if (moving) this.anim.loop(this.state === 'wander' ? 'Walking_A' : 'Running_A', 0.2, slow);
      else this.anim.loop(this.state === 'chase' || this.state === 'windup' ? 'Idle_Combat' : 'Idle');
    }
    if (this.hitFlash > 0) {
      this.hitFlash -= dt;
      const f = Math.max(0, this.hitFlash) * 5;
      if (!this.baseEm.length) this.baseEm = this.flashMats.map(m => m.emissive.clone());
      this.flashMats.forEach((m, i) => m.emissive.copy(this.baseEm[i]).addScalar(f));
    }
    this.root.position.y = heightAt(this.pos.x, this.pos.z);
    this.root.rotation.y = this.yaw;
  }

  private beginAttack(host: MonsterHost, toP: THREE.Vector3, dist: number, now: number) {
    this.attackT = now + this.def.attackCd;
    this.yaw = Math.atan2(toP.x, toP.z);
    this.setState('windup');
    this.specialN++;
    if (this.def.ranged) {
      this.anim?.once('Spellcast_Shoot', 1);
      const from = this.pos.clone(); from.y += (this.def.kind === 'ghost' ? 1.4 : 1.6) * this.def.scale;
      // volley casters fan out 3 shots (5 for the witch): sidestep through the gaps instead of running away
      const n = this.def.bossSkill === 'eclipse' ? 7 : this.def.bossSkill === 'witch' ? 5 : this.def.special === 'volley' ? 3 : 1;
      for (let i = 0; i < n; i++) host.shootAtPlayer(this, from, this.atk, n > 1 ? (i / (n - 1) - 0.5) * 0.7 : 0);
      return;
    }
    // hermit crabs: every 3rd swing, hide (armor 85%) and then burst out in a ram — hit it before or after, not during
    if (this.def.special === 'shell' && this.specialN % 3 === 0) {
      this.shellUntil = now + 1.4;
      const to = this.pos.clone().add(toP.clone().normalize().multiplyScalar(Math.min(10, dist + 4)));
      this.charge(host, to, now + 1.4, 0.45);
      return;
    }
    // Telegraph centred slightly ahead → player can step out (fair for slower gesture input).
    const center = this.pos.clone().add(toP.normalize().multiplyScalar(Math.min(dist, this.def.attackRange * 0.7)));
    const quake = this.def.special === 'quake';
    const r = this.def.boss ? 4.2 : quake ? 3.2 * this.def.scale : 1.6 + this.def.scale * 0.5;
    const delay = this.def.boss ? 1.0 : quake ? 1.1 : 0.75;
    host.telegraphHit(this, center, r, delay, this.atk);
    if (quake) setTimeout(() => this.alive && host.shake(0.25), delay * 1000);
    // spore puffers: every 3rd swing also leaves a lingering cloud around themselves
    if (this.def.special === 'spores' && this.specialN % 3 === 0) host.telegraphHit(this, this.pos.clone(), 3.4 * this.def.scale, 1.3, Math.round(this.atk * 0.7));
    if (this.anim) this.anim.once(this.def.boss ? '2H_Melee_Attack_Chop' : 'Unarmed_Melee_Attack_Punch_A', this.def.boss ? 0.8 : 1);
  }

  /**
   * Telegraphed charge: the landing circle appears now, the body slides there after `hold`, the hit knocks back.
   * @param to landing point @param start game time when the slide begins @param T slide duration (s)
   */
  private charge(host: MonsterHost, to: THREE.Vector3, start: number, T: number) {
    const hold = Math.max(0, start - this.lastNow) + 0.35;
    this.dash = { from: this.pos.clone(), to: to.clone(), start: this.lastNow + hold, T };
    host.telegraphHit(this, to.clone(), this.def.boss ? 4 : 2 + this.def.scale * 0.6, hold + T, Math.round(this.atk * 1.15), this.def.boss ? 7 : 4.5);
    this.anim?.once('2H_Melee_Attack_Stab', 1);
  }

  /** Hold still and cast an ultimate; ordinary specials are pushed back so nothing overlaps the warning. */
  private cast(host: MonsterHost, kind: 'small' | 'big', now: number) {
    const hold = host.bossUlt(this, kind);
    if (hold <= 0) return;
    this.setState('cast');
    this.castUntil = now + hold;
    this.bossSpecialT = Math.max(this.bossSpecialT, hold + 2.5);
    this.ultSmallT = Math.max(this.ultSmallT, hold + 4);
    this.attackT = Math.max(this.attackT, now + hold + 0.6);
    if (this.anim) this.anim.once(this.def.ranged ? 'Spellcast_Shoot' : '2H_Melee_Attack_Spinning', 0.6);
  }

  private bossSpecial(host: MonsterHost) {
    this.phase++;
    this.setState('windup');
    const low = this.hp < this.maxHp * 0.5;
    switch (this.def.bossSkill) {
      case 'queen':
        // ring of slams around her + summons babies at low HP
        host.telegraphHit(this, this.pos.clone(), 8, 1.4, this.atk * 1.3);
        if (this.hp < this.maxHp * 0.6) host.summon(this, 'slime_p', 3);
        break;
      case 'knight':
        this.anim?.once('2H_Melee_Attack_Spinning', 0.8);
        host.telegraphHit(this, this.pos.clone(), 7, 1.3, this.atk * 1.2);
        if (this.phase % 2 === 0) host.summon(this, 'skel_min', 2);
        break;
      case 'mushking':
        // spore storm: clouds drop where the player stands — keep moving
        for (let i = 0; i < (low ? 6 : 4); i++) host.telegraphHit(this, host.playerSpot(i === 0 ? 0 : 6), 3, 1.2 + i * 0.25, this.atk);
        if (low && this.phase % 2 === 0) host.summon(this, 'mush_s', 2);
        break;
      case 'golemking':
        // two-stage quake: inner slam, then a wider shockwave — dodge through the second with i-frames
        host.telegraphHit(this, this.pos.clone(), 6, 1.0, this.atk * 1.1);
        host.telegraphHit(this, this.pos.clone(), 12, 2.0, this.atk * 0.9);
        setTimeout(() => this.alive && host.shake(0.5), 1000);
        if (low && this.phase % 2 === 0) host.summon(this, 'slime_ice', 3);
        break;
      case 'witch': {
        // meteor rain on the player, then blink to a new spot so the fight keeps moving
        for (let i = 0; i < (low ? 9 : 6); i++) host.telegraphHit(this, host.playerSpot(i === 0 ? 0 : 8), 2.6, 1.1 + i * 0.22, this.atk);
        host.puff(this.pos, '#ff9ef0');
        const a = Math.random() * Math.PI * 2;
        this.pos.set(this.home.x + Math.cos(a) * 10, 0, this.home.z + Math.sin(a) * 10);
        host.puff(this.pos, '#ff9ef0');
        if (low && this.phase % 2 === 0) host.summon(this, 'ghost_star', 2);
        break;
      }
      case 'crabking': {
        // shell up (85% armor) while bubble bombs fall on the player, then burst out in a knockback ram
        this.shellUntil = this.lastNow + 2.4;
        for (let i = 0; i < (low ? 7 : 5); i++) host.telegraphHit(this, host.playerSpot(i === 0 ? 0 : 7), 2.8, 1.0 + i * 0.25, this.atk);
        this.charge(host, host.playerPos.clone(), this.lastNow + 2.4, 0.5);
        if (low && this.phase % 2 === 0) host.summon(this, 'crab_s', 2);
        break;
      }
      case 'foxqueen': {
        // nine foxfires fanned wide + fire circles under the player; at low HP she also blinks away
        const from = this.pos.clone(); from.y += 2.2 * this.def.scale * 0.5;
        for (let i = 0; i < 9; i++) host.shootAtPlayer(this, from, Math.round(this.atk * 0.8), (i / 8 - 0.5) * 2.4, 0.5 + Math.abs(i - 4) * 0.06);
        for (let i = 0; i < (low ? 4 : 2); i++) host.telegraphHit(this, host.playerSpot(i === 0 ? 0 : 5), 3.2, 1.4 + i * 0.3, this.atk);
        if (low) {
          host.puff(this.pos, '#ff6a20');
          const a = Math.random() * Math.PI * 2;
          this.pos.set(this.home.x + Math.cos(a) * 9, 0, this.home.z + Math.sin(a) * 9);
          host.puff(this.pos, '#ff6a20');
          if (this.phase % 2 === 0) host.summon(this, 'fox_s', 2);
        }
        break;
      }
      case 'skylord': {
        // leap onto the player's spot, then a sword wave rolls outward in a line — roll sideways, not backwards
        const land = host.playerPos.clone();
        host.telegraphHit(this, land.clone(), 4.5, 1.2, this.atk * 1.3, 6);
        const dir = new THREE.Vector3().subVectors(land, this.pos).setY(0).normalize();
        this.dash = { from: this.pos.clone(), to: land.clone(), start: this.lastNow + 0.7, T: 0.5 };
        this.anim?.once('Jump_Full_Short', 1);
        for (let i = 1; i <= 4; i++) host.telegraphHit(this, land.clone().addScaledVector(dir, i * 4.5), 2.4, 1.5 + i * 0.18, this.atk);
        setTimeout(() => this.alive && host.shake(0.45), 1200);
        if (low && this.phase % 2 === 0) host.summon(this, 'skel_sky', 2);
        break;
      }
      case 'eclipse': {
        // the final boss borrows the earlier bosses' patterns in turn, faster at low HP
        const k = this.phase % 3;
        if (k === 0) for (let i = 0; i < (low ? 10 : 7); i++) host.telegraphHit(this, host.playerSpot(i === 0 ? 0 : 8), 2.6, 1.0 + i * 0.2, this.atk);
        else if (k === 1) { host.telegraphHit(this, this.pos.clone(), 6, 1.0, this.atk * 1.1); host.telegraphHit(this, this.pos.clone(), 12, 2.0, this.atk * 0.9); setTimeout(() => this.alive && host.shake(0.5), 1000); }
        else {
          const from = this.pos.clone(); from.y += 2.4;
          for (let i = 0; i < 11; i++) host.shootAtPlayer(this, from, Math.round(this.atk * 0.8), (i / 10 - 0.5) * 2.8, 0.4);
          host.puff(this.pos, '#b48aff');
          const a = Math.random() * Math.PI * 2;
          this.pos.set(this.home.x + Math.cos(a) * 11, 0, this.home.z + Math.sin(a) * 11);
          host.puff(this.pos, '#b48aff');
        }
        if (low && this.phase % 2 === 0) host.summon(this, this.phase % 4 === 0 ? 'ghost_moon' : 'slime_moon', 2);
        break;
      }
    }
  }

  private faceTo(dir: THREE.Vector3, dt: number) {
    const target = Math.atan2(dir.x, dir.z);
    let d = target - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, dt * 8);
  }

  private move(dir: THREE.Vector3, speed: number, dt: number) {
    this.faceTo(dir, dt);
    this.pos.x += dir.x * speed * dt; this.pos.z += dir.z * speed * dt;
  }

  setState(s: State) { this.state = s; this.stateT = 0; }

  /** @return true if this hit killed it. Time: O(1) */
  damage(n: number, now: number): boolean {
    if (!this.alive) return false;
    this.hp -= n; this.hitFlash = 0.18; this.lastHitBy = now;
    if (this.state === 'idle' || this.state === 'wander') this.setState('chase');
    if (this.hp <= 0) {
      this.hp = 0; this.setState('dead');
      if (this.anim) this.anim.once('Death_C_Skeletons', 1, true);
      return true;
    }
    if (this.anim && !this.def.boss && this.state !== 'windup') this.anim.once('Hit_A', 1.4);
    return false;
  }

  /** Short knockback, scaled down for heavies. */
  knock(dir: THREE.Vector3, force: number) {
    const k = force / (this.def.boss ? 6 : this.def.scale);
    this.pos.x += dir.x * k; this.pos.z += dir.z * k;
  }

  /**
   * Free per-instance GPU resources. Shared glTF geometry/textures stay cached; what each clone owns is freed:
   * hit-flash material copies, procedural slime parts, and the skeleton's bone texture (WebGL keeps one per
   * SkinnedMesh skeleton until skeleton.dispose() — without this every travel leaked ~1 texture per skeleton).
   * Time: O(meshes)
   */
  dispose(scene: THREE.Scene) {
    scene.remove(this.root);
    this.anim?.mixer.stopAllAction();
    if (this.anim) this.anim.mixer.uncacheRoot(this.model);
    this.model?.traverse((o: any) => {
      if (o.isSkinnedMesh) o.skeleton?.dispose();
      else if (o.isMesh && !SHARED_GEO.has(o.geometry)) o.geometry.dispose();
      if (o.userData?.ownMat) o.material.dispose();
    });
  }
}
