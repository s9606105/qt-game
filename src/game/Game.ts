/**
 * MODULE: Game
 * Purpose: Main simulation — player control, camera, skills/combat resolution, spawning, loot, progression, quests.
 * Use case: Created once; `start(cls)` enters play, `tick()` runs every animation frame.
 */
import * as THREE from 'three';
import { Renderer } from '../render/Renderer';
import { World } from '../world/World';
import { heightAt, normalAt, WATER_LEVEL } from '../world/terrain';
import { VFX } from './VFX';
import { Player } from './Player';
import { Monster, type MonsterHost } from './Monster';
import { CLASSES, skillsOf, monsterById, monsterPoolAt, BOSS_SPAWNS, type ClassId, type SkillDef } from './data';
import { HUD } from '../ui/HUD';
import { Controls, SIGN_SLOT } from '../input/Controls';
import type { Vision } from '../input/Vision';
import { toon, occluder } from '../render/toon';
import type { Tutorial } from './Tutorial';

interface Projectile { obj: THREE.Object3D; vel: THREE.Vector3; life: number; skill: SkillDef; hit: Set<string>; radius: number; dmgMul: number; color: string; enemy?: boolean; dmg?: number; }
interface Loot { obj: THREE.Group; kind: 'scroll' | 'potion'; skillId?: string; t: number; }
interface Later { at: number; fn: () => void; }
/** One buffered command. Latest input wins, except a buffered dodge is never overwritten (survival first). */
type Cmd = { kind: 'dodge' } | { kind: 'potion' } | { kind: 'skill'; slot: number };

/**
 * Action timing model (see README §2.2):
 * - Every action commits until its recovery ends (actionUntil); inputs during that time are buffered, not dropped.
 * - BUFFER_WINDOW: a buffered command expires if it can't start within this time (Souls-style ~0.4–0.6 s).
 * - Dodge is the only cancel: allowed once the current attack's hit frame has landed (cancelAt), like Elden Ring /
 *   Monster Hunter Rise recovery-cancel. Before the hit frame it is buffered instead.
 */
const BUFFER_WINDOW = 0.6;

const QUESTS = [
  { text: '擊敗 5 隻史萊姆', check: (g: Game) => g.questCounter >= 5, target: null as null | { x: number; z: number } },
  { text: '升到 Lv.4', check: (g: Game) => g.player.level >= 4, target: null },
  { text: '從怪物身上取得一本技能卷軸', check: (g: Game) => Object.keys(g.player.learned).length > 2, target: null },
  { text: '擊敗 <b>史萊姆女王</b>（東南方的花園）', check: (g: Game) => g.bossKills.has('boss_slime'), target: { x: 150, z: -95 } },
  { text: '擊敗 <b>亡靈騎士王</b>（西北方的墓地）', check: (g: Game) => g.bossKills.has('boss_skel'), target: { x: -150, z: 175 } },
  { text: '🎉 第一版主線完成！自由探索、收集全部技能吧', check: () => false, target: null },
];

export class Game implements MonsterHost {
  renderer: Renderer;
  world: World;
  camera: THREE.PerspectiveCamera;
  vfx: VFX;
  hud = new HUD();
  controls: Controls;
  vision: Vision | null = null;
  tutorial: Tutorial | null = null;
  player!: Player;
  monsters: Monster[] = [];
  projectiles: Projectile[] = [];
  loot: Loot[] = [];
  later: Later[] = [];
  clock = new THREE.Timer();
  now = 0;
  mode: 'menu' | 'play' = 'menu';
  paused = false;
  camYaw = Math.PI; camDist = 12; camPitch = 0.5;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private spawnT = 0;
  bossAlive = new Map<string, Monster>();
  bossRespawn: Record<string, number> = {};
  bossKills = new Set<string>();
  questCounter = 0;
  private saveT = 0;
  private menuSpin = 0;
  private respawnAt = 0;
  private lastBossEngaged: Monster | null = null;
  stats = { frames: 0, fps: 0, lastFpsT: 0 };
  /** dt clamp; automated tests on software GL raise it so game-time keeps up with wall-time. */
  maxDt = 0.05;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    this.world = new World();
    this.camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 1200);
    window.addEventListener('resize', () => { this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); });
    this.vfx = new VFX(this.world.scene);
    this.controls = new Controls(canvas);
    this.hud.onEquip = (id, slot) => { this.player.equip(id, slot); this.refreshSkillBar(); this.player.save(); };
    this.camPos.set(0, 8, 14);
  }

  get playerPos() { return this.player?.pos ?? new THREE.Vector3(); }
  get playerAlive() { return !!this.player && !this.player.dead; }

  /** Menu preview: load class model on the plaza for the class picker. */
  async preview(cls: ClassId) {
    if (this.player) this.world.scene.remove(this.player.root);
    const p = new Player(cls);
    await p.build();
    if (this.mode !== 'menu') return;
    if (this.player) this.world.scene.remove(this.player.root);
    this.player = p;
    p.root.position.set(0, heightAt(0, 9), 9);
    p.yaw = 0;
    this.world.scene.add(p.root);
    p.anim.once('Cheer', 1);
  }

  async start(cls: ClassId, cont: boolean) {
    const save = cont ? Player.loadSave() : null;
    if (!this.player || this.player.cls !== cls) {
      if (this.player) this.world.scene.remove(this.player.root);
      this.player = new Player(cls);
      await this.player.build();
      this.world.scene.add(this.player.root);
    }
    if (save && save.cls === cls) this.player.applySave(save);
    else { Player.clearSave(); this.player.save(); }
    this.questCounter = 0;
    this.player.root.position.set(0, heightAt(0, 9), 9);
    this.camYaw = Math.PI;
    this.mode = 'play';
    this.hud.show(true);
    this.refreshSkillBar();
    this.vfx.pillar(this.player.pos, CLASSES[cls].color, 10, 1.5);
    this.hud.banner(`${CLASSES[cls].name} 的冒險開始！`, '按 H 或右上角「?」查看手勢說明');
  }

  refreshSkillBar() { this.hud.buildSkillBar(this.player.def.basic, this.player.equippedSkills(), this.player.learned); }

  // ───────────────────────── main loop ─────────────────────────
  tick() {
    this.clock.update();
    const rawDt = Math.min(this.clock.getDelta(), this.maxDt);
    const dt = this.paused ? 0 : rawDt;
    this.now += dt;
    this.stats.frames++;
    if (performance.now() - this.stats.lastFpsT > 1000) { this.stats.fps = this.stats.frames; this.stats.frames = 0; this.stats.lastFpsT = performance.now(); }

    if (this.mode === 'menu') this.menuTick(rawDt);
    else if (!this.paused) this.playTick(dt);
    else this.controls.update();

    this.world.update(dt || rawDt * 0.0, this.player?.pos ?? new THREE.Vector3());
    this.vfx.update(dt);
    this.renderer.render(this.world.scene, this.camera);
    if (this.mode === 'play') this.hud.drawCamera(this.vision, this.controls);
  }

  private menuTick(dt: number) {
    this.menuSpin += dt * 0.15;
    if (this.player) {
      this.player.anim.update(dt);
      if (!this.player.anim.busy) this.player.anim.loop(this.player.def.idle);
      this.player.root.rotation.y = Math.sin(this.menuSpin * 2) * 0.5;
    }
    const target = new THREE.Vector3(0, heightAt(0, 9) + 1.4, 9);
    this.camera.position.set(Math.sin(this.menuSpin) * 2.2 - 1.6, target.y + 0.9, target.z + 6.5);
    this.camera.lookAt(target.x - 1.4, target.y, target.z);
  }

  private playTick(dt: number) {
    const p = this.player;
    const it = this.controls.update();
    if (this.controls.pressed('k')) {
      if (this.hud.skillBookOpen) this.hud.closeSkillBook();
      else this.hud.openSkillBook(skillsOf(p.cls), p.learned, p.equipped);
    }

    // camera control
    this.camYaw -= it.camYaw * dt;
    if (Math.abs(it.camYaw) > 0.01) this.manualCamT = 2;
    this.manualCamT -= dt;
    if (!p.dead) this.updateTarget(it, dt);
    this.camDist = THREE.MathUtils.clamp(this.camDist + it.zoom * 1.2, 6, 22);

    if (p.dead) {
      p.anim.update(dt);
      this.hud.death(true, this.respawnAt - this.now);
      if (this.now >= this.respawnAt) this.respawn();
    } else {
      this.updatePlayer(dt, it);
    }
    this.tutorial?.update(it);
    this.updateMonsters(dt);
    this.updateProjectiles(dt);
    this.updateLoot(dt);
    for (let i = this.later.length - 1; i >= 0; i--) if (this.later[i].at <= this.now) { const l = this.later[i]; this.later.splice(i, 1); l.fn(); }
    this.spawnTick(dt);
    this.updateCamera(dt);
    this.updateHud();
    this.saveT += dt;
    if (this.saveT > 5) { this.saveT = 0; p.save(); }
  }

  private updatePlayer(dt: number, it: ReturnType<Controls['update']>) {
    const p = this.player, now = this.now;
    p.anim.update(dt);
    // regen (smiling doubles MP regen — a harmless "feel-good" expression mechanic)
    p.mp = Math.min(p.maxMp, p.mp + dt * (2 + p.level * 0.25) * (it.smiling ? 2 : 1));
    p.hp = Math.min(p.maxHp, p.hp + dt * p.maxHp * 0.004);
    p.buffs = p.buffs.filter(b => b.until > now);

    // camera-relative movement
    const fwd = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const wish = new THREE.Vector3().addScaledVector(right, it.move.x).addScaledVector(fwd, it.move.y);
    const acting = now < p.actionUntil;
    const dodging = now < p.dodgeUntil;

    this.lastWish.copy(wish);
    if (!this.hud.skillBookOpen) {
      if (it.dodge) this.queue({ kind: 'dodge' });
      if (it.potion) this.queue({ kind: 'potion' });
      it.skill.forEach((f, i) => { if (f) this.queue({ kind: 'skill', slot: i }); });
      this.processBuffer();
    }

    if (dodging) {
      p.vel.multiplyScalar(Math.pow(0.02, dt));
    } else {
      const sp = p.speed(now) * (acting ? 0.25 : 1);
      const target = wish.multiplyScalar(sp);
      p.vel.lerp(target, 1 - Math.pow(0.0005, dt));
    }
    const next = p.pos.clone().addScaledVector(p.vel, dt);
    // water and cliffs are walls; slide by testing axes separately
    const ok = (x: number, z: number) => heightAt(x, z) > WATER_LEVEL - 0.35 && normalAt(x, z).y > 0.55;
    if (!ok(next.x, next.z)) {
      if (ok(next.x, p.pos.z)) next.z = p.pos.z; else if (ok(p.pos.x, next.z)) next.x = p.pos.x; else next.copy(p.pos);
    }
    p.pos.x = next.x; p.pos.z = next.z;
    this.world.collide(p.pos, 0.5);
    for (const m of this.monsters) {
      if (!m.alive) continue;
      const dx = p.pos.x - m.pos.x, dz = p.pos.z - m.pos.z, min = m.radius + 0.5, d = Math.hypot(dx, dz);
      if (d < min && d > 1e-4) { p.pos.x = m.pos.x + dx / d * min; p.pos.z = m.pos.z + dz / d * min; }
    }
    p.pos.y = heightAt(p.pos.x, p.pos.z);

    const speedNow = Math.hypot(p.vel.x, p.vel.z);
    if (!acting && !dodging && speedNow > 0.5) {
      const ty = Math.atan2(p.vel.x, p.vel.z);
      p.yaw += Math.atan2(Math.sin(ty - p.yaw), Math.cos(ty - p.yaw)) * Math.min(1, dt * 12);
    }
    p.root.rotation.y = p.yaw;
    if (!p.anim.busy) {
      if (speedNow > 0.8) p.anim.loop(p.def.run, 0.18, Math.max(0.6, speedNow / p.def.base.speed));
      else p.anim.loop(p.def.idle);
    }
    if (speedNow > 4 && Math.random() < dt * 14) this.vfx.burst(p.pos.clone().setY(p.pos.y + 0.1), '#fff3d6', 1, 1, 0.5, 0.4, 0.5, 0.3);

    // Held basic attack only starts when nothing is committed or buffered (buffered skills take priority).
    if (it.attack && !this.buffer && !this.hud.skillBookOpen && this.canStart()) this.tryCast(p.def.basic, true);
  }

  buffer: { cmd: Cmd; at: number } | null = null;
  private lastWish = new THREE.Vector3();
  /** Fired for every executed command; the tutorial listens to this. */
  onAction: ((kind: string) => void) | null = null;

  /** Free to start a new committed action? */
  private canStart() { const p = this.player, now = this.now; return now >= p.actionUntil && now >= p.dodgeUntil; }

  /** Validate cheap failures immediately (feedback now, not 0.6 s later), otherwise buffer. Time: O(1) */
  private queue(cmd: Cmd) {
    const p = this.player, now = this.now;
    if (cmd.kind === 'skill') {
      const s = p.equippedSkills()[cmd.slot];
      if (!s) { this.hud.toast('這個欄位還沒有技能，打怪收集技能卷軸吧！'); this.onAction?.(`slot${cmd.slot}`); return; }
      const cd = (p.cooldowns[s.id] ?? 0) - now;
      if (cd > BUFFER_WINDOW) { this.hud.toast(`${s.name} 冷卻中（${cd.toFixed(1)} 秒）`); return; }
      if (p.mp < s.mp) { this.hud.toast('MP 不足'); return; }
    }
    if (cmd.kind === 'potion') {
      if (p.potions <= 0) { this.hud.toast('沒有藥水了…'); this.onAction?.('potion'); return; }
      if (p.hp >= p.maxHp) { this.hud.toast('生命已滿'); this.onAction?.('potion'); return; }
    }
    if (this.buffer?.cmd.kind === 'dodge' && cmd.kind !== 'dodge') return;
    this.buffer = { cmd, at: now };
  }

  private processBuffer() {
    const b = this.buffer, p = this.player, now = this.now;
    if (!b) return;
    if (now - b.at > BUFFER_WINDOW) { this.buffer = null; return; }
    const c = b.cmd;
    if (c.kind === 'dodge') {
      if (now < p.dodgeReady || now < p.dodgeUntil) return;
      // recovery-cancel: only after the current attack's hit frame
      if (now < p.actionUntil && now < p.cancelAt) return;
      this.buffer = null;
      this.doDodge();
      return;
    }
    if (!this.canStart()) return;
    this.buffer = null;
    if (c.kind === 'potion') this.drinkPotion();
    else {
      const s = p.equippedSkills()[c.slot];
      if (s && (p.cooldowns[s.id] ?? 0) <= now) { this.tryCast(s, false); this.onAction?.(`slot${c.slot}`); }
      else if (s) this.buffer = { cmd: c, at: b.at };   // tiny remaining cooldown: keep waiting inside the window
    }
  }

  private doDodge() {
    const p = this.player, now = this.now, wish = this.lastWish;
    const dir = wish.lengthSq() > 0.01 ? wish.clone().normalize() : new THREE.Vector3(Math.sin(p.yaw), 0, Math.cos(p.yaw));
    p.vel.copy(dir).multiplyScalar(16);
    p.dodgeUntil = now + 0.42; p.invulnUntil = now + 0.5; p.dodgeReady = now + 0.9; p.actionUntil = 0;
    p.yaw = Math.atan2(dir.x, dir.z);
    p.anim.unlock();
    p.anim.once('Dodge_Forward', 1.5);
    this.vfx.burst(p.pos.clone().setY(p.pos.y + 0.3), '#ffffff', 16, 4, 0.5, 0.5, 0, 0.5);
    this.onAction?.('dodge');
  }

  /** Potion commits like Souls' flask: 0.6 s lock with slowed movement, heal lands at 0.3 s. */
  private drinkPotion() {
    const p = this.player, now = this.now;
    p.potions--;
    p.actionUntil = now + 0.6; p.cancelAt = now + 0.6;
    p.anim.once('Use_Item', 1.4);
    this.hud.flashSlot('potion');
    this.onAction?.('potion');
    this.later.push({ at: now + 0.3, fn: () => {
      if (p.dead) return;
      const amt = Math.round(Math.min(p.maxHp * 0.45, p.maxHp - p.hp));
      p.hp += amt;
      this.vfx.burst(p.pos.clone().setY(p.pos.y + 1), '#7dffa8', 40, 3, 0.7, 1, 2, 3);
      this.hud.floatText(p.pos.clone().setY(p.pos.y + 2.4), this.camera, `+${amt}`, 'heal');
    } });
  }

  // ───────────────────────── skills ─────────────────────────
  private nearestTarget(from: THREE.Vector3, range: number, exclude?: Set<string>): Monster | null {
    let best: Monster | null = null, bd = range;
    for (const m of this.monsters) {
      if (!m.alive || m.state === 'spawn' || exclude?.has(m.id)) continue;
      const d = Math.hypot(m.pos.x - from.x, m.pos.z - from.z) - m.radius;
      if (d < bd) { bd = d; best = m; }
    }
    return best;
  }

  private tryCast(s: SkillDef, basic: boolean) {
    const p = this.player, now = this.now;
    const key = basic ? 'basic' : s.id;
    if ((p.cooldowns[key] ?? 0) > now) return;
    if (!this.canStart()) return;
    if (p.mp < s.mp) { if (!basic) this.hud.toast('MP 不足'); return; }
    p.mp -= s.mp;
    p.cooldowns[key] = now + s.cd;
    this.hud.flashSlot(key);
    // Auto-aim: gestures can't aim precisely, so every attack snaps to the nearest enemy in reach.
    const aimRange = Math.max(s.range ?? 6, 8) + 4;
    // Locked target wins if it is reasonably in reach; otherwise fall back to the nearest enemy.
    const lockD = this.lock ? this.lock.pos.distanceTo(p.pos) : Infinity;
    const target = this.lock && lockD <= aimRange + 6 ? this.lock : this.nearestTarget(p.pos, aimRange);
    if (target) p.yaw = Math.atan2(target.pos.x - p.pos.x, target.pos.z - p.pos.z);
    // Melee magnetism (God of War / Batman style): close a small gap so swings don't whiff.
    if (target && s.kind === 'melee') {
      const d = Math.hypot(target.pos.x - p.pos.x, target.pos.z - p.pos.z) - target.radius;
      const reach = (s.range ?? 2.5) - 0.3;
      if (d > reach && d < 4.5) {
        const step = (d - reach) / 4, dir = new THREE.Vector3(target.pos.x - p.pos.x, 0, target.pos.z - p.pos.z).normalize();
        for (let k = 1; k <= 4; k++) this.later.push({ at: now + k * 0.025, fn: () => { p.pos.addScaledVector(dir, step); this.world.collide(p.pos, 0.5); p.pos.y = heightAt(p.pos.x, p.pos.z); } });
      }
    }
    p.root.rotation.y = p.yaw;
    const dur = p.anim.once(s.anim || 'Interact', basic ? 1.5 : 1.25);
    p.actionUntil = now + Math.min(dur * 0.6, basic ? 0.35 : 0.6);
    const lv = p.learned[s.id] ?? 1;
    const mul = (s.dmg ?? 1) * (1 + 0.15 * (lv - 1));
    const delay = basic ? 0.12 : 0.18;
    p.cancelAt = now + delay + 0.05;
    if (basic) this.onAction?.('basic');
    this.later.push({ at: now + delay, fn: () => this.execSkill(s, mul, target) });
  }

  private forward() { const p = this.player; return new THREE.Vector3(Math.sin(p.yaw), 0, Math.cos(p.yaw)); }

  private execSkill(s: SkillDef, mul: number, target: Monster | null) {
    const p = this.player;
    if (p.dead) return;
    const pos = p.pos.clone();
    const fwd = this.forward();
    const color = s.color;
    switch (s.kind) {
      case 'melee': {
        this.vfx.slash(pos, p.yaw, color, (s.radius ?? 2.5) + 0.3, (Math.random() - 0.5) * 0.6);
        this.hitArea(pos, (s.range ?? 2.5) + 0.6, mul, s, { cone: fwd, coneCos: Math.cos(1.25), knock: 0.6 });
        break;
      }
      case 'nova': {
        const ticks = s.ticks ?? 1;
        for (let i = 0; i < ticks; i++) this.later.push({ at: this.now + i * 0.32, fn: () => {
          const c = p.pos.clone();
          this.vfx.ring(c, color, s.radius!, 0.5);
          this.vfx.burst(c.clone().setY(c.y + 0.6), color, 40, s.radius! * 2, 0.6, 0.6, -2, 1);
          this.hitArea(c, s.radius!, mul, s, { knock: 1 });
        } });
        break;
      }
      case 'projectile': {
        const n = s.count ?? 1, spread = s.spread ?? 0;
        let dir = fwd;
        if (target) {
          // Lead the target: aim where it will be when the projectile arrives.
          const t = target.pos.distanceTo(pos) / (s.speed ?? 24);
          const aim = target.pos.clone().addScaledVector(target.vel, Math.min(t, 1.2));
          dir = new THREE.Vector3(aim.x - pos.x, 0, aim.z - pos.z).normalize();
        }
        for (let i = 0; i < n; i++) {
          const a = n > 1 ? (i / (n - 1) - 0.5) * spread : 0;
          const d = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
          this.spawnProjectile(pos.clone().add(new THREE.Vector3(0, 1.2, 0)).addScaledVector(d, 0.8), d, s, mul);
        }
        break;
      }
      case 'dash': {
        const dist = s.range ?? 8;
        const dir = dist < 0 ? fwd.clone().negate() : (target ? new THREE.Vector3(target.pos.x - pos.x, 0, target.pos.z - pos.z).normalize() : fwd);
        const steps = 8, hit = new Set<string>();
        for (let i = 1; i <= steps; i++) this.later.push({ at: this.now + i * 0.03, fn: () => {
          const np = p.pos.clone().addScaledVector(dir, Math.abs(dist) / steps);
          if (heightAt(np.x, np.z) > WATER_LEVEL - 0.3) { p.pos.x = np.x; p.pos.z = np.z; }
          this.world.collide(p.pos, 0.5);
          p.pos.y = heightAt(p.pos.x, p.pos.z);
          this.vfx.burst(p.pos.clone().setY(p.pos.y + 0.8), color, 6, 2, 0.6, 0.4, 0, 0.5);
          if (s.radius) this.hitArea(p.pos, s.radius, mul, s, { once: hit, knock: 1.5 });
        } });
        p.invulnUntil = this.now + 0.35;
        if (s.count) this.later.push({ at: this.now + 0.35, fn: () => {
          const t = this.nearestTarget(p.pos, 24);
          const d = t ? new THREE.Vector3(t.pos.x - p.pos.x, 0, t.pos.z - p.pos.z).normalize() : this.forward();
          p.yaw = Math.atan2(d.x, d.z);
          for (let i = 0; i < s.count!; i++) {
            const dd = d.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), (i - (s.count! - 1) / 2) * 0.12);
            this.spawnProjectile(p.pos.clone().setY(p.pos.y + 1.2), dd, { ...s, speed: 36, range: 22, radius: 0.9 }, mul);
          }
        } });
        break;
      }
      case 'leap': {
        const to = target ? target.pos.clone() : pos.clone().addScaledVector(fwd, s.range ?? 8);
        const from = pos.clone(), T = 0.5, steps = 12;
        if (to.distanceTo(from) > (s.range ?? 10)) to.copy(from).addScaledVector(to.clone().sub(from).normalize(), s.range ?? 10);
        p.invulnUntil = this.now + T;
        for (let i = 1; i <= steps; i++) this.later.push({ at: this.now + (i / steps) * T, fn: () => {
          const k = i / steps;
          p.pos.lerpVectors(from, to, k);
          p.pos.y = heightAt(p.pos.x, p.pos.z) + Math.sin(k * Math.PI) * 3.5;
          if (i === steps) {
            p.pos.y = heightAt(p.pos.x, p.pos.z);
            this.world.collide(p.pos, 0.5);
            this.vfx.ring(p.pos, color, s.radius!, 0.6);
            this.vfx.burst(p.pos.clone().setY(p.pos.y + 0.3), '#fff0d0', 60, 9, 0.8, 0.8, -8, 4);
            this.hitArea(p.pos, s.radius!, mul, s, { knock: 2 });
            this.shake(0.35);
          }
        } });
        break;
      }
      case 'buff': {
        p.buffs = p.buffs.filter(b => b.id !== s.id);
        p.buffs.push({ id: s.id, icon: s.icon, until: this.now + (s.duration ?? 8), ...s.buff });
        if (s.heal) this.heal(p.maxHp * s.heal);
        this.vfx.pillar(pos, color, 6, 0.9, 1.4);
        this.vfx.burst(pos.clone().setY(pos.y + 1), color, 50, 5, 0.7, 1, 1, 2);
        if (s.dmg && s.radius) { this.vfx.ring(pos, color, s.radius, 0.5); this.hitArea(pos, s.radius, mul, s, { knock: 2 }); }
        break;
      }
      case 'heal': {
        this.heal(p.maxHp * (s.heal ?? 0.3));
        this.vfx.pillar(pos, color, 7, 1.2, 1.6);
        this.vfx.burst(pos.clone().setY(pos.y + 1), color, 70, 3, 0.8, 1.4, 2, 3);
        break;
      }
      case 'rain': {
        const center = target ? target.pos.clone() : pos.clone();
        const n = s.ticks ?? 10;
        for (let i = 0; i < n; i++) {
          this.later.push({ at: this.now + i * 0.12, fn: () => {
            const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * s.radius!;
            // bias half the drops onto live enemies so the ultimate feels rewarding
            const enemies = this.monsters.filter(m => m.alive && m.pos.distanceTo(center) < s.radius! + 2);
            const pt = (i % 2 === 0 && enemies.length) ? enemies[Math.floor(Math.random() * enemies.length)].pos.clone() : center.clone().add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
            pt.y = heightAt(pt.x, pt.z);
            this.vfx.fallFrom(pt.clone(), color, 0.45, 0.45, () => {
              this.vfx.ring(pt, color, 2.4, 0.35);
              this.vfx.burst(pt.clone().setY(pt.y + 0.3), color, 18, 5, 0.5, 0.5, -6, 2);
              this.hitArea(pt, 2.4, mul, s, { knock: 0.3 });
            });
          } });
        }
        this.vfx.pillar(pos, color, 12, 0.8, 0.8);
        break;
      }
      case 'chain': {
        const visited = new Set<string>();
        let from = pos.clone().setY(pos.y + 1.3);
        const pts = [from.clone()];
        let cur = this.nearestTarget(pos, s.range ?? 14);
        const hits: Monster[] = [];
        while (cur && hits.length < (s.count ?? 4)) {
          hits.push(cur); visited.add(cur.id);
          from = cur.pos.clone().setY(cur.pos.y + cur.height * 0.5);
          pts.push(from.clone());
          cur = this.nearestTarget(cur.pos, 9, visited);
        }
        if (!hits.length) { this.vfx.burst(pos.clone().setY(pos.y + 1.4), color, 20, 4); break; }
        if (s.cls === 'rogue') {
          // shadow strike: blink between targets, ending at the last one
          hits.forEach((m, i) => this.later.push({ at: this.now + i * 0.12, fn: () => {
            this.vfx.slash(m.pos.clone(), Math.random() * 6, color, 2.4, 0.5);
            this.vfx.burst(m.pos.clone().setY(m.pos.y + 1), color, 20, 5, 0.6, 0.5);
            this.damageMonster(m, mul, s);
          } }));
        } else {
          this.vfx.lightning(pts, color);
          hits.forEach((m, i) => { this.damageMonster(m, mul * Math.pow(0.9, i), s); this.vfx.burst(pts[i + 1], color, 14, 4, 0.5, 0.4); });
        }
        break;
      }
      case 'meteor': {
        const at = target && target.pos.distanceTo(pos) < (s.range ?? 10) + 4 ? target.pos.clone() : pos.clone().addScaledVector(fwd, s.range ?? 5);
        at.y = heightAt(at.x, at.z);
        this.vfx.telegraph(at, s.radius!, 0.6, color);
        this.vfx.fallFrom(at.clone(), color, s.cls === 'mage' ? 1.4 : 0.6, 0.6, () => {
          this.vfx.ring(at, color, s.radius!, 0.7);
          this.vfx.burst(at.clone().setY(at.y + 0.5), color, 90, 12, 1.0, 1.0, -9, 5);
          this.vfx.burst(at.clone().setY(at.y + 0.5), '#fff6c0', 30, 6, 0.6, 0.6);
          this.hitArea(at, s.radius!, mul, s, { knock: 2 });
          this.shake(0.5);
        });
        break;
      }
    }
  }

  private spawnProjectile(from: THREE.Vector3, dir: THREE.Vector3, s: SkillDef, mul: number) {
    const size = s.kind === 'projectile' && (s.radius ?? 1) > 2 ? 0.5 : 0.28;
    const obj = this.vfx.orb(s.color, size);
    obj.position.copy(from);
    const speed = s.speed ?? 24;
    this.projectiles.push({ obj, vel: dir.clone().multiplyScalar(speed), life: (s.range ?? 20) / speed, skill: s, hit: new Set(), radius: Math.min(s.radius ?? 1, 1.6), dmgMul: mul, color: s.color });
  }

  private updateProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      pr.obj.position.addScaledVector(pr.vel, dt);
      this.vfx.trail(pr.obj.position, pr.color, pr.enemy ? 0.9 : 0.7, 0.3);
      let done = pr.life <= 0;
      const ground = heightAt(pr.obj.position.x, pr.obj.position.z);
      if (pr.obj.position.y < ground + 0.2) done = true;
      if (pr.enemy) {
        const p = this.player;
        if (!p.dead && pr.obj.position.distanceTo(p.pos.clone().setY(p.pos.y + 1)) < 1.1) { this.hurtPlayer(pr.dmg!); this.vfx.burst(pr.obj.position, pr.color, 20, 4); done = true; }
      } else {
        for (const m of this.monsters) {
          if (!m.alive || pr.hit.has(m.id)) continue;
          const c = m.pos.clone().setY(m.pos.y + m.height * 0.45);
          if (Math.hypot(c.x - pr.obj.position.x, c.z - pr.obj.position.z) < m.radius + pr.radius && Math.abs(c.y - pr.obj.position.y) < m.height) {
            pr.hit.add(m.id);
            const s = pr.skill;
            if ((s.radius ?? 0) > 2) {
              // explosive (fireball / poison): AoE at impact, poison lingers
              const at = pr.obj.position.clone(); at.y = heightAt(at.x, at.z);
              this.vfx.ring(at, s.color, s.radius!, 0.5);
              this.vfx.burst(pr.obj.position, s.color, 50, 8, 0.8, 0.7, -5, 2);
              this.hitArea(at, s.radius!, pr.dmgMul, s, { knock: 1 });
              for (let t = 1; t < (s.ticks ?? 0); t++) this.later.push({ at: this.now + t * 0.6, fn: () => {
                this.vfx.burst(at.clone().setY(at.y + 0.4), s.color, 16, 2.5, 0.9, 0.8, 0.5, 1);
                this.hitArea(at, s.radius!, pr.dmgMul * 0.5, s, {});
              } });
              done = true; break;
            }
            this.damageMonster(m, pr.dmgMul, s);
            this.vfx.burst(pr.obj.position, s.color, 12, 4, 0.5, 0.4);
            m.knock(pr.vel.clone().normalize(), 0.4);
            if (!s.pierce) { done = true; break; }
          }
        }
      }
      if (done) { this.vfx.remove(pr.obj); this.projectiles.splice(i, 1); }
    }
  }

  private hitArea(center: THREE.Vector3, radius: number, mul: number, s: SkillDef, o: { cone?: THREE.Vector3; coneCos?: number; knock?: number; once?: Set<string> }) {
    let any = false;
    for (const m of this.monsters) {
      if (!m.alive || o.once?.has(m.id)) continue;
      const dx = m.pos.x - center.x, dz = m.pos.z - center.z;
      const d = Math.hypot(dx, dz);
      if (d > radius + m.radius) continue;
      if (o.cone && d > 0.6 && (dx * o.cone.x + dz * o.cone.z) / d < o.coneCos!) continue;
      o.once?.add(m.id);
      this.damageMonster(m, mul, s);
      if (o.knock && d > 0.01) m.knock(new THREE.Vector3(dx / d, 0, dz / d), o.knock);
      if (s.slow) m.slowUntil = this.now + s.slow;
      any = true;
    }
    return any;
  }

  private damageMonster(m: Monster, mul: number, s: SkillDef) {
    const p = this.player;
    const crit = Math.random() < 0.12;
    const dmg = Math.max(1, Math.round(p.atk(this.now) * mul * (0.9 + Math.random() * 0.2) * (crit ? 1.7 : 1)));
    const killed = m.damage(dmg, this.now);
    this.hud.floatText(m.pos.clone().setY(m.pos.y + m.height + 0.3), this.camera, crit ? `${dmg}!` : `${dmg}`, crit ? 'crit' : '');
    this.vfx.burst(m.pos.clone().setY(m.pos.y + m.height * 0.5), crit ? '#ffe066' : '#ffffff', crit ? 16 : 8, 4, 0.45, 0.35);
    if (crit) this.shake(0.12);
    void s;
    if (killed) this.onKill(m);
  }

  private heal(n: number) {
    const p = this.player;
    const v = Math.round(Math.min(n, p.maxHp - p.hp));
    p.hp += v;
    if (v > 0) this.hud.floatText(p.pos.clone().setY(p.pos.y + 2.4), this.camera, `+${v}`, 'heal');
  }

  // ───────────────────────── monsters ─────────────────────────
  telegraphHit(m: Monster, center: THREE.Vector3, radius: number, delay: number, dmg: number) {
    center.y = heightAt(center.x, center.z);
    this.vfx.telegraph(center, radius, delay);
    this.later.push({ at: this.now + delay, fn: () => {
      if (!m.alive) return;
      this.vfx.burst(center.clone().setY(center.y + 0.3), m.def.kind === 'slime' ? m.def.color! : '#c9a0ff', 24, 5, 0.6, 0.5, -6, 2);
      if (m.def.boss) { this.vfx.ring(center, '#ff6680', radius, 0.4); this.shake(0.4); }
      const p = this.player;
      if (!p.dead && Math.hypot(p.pos.x - center.x, p.pos.z - center.z) < radius + 0.4) this.hurtPlayer(dmg);
    } });
  }

  shootAtPlayer(m: Monster, from: THREE.Vector3, dmg: number) {
    this.later.push({ at: this.now + 0.45, fn: () => {
      if (!m.alive) return;
      const to = this.player.pos.clone().setY(this.player.pos.y + 1);
      const dir = to.sub(from).normalize();
      const obj = this.vfx.orb('#b070ff', 0.45);
      obj.position.copy(from);
      this.projectiles.push({ obj, vel: dir.multiplyScalar(13), life: 2, skill: null as any, hit: new Set(), radius: 0.5, dmgMul: 1, color: '#b070ff', enemy: true, dmg });
    } });
  }

  async summon(m: Monster, id: string, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const pos = m.pos.clone().add(new THREE.Vector3(Math.cos(a) * 5, 0, Math.sin(a) * 5));
      await this.spawnMonster(id, pos, 0);
    }
  }

  private hurtPlayer(raw: number) {
    const p = this.player;
    if (p.dead || this.now < p.invulnUntil) { if (!p.dead) this.hud.floatText(p.pos.clone().setY(p.pos.y + 2.2), this.camera, 'MISS', 'miss'); return; }
    const dmg = Math.max(1, Math.round((raw - p.defense() * 0.6) * (1 - Math.min(0.7, p.buffSum('def', this.now))) * (0.9 + Math.random() * 0.2)));
    p.hp -= dmg;
    this.hud.floatText(p.pos.clone().setY(p.pos.y + 2.2), this.camera, `-${dmg}`, 'hurt');
    this.vfx.burst(p.pos.clone().setY(p.pos.y + 1), '#ff5577', 14, 4, 0.5, 0.4);
    document.body.classList.remove('hurt'); void document.body.offsetWidth; document.body.classList.add('hurt');
    this.shake(0.2);
    if (p.hp <= 0) {
      p.hp = 0; p.dead = true;
      p.anim.once(p.def.death, 1, true);
      this.respawnAt = this.now + 5;
      this.hud.banner('倒下了…', '5 秒後在村莊復活（不會失去任何進度）');
    } else if (!p.anim.busy && Math.random() < 0.5) p.anim.once(p.def.hit, 1.6);
  }

  private respawn() {
    const p = this.player;
    p.dead = false; p.hp = p.maxHp; p.mp = p.maxMp;
    p.anim.unlock(); p.anim.loop(p.def.idle, 0.01);
    p.pos.set(0, heightAt(0, 9), 9);
    p.invulnUntil = this.now + 3;
    this.hud.death(false);
    this.vfx.pillar(p.pos, '#bfe9ff', 10, 1.4);
  }

  private onKill(m: Monster) {
    const p = this.player;
    const xp = Math.round(m.def.xp * (1 + (m.level - m.def.level) * 0.2) * (m.level < p.level - 6 ? 0.3 : 1));
    this.hud.floatText(m.pos.clone().setY(m.pos.y + m.height + 1), this.camera, `+${xp} EXP`, 'xp');
    this.vfx.burst(m.pos.clone().setY(m.pos.y + 0.6), m.def.kind === 'slime' ? m.def.color! : '#e8dcff', 40, 6, 0.7, 0.8, -6, 3);
    p.kills++;
    if (m.def.kind === 'slime') this.questCounter++;
    const ups = p.gainXp(xp);
    if (ups) {
      this.vfx.pillar(p.pos, '#ffe680', 14, 1.6, 1.5);
      this.vfx.burst(p.pos.clone().setY(p.pos.y + 1), '#ffe680', 120, 7, 0.8, 1.4, -2, 6);
      this.hud.banner(`LEVEL UP!  Lv.${p.level}`, `生命 ${p.maxHp} · 魔力 ${p.maxMp} · 攻擊 ${Math.round(p.atk(this.now))}`);
      p.save();
    }
    if (m.def.boss) {
      this.bossKills.add(m.def.id);
      this.bossAlive.delete(m.def.id);
      this.bossRespawn[m.def.id] = this.now + 180;
      this.hud.banner('BOSS 擊破！', `${m.def.name} 已被打倒`);
      p.potions += 3;
    }
    // drops
    const r = Math.random();
    if (r < m.def.dropRate) {
      const pool = skillsOf(p.cls).filter(s => m.def.dropTier.includes(s.tier));
      const unlearned = pool.filter(s => !p.learned[s.id]);
      const pickFrom = unlearned.length && Math.random() < 0.75 ? unlearned : pool;
      if (pickFrom.length) this.dropLoot(m.pos, 'scroll', pickFrom[Math.floor(Math.random() * pickFrom.length)].id);
    }
    if (Math.random() < (m.def.boss ? 1 : 0.14)) this.dropLoot(m.pos.clone().add(new THREE.Vector3(1, 0, 0.5)), 'potion');
  }

  private scrollGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.9, 12);
  private potionGeo = new THREE.SphereGeometry(0.3, 16, 12);
  private dropLoot(at: THREE.Vector3, kind: 'scroll' | 'potion', skillId?: string) {
    const g = new THREE.Group();
    if (kind === 'scroll') {
      const s = skillsOf(this.player.cls).find(x => x.id === skillId)!;
      const tierCol = ['#ffffff', '#7fd4ff', '#c08bff', '#ffcf4a'][s.tier];
      const body = new THREE.Mesh(this.scrollGeo, toon({ color: '#fff4d8', emissive: tierCol, emissiveIntensity: 0.5, rim: 0.8, rimColor: tierCol }));
      body.rotation.z = Math.PI / 2;
      const ribbon = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.05, 6, 16), toon({ color: tierCol, emissive: tierCol, emissiveIntensity: 1 }));
      ribbon.rotation.y = Math.PI / 2;
      g.add(body, ribbon);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 6, 10, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(tierCol).multiplyScalar(2), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
      beam.position.y = 3; g.add(beam);
    } else {
      const b = new THREE.Mesh(this.potionGeo, toon({ color: '#ff6b9a', emissive: '#ff3d7f', emissiveIntensity: 0.6, rim: 0.8 }));
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.22, 8), toon({ color: '#ffffff' })); neck.position.y = 0.34;
      g.add(b, neck);
    }
    g.position.copy(at); g.position.y = heightAt(at.x, at.z) + 0.8;
    this.world.scene.add(g);
    this.loot.push({ obj: g, kind, skillId, t: 0 });
    this.vfx.burst(g.position, '#fff6c0', 20, 3, 0.5, 0.6);
  }

  private updateLoot(dt: number) {
    const p = this.player;
    for (let i = this.loot.length - 1; i >= 0; i--) {
      const l = this.loot[i];
      l.t += dt;
      l.obj.rotation.y += dt * 2;
      const base = heightAt(l.obj.position.x, l.obj.position.z) + 0.8;
      const d = Math.hypot(p.pos.x - l.obj.position.x, p.pos.z - l.obj.position.z);
      // Auto-pickup with a magnet: no fiddly "pick up" gesture needed.
      if (!p.dead && d < 6 && l.t > 0.6) {
        l.obj.position.x += (p.pos.x - l.obj.position.x) * Math.min(1, dt * 6);
        l.obj.position.z += (p.pos.z - l.obj.position.z) * Math.min(1, dt * 6);
      }
      l.obj.position.y = base + Math.sin(l.t * 3) * 0.15;
      if (!p.dead && d < 1.3 && l.t > 0.6) {
        if (l.kind === 'potion') { p.potions++; this.hud.toast('🧪 撿到回復藥水'); }
        else {
          const s = skillsOf(p.cls).find(x => x.id === l.skillId)!;
          const res = p.learn(s.id);
          if (res === 'new') {
            this.hud.banner(`習得新技能：${s.icon} ${s.name}`, p.equipped.includes(s.id) ? `已裝備到欄位 ${p.equipped.indexOf(s.id) + 1}` : '按 K 打開技能書裝備');
            this.vfx.pillar(p.pos, s.color, 12, 1.4);
          } else this.hud.toast(`📜 ${s.name} 技能等級提升 → Lv${p.learned[s.id]}`, 'up');
          this.refreshSkillBar();
          p.save();
        }
        this.vfx.burst(l.obj.position, '#fff6c0', 30, 4, 0.6, 0.6);
        this.vfx.remove(l.obj); this.loot.splice(i, 1);
      } else if (l.t > 120) { this.vfx.remove(l.obj); this.loot.splice(i, 1); }
    }
  }

  async spawnMonster(id: string, pos: THREE.Vector3, bonus: number) {
    const m = new Monster(monsterById(id), pos, bonus);
    this.monsters.push(m);   // reserve slot synchronously so the spawner doesn't over-spawn while loading
    await m.build();
    m.root.position.y = heightAt(pos.x, pos.z);
    this.world.scene.add(m.root);
    if (m.def.boss) this.bossAlive.set(m.def.id, m);
    return m;
  }

  private spawnTick(dt: number) {
    this.spawnT -= dt;
    if (this.spawnT > 0) return;
    this.spawnT = 0.8;
    const p = this.player.pos;
    // despawn far / remove dead
    for (let i = this.monsters.length - 1; i >= 0; i--) {
      const m = this.monsters[i];
      const far = !m.def.boss && Math.hypot(m.pos.x - p.x, m.pos.z - p.z) > 110;
      if (m.removed || far) { m.dispose(this.world.scene); this.monsters.splice(i, 1); }
    }
    const near = this.monsters.filter(m => !m.def.boss && Math.hypot(m.pos.x - p.x, m.pos.z - p.z) < 80).length;
    if (near < 18) {
      for (let tries = 0; tries < 6; tries++) {
        const a = Math.random() * Math.PI * 2, r = 28 + Math.random() * 45;
        const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
        if (Math.hypot(x, z) < 34 || Math.hypot(x, z) > 262) continue;
        if (heightAt(x, z) < 0.6 || normalAt(x, z).y < 0.8) continue;
        const pool = monsterPoolAt(x, z);
        const id = pool[Math.floor(Math.random() * pool.length)];
        // pack spawns feel livelier than lone wanderers
        const pack = monsterById(id).kind === 'slime' ? 1 + Math.floor(Math.random() * 3) : 1 + Math.floor(Math.random() * 2);
        for (let k = 0; k < pack; k++) this.spawnMonster(id, new THREE.Vector3(x + (Math.random() - 0.5) * 5, 0, z + (Math.random() - 0.5) * 5), Math.random() < 0.3 ? 1 : 0);
        break;
      }
    }
    for (const b of BOSS_SPAWNS) {
      if (this.bossAlive.has(b.id) || (this.bossRespawn[b.id] ?? 0) > this.now) continue;
      if (Math.hypot(p.x - b.x, p.z - b.z) < 95) { this.bossAlive.set(b.id, null as any); this.spawnMonster(b.id, new THREE.Vector3(b.x, 0, b.z), 0); }
    }
  }

  // ───────────────────────── targeting ─────────────────────────
  lock: Monster | null = null;
  private manualPick = false;
  private manualCamT = 0;
  private reticle: THREE.Group | null = null;

  private targetable(m: Monster | null, range = 30): m is Monster {
    return !!m && m.alive && !!m.root.parent && m.state !== 'spawn' && m.pos.distanceTo(this.player.pos) < range;
  }

  /**
   * Soft lock (Zelda Z-target / Souls lock-on, but automatic): keep the current target while valid, bosses in 25 m
   * take priority unless the player picked manually, otherwise score by distance + angle from facing.
   * Time: O(monsters)
   */
  private updateTarget(it: ReturnType<Controls['update']>, dt: number) {
    const p = this.player;
    if (!this.targetable(this.lock)) { this.lock = null; this.manualPick = false; }
    const boss = [...this.bossAlive.values()].find(b => this.targetable(b, 25));
    if (boss && this.lock !== boss && !this.manualPick) this.lock = boss;
    if (!this.lock) this.lock = this.pickTarget(18);
    // Safety override: something is in our face while the lock is far away.
    if (this.lock && !this.lock.def.boss && this.lock.pos.distanceTo(p.pos) > 12) {
      const close = this.nearestTarget(p.pos, 3);
      if (close) this.lock = close;
    }
    if (it.target) this.cycleTarget();
    // Boss camera (Monster Hunter target cam): ease behind the hero facing the boss, unless the player is steering.
    if (this.lock?.def.boss && this.manualCamT <= 0 && this.lock.pos.distanceTo(p.pos) < 35) {
      const want = Math.atan2(p.pos.x - this.lock.pos.x, p.pos.z - this.lock.pos.z);
      const d = Math.atan2(Math.sin(want - this.camYaw), Math.cos(want - this.camYaw));
      this.camYaw += d * Math.min(1, dt * 1.5);
    }
    this.updateReticle(dt);
  }

  private pickTarget(range: number): Monster | null {
    const p = this.player;
    let best: Monster | null = null, bs = Infinity;
    for (const m of this.monsters) {
      if (!this.targetable(m, range)) continue;
      const dx = m.pos.x - p.pos.x, dz = m.pos.z - p.pos.z;
      const ang = Math.abs(Math.atan2(Math.sin(Math.atan2(dx, dz) - p.yaw), Math.cos(Math.atan2(dx, dz) - p.yaw)));
      const score = Math.hypot(dx, dz) + ang * 4 - (m.def.boss ? 100 : 0);
      if (score < bs) { bs = score; best = m; }
    }
    return best;
  }

  /** Next target clockwise on screen (camera-relative). Time: O(n log n) */
  cycleTarget() {
    const p = this.player;
    const cands = this.monsters.filter(m => this.targetable(m, 25));
    this.onAction?.('target');
    if (!cands.length) { this.hud.toast('附近沒有可以鎖定的目標'); return; }
    const camFwd = Math.atan2(-Math.sin(this.camYaw), -Math.cos(this.camYaw));
    const angOf = (m: Monster) => { const a = Math.atan2(m.pos.x - p.pos.x, m.pos.z - p.pos.z) - camFwd; return Math.atan2(Math.sin(a), Math.cos(a)); };
    cands.sort((a, b) => angOf(b) - angOf(a));
    const i = this.lock ? cands.indexOf(this.lock) : -1;
    this.lock = cands[(i + 1) % cands.length];
    this.manualPick = true;
    this.hud.toast(`🎯 鎖定：${this.lock.def.name}`);
  }

  private updateReticle(dt: number) {
    if (!this.reticle) {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff5c9a').multiplyScalar(2.2), transparent: true, opacity: 0.95, depthTest: false });
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), mat); gem.scale.y = 1.5;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.04, 6, 32), mat); ring.rotation.x = Math.PI / 2;
      g.add(gem, ring); g.renderOrder = 10;
      this.world.scene.add(g);
      this.reticle = g;
    }
    const r = this.reticle, m = this.lock;
    r.visible = !!m;
    if (!m) return;
    r.position.set(m.pos.x, m.pos.y + m.height + 0.9 + Math.sin(this.now * 4) * 0.12, m.pos.z);
    r.rotation.y += dt * 2.5;
    r.scale.setScalar(m.def.boss ? 2.2 : 1);
  }

  private updateMonsters(dt: number) {
    for (const m of this.monsters) {
      if (!m.root.parent) continue;   // still loading
      const prev = m.pos.clone();
      m.update(dt, this, this.now);
      if (dt > 0) m.vel.set((m.pos.x - prev.x) / dt, 0, (m.pos.z - prev.z) / dt);
      if (m.alive) this.world.collide(m.pos, m.radius);
    }
    // light separation so packs don't stack into one blob. Time: O(n^2) with n ≤ ~30
    for (let i = 0; i < this.monsters.length; i++) for (let j = i + 1; j < this.monsters.length; j++) {
      const a = this.monsters[i], b = this.monsters[j];
      if (!a.alive || !b.alive) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d = Math.hypot(dx, dz), min = a.radius + b.radius;
      if (d < min && d > 1e-4) { const k = (min - d) / d * 0.5; a.pos.x -= dx * k; a.pos.z -= dz * k; b.pos.x += dx * k; b.pos.z += dz * k; }
    }
  }

  // ───────────────────────── camera & HUD ─────────────────────────
  private shakeAmt = 0;
  shake(a: number) { this.shakeAmt = Math.max(this.shakeAmt, a); }

  private updateCamera(dt: number) {
    const p = this.player.pos;
    const look = new THREE.Vector3(p.x, p.y + 1.6, p.z);
    const off = new THREE.Vector3(Math.sin(this.camYaw) * Math.cos(this.camPitch), Math.sin(this.camPitch), Math.cos(this.camYaw) * Math.cos(this.camPitch)).multiplyScalar(this.camDist);
    const want = look.clone().add(off);
    const gh = heightAt(want.x, want.z) + 1.2;
    if (want.y < gh) want.y = gh;
    this.camPos.lerp(want, 1 - Math.pow(0.0001, dt));
    this.camLook.lerp(look, 1 - Math.pow(0.00001, dt));
    this.camera.position.copy(this.camPos);
    if (this.shakeAmt > 0) {
      this.camera.position.add(new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(this.shakeAmt));
      this.shakeAmt = Math.max(0, this.shakeAmt - dt * 1.5);
    }
    this.camera.lookAt(this.camLook);
    this.camera.updateMatrixWorld();
    const hero = p.clone(); hero.y += 1.0;
    const v = hero.clone().applyMatrix4(this.camera.matrixWorldInverse);
    const ndc = hero.clone().project(this.camera);
    const buf = this.renderer.renderer.getDrawingBufferSize(new THREE.Vector2());
    occluder.uFocusScreen.value.set((ndc.x * 0.5 + 0.5) * buf.x, (ndc.y * 0.5 + 0.5) * buf.y);
    occluder.uFocusDepth.value = -v.z;
    occluder.uOccR.value = buf.y * 0.2;
  }

  private updateHud() {
    const p = this.player, now = this.now;
    this.hud.setVitals({ cls: p.def.name, color: p.def.color, level: p.level, hp: p.hp, maxHp: p.maxHp, mp: p.mp, maxMp: p.maxMp, xp: p.xp, xpNext: p.xpNext, potions: p.potions, buffs: p.buffs.map(b => `${b.icon}${Math.ceil(b.until - now)}s`) });
    const cds: Record<string, number> = { basic: Math.max(0, (p.cooldowns.basic ?? 0) - now) / p.def.basic.cd, dodge: Math.max(0, p.dodgeReady - now) / 0.9 };
    const mpOk: Record<string, boolean> = {};
    for (const s of p.equippedSkills()) if (s) { cds[s.id] = Math.max(0, (p.cooldowns[s.id] ?? 0) - now) / s.cd; mpOk[s.id] = p.mp >= s.mp; }
    this.hud.setCooldowns(cds, mpOk);
    // charge ring
    const ch = this.vision ? this.controls.charge : null;
    if (ch && !p.dead) {
      const eq = p.equippedSkills();
      const slot = SIGN_SLOT[ch.key] ?? -1;
      const s = slot >= 0 ? eq[slot] : null;
      const icon = ch.key === 'THUMB_UP' ? '🧪' : s ? s.icon : '🔒';
      const sp = p.pos.clone().setY(p.pos.y + 1.2).project(this.camera);
      this.hud.chargeRing({ x: (sp.x * 0.5 + 0.5) * innerWidth, y: (-sp.y * 0.5 + 0.5) * innerHeight }, icon, ch.p, ch.key === 'THUMB_UP' ? 'potion' : s ? s.id : null);
    } else this.hud.chargeRing(null, '', 0, null);
    const b = this.buffer;
    if (this.controls.oneHandUp && this.vision) this.hud.bufferHint('🙌 再舉起另一隻手就能放大招！');
    else if (b) {
      const c = b.cmd;
      const name = c.kind === 'dodge' ? '翻滾' : c.kind === 'potion' ? '喝藥水' : (p.equippedSkills()[c.slot]?.name ?? '');
      this.hud.bufferHint(`⏳ 下一招：${name}`);
    } else this.hud.bufferHint('');
    // nameplates
    this.hud.nameplates(this.monsters.filter(m => m.root.parent).map(m => ({
      id: m.id, pos: m.pos.clone().setY(m.pos.y + m.height + 0.5), name: m.def.name, level: m.level, hp: m.hp, max: m.maxHp, boss: !!m.def.boss,
      show: m.alive && !m.def.boss && (m.hp < m.maxHp || m.pos.distanceTo(p.pos) < 16) && m.pos.distanceTo(p.pos) < 40,
    })), this.camera);
    let boss: Monster | null = null;
    for (const m of this.bossAlive.values()) if (m && m.alive && m.pos.distanceTo(p.pos) < 50) boss = m;
    this.hud.bossBar(boss ? { name: `${boss.def.name}  Lv.${boss.level}`, hp: boss.hp, max: boss.maxHp } : null);
    // quests
    while (p.quest < QUESTS.length - 1 && QUESTS[p.quest].check(this)) {
      p.quest++;
      if (p.quest === 1) p.potions += 2;
      this.hud.toast(`✅ 任務完成！下一個：${QUESTS[p.quest].text}`, 'quest');
      p.save();
    }
    const q = QUESTS[p.quest];
    let dir: number | null = null, dist: number | null = null;
    if (q.target) {
      const dx = q.target.x - p.pos.x, dz = q.target.z - p.pos.z;
      dist = Math.hypot(dx, dz);
      // arrow relative to the camera's facing so "up" = straight ahead on screen
      const ang = Math.atan2(dx, dz), camFwd = Math.atan2(-Math.sin(this.camYaw), -Math.cos(this.camYaw));
      dir = -(ang - camFwd);
    }
    const prog = p.quest === 0 ? `（${Math.min(5, this.questCounter)}/5）` : '';
    this.hud.quest(`${q.text}${prog}`, dir, dist);
    const dots: { x: number; z: number; c: string; r?: number }[] = [];
    for (const m of this.monsters) if (m.alive) dots.push({ x: m.pos.x, z: m.pos.z, c: m.def.boss ? '#ff2d6a' : '#ff6b6b', r: m.def.boss ? 6 : 3 });
    for (const l of this.loot) dots.push({ x: l.obj.position.x, z: l.obj.position.z, c: l.kind === 'scroll' ? '#ffd84a' : '#ff9ec7', r: 3.5 });
    dots.push({ x: 0, z: 0, c: '#7fd4ff', r: 6 });
    for (const b of BOSS_SPAWNS) dots.push({ x: b.x, z: b.z, c: '#a050ff', r: 6 });
    this.hud.minimap(p.pos, p.yaw, this.camYaw, dots);
  }
}
