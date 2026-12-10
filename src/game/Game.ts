/**
 * MODULE: Game
 * Purpose: Main simulation — player control, camera, skills/combat resolution, spawning, loot, progression,
 *          map travel (one live map at a time), NPC dialogue and the quest log.
 * Use case: Created once; `start(cls)` enters play, `tick()` runs every animation frame.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Renderer } from '../render/Renderer';
import { World } from '../world/World';
import { heightAt, normalAt, WATER_LEVEL } from '../world/terrain';
import { VFX } from './VFX';
import { Player } from './Player';
import { Monster, type MonsterHost } from './Monster';
import { CLASSES, SKILLS, skillsOf, skillById, monsterById, advancesOf, ADVANCE_LEVEL, type ClassId, type SkillDef, type AdvanceDef, type SummonSpec } from './data';
import { MAPS, arrivalAt, routeTo, modelsOf, type MapDef, type MapId, type Portal } from '../world/maps';
import { NPC } from './NPC';
import { QuestLog, type Change } from './QuestLog';
import { questById, type QuestDef } from './quests';
import { localStore, type SaveData, type ClassRecord, type PetsState } from './Save';
import { Pet, type PetHost } from './Pet';
import { Summon, MAX_SUMMONS, type SummonHost } from './Summon';
import { PETS, petById, petForMonster, EGG_CHANCE, PET_XP_SHARE, PET_EVOLVE, type PetDef } from './pets';
import { loadModel } from '../core/assets';
import { HUD } from '../ui/HUD';
import { Controls, SIGN_SLOT } from '../input/Controls';
import type { Vision } from '../input/Vision';
import { toon, occluder } from '../render/toon';
import { AutoQuality, PRESETS } from '../core/quality';
import { rollItem, rarityOdds, canWear, score, stonesFrom, enhanceCost, displayName, reqLevel, RARITIES, BAG_SIZE, MAX_PLUS, SLOTS, type Item, type Slot } from './gear';
import { BOSS_ULTS, ultScale, ultDuration, type Zone, type UltDef } from './bossUlts';
import type { Tutorial } from './Tutorial';
import { buildGrid, findPath, cellFor, type NavGrid, type Pt } from './nav';
import { planDungeon, runsLeft, today, clock, emptyDungeon, DUNGEON_TIME, DUNGEON_MIN_LEVEL, DUNGEON_RUNS_PER_DAY, RIFTS, RIFT_TIME, RIFT_CHESTS_PER_DAY, RIFT_ENRAGE_AT, RIFT_ENRAGE_ATK, riftById, riftMinLevel, planRift, riftChestsLeft, type DungeonPlan, type DungeonState, type RiftStates, type RiftDef } from './dungeon';

interface Projectile { obj: THREE.Object3D; vel: THREE.Vector3; life: number; skill: SkillDef; hit: Set<string>; radius: number; dmgMul: number; color: string; enemy?: boolean; dmg?: number; }
interface Loot { obj: THREE.Group; kind: 'scroll' | 'potion' | 'egg' | 'gear'; skillId?: string; petId?: string; item?: Item; t: number; }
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

/** Distance in the ground plane from point c to segment a→b. Time: O(1) */
function segDistXZ(c: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) {
  const dx = b.x - a.x, dz = b.z - a.z, L = dx * dx + dz * dz;
  const t = L > 1e-9 ? Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.z - a.z) * dz) / L)) : 0;
  return Math.hypot(c.x - (a.x + dx * t), c.z - (a.z + dz * t));
}

export class Game implements MonsterHost, PetHost {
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
  /** Knockback velocity from rams and boss slams; decays fast and is added on top of normal movement. */
  private knockV = new THREE.Vector3();
  /** Pet box (shared by every class) and the one pet following the hero. */
  pets: PetsState = { owned: {}, active: null, eggs: [] };
  pet: Pet | null = null;
  /** 召喚師's active spirits (v2.3). Dismissed on map change, class switch and death. */
  summons: Summon[] = [];
  private petShield = false;
  private petPick = 0;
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
  /** 試煉之塔: daily chest counter (saved) and the run in progress (not saved — leaving or reloading ends it). */
  dungeon: DungeonState = emptyDungeon();
  run: { map: MapId; plan: DungeonPlan; wave: number; endsAt: number; startedAt: number; mobs: Monster[]; nextAt: number; done: boolean; clockT: number } | null = null;
  /** v2.3 秘境: per-dungeon daily chests + best time */
  rifts: RiftStates = {};
  /** Where a 副本 quick-teleport came from: leaving the instance (exit portal, time-out, defeat) goes back here. */
  towerReturn: { map: MapId; at: [number, number] } | null = null;
  /**
   * 大地圖 click-to-walk: the final destination (possibly in another map), the waypoints for the current map and
   * stuck detection. Any manual movement input cancels it.
   */
  nav: { map: MapId; x: number; z: number; label: string; path: Pt[]; i: number; bestD: number; stuckT: number; replans: number } | null = null;
  private navCache: { def: MapDef; g: NavGrid } | null = null;
  /** Gesture/keyboard intents while the game is paused (the 大地圖 / 副本 panels listen to 比 1 / 比 2 there). */
  pausedIntent: ((it: ReturnType<Controls['update']>) => void) | null = null;
  /** Auto-salvage on pickup: -1 off, otherwise the highest rarity index that is turned into 強化石 straight away. */
  autoSalvage = -1;
  bossKills = new Set<string>();
  map: MapDef = MAPS.village;
  npcs: NPC[] = [];
  quests: QuestLog;
  /** Where the player last arrived in this map — respawn point (no long walk back after a death). */
  private arrival: [number, number] = MAPS.village.start;
  private traveling = false;
  private portalBlockT = 0;
  private talkingTo: NPC | null = null;
  private dismissed = new Set<string>();
  /** Other classes' saved progress (the active class lives in `player`). See Save.ts ClassRecord. */
  classRecords: Partial<Record<ClassId, ClassRecord>> = {};
  private talkKey: string | null = null;
  private crystalPick = 0;
  private switching = false;
  private saveT = 0;
  private menuSpin = 0;
  private respawnAt = 0;
  private lastBossEngaged: Monster | null = null;
  stats = { frames: 0, fps: 0, lastFpsT: 0 };
  /** dt clamp; automated tests on software GL raise it so game-time keeps up with wall-time. */
  maxDt = 0.05;
  /** FPS-driven graphics preset (default 極致; steps down only on sustained stutter). */
  quality = new AutoQuality();
  /** Set while an imported save is being installed, so the 5 s autosave can't overwrite it before the reload. */
  saveLocked = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new Renderer(canvas);
    this.world = new World();
    this.applyQuality(this.quality.level);
    this.quality.onChange = (lv, why) => { this.applyQuality(lv); if (this.mode === 'play') this.hud.toast(`🎨 ${why} → 畫質「${PRESETS[lv].name}」`); };
    this.world.load(MAPS.village);
    this.camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 1200);
    window.addEventListener('resize', () => { this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); });
    this.vfx = new VFX(this.world.scene);
    this.controls = new Controls(canvas);
    this.hud.onEquip = (id, slot) => { this.player.equip(id, slot); this.refreshSkillBar(); this.save(); };
    this.quests = new QuestLog({ level: () => this.player?.level ?? 1, learnedCount: () => Object.keys(this.player?.learned ?? {}).length });
    this.hud.onDialogPick = (i) => this.dialogPick(i);
    this.hud.onTrack = (id) => { this.quests.state.tracked = id; this.openQuestLog(); };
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
    const save = cont ? localStore.load() : null;
    if (!this.player || this.player.cls !== cls) {
      if (this.player) this.world.scene.remove(this.player.root);
      this.player = new Player(cls);
      await this.player.build();
      this.world.scene.add(this.player.root);
    }
    if (save && save.active === cls) {
      this.classRecords = { ...save.classes };
      this.player.applyRecord(save.classes[cls]!);
      this.player.potions = save.shared.potions;
      this.pets = structuredClone(save.shared.pets);
      this.bag = structuredClone(save.shared.bag ?? []); this.stones = save.shared.stones ?? 0;
      this.dungeon = { ...emptyDungeon(), ...(save.shared.dungeon ?? {}) }; this.autoSalvage = save.shared.autoSalvage ?? -1;
      this.rifts = structuredClone(save.shared.rifts ?? {});
      this.quests.load(save.quests);
      this.bossKills = new Set(save.bossKills ?? []);
    } else { localStore.clear(); this.classRecords = {}; this.quests.load(undefined); this.bossKills.clear(); this.pets = { owned: {}, active: null, eggs: [] }; this.bag = []; this.stones = 0; this.dungeon = emptyDungeon(); this.rifts = {}; this.autoSalvage = -1; }
    this.camYaw = Math.PI;
    this.mode = 'play';
    this.hud.show(true);
    this.refreshSkillBar();
    const m = save && MAPS[save.world.map] ? save.world.map : 'village';
    const at: [number, number] = save ? [save.world.x, save.world.z] : MAPS.village.start;
    // Level protection also covers saves: an old save may sit in a map above this class's level
    const safe = MAPS[m].minLevel <= this.player.level;
    const where: MapId = safe ? m : 'village', pos: [number, number] = safe ? at : MAPS.village.start;
    await this.enterMap(where, pos, false, Math.atan2(pos[0], pos[1]));
    if (!safe) this.hud.toast(`等級不足以待在「${MAPS[m].name}」，已送回櫻花村`);
    await this.summonPet(this.pets.active);
    this.save();
    this.vfx.pillar(this.player.pos, CLASSES[cls].color, 10, 1.5);
    this.hud.banner(`${CLASSES[cls].name} 的冒險開始！`, '頭上有「！」的村民有任務可以接・按 H 查看手勢說明');
  }

  /** Full snapshot in the versioned save format (README §6). */
  snapshot(): SaveData {
    const p = this.player;
    if (this.pet) this.pets.owned[this.pet.def.id] = this.pet.toRecord();
    return {
      v: 5, savedAt: Date.now(),
      active: p.cls,
      classes: { ...this.classRecords, [p.cls]: p.toRecord() },
      shared: { potions: p.potions, pets: structuredClone(this.pets), bag: structuredClone(this.bag), stones: this.stones, dungeon: { ...this.dungeon }, rifts: structuredClone(this.rifts), autoSalvage: this.autoSalvage },
      // an instance can't be resumed (the run isn't saved) → a save made inside it continues in the village
      world: this.map.instance ? { map: 'village', x: MAPS.village.start[0], z: MAPS.village.start[1] } : { map: this.map.id, x: Math.round(p.pos.x * 10) / 10, z: Math.round(p.pos.z * 10) / 10 },
      quests: this.quests.state,
      bossKills: [...this.bossKills],
    };
  }
  applyQuality(lv: number) { const p = PRESETS[lv]; this.renderer.applyQuality(p); this.world.applyQuality(p); }

  save() { if (!this.saveLocked && this.player && this.mode === 'play' && !this.traveling && !this.switching) localStore.save(this.snapshot()); }

  /** A class that has never been played starts at Lv.1 with its two starter skills. */
  private recordOf(cls: ClassId): ClassRecord {
    if (cls === this.player.cls) return this.player.toRecord();
    const r = this.classRecords[cls];
    if (r) return r;
    const st = skillsOf(cls).filter(x => x.starter).map(x => x.id);
    return { level: 1, xp: 0, learned: Object.fromEntries(st.map(id => [id, 1])), equipped: [st[0] ?? null, st[1] ?? null, null, null, null], kills: 0 };
  }

  /**
   * Swap the hero to another class in place: stash this class's record, build the other model, restore its record.
   * Shared (not per class): quests, potions, boss kills, position. Time: O(model clone) — models are pre-cached.
   */
  async switchClass(cls: ClassId) {
    const old = this.player;
    if (cls === old.cls || this.switching) return;
    this.switching = true;
    this.classRecords[old.cls] = old.toRecord();
    const next = new Player(cls);
    await next.build();
    next.applyRecord(this.recordOf(cls));
    next.potions = old.potions;
    next.root.position.copy(old.pos); next.yaw = old.yaw; next.root.rotation.y = old.yaw;
    this.world.scene.remove(old.root);
    this.dismissSummons();
    old.dispose();
    old.anim.mixer.stopAllAction();
    old.root.traverse((o: any) => { if (o.isSkinnedMesh) o.skeleton?.dispose(); else if (o.isMesh && o.geometry?.type === 'RingGeometry') { o.geometry.dispose(); o.material.dispose(); } });
    this.world.scene.add(next.root);
    this.player = next;
    this.buffer = null; this.hud.closeSkillBook();
    this.switching = false;
    this.refreshSkillBar();
    this.vfx.pillar(next.pos, CLASSES[cls].color, 12, 1.5);
    next.anim.once('Cheer', 1);
    this.hud.banner(`切換成 ${CLASSES[cls].name}`, `Lv.${next.level}・技能 ${Object.keys(next.learned).length} 種（任務、藥水共用）`);
    this.questToasts(this.quests.refresh());
    // Switching happens at the village crystal today; this guard keeps level protection true if that ever changes
    if (this.map.minLevel > next.level) { await this.enterMap('village', MAPS.village.start); this.hud.toast(`${CLASSES[cls].name} 等級不足，已送回櫻花村`); }
    this.save();
  }

  // ───────────────────────── maps ─────────────────────────
  /**
   * Swap to another map: tear down everything map-scoped (monsters, loot, projectiles, NPCs, scheduled hits),
   * let World dispose the old scene, build the new one, then place the player.
   * @param id MapId @param at spawn x/z @param fade show the white transition
   * Time: O(map generation) — ~0.1–0.4 s on desktop
   */
  async enterMap(id: MapId, at: [number, number], fade = true, faceYaw?: number) {
    this.traveling = true;
    const def = MAPS[id];
    if (fade) await this.hud.fade(true, `${def.name}`);
    for (const m of this.monsters) m.dispose(this.world.scene);
    this.monsters = []; this.bossAlive.clear(); this.lock = null; this.manualPick = false;
    for (const l of this.loot) this.vfx.remove(l.obj);
    this.loot = [];
    for (const pr of this.projectiles) this.vfx.remove(pr.obj);
    this.projectiles = [];
    this.later = []; this.buffer = null; this.knockV.set(0, 0, 0);
    this.dismissSummons();
    this.hud.ultClear(); this.ultDebug = null;
    if (this.run && id !== this.run.map) { if (!this.run.done) this.hud.toast(`離開了${this.runName}，這次挑戰結束`); this.run = null; }
    for (const n of this.npcs) n.dispose(this.world.scene);
    this.npcs = []; this.closeDialog(); this.dismissed.clear();
    if (this.world.def !== def) this.world.load(def);
    this.map = def;
    this.arrival = at;
    const p = this.player;
    p.pos.set(at[0], heightAt(at[0], at[1]), at[1]); p.vel.set(0, 0, 0);
    // portal arrivals face the map centre; game start/continue passes its own facing
    p.yaw = faceYaw ?? Math.atan2(-at[0], -at[1]); p.root.rotation.y = p.yaw;
    this.camYaw = p.yaw + Math.PI;
    this.camPos.set(p.pos.x + Math.sin(this.camYaw) * this.camDist, p.pos.y + 6, p.pos.z + Math.cos(this.camYaw) * this.camDist);
    this.camLook.copy(p.pos);
    this.pet?.snapTo(p.pos, p.yaw);
    this.npcs = await Promise.all(def.npcs.map(n => new NPC(n).build()));
    for (const n of this.npcs) this.world.scene.add(n.root);
    this.spawnT = 0.5; this.portalBlockT = 1.5;
    this.hud.setMapName(def.name, def.recLevel === '—' ? def.subtitle : `建議 ${def.recLevel}`);
    this.hud.miniBg = def.palette.grassA;
    this.questToasts(this.quests.onEvent({ type: 'enter', map: id }));
    this.traveling = false;
    // continue a cross-map 大地圖 route on the far side of the portal
    if (this.nav && (def.instance || !this.planNav())) this.cancelNav(def.instance ? '' : '自動導路停止：這張地圖找不到路');
    if (fade) { await this.hud.fade(false); this.hud.banner(def.name, def.subtitle); }
    this.prefetchNeighbours();
  }

  /** Warm the HTTP/model cache for maps one portal away, during idle time, without building their scenes. */
  private prefetchNeighbours() {
    const ids = new Set<string>();
    for (const pt of this.map.portals) for (const m of modelsOf(MAPS[pt.to], id => monsterById(id).model)) ids.add(m);
    const run = () => ids.forEach(m => { loadModel(m).catch(() => { /* offline: loaded on demand later */ }); });
    const ric = (window as any).requestIdleCallback as ((f: () => void) => void) | undefined;
    if (ric) ric(run); else setTimeout(run, 1500);
  }

  private async travel(pt: Portal) {
    if (this.map.instance) { await this.leaveDungeon(); return; }
    if (this.tutorial && !this.tutorial.done) { this.hud.toast('先完成或跳過訓練場教學，再出發冒險吧！'); this.portalBlockT = 3; return; }
    const dest = MAPS[pt.to];
    if (this.player.level < dest.minLevel) {
      // Level protection: bounce the hero back off the gate instead of letting a Lv.1 wander into a Lv.24 map.
      // Leaving toward an easier map is never blocked, because minLevel only rises along the portal graph.
      this.hud.banner(`🔒 需要 Lv.${dest.minLevel}`, `「${dest.name}」建議 ${dest.recLevel}・${CLASSES[this.player.cls].name}目前 Lv.${this.player.level}`);
      const p = this.player.pos, dx = p.x - pt.x, dz = p.z - pt.z, d = Math.hypot(dx, dz) || 1;
      p.x = pt.x + (dx / d) * 4.5; p.z = pt.z + (dz / d) * 4.5; p.y = heightAt(p.x, p.z); this.player.vel.set(0, 0, 0);
      this.portalBlockT = 1.2;
      return;
    }
    // a route that ended on this portal is done; a cross-map route continues on the other side (enterMap re-plans)
    if (this.nav && this.nav.map === this.map.id) this.nav = null;
    this.save();
    await this.enterMap(pt.to, arrivalAt(MAPS[pt.to], pt.toPortal));
    this.save();
  }

  refreshSkillBar() { this.hud.buildSkillBar(this.player.def.basic, this.player.equippedSkills(), this.player.learned); }

  // ───────────────────────── main loop ─────────────────────────
  tick() {
    this.clock.update();
    const realDt = this.clock.getDelta();
    const rawDt = Math.min(realDt, this.maxDt);
    // Only judge FPS during real gameplay: menus, pauses, fades and map loads are not representative.
    if (this.mode === 'play' && !this.paused && !this.traveling && !document.hidden) this.quality.sample(realDt * 1000, performance.now());
    const dt = this.paused ? 0 : rawDt;
    this.now += dt;
    this.stats.frames++;
    if (performance.now() - this.stats.lastFpsT > 1000) { this.stats.fps = this.stats.frames; this.stats.frames = 0; this.stats.lastFpsT = performance.now(); }

    if (this.mode === 'menu') this.menuTick(rawDt);
    else if (!this.paused) this.playTick(dt);
    else { const it = this.controls.update(); if (this.mode === 'play') this.pausedIntent?.(it); }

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
    if (this.traveling) { this.updateCamera(dt); return; }
    if (this.controls.pressed('k')) {
      if (this.hud.skillBookOpen) this.hud.closeSkillBook();
      else this.hud.openSkillBook(p.skillPool, p.learned, p.equipped);
    }
    if (this.controls.pressed('l')) { if (this.hud.questLogOpen) this.hud.questLog(null); else this.openQuestLog(); }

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
      this.updateNpcs(dt, it);
      this.updatePlayer(dt, it);
      this.updatePet(dt);
      this.updateSummons(dt);
      this.checkPortals(dt);
    }
    this.tutorial?.update(it);
    this.updateMonsters(dt);
    this.updateProjectiles(dt);
    this.updateLoot(dt);
    for (let i = this.later.length - 1; i >= 0; i--) if (this.later[i].at <= this.now) { const l = this.later[i]; this.later.splice(i, 1); l.fn(); }
    this.spawnTick(dt);
    this.dungeonTick();
    this.updateCamera(dt);
    this.updateHud();
    this.saveT += dt;
    if (this.saveT > 5) { this.saveT = 0; this.save(); }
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

    if (this.nav) {
      // manual input always wins over the auto-walk (and ends it)
      if (Math.hypot(it.move.x, it.move.y) > 0.15) this.cancelNav('🧭 已取消自動導路');
      else { const w = this.navStep(dt); if (w) wish.copy(w); }
    }
    this.lastWish.copy(wish);
    const ui = this.hud.skillBookOpen || this.hud.dialogOpen;
    if (!ui) {
      if (it.dodge) this.queue({ kind: 'dodge' });
      if (it.potion) this.queue({ kind: 'potion' });
      it.skill.forEach((f, i) => { if (f) this.queue({ kind: 'skill', slot: i }); });
      this.processBuffer();
    }

    if (dodging) {
      p.vel.multiplyScalar(Math.pow(0.02, dt));
    } else {
      const sp = p.speed(now) * this.petSpeedMul() * (acting ? 0.25 : 1);
      const target = wish.multiplyScalar(sp);
      p.vel.lerp(target, 1 - Math.pow(0.0005, dt));
    }
    const next = p.pos.clone().addScaledVector(p.vel, dt).addScaledVector(this.knockV, dt);
    this.knockV.multiplyScalar(Math.pow(0.004, dt));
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
    if (it.attack && !this.buffer && !ui && this.canStart()) this.tryCast(p.def.basic, true);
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
    p.cooldowns[key] = now + (basic ? s.cd : p.cdOf(s));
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
          if (s.heal) this.heal(p.maxHp * s.heal * p.healMul);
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
        // a pure shield (光之護盾) shows only the 🔰 shield icon, not an empty buff next to it
        if (s.buff) p.buffs.push({ id: s.id, icon: s.icon, until: this.now + (s.duration ?? 8), ...s.buff });
        if (s.heal) this.heal(p.maxHp * s.heal * p.healMul);
        this.vfx.pillar(pos, color, 6, 0.9, 1.4);
        this.vfx.burst(pos.clone().setY(pos.y + 1), color, 50, 5, 0.7, 1, 1, 2);
        if (s.dmg && s.radius) { this.vfx.ring(pos, color, s.radius, 0.5); this.hitArea(pos, s.radius, mul, s, { knock: 2 }); }
        break;
      }
      case 'heal': {
        this.heal(p.maxHp * (s.heal ?? 0.3) * p.healMul);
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
        if (s.cls === 'rogue' || s.id === 's_reap') {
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
      case 'summon': {
        // big summons land with a shockwave (星界泰坦 / 遠古巨神 / 天狐)
        if (s.dmg && s.radius) {
          this.vfx.ring(pos, color, s.radius, 0.7);
          this.vfx.burst(pos.clone().setY(pos.y + 0.5), color, 80, s.radius * 1.4, 0.9, 1, -6, 4);
          this.hitArea(pos, s.radius, mul, s, { knock: 2 });
          this.shake(0.45);
        }
        break;
      }
      case 'command': {
        if (s.command === 'sacrifice') {
          const n = this.summons.length;
          if (!n) { this.hud.toast('身邊沒有召喚物可以獻祭'); break; }
          for (const [i, sp] of this.summons.entries()) {
            const at = sp.pos.clone();
            this.later.push({ at: this.now + i * 0.08, fn: () => {
              this.vfx.ring(at, color, s.radius!, 0.5);
              this.vfx.burst(at.clone().setY(at.y + 0.6), color, 40, s.radius! * 1.6, 0.7, 0.6, -4, 2);
              this.hitArea(at, s.radius!, mul * Math.max(1, sp.spec.scale ?? 0.7), s, { knock: 1.5 });
            } });
          }
          this.heal(p.maxHp * (s.heal ?? 0) * n * p.healMul);
          this.dismissSummons(true);
          this.shake(0.3);
        } else if (s.command === 'frenzy') {
          if (!this.summons.length && s.summon) this.summonSpirits(s.summon);
          for (const sp of this.summons) { sp.bonus += s.empower?.atk ?? 0; sp.until += s.empower?.life ?? 0; this.vfx.burst(sp.pos.clone().setY(sp.pos.y + 1), color, 20, 3, 0.6, 0.6, 2, 1); }
          this.vfx.ring(pos, color, 6, 0.6);
          this.hud.toast(`📯 召喚物攻擊 +${Math.round((s.empower?.atk ?? 0) * 100)}%・多留 ${s.empower?.life ?? 0} 秒`);
        }
        break;
      }
    }
    // ── shared add-ons (v2.3): any kind can also summon, heal, shield, heal over time, buff or cheat death ──
    if (s.summon && s.kind !== 'command') this.summonSpirits(s.summon);
    if (s.heal && (s.kind === 'rain' || s.kind === 'meteor' || s.kind === 'projectile' || s.kind === 'chain' || s.kind === 'summon' || s.kind === 'leap')) this.heal(p.maxHp * s.heal * p.healMul);
    if (s.buff && s.kind !== 'buff') {
      p.buffs = p.buffs.filter(b => b.id !== s.id);
      p.buffs.push({ id: s.id, icon: s.icon, until: this.now + (s.duration ?? 8), ...s.buff });
    }
    if (s.shield) this.addShield(p.maxHp * s.shield * p.healMul, s.duration ?? 10);
    if (s.hot) {
      const per = p.maxHp * s.hot.frac * p.healMul / s.hot.ticks;
      for (let i = 1; i <= s.hot.ticks; i++) this.later.push({ at: this.now + i, fn: () => { if (!p.dead) { this.heal(per); this.vfx.burst(p.pos.clone().setY(p.pos.y + 1.2), color, 8, 1.5, 0.5, 0.5, 2, 1); } } });
    }
    if (s.savior) { p.saviorUntil = this.now + (s.duration ?? 12); p.saviorFrac = s.savior; this.setBuffIcon('savior', s.icon, p.saviorUntil); }
    // healer heals reach the pet and the spirits too (there is no party, so "heal allies" means your companions)
    if (s.cls === 'healer' && (s.kind === 'heal' || s.heal) && this.pet) { this.pet.hp = 1; this.pet.restUntil = 0; }
  }

  // ───────────────────────── v2.3 召喚師 / 補師 helpers ─────────────────────────
  /** Show / refresh a stat-less status icon in the buff bar (shield, guardian angel, spirits). */
  private setBuffIcon(id: string, icon: string, until: number) {
    const p = this.player;
    p.buffs = p.buffs.filter(b => b.id !== id);
    if (until > this.now) p.buffs.push({ id, icon, until });
  }

  /** Absorb shield: a new cast keeps the larger of the two and refreshes the timer. */
  private addShield(hp: number, secs: number) {
    const p = this.player;
    p.shieldHp = Math.max(p.shieldHp > 0 && this.now < p.shieldUntil ? p.shieldHp : 0, Math.round(hp));
    p.shieldUntil = this.now + secs;
    this.setBuffIcon('shield', '🔰', p.shieldUntil);
    this.vfx.ring(p.pos, '#bfe8ff', 1.6, 0.6);
  }

  /** Spawn the spirits of a summon skill around the hero (oldest ones leave when over MAX_SUMMONS). Time: O(n) */
  summonSpirits(specs: SummonSpec[]) {
    const p = this.player;
    for (const sp of specs) for (let i = 0; i < sp.n; i++) {
      if (this.summons.length >= MAX_SUMMONS) this.summons.shift()!.dispose(this.world.scene);
      const m = new Summon(sp, this.now + sp.life, this.summons.length + i + Math.floor(Math.random() * 5), this.now);
      m.placeNear(p.pos);
      this.world.scene.add(m.root);
      this.summons.push(m);
      this.vfx.pillar(m.pos, sp.color2, 4, 0.5, 0.8);
      this.vfx.burst(m.pos.clone().setY(m.pos.y + 0.6), sp.color2, 24, 3, 0.5, 0.6, 1, 2);
    }
  }

  /** @param burst true when they leave by 靈魂獻祭 (their explosion is drawn by the skill). */
  dismissSummons(burst = false) {
    for (const m of this.summons) { if (!burst && this.mode === 'play') this.vfx.burst(m.pos.clone().setY(m.pos.y + 0.6), m.spec.color2, 12, 2, 0.4, 0.4); m.dispose(this.world.scene); }
    this.summons = [];
  }

  /** Spirits fight the hero's locked target, else the closest monster near the hero. Time: O(spirits × monsters) */
  private updateSummons(dt: number) {
    const p = this.player;
    if (!this.summons.length) { if (p.buffs.some(b => b.id === 'summons')) this.setBuffIcon('summons', '', 0); return; }
    let shared: Monster | null = null;
    if (this.lock?.alive && this.lock.pos.distanceTo(p.pos) < 20) shared = this.lock;
    for (let i = this.summons.length - 1; i >= 0; i--) {
      const sp = this.summons[i];
      if (this.now >= sp.until) { this.vfx.burst(sp.pos.clone().setY(sp.pos.y + 0.6), sp.spec.color2, 14, 2, 0.4, 0.5, 1, 1); sp.dispose(this.world.scene); this.summons.splice(i, 1); continue; }
      let target = shared;
      if (!target) {
        let best = 16;
        for (const m of this.monsters) {
          if (!m.alive || !m.root.parent || m.def.id === 'dummy') continue;
          const d = m.pos.distanceTo(p.pos);
          if (d < best) { best = d; target = m; }
        }
      }
      sp.update(dt, this.now, p.pos, p.dead ? null : target, this);
    }
    const last = Math.max(0, ...this.summons.map(m => m.until));
    this.setBuffIcon('summons', `👻×${this.summons.length}・`, last);
  }

  /** Damage reduction from guardian spirits (the strongest one counts). */
  private summonGuard() { return this.summons.reduce((a, m) => Math.max(a, m.spec.guard ?? 0), 0); }

  // SummonHost
  summonHit(target: Monster, mul: number, splash: number, at: THREE.Vector3, color: string, slow?: number) {
    const s = this.summonSkill(color, slow);
    const k = mul * this.player.summonMul;
    if (splash > 0) {
      at.y = heightAt(at.x, at.z);
      this.vfx.ring(at, color, splash, 0.4);
      this.vfx.burst(at.clone().setY(at.y + 0.4), color, 22, splash * 1.4, 0.5, 0.5, -4, 2);
      this.hitArea(at, splash, k, s, { knock: 0.6 });
    } else if (target.alive) {
      this.damageMonster(target, k, s);
      if (slow) target.slowUntil = Math.max(target.slowUntil, this.now + slow);
    }
  }
  summonBolt(from: THREE.Vector3, target: Monster, mul: number, color: string) {
    const dir = new THREE.Vector3(target.pos.x - from.x, target.pos.y + target.height * 0.45 - from.y, target.pos.z - from.z).normalize();
    this.spawnProjectile(from, dir, { ...this.summonSkill(color), speed: 26, range: 16, radius: 0.8 }, mul * this.player.summonMul);
  }
  private summonSkills = new Map<string, SkillDef>();
  /** A tiny synthetic skill so spirit hits reuse hitArea / damageMonster / projectiles. */
  private summonSkill(color: string, slow?: number): SkillDef {
    const key = `${color}|${slow ?? 0}`;
    let s = this.summonSkills.get(key);
    if (!s) { s = { id: 'summon_hit', cls: 'summoner', name: '召喚物', icon: '👻', desc: '', kind: 'projectile', mp: 0, cd: 0, color, anim: '', tier: 0, ...(slow ? { slow } : {}) }; this.summonSkills.set(key, s); }
    return s;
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
      const prev = pr.obj.position.clone();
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
          // swept test along this frame's path, so fast arrows can't tunnel through a monster at low frame rates
          if (segDistXZ(c, prev, pr.obj.position) < m.radius + pr.radius && Math.abs(c.y - pr.obj.position.y) < m.height) {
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
    const crit = Math.random() < p.crit;
    // golems' armor shows up in the number the player sees, so "this one is tanky" reads instantly
    const dmg = Math.max(1, Math.round(p.atk(this.now) * mul * (0.9 + Math.random() * 0.2) * (crit ? 1.7 : 1) * (1 - m.armorNow(this.now))));
    const killed = m.damage(dmg, this.now);
    // berserker lifesteal / 補師 atonement (skill `leech`): silent (no float text per hit, or the screen fills with green numbers)
    const steal = p.lifesteal + (s.leech ?? 0) * p.healMul;
    if (steal && !p.dead) p.hp = Math.min(p.maxHp, p.hp + dmg * steal);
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
  telegraphHit(m: Monster, center: THREE.Vector3, radius: number, delay: number, dmg: number, knock = 0) {
    center.y = heightAt(center.x, center.z);
    this.vfx.telegraph(center, radius, delay);
    this.later.push({ at: this.now + delay, fn: () => {
      if (!m.alive) return;
      this.vfx.burst(center.clone().setY(center.y + 0.3), m.def.color2 ?? m.def.color ?? '#c9a0ff', 24, 5, 0.6, 0.5, -6, 2);
      if (m.def.boss) { this.vfx.ring(center, '#ff6680', radius, 0.4); this.shake(0.4); }
      const p = this.player;
      const pet = this.pet;
      if (pet && Math.hypot(pet.pos.x - center.x, pet.pos.z - center.z) < radius + 0.3) { pet.hurt(0.12); if (pet.resting) this.hud.toast(`💤 ${pet.def.name} 累倒了，休息 10 秒`); }
      if (!p.dead && Math.hypot(p.pos.x - center.x, p.pos.z - center.z) < radius + 0.4) {
        const hit = this.now >= p.invulnUntil;
        this.hurtPlayer(dmg);
        if (knock && hit && !p.dead) {
          // shove away from the impact (or from the attacker when it landed right on top of us)
          const away = new THREE.Vector3(p.pos.x - center.x, 0, p.pos.z - center.z);
          if (away.lengthSq() < 0.25) away.set(p.pos.x - m.pos.x, 0, p.pos.z - m.pos.z);
          this.knockV.copy(away.normalize().multiplyScalar(knock * 4));
        }
      }
    } });
  }

  // ───────────────────────── equipment / backpack ─────────────────────────
  /** Shared backpack (all classes) and 強化石. */
  bag: Item[] = [];
  stones = 0;
  /** UI refresh hook (backpack panel re-renders after any change). */
  onGearChange: (() => void) | null = null;

  /**
   * Equipment drop on kill. Item level = the monster's level, so a map always drops gear of its own level.
   * Open maps: ~7 % normal, 12 % for +1 elites, bosses 2 items ≥ 稀有, all on the 'field' rarity table (best colour rare).
   * Dungeons (tower + 秘境): 12 % from every monster, bosses 2 (秘境: 3), all on the 'dungeon' table (better colours).
   */
  private dropGear(m: Monster) {
    const p = this.player;
    const others = (Object.keys(CLASSES) as ClassId[]).filter(c => c !== p.cls);
    const inside = !!this.map.instance;
    const n = m.def.boss ? (this.run?.plan.rift ? 3 : 2) : Math.random() < (inside || m.level > m.def.level ? 0.12 : 0.07) ? 1 : 0;
    for (let i = 0; i < n; i++) {
      const it = rollItem(m.level, p.cls, m.def.boss ? 2 : 0, Math.random, undefined, others, inside ? 'dungeon' : 'field');
      this.dropLoot(m.pos.clone().add(new THREE.Vector3(Math.cos(i * 2.4) * 1.4, 0, Math.sin(i * 2.4) * 1.4)), 'gear', undefined, undefined, it);
    }
  }

  private pickGear(it: Item): boolean {
    // auto-salvage: low rarities become 強化石 on the spot (gesture players can't sort a 40-slot bag mid-fight)
    if (it.rarity <= this.autoSalvage) {
      const n = stonesFrom(it); this.stones += n;
      this.hud.toast(`<span style="color:${RARITIES[it.rarity].color};font-weight:800">【${RARITIES[it.rarity].name}】${it.name}</span> 自動分解 → 💎${n}`);
      this.onGearChange?.();
      return true;
    }
    if (this.bag.length >= BAG_SIZE) return false;
    this.bag.push(it);
    const r = RARITIES[it.rarity];
    if (it.rarity >= 3) { this.hud.banner(`${it.rarity >= 4 ? '🌟' : '✨'} ${r.name}裝備：${it.name}`, `Lv.${it.ilvl}・按 B 打開背包`); this.vfx.pillar(this.player.pos, r.color, 14, 1.6); }
    else this.hud.toast(`<span style="color:${r.color};font-weight:800">【${r.name}】${it.name}</span> 放進背包`);
    this.onGearChange?.();
    return true;
  }

  /** @return why it failed, or '' on success */
  equipItem(uid: string): string {
    const p = this.player, i = this.bag.findIndex(x => x.uid === uid);
    if (i < 0) return '找不到這件裝備';
    const it = this.bag[i];
    if (it.cls && it.cls !== p.cls) return `這是${CLASSES[it.cls].name}的武器`;
    if (p.level < reqLevel(it)) return `需要 Lv.${reqLevel(it)}`;
    const old = p.gear[it.slot];
    p.gear[it.slot] = it;
    if (old) this.bag[i] = old; else this.bag.splice(i, 1);
    p.refreshGear(); this.save(); this.onGearChange?.();
    return '';
  }

  unequip(slot: Slot): string {
    const p = this.player, it = p.gear[slot];
    if (!it) return '';
    if (this.bag.length >= BAG_SIZE) return '背包滿了';
    delete p.gear[slot]; this.bag.push(it);
    p.refreshGear(); this.save(); this.onGearChange?.();
    return '';
  }

  /** Wear the best wearable item for every slot. @return number of slots changed. Time: O(bag × slots) */
  autoEquipGear() {
    const p = this.player;
    let n = 0;
    for (const { id } of SLOTS) {
      const cur = p.gear[id];
      const best = this.bag.filter(x => x.slot === id && canWear(x, p.cls, p.level)).sort((a, b) => score(b) - score(a))[0];
      if (best && (!cur || score(best) > score(cur))) { this.equipItem(best.uid); n++; }
    }
    return n;
  }

  /** @return 強化石 gained */
  disassemble(uids: string[]) {
    let got = 0;
    this.bag = this.bag.filter(x => { if (!uids.includes(x.uid)) return true; got += stonesFrom(x); return false; });
    this.stones += got;
    this.save(); this.onGearChange?.();
    return got;
  }

  /** Enhance an item in the bag or worn. @return result text */
  enhance(uid: string): { ok: boolean; msg: string } {
    const p = this.player;
    const it = this.bag.find(x => x.uid === uid) ?? Object.values(p.gear).find(x => x?.uid === uid);
    if (!it) return { ok: false, msg: '找不到這件裝備' };
    if (it.plus >= MAX_PLUS) return { ok: false, msg: `已經是 +${MAX_PLUS}` };
    const { cost, chance } = enhanceCost(it);
    if (this.stones < cost) return { ok: false, msg: `強化石不足（需要 ${cost}）` };
    this.stones -= cost;
    const ok = Math.random() < chance;
    if (ok) it.plus++;
    p.refreshGear(); this.save(); this.onGearChange?.();
    return { ok, msg: ok ? `強化成功！${displayName(it)}` : '強化失敗…強化石消失了（裝備沒事）' };
  }

  // ───────────────────────── boss ultimates ─────────────────────────
  ultDebug: { boss: string; kind: string; safe: THREE.Vector3 | null; scale: number } | null = null;
  /**
   * Cast a boss 小招/大招: warning banner, ground zones, then the hit(s). Zone positions freeze at cast time
   * (except 'rain', which drops on wherever the hero is when each drop appears) so the warning is always truthful.
   * @return seconds the boss holds its cast pose (0 = no ult for this boss)
   * Time: O(zones)
   */
  bossUlt(m: Monster, kind: 'small' | 'big'): number {
    const u = BOSS_ULTS[m.def.id]?.[kind];
    const p = this.player;
    if (!u || !p || p.dead) return 0;
    const origin = m.pos.clone(); origin.y = heightAt(origin.x, origin.z);
    const dir = new THREE.Vector3(p.pos.x - origin.x, 0, p.pos.z - origin.z);
    if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
    dir.normalize();
    const yaw = Math.atan2(dir.x, dir.z);
    const red = kind === 'big' ? '#ff1638' : '#ff6a2a', green = '#3dff9a';
    const scale = ultScale(p.level, m.level);
    const hero = () => this.player.pos;
    const inC = (c: THREE.Vector3, r: number) => Math.hypot(hero().x - c.x, hero().z - c.z) < r;
    // Generous to the hero: hit areas shrink by 0.2 m, safe areas grow by 0.3 m (the damage is huge, the input is a webcam).
    const waves = new Map<number, (() => boolean)[]>();
    const wave = (t: number, test: () => boolean) => { const k = Math.round(t * 100) / 100; (waves.get(k) ?? waves.set(k, []).get(k)!).push(test); };
    const ring = (r0: number, r1: number) => new THREE.RingGeometry(Math.max(0.01, r0), r1, 72).rotateX(-Math.PI / 2);
    const disc = (r: number) => new THREE.CircleGeometry(r, 72).rotateX(-Math.PI / 2);
    const rectGeo = (w: number, len: number, z0: number) => new THREE.PlaneGeometry(w, len).rotateX(-Math.PI / 2).translate(0, 0, z0 + len / 2);
    const rectEdge = (w: number, len: number, z0: number, e = 0.22) => {
      const sh = new THREE.Shape([new THREE.Vector2(-w / 2, z0), new THREE.Vector2(w / 2, z0), new THREE.Vector2(w / 2, z0 + len), new THREE.Vector2(-w / 2, z0 + len)]);
      sh.holes.push(new THREE.Path([new THREE.Vector2(-w / 2 + e, z0 + e), new THREE.Vector2(-w / 2 + e, z0 + len - e), new THREE.Vector2(w / 2 - e, z0 + len - e), new THREE.Vector2(w / 2 - e, z0 + e)]));
      return new THREE.ShapeGeometry(sh).rotateX(Math.PI / 2);   // shape is XY with +Y → we want +Z
    };
    // Test/debug hook: one point that is safe from every wave (null when no single point is, e.g. rain or two-stage ults).
    const perp = new THREE.Vector3(dir.z, 0, -dir.x);
    let safe: THREE.Vector3 | null = null;
    const at = (a: 'boss' | 'player') => (a === 'boss' ? origin.clone() : new THREE.Vector3(p.pos.x, heightAt(p.pos.x, p.pos.z), p.pos.z));

    // A delayed zone (second wave) is only drawn once its delay has passed, anchored where the hero is *then*, and
    // always gets the full warning time. Drawing every wave at cast time (v1.9) stacked overlapping red areas —
    // e.g. a donut and its inner circle made the whole arena red — so the hero couldn't read which part comes first.
    const build = (z: Zone) => {
      const t = u.warn;
      if (z.t === 'circle') {
        const c = at(z.at);
        this.vfx.ultZone(disc(z.r), ring(z.r - 0.25, z.r), c, 0, t, red, 'radial');
        wave(t, () => inC(c, z.r - 0.2));
        safe = z.at === 'boss' ? origin.clone().addScaledVector(dir, z.r + 3) : c.clone().addScaledVector(perp, z.r + 2);
      } else if (z.t === 'donut') {
        const c = at(z.at);
        this.vfx.ultZone(ring(z.r0, z.r1), mergeGeometries([ring(z.r0, z.r0 + 0.25), ring(z.r1 - 0.25, z.r1)]), c, 0, t, red, 'fade');
        wave(t, () => !inC(c, z.r0 + 0.3) && inC(c, z.r1 - 0.2));
        safe = z.at === 'boss' ? origin.clone().addScaledVector(dir, Math.min(2.5, z.r0 * 0.5)) : c.clone();
      } else if (z.t === 'lines') {
        for (let i = 0; i < z.n; i++) {
          const a = yaw + (i * Math.PI * 2) / z.n;
          const d = new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
          this.vfx.ultZone(rectGeo(z.w, z.len, 0), rectEdge(z.w, z.len, 0), origin, a, t, red, 'forward');
          wave(t, () => {
            const v = new THREE.Vector3(hero().x - origin.x, 0, hero().z - origin.z);
            const along = v.dot(d), perp = Math.abs(v.x * d.z - v.z * d.x);
            return along > -0.5 && along < z.len - 0.2 && perp < z.w / 2 - 0.2;
          });
        }
        safe = z.n === 1 ? new THREE.Vector3(p.pos.x, 0, p.pos.z).addScaledVector(perp, z.w / 2 + 2.5)
          : origin.clone().addScaledVector(dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / z.n), 10);
      } else if (z.t === 'lanes') {
        const lane = (pos: THREE.Vector3) => Math.round(new THREE.Vector3(pos.x - origin.x, 0, pos.z - origin.z).dot(dir) / z.w + (z.n - 1) / 2);
        const mine = THREE.MathUtils.clamp(lane(p.pos), 0, z.n - 1);
        // Safe lane: 1–2 lanes from the hero (never the one they stand in → they must move, but can always make it).
        let gap = z.gap;
        if (gap < 0) { const opts = [-2, -1, 1, 2].map(o => mine + o).filter(j => j >= 0 && j < z.n); gap = opts[Math.floor(Math.random() * opts.length)]; }
        for (let j = 0; j < z.n; j++) {
          const off = (j - (z.n - 1) / 2) * z.w;
          const c = origin.clone().addScaledVector(dir, off);
          // strip: long axis perpendicular to dir → rotate a w×len rect (centred) by yaw + 90°
          const g = new THREE.PlaneGeometry(z.w, z.len).rotateX(-Math.PI / 2), e = rectEdge(z.w, z.len, -z.len / 2);
          this.vfx.ultZone(g, e, c, yaw + Math.PI / 2, t, j === gap ? green : red, 'fade', j === gap);
        }
        wave(t, () => {
          const v = new THREE.Vector3(hero().x - origin.x, 0, hero().z - origin.z);
          const along = v.dot(dir) / z.w + (z.n - 1) / 2, perp = Math.abs(v.x * dir.z - v.z * dir.x);
          const j = Math.round(along), inGap = Math.abs(along - gap) < 0.5 + 0.3 / z.w;
          return j >= 0 && j < z.n && !inGap && perp < z.len / 2;
        });
        safe = origin.clone().addScaledVector(dir, (gap - (z.n - 1) / 2) * z.w).addScaledVector(perp, new THREE.Vector3(p.pos.x - origin.x, 0, p.pos.z - origin.z).dot(perp));
      } else if (z.t === 'arena') {
        // First safe circle 6–10 m from the hero (reachable in the warning time even after gesture lag); others anywhere.
        const safes: THREE.Vector3[] = [];
        for (let i = 0, tries = 0; i < z.safe && tries < 200; tries++) {
          const near = i === 0;
          const a = Math.random() * Math.PI * 2, d = near ? 6 + Math.random() * 4 : 5 + Math.random() * (z.r - 9);
          const c = near ? new THREE.Vector3(p.pos.x + Math.cos(a) * d, 0, p.pos.z + Math.sin(a) * d) : new THREE.Vector3(origin.x + Math.cos(a) * d, 0, origin.z + Math.sin(a) * d);
          const fromBoss = Math.hypot(c.x - origin.x, c.z - origin.z);
          // never centred on the hero: standing still must never be the answer to an arena ult
          const fromHero = Math.hypot(c.x - p.pos.x, c.z - p.pos.z);
          if (fromBoss > z.r - z.safeR - 1 || fromBoss < 3.5 || fromHero < z.safeR + 2.5 || safes.some(s => s.distanceTo(c) < z.safeR * 2.5)) continue;
          c.y = heightAt(c.x, c.z); safes.push(c); i++;
        }
        this.vfx.ultZone(disc(z.r), ring(z.r - 0.3, z.r), origin, 0, t, red, 'radial');
        for (const c of safes) this.vfx.ultZone(disc(z.safeR), ring(z.safeR - 0.25, z.safeR), c, 0, t, green, 'fade', true);
        wave(t, () => inC(origin, z.r - 0.2) && !safes.some(c => inC(c, z.safeR + 0.3)));
        safe = safes[0]?.clone() ?? null;
      } else if (z.t === 'rain') {
        for (let i = 0; i < z.n; i++) {
          this.later.push({ at: this.now + i * z.step, fn: () => {
            if (!m.alive || this.player.dead) return;
            const c = i === 0 ? at('player') : this.playerSpot(z.spread * 0.5);
            c.y = heightAt(c.x, c.z);
            this.vfx.ultZone(disc(z.r), ring(z.r - 0.25, z.r), c, 0, u.warn, red, 'radial');
            this.later.push({ at: this.now + u.warn, fn: () => { if (m.alive) this.ultLand(m, u, c, z.r, inC(c, z.r - 0.2), (u.pct * scale * (z.share ?? 1)) / z.n); } });
          } });
        }
      }
      // one landing per wave: several spokes / lanes of the same zone hit at most once
      for (const [wt, tests] of waves) {
        this.later.push({ at: this.now + wt, fn: () => { if (m.alive) this.ultLand(m, u, origin, 6, tests.some(f => f()), u.pct * scale * (z.share ?? 1)); } });
      }
      waves.clear();
    };
    for (const z of u.zones) {
      if (!z.delay) build(z);
      else this.later.push({ at: this.now + z.delay, fn: () => { if (m.alive && !this.player.dead) build(z); } });
    }
    if (u.zones.length > 1 || u.zones.some(z => z.t === 'rain')) safe = null;
    this.ultDebug = { boss: m.def.id, kind, safe, scale };
    this.hud.ultWarn(kind, `${u.icon} ${m.def.name}「${u.name}」`, u.hint, u.warn, scale < 1 ? `等級壓制：傷害 ×${scale.toFixed(2)}` : '');
    return ultDuration(u) + 0.2;
  }

  /** Resolve one ult wave. @param hit whether the hero stood in the danger area at impact */
  private ultLand(m: Monster, u: UltDef, c: THREE.Vector3, r: number, hit: boolean, pct: number) {
    this.vfx.ring(c, u.color ?? '#ff4060', r, 0.5);
    this.vfx.burst(c.clone().setY(c.y + 0.5), m.def.color2 ?? m.def.color ?? '#ff6080', 40, 7, 0.8, 0.6, -6, 3);
    this.shake(0.55);
    const p = this.player;
    if (!hit || p.dead) return;
    const before = this.now < p.invulnUntil;
    this.hurtPlayer(p.maxHp * pct, true);
    if (u.knock && !before && !p.dead) {
      const away = new THREE.Vector3(p.pos.x - m.pos.x, 0, p.pos.z - m.pos.z);
      if (away.lengthSq() > 0.01) this.knockV.copy(away.normalize().multiplyScalar(u.knock * 4));
    }
  }

  /** @param angle yaw offset (rad) so volleys fan out; the centre shot always aims at the player. */
  shootAtPlayer(m: Monster, from: THREE.Vector3, dmg: number, angle = 0, delay = 0.45) {
    const col = m.def.color2 ?? '#b070ff';
    this.later.push({ at: this.now + delay, fn: () => {
      if (!m.alive) return;
      const to = this.player.pos.clone().setY(this.player.pos.y + 1);
      const dir = to.sub(from).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
      const obj = this.vfx.orb(col, 0.45);
      obj.position.copy(from);
      this.projectiles.push({ obj, vel: dir.multiplyScalar(13), life: 2, skill: null as any, hit: new Set(), radius: 0.5, dmgMul: 1, color: col, enemy: true, dmg });
    } });
  }

  /** Telegraph centred on the player's current spot (rain-style boss moves). */
  playerSpot(spread: number) {
    const p = this.player.pos, a = Math.random() * Math.PI * 2, r = Math.random() * spread;
    return new THREE.Vector3(p.x + Math.cos(a) * r, 0, p.z + Math.sin(a) * r);
  }

  puff(at: THREE.Vector3, color: string) { this.vfx.burst(at.clone().setY(at.y + 1), color, 30, 4, 0.6, 0.6, -1, 2); }

  async summon(m: Monster, id: string, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const pos = m.pos.clone().add(new THREE.Vector3(Math.cos(a) * 5, 0, Math.sin(a) * 5));
      await this.spawnMonster(id, pos, 0);
    }
  }

  /** @param ult boss-ultimate hit: `raw` is already a share of max HP, so flat DEF and the ±10 % roll don't apply
   *  (shield buffs, pet guard, pet bubble and roll i-frames still do). */
  private hurtPlayer(raw: number, ult = false) {
    const p = this.player;
    if (p.dead || this.now < p.invulnUntil) { if (!p.dead) this.hud.floatText(p.pos.clone().setY(p.pos.y + 2.2), this.camera, 'MISS', 'miss'); return; }
    if (this.petShield) {
      // crab pets' bubble eats one whole hit
      this.petShield = false; p.buffs = p.buffs.filter(b => b.id !== 'pet_bubble');
      this.hud.floatText(p.pos.clone().setY(p.pos.y + 2.2), this.camera, '🫧 BLOCK', 'miss');
      this.vfx.burst(p.pos.clone().setY(p.pos.y + 1), '#9fe8ff', 30, 4, 0.6, 0.5);
      return;
    }
    let dmg = Math.max(1, Math.round((ult ? raw : raw - p.defense() * 0.6) * (1 - Math.min(0.7, p.buffSum('def', this.now))) * (1 - this.petGuard()) * (1 - this.summonGuard()) * (ult ? 1 : 0.9 + Math.random() * 0.2)));
    // 補師 shield soaks first (boss 大招 too — that's what makes it worth casting before the red zone lands)
    if (p.shieldHp > 0 && this.now < p.shieldUntil) {
      const soak = Math.min(p.shieldHp, dmg);
      p.shieldHp -= soak; dmg -= soak;
      if (p.shieldHp <= 0) { p.shieldHp = 0; this.setBuffIcon('shield', '', 0); this.vfx.burst(p.pos.clone().setY(p.pos.y + 1), '#bfe8ff', 24, 3, 0.5, 0.5); }
      if (!dmg) { this.hud.floatText(p.pos.clone().setY(p.pos.y + 2.2), this.camera, `🔰${soak}`, 'miss'); return; }
    }
    // guardian angel: a lethal hit leaves you standing once
    if (dmg >= p.hp && this.now < p.saviorUntil) {
      p.saviorUntil = 0; this.setBuffIcon('savior', '', 0);
      p.hp = Math.max(1, Math.round(p.maxHp * p.saviorFrac));
      p.invulnUntil = this.now + 1.5;
      this.vfx.pillar(p.pos, '#ffffff', 10, 1.6, 1.4);
      this.hud.banner('🕯️ 聖光救贖', `致命傷害被擋下，生命回到 ${Math.round(p.saviorFrac * 100)}%`);
      return;
    }
    p.hp -= dmg;
    this.hud.floatText(p.pos.clone().setY(p.pos.y + 2.2), this.camera, `-${dmg}`, 'hurt');
    this.vfx.burst(p.pos.clone().setY(p.pos.y + 1), '#ff5577', 14, 4, 0.5, 0.4);
    document.body.classList.remove('hurt'); void document.body.offsetWidth; document.body.classList.add('hurt');
    this.shake(0.2);
    if (p.hp <= 0) {
      p.hp = 0; p.dead = true;
      p.shieldHp = 0;
      this.dismissSummons();
      p.anim.once(p.def.death, 1, true);
      this.respawnAt = this.now + 5;
      this.hud.banner('倒下了…', '5 秒後在這張地圖的入口復活（不會失去任何進度）');
    } else if (!p.anim.busy && Math.random() < 0.5) p.anim.once(p.def.hit, 1.6);
  }

  private respawn() {
    const p = this.player;
    this.nav = null;
    if (this.run && !this.run.done) { const name = this.runName; this.run = null; p.dead = false; p.hp = p.maxHp; p.mp = p.maxMp; p.anim.unlock(); p.anim.loop(p.def.idle, 0.01); this.hud.death(false); this.hud.banner(`${name} 挑戰失敗…`, '準備好再從 ⚔️ 副本 挑戰！'); this.leaveDungeon(); return; }
    p.dead = false; p.hp = p.maxHp; p.mp = p.maxMp;
    p.anim.unlock(); p.anim.loop(p.def.idle, 0.01);
    p.pos.set(this.arrival[0], heightAt(this.arrival[0], this.arrival[1]), this.arrival[1]);
    p.invulnUntil = this.now + 3;
    this.hud.death(false);
    this.vfx.pillar(p.pos, '#bfe9ff', 10, 1.4);
  }

  private onKill(m: Monster) {
    const p = this.player;
    const xp = Math.round(m.def.xp * (1 + (m.level - m.def.level) * 0.2) * (m.level < p.level - 6 ? 0.3 : 1));
    this.hud.floatText(m.pos.clone().setY(m.pos.y + m.height + 1), this.camera, `+${xp} EXP`, 'xp');
    this.vfx.burst(m.pos.clone().setY(m.pos.y + 0.6), m.def.color ?? '#e8dcff', 40, 6, 0.7, 0.8, -6, 3);
    p.kills++;
    this.gainXp(xp);
    this.questToasts(this.quests.onEvent({ type: 'kill', monster: m.def.id, map: this.map.id }));
    // a boss beaten in the tower doesn't count for the story (its quest wants you in that boss's own map)
    if (m.def.boss && !this.map.instance) this.questToasts(this.quests.onEvent({ type: 'boss', boss: m.def.id }));
    // pet eggs: guaranteed on a boss's first defeat, very rare from its family otherwise; never a pet you already have
    const egg = petForMonster(m.def.id);
    const firstBoss = m.def.boss && !this.bossKills.has(m.def.id);
    if (egg && !this.pets.owned[egg.id] && !this.pets.eggs.includes(egg.id) && !this.loot.some(l => l.petId === egg.id)
      && (m.def.boss ? firstBoss : Math.random() < EGG_CHANCE)) this.dropLoot(m.pos.clone().add(new THREE.Vector3(-1, 0, 0.5)), 'egg', undefined, egg.id);
    if (m.def.boss) {
      this.bossKills.add(m.def.id);
      this.bossAlive.delete(m.def.id);
      this.bossRespawn[m.def.id] = this.now + 180;
      this.hud.ultClear();   // its pending 小招/大招 can no longer land (ultLand checks m.alive) — drop the warning too
      this.hud.banner('BOSS 擊破！', `${m.def.name} 已被打倒`);
      p.potions += 3;
    }
    // drops
    const r = Math.random();
    if (r < m.def.dropRate && Math.random() < 0.2 && m.def.dropTier.some(t => t > 0)) {
      // Rare: another class's skill. It's kept for that class (switch at the village crystal to use it).
      const pool = SKILLS.filter(s => s.cls !== p.cls && m.def.dropTier.includes(s.tier));
      if (pool.length) this.dropLoot(m.pos, 'scroll', pool[Math.floor(Math.random() * pool.length)].id);
    } else if (r < m.def.dropRate) {
      const pool = skillsOf(p.cls).filter(s => m.def.dropTier.includes(s.tier));
      const unlearned = pool.filter(s => !p.learned[s.id]);
      const pickFrom = unlearned.length && Math.random() < 0.75 ? unlearned : pool;
      if (pickFrom.length) this.dropLoot(m.pos, 'scroll', pickFrom[Math.floor(Math.random() * pickFrom.length)].id);
    }
    if (Math.random() < (m.def.boss ? 1 : 0.14)) this.dropLoot(m.pos.clone().add(new THREE.Vector3(1, 0, 0.5)), 'potion');
    this.dropGear(m);
  }

  private gainXp(xp: number) {
    const p = this.player;
    this.petXp(xp);
    if (p.gainXp(xp)) {
      this.vfx.pillar(p.pos, '#ffe680', 14, 1.6, 1.5);
      this.vfx.burst(p.pos.clone().setY(p.pos.y + 1), '#ffe680', 120, 7, 0.8, 1.4, -2, 6);
      this.hud.banner(`LEVEL UP!  Lv.${p.level}`, `生命 ${p.maxHp} · 魔力 ${p.maxMp} · 攻擊 ${Math.round(p.atk(this.now))}`);
      this.save();
    }
  }

  private questToasts(ch: Change[]) {
    for (const c of ch) {
      const label = c.obj.type === 'collect' ? `${c.obj.icon} ${c.obj.text}` : c.obj.text;
      const n = c.obj.type === 'kill' || c.obj.type === 'collect' ? c.obj.count : c.obj.type === 'level' ? c.obj.level : c.obj.type === 'learn' ? c.obj.count : 1;
      const done = this.quests.ready(c.quest.id);
      if (done) {
        const who = this.npcName(c.quest.turnIn ?? c.quest.giver);
        this.hud.toast(`✅ 「${c.quest.title}」目標達成！回去找 <b>${who}</b> 回報`, 'quest');
      } else this.hud.toast(`📜 ${label}${n > 1 ? `（${Math.min(c.value, n)}/${n}）` : c.done ? ' ✓' : ''}`, c.done ? 'quest' : '');
    }
    if (ch.length) this.save();
  }

  private npcName(id: string) {
    for (const m of Object.values(MAPS)) { const n = m.npcs.find(x => x.id === id); if (n) return n.name; }
    return id;
  }

  // ───────────────────────── NPCs & dialogue ─────────────────────────
  /**
   * Dialogue opens by walking up to an NPC (no extra gesture to "talk"); choices use 比 1 / 比 2, which are
   * free to reuse because skills are suppressed while a dialogue is open. Walking away closes it.
   * Time: O(npcs)
   */
  private updateNpcs(dt: number, it: ReturnType<Controls['update']>) {
    const p = this.player;
    let near: NPC | null = null, nd = 3.6;
    for (const n of this.npcs) {
      n.update(dt, p.pos);
      const d = Math.hypot(n.pos.x - p.pos.x, n.pos.z - p.pos.z);
      if (d > 5.5) this.dismissed.delete(n.def.id);
      if (d < nd && !this.dismissed.has(n.def.id)) { nd = d; near = n; }
    }
    // The village crystal is the class-switch spot (safe zone only, so you can't swap mid-fight).
    const dC = Math.hypot(p.pos.x, p.pos.z);
    if (dC > 8) this.dismissed.delete('crystal');
    const crystal = !near && this.map.village && dC < 6.6 && !this.dismissed.has('crystal');
    const key = near ? near.def.id : crystal ? 'crystal' : null;
    if (key !== this.talkKey) { this.talkKey = key; this.talkingTo = near; this.dlgPage = 0; if (crystal) this.renderCrystal(); else this.renderDialog(); }
    if (this.talkKey && !this.hud.skillBookOpen) {
      // consume the gesture/key so it doesn't also cast a skill this frame
      if (it.skill[0]) { it.skill[0] = false; this.dialogPick(0); }
      else if (it.skill[1]) { it.skill[1] = false; this.dialogPick(1); }
    }
  }

  private dlgActions: (() => void)[] = [];
  private dlgPage = 0;

  /** Decide what this NPC says now: turn-in > talk objective > offer > progress > idle. */
  private renderDialog() {
    const n = this.talkingTo;
    this.dlgPage = 0;
    if (!n) { this.closeDialog(); return; }
    const q = this.quests;
    const ready = q.turnIns(n.def.id)[0];
    const talk = q.talkFor(n.def.id);
    const offer = q.offers(n.def.id)[0];
    const active = q.activeList().find(x => (x.turnIn ?? x.giver) === n.def.id || x.giver === n.def.id);
    const tag = (d: QuestDef) => ({ text: d.kind === 'main' ? '主線' : '支線', side: d.kind === 'side' });
    const show = (html: string, opts: [string, () => void][], d?: QuestDef) => {
      this.dlgActions = opts.map(o => o[1]);
      this.hud.dialog({ name: n.def.name, title: n.def.title, tag: d ? tag(d) : undefined, html, opts: opts.map(o => o[0]) });
    };
    const bye: [string, () => void] = ['再見', () => this.dismiss()];
    if (talk) {
      this.questToasts(q.onEvent({ type: 'talk', npc: n.def.id }));
      // if that talk finished a quest handed in to this same NPC, continue straight into the turn-in
      show(talk.o.line, [['好', () => { if (q.turnIns(n.def.id).length) this.renderDialog(); else this.dismiss(); }]], talk.q);
      return;
    }
    if (ready) {
      const lines = ready.complete;
      const page = () => {
        const last = this.dlgPage >= lines.length - 1;
        show(lines[this.dlgPage], [[last ? '領取獎勵' : '繼續', () => { if (last) this.turnIn(ready); else { this.dlgPage++; page(); } }]], ready);
      };
      page();
      return;
    }
    if (n.def.id === 'petkeeper' && !offer) { this.renderPetHouse(); return; }
    if (n.def.id === 'tower' && !offer) { this.renderTower(); return; }
    if (offer) {
      if (!q.levelOk(offer)) { show(`（${offer.title}）<div class="obj">需要 Lv.${offer.minLevel} 才能接這個任務。</div>`, [bye], offer); return; }
      const lines = offer.offer;
      const page = () => {
        const last = this.dlgPage >= lines.length - 1;
        const objs = last ? `<div class="obj">🎯 ${offer.objectives.map(o => o.text).join('、')}　🎁 ${this.rewardText(offer)}</div>` : '';
        if (last) show(lines[this.dlgPage] + objs, [['接受任務', () => this.accept(offer)], ['下次再說', () => this.dismiss()]], offer);
        else show(lines[this.dlgPage], [['繼續', () => { this.dlgPage++; page(); }], ['下次再說', () => this.dismiss()]], offer);
      };
      page();
      return;
    }
    if (active) {
      const lines = q.progressText(active.id).map(l => `<div class="obj">${l.done ? '✅' : '・'} ${l.text}</div>`).join('');
      show(active.progress + lines, [bye], active);
      return;
    }
    if (n.def.id === 'elder' && q.isDone('adv_trial')) {
      if (this.player.level >= ADVANCE_LEVEL) {
        // open on the hero's own branch so a stray 比 1 near the elder can't change it by accident
        this.advPick = Math.max(0, advancesOf(this.player.cls).findIndex(a => a.id === this.player.advance));
        this.renderAdvance(); return;
      }
      show(`${this.player.def.name}還要再修行一下呢。<div class="obj">到 Lv.${ADVANCE_LEVEL} 再來找我，就能轉職。（目前 Lv.${this.player.level}）</div>`, [bye]);
      return;
    }
    show(n.def.idle, [bye]);
  }

  private advPick = 0;
  /** Elder's class-advancement dialog: 比 1 takes / changes to the shown branch, 比 2 shows the other branch. */
  private renderAdvance() {
    const p = this.player, list = advancesOf(p.cls), b = list[this.advPick % list.length];
    const sk = skillsOf(p.cls).filter(s => s.branch === b.id).map(s => `<div class="obj">${s.icon} <b>${s.name}</b>${s.ult ? '（大招）' : ''}・${s.desc}</div>`).join('');
    const mine = p.advance === b.id;
    this.dlgActions = [
      mine ? () => this.dismiss() : () => this.doAdvance(b),
      () => { this.advPick++; this.renderAdvance(); },
    ];
    const head = p.advance
      ? `你現在是<b style="color:${p.classColor}">${p.className}</b>。${mine ? '' : '想換一條路也可以，技能會跟著換。'}`
      : `${p.def.name} Lv.${p.level}，你已經有資格轉職了。選一條路吧——之後也能回來找我換。`;
    this.hud.dialog({
      name: '莉莉婆婆', title: '轉職',
      html: `${head}<div class="obj"><b style="color:${b.color}">${b.icon} ${b.name}</b>：${b.desc}</div>${sk}`,
      opts: [mine ? '再見' : `${p.advance ? '改為' : '轉職為'}${b.name}`, '看另一條路線'],
    });
  }

  private doAdvance(b: AdvanceDef) {
    const p = this.player, first = !p.advance;
    p.advanceTo(b.id);
    this.refreshSkillBar();
    this.vfx.pillar(p.pos, b.color, 16, 2, 1.6);
    this.vfx.burst(p.pos.clone().setY(p.pos.y + 1), b.color, 120, 7, 0.9, 1.4, -2, 6);
    p.anim.once('Cheer', 1);
    this.hud.banner(`${b.icon} ${first ? '轉職成功' : '改變路線'}：${b.name}`, `${b.desc}・新技能已裝備（按 K 查看）`);
    this.save();
    this.renderAdvance();
  }

  private rewardText(d: QuestDef) {
    const r = d.reward, out = [`${r.xp} EXP`];
    if (r.potions) out.push(`藥水 ×${r.potions}`);
    if (r.scrollTier) out.push('技能卷軸');
    if (r.pet) out.push(`寵物「${petById(r.pet)?.name}」`);
    return out.join('・');
  }

  dialogPick(i: number) { const f = this.dlgActions[i]; if (f) { this.onAction?.('dialog'); f(); } }
  private dismiss() { if (this.talkKey) this.dismissed.add(this.talkKey); this.talkingTo = null; this.closeDialog(); }

  /** 比 1 = switch to the shown class, 比 2 = show the next one; walking away closes it. */
  private renderCrystal() {
    const p = this.player;
    const others = (Object.keys(CLASSES) as ClassId[]).filter(c => c !== p.cls);
    const cls = others[this.crystalPick % others.length];
    const r = this.recordOf(cls), played = !!this.classRecords[cls];
    const nSk = Object.keys(r.learned).length;
    const info = played ? `Lv.${r.level}${r.advance ? `・${advancesOf(cls).find(a => a.id === r.advance)?.name}` : ''}・技能 ${nSk} 種` : `尚未冒險過（從 Lv.1 開始）${nSk > 2 ? `・已存入技能 ${nSk} 種` : ''}`;
    this.dlgActions = [
      () => { if (this.tutorial && !this.tutorial.done) { this.hud.toast('先完成或跳過訓練場教學再切換職業'); return; } this.dismiss(); this.switchClass(cls); },
      () => { this.crystalPick++; this.renderCrystal(); },
    ];
    this.hud.dialog({
      name: '櫻花水晶', title: '切換職業',
      html: `水晶發出溫暖的光……每個職業的等級和技能都會分開保留。<div class="obj">目前：${p.className} Lv.${p.level}</div><div class="obj">切換成：<b style="color:${CLASSES[cls].color}">${CLASSES[cls].name}</b>　${info}</div><div class="obj">任務進度、藥水所有職業共用。走開就會離開。</div>`,
      opts: [`切換成${CLASSES[cls].name}`, '看下一個職業'],
    });
  }
  private closeDialog() { this.dlgActions = []; this.hud.dialog(null); }

  // ───────────────────────── 試煉之塔 (dungeon) ─────────────────────────
  private renderTower() {
    const p = this.player, left = runsLeft(this.dungeon);
    const name = '諾娃', title = '試煉之塔';
    if (p.level < DUNGEON_MIN_LEVEL) {
      this.dlgActions = [() => this.dismiss()];
      this.hud.dialog({ name, title, html: `試煉之塔會配合你的等級出現怪物和 Boss。<div class="obj">需要 Lv.${DUNGEON_MIN_LEVEL} 才能挑戰（目前 Lv.${p.level}）。</div>`, opts: ['再見'] });
      return;
    }
    const plan = planDungeon(p.level);
    const best = this.dungeon.best != null ? `・最佳紀錄 ${clock(this.dungeon.best)}` : '';
    this.dlgActions = [() => { this.dismiss(); this.startDungeon(); }, () => this.dismiss()];
    this.hud.dialog({
      name, title,
      html: `塔會配合你的等級：4 波怪物，最後是 Boss（小招、大招都會用）。限時 ${clock(DUNGEON_TIME)}，倒下就失敗。`
        + `<div class="obj">這次的試煉：<b>${plan.source.name}</b> 的怪物＋<b>${monsterById(plan.boss.id).name}</b></div>`
        + `<div class="obj">🎁 寶箱：裝備 ×${plan.reward.gear}（${RARITIES[plan.reward.minRarity].name}以上）、💎${plan.reward.stones}、藥水 ×${plan.reward.potions}、EXP ${plan.reward.xp}</div>`
        + `<div class="obj">今天還能開 <b>${left} / ${DUNGEON_RUNS_PER_DAY}</b> 個寶箱${left ? '' : '（之後挑戰只拿打怪經驗）'}${best}</div>`,
      opts: ['進入試煉之塔', '下次再說'],
    });
  }

  /** Name of the running dungeon (banner / toast text). */
  get runName() { return this.run?.plan.rift?.name ?? '試煉之塔'; }

  /**
   * Enter a dungeon: the level-matched tower (no `rift`) or a fixed-level 秘境.
   * @param quick teleported from the ⚔️ 副本 panel (leaving returns here) Time: O(plan) + map load
   */
  async startDungeon(quick = false, rift?: RiftDef) {
    const plan = rift ? planRift(rift) : planDungeon(this.player.level), p = this.player.pos;
    const map: MapId = rift ? rift.id : 'tower', time = rift ? RIFT_TIME : DUNGEON_TIME;
    // Quick-teleport returns you where you stood; entering from 諾娃 returns to the village start (not into her dialog).
    if (!this.map.instance) this.towerReturn = quick ? { map: this.map.id, at: [p.x, p.z] } : null;
    this.nav = null;
    this.save();
    await this.enterMap(map, MAPS[map].start);
    this.run = { map, plan, wave: -1, endsAt: this.now + time + 3, startedAt: this.now + 3, mobs: [], nextAt: this.now + 3, done: false, clockT: 0 };
    this.player.hp = this.player.maxHp; this.player.mp = this.player.maxMp;
    if (rift) this.hud.banner(`${rift.icon} ${rift.name}`, `${plan.waves.length} 波 → 強化版 ${monsterById(plan.boss.id).name} Lv.${rift.level}・限時 ${clock(time)}・最後 1 分鐘 Boss 會狂暴`);
    else this.hud.banner('⚔️ 試煉開始！', `${plan.source.name}的怪物 ×4 波 → ${monsterById(plan.boss.id).name}・限時 ${clock(time)}`);
  }

  /** Waves → boss → chest. Runs every frame inside a dungeon. Time: O(wave size) */
  private dungeonTick() {
    const r = this.run;
    if (!r || this.map.id !== r.map) return;
    const p = this.player, rift = r.plan.rift;
    if (this.now > r.clockT) {
      r.clockT = this.now + 0.5;
      const total = r.plan.waves.length + 1, shown = Math.max(1, Math.min(total, r.wave + 1));
      this.hud.setMapName(this.runName, r.done ? '通關！' : `第 ${shown}/${total} 波${shown === total ? '（Boss）' : ''}・剩 ${clock(r.endsAt - this.now)}`);
    }
    if (r.done || p.dead) return;
    if (this.now > r.endsAt) {
      this.run = null;
      this.hud.banner('⏰ 時間到…', `${rift?.name ?? '試煉'}失敗，送你回去`);
      this.leaveDungeon();
      return;
    }
    // 秘境 berserk: the last minute turns the boss's hits up
    if (rift && r.endsAt - this.now < RIFT_ENRAGE_AT) for (const m of r.mobs) if (m.def.boss && m.alive && !m.enraged) {
      m.enraged = true; m.atk = Math.round(m.atk * RIFT_ENRAGE_ATK);
      this.vfx.pillar(m.pos, '#ff3a3a', 12, 1.6, 1.2);
      this.hud.banner(`😡 ${m.def.name} 狂暴了！`, `剩不到 1 分鐘：攻擊 ×${RIFT_ENRAGE_ATK}，快打倒它！`);
    }
    r.mobs = r.mobs.filter(m => m.alive && !m.removed);
    if (r.mobs.length || this.now < r.nextAt) return;
    if (r.wave >= r.plan.waves.length) { this.finishDungeon(); return; }   // the boss is down
    r.wave++;
    const spawn = (id: string, bonus: number, a: number, d: number, hard?: RiftDef) => this.spawnMonster(id, new THREE.Vector3(p.pos.x + Math.cos(a) * d, 0, p.pos.z + Math.sin(a) * d), bonus, hard).then(m => { r.mobs.push(m); return m; });
    if (r.wave < r.plan.waves.length) {
      const wave = r.plan.waves[r.wave];
      wave.forEach((e, i) => spawn(e.id, e.bonus, (i / wave.length) * Math.PI * 2 + Math.random() * 0.5, 7 + Math.random() * 3));
      this.hud.banner(`第 ${r.wave + 1} 波`, `${wave.length} 隻怪物`);
    } else {
      const b = r.plan.boss;
      spawn(b.id, b.bonus, Math.atan2(-p.pos.z, -p.pos.x), Math.min(14, Math.hypot(p.pos.x, p.pos.z) + 2), rift);
      this.hud.banner(`👑 ${rift ? '強化版 ' : ''}${monsterById(b.id).name}`, rift ? `血量 ×${rift.hpMul}、攻擊 ×${rift.atkMul}、大小招更頻繁：看警告欄怎麼躲！` : '小招 60%、大招 90%：看警告欄怎麼躲！');
    }
    // r.mobs is filled asynchronously; hold the wave check until the models have loaded
    r.nextAt = this.now + 2.5;
  }

  /** Daily chest / best-time record of the running dungeon (the tower's, or this 秘境's own). */
  private runState(rift?: RiftDef): DungeonState {
    if (!rift) return this.dungeon;
    return (this.rifts[rift.id] ??= emptyDungeon());
  }

  private finishDungeon() {
    const r = this.run!, p = this.player, rw = r.plan.reward, rift = r.plan.rift;
    r.done = true;
    const st = this.runState(rift), perDay = rift ? RIFT_CHESTS_PER_DAY : DUNGEON_RUNS_PER_DAY;
    const secs = Math.round(this.now - r.startedAt);
    const record = st.best == null || secs < st.best;
    if (record) st.best = secs;
    const day = today();
    if (st.day !== day) { st.day = day; st.runs = 0; }
    const title = `🏆 ${rift ? `${rift.name} 通關` : '試煉通關'}！${clock(secs)}${record ? '（新紀錄）' : ''}`;
    if (st.runs < perDay) {
      st.runs++;
      const others = (Object.keys(CLASSES) as ClassId[]).filter(c => c !== p.cls);
      const got: number[] = [];
      for (let i = 0; i < rw.gear; i++) {
        const a = (i / rw.gear) * Math.PI * 2;
        const it = rollItem(rw.ilvl, p.cls, rw.minRarity, Math.random, undefined, others, 'dungeon');
        got.push(it.rarity);
        this.dropLoot(p.pos.clone().add(new THREE.Vector3(Math.cos(a) * 2.2, 0, Math.sin(a) * 2.2)), 'gear', undefined, undefined, it);
      }
      this.stones += rw.stones; p.potions += rw.potions;
      this.gainXp(rw.xp);
      const best = Math.max(...got);
      this.hud.banner(title, `寶箱：裝備 ×${rw.gear}（最好：<span style="color:${RARITIES[best].color}">${RARITIES[best].name}</span>）、💎${rw.stones}、藥水 ×${rw.potions}、EXP ${rw.xp}・今天還剩 ${perDay - st.runs} 次`);
    } else this.hud.banner(title, '今天這裡的寶箱已經開完了，明天再來！');
    this.vfx.pillar(p.pos, '#ffe27a', 16, 2);
    this.save();
    this.onGearChange?.();
  }

  /** Leave the instance: back to where the quick-teleport started, else the village start. Time: map load */
  async leaveDungeon() {
    const r = this.towerReturn ?? { map: 'village' as MapId, at: MAPS.village.start };
    this.towerReturn = null;
    // level protection still holds: the class can't change inside a dungeon, so the origin map stays open to it
    await this.enterMap(MAPS[r.map].minLevel <= this.player.level ? r.map : 'village', r.at);
    this.save();
  }

  /** "英雄 55%・傳說 37%・神話 8%" for a card. */
  private oddsText(ilvl: number, minRarity: number) {
    return rarityOdds(ilvl, 'dungeon', minRarity).map((o, i) => (o > 0 ? `<span style="color:${RARITIES[i].color}">${RARITIES[i].name}</span> ${Math.round(o * 100)}%` : '')).filter(Boolean).join('・');
  }

  /**
   * One card per dungeon for the ⚔️ 副本 panel: the level-matched tower first, then every 秘境 by level.
   * @return cards with the live gate state (level, chests left, best time, line-up, reward odds)
   */
  dungeonCards() {
    const p = this.player, plan = planDungeon(Math.max(p.level, DUNGEON_MIN_LEVEL));
    const tower = {
      id: 'tower', icon: '🗼', name: '試煉之塔', tag: '配合等級', desc: `配合你的等級：4 波怪物 → Boss（小招、大招都會用），限時 ${clock(DUNGEON_TIME)}`,
      minLevel: DUNGEON_MIN_LEVEL, level: p.level, inside: this.map.id === 'tower',
      chests: runsLeft(this.dungeon), chestsMax: DUNGEON_RUNS_PER_DAY,
      best: this.dungeon.best != null ? clock(this.dungeon.best) : null,
      lineup: `${plan.source.name} 的怪物＋${monsterById(plan.boss.id).name}`,
      reward: `裝備 ×${plan.reward.gear}（${this.oddsText(plan.reward.ilvl, plan.reward.minRarity)}）・💎${plan.reward.stones}・藥水 ×${plan.reward.potions}・EXP ${plan.reward.xp}`,
    };
    const rifts = RIFTS.map(r => {
      const st = this.rifts[r.id], rp = planRift(r, () => 0.5);
      return {
        id: r.id, icon: r.icon, name: r.name, tag: `秘境 Lv.${r.level}・限時 ${clock(RIFT_TIME)}`,
        desc: `${r.desc} 強化版 ${monsterById(r.boss).name}：血量 ×${r.hpMul}、攻擊 ×${r.atkMul}、大小招更頻繁，最後 1 分鐘狂暴。`,
        minLevel: riftMinLevel(r), level: p.level, inside: this.map.id === r.id,
        chests: riftChestsLeft(st), chestsMax: RIFT_CHESTS_PER_DAY,
        best: st?.best != null ? clock(st.best) : null,
        lineup: `${rp.source.name} 的怪物 ×${rp.waves.length} 波＋${monsterById(r.boss).name}`,
        reward: `Boss 必掉 3 件＋寶箱 ${rp.reward.gear} 件，物品等級 ${r.level}（${this.oddsText(r.level, rp.reward.minRarity)}）・💎${rp.reward.stones}・EXP ${rp.reward.xp}`,
      };
    });
    return [tower, ...rifts];
  }

  /**
   * ⚔️ 副本 panel → teleport straight into a dungeon from anywhere. Same gates as 諾娃: level, tutorial done.
   * @param id 'tower' or a 秘境 id @return null on success, otherwise the reason shown in the panel
   */
  async quickDungeon(id: string): Promise<string | null> {
    const rift = riftById(id);
    if (id !== 'tower' && !rift) return '沒有這個副本';
    if (this.mode !== 'play' || this.traveling) return '現在不能傳送';
    if (this.tutorial && !this.tutorial.done) return '先完成或跳過訓練場教學，再挑戰副本吧！';
    if (this.player.dead) return '倒下時不能傳送';
    const need = rift ? riftMinLevel(rift) : DUNGEON_MIN_LEVEL;
    if (this.player.level < need) return `需要 Lv.${need}（目前 Lv.${this.player.level}）`;
    if (this.map.instance) return `你已經在${MAPS[this.map.id].name}裡了，先離開再進去別的副本`;
    await this.startDungeon(true, rift);
    return null;
  }

  // ───────────────────────── 大地圖 auto-walk ─────────────────────────
  /** Walkability grid of the current map (built on first use, cached per map). Time: O(cells) ≈ 30–60 ms once */
  navGrid(): NavGrid {
    if (this.navCache?.def !== this.map) {
      const R = this.map.playRadius - 0.4;
      const ok = (x: number, z: number) => x * x + z * z < R * R && heightAt(x, z) > WATER_LEVEL - 0.35 && normalAt(x, z).y > 0.55;
      this.navCache = { def: this.map, g: buildGrid(this.map.playRadius, cellFor(this.map.playRadius), ok, this.world.obstacles) };
    }
    return this.navCache.g;
  }

  /**
   * Start walking to a point, in this map or another one (portal by portal, using the quest arrow's routing).
   * @param map target map @param x @param z target point @param label shown on arrival
   * @return false (with a toast) when it can't be done: instance maps, level gates, unreachable spot
   */
  navigateTo(map: MapId, x: number, z: number, label = ''): boolean {
    if (this.mode !== 'play' || this.player.dead) return false;
    if (this.tutorial && !this.tutorial.done && map !== this.map.id) { this.hud.toast('先完成或跳過訓練場教學，再出發冒險吧！'); return false; }
    const dest = MAPS[map];
    if (dest.instance && map !== this.map.id) { this.hud.toast('副本請從 ⚔️ 副本 傳送進入'); return false; }
    if (this.map.instance && map !== this.map.id) { this.hud.toast('在副本裡不能前往其他地圖，先離開副本吧'); return false; }
    if (this.player.level < dest.minLevel) { this.hud.toast(`🔒 ${dest.name} 需要 Lv.${dest.minLevel}`); return false; }
    this.nav = { map, x, z, label, path: [], i: 0, bestD: Infinity, stuckT: 0, replans: 0 };
    if (!this.planNav()) { this.nav = null; this.hud.toast('那裡走不過去喔，換個地方點點看'); return false; }
    this.hud.toast(`🧭 自動導路：${label || (map === this.map.id ? '標記點' : dest.name)}${map !== this.map.id ? `（經由 ${routeTo(this.map.id, map)?.label ?? ''}）` : ''}・移動就會取消`);
    return true;
  }

  /** Walk to the tracked quest's target (or the portal toward it). @return false when there is nothing to walk to */
  navigateToQuest(): boolean {
    const id = this.quests.state.tracked && this.quests.isActive(this.quests.state.tracked) ? this.quests.state.tracked : this.quests.activeList()[0]?.id;
    if (!id) { this.hud.toast('目前沒有追蹤中的任務'); return false; }
    const d = questById(id), t = this.questTarget(d);
    if (!t) { this.hud.toast('任務目標就在這張地圖附近，到處找找看吧'); return false; }
    return this.navigateTo(t.dest.map, t.dest.x, t.dest.z, `任務：${d.title}`);
  }

  cancelNav(msg = '') { if (this.nav && msg) this.hud.toast(msg); this.nav = null; }

  /** (Re)plan the path for this map: straight to the target, or to the next portal toward its map. */
  private planNav(): boolean {
    const n = this.nav!;
    let tx = n.x, tz = n.z;
    if (n.map !== this.map.id) { const pt = routeTo(this.map.id, n.map); if (!pt) return false; tx = pt.x; tz = pt.z; }
    const path = findPath(this.navGrid(), this.player.pos, { x: tx, z: tz });
    if (!path) return false;
    n.path = path; n.i = 0; n.bestD = Infinity; n.stuckT = 0;
    return true;
  }

  /** Steering for this frame. @return unit world-space direction, or null to stand still. Time: O(1) */
  private navStep(dt: number): THREE.Vector3 | null {
    const n = this.nav!, p = this.player.pos;
    let wp = n.path[n.i];
    while (wp && Math.hypot(wp.x - p.x, wp.z - p.z) < (n.i === n.path.length - 1 ? 0.9 : 1.4)) { n.i++; n.bestD = Infinity; n.stuckT = 0; wp = n.path[n.i]; }
    if (!wp) {
      // in the target map: arrived. Otherwise we stand on the portal and travel() takes over next frame.
      if (n.map === this.map.id) { this.hud.toast(`📍 抵達${n.label ? `：${n.label}` : '目的地'}`); this.nav = null; }
      return null;
    }
    const d = Math.hypot(wp.x - p.x, wp.z - p.z);
    if (d < n.bestD - 0.25) { n.bestD = d; n.stuckT = 0; } else n.stuckT += dt;
    // Edge case: a monster or the pet body-blocks the hero → re-plan a few times, then give up rather than jog in place.
    if (n.stuckT > 2.5) {
      if (n.replans++ < 3 && this.planNav()) return null;
      this.cancelNav('路被擋住了，自動導路停止');
      return null;
    }
    return new THREE.Vector3(wp.x - p.x, 0, wp.z - p.z).normalize();
  }

  // ───────────────────────── pets ─────────────────────────
  /** Swap the following pet (null = none). Stores the old pet's level/XP first. Time: O(model build) */
  async summonPet(id: string | null) {
    if (this.pet) { this.pets.owned[this.pet.def.id] = this.pet.toRecord(); this.pet.dispose(this.world.scene); this.pet = null; }
    this.petShield = false;
    this.pets.active = id;
    const def = id ? petById(id) : undefined;
    const rec = id ? this.pets.owned[id] : undefined;
    if (!def || !rec) { this.pets.active = null; this.hud.setPet(null); return; }
    const pet = new Pet(def, rec).build();
    pet.snapTo(this.player.pos, this.player.yaw);
    this.world.scene.add(pet.root);
    this.pet = pet;
    this.vfx.burst(pet.pos.clone().setY(pet.pos.y + 0.6), def.color2, 30, 3, 0.5, 0.6);
  }

  /** Pet fights what the hero is fighting: the locked target, else the closest monster that is attacking us. */
  private updatePet(dt: number) {
    const pet = this.pet, p = this.player;
    if (!pet) return;
    let target: Monster | null = null;
    if (this.lock?.alive && this.lock.pos.distanceTo(p.pos) < 16) target = this.lock;
    else {
      let best = 12;
      for (const m of this.monsters) {
        if (!m.alive || m.def.id === 'dummy' || (m.state !== 'chase' && m.state !== 'windup')) continue;
        const d = m.pos.distanceTo(p.pos);
        if (d < best) { best = d; target = m; }
      }
    }
    pet.update(dt, p.pos, p.yaw, p.hp / p.maxHp, p.atk(this.now), p.dead ? null : target, this);
    this.hud.setPet({ name: pet.def.name, level: pet.level, hp: pet.hp, xp: pet.xp / pet.xpNext, resting: pet.resting, skill: pet.def.skillName, color: pet.def.color });
  }

  private petXp(xp: number) {
    const pet = this.pet;
    if (!pet) return;
    const r = pet.gainXp(xp * PET_XP_SHARE);
    if (r.evolved) {
      this.vfx.pillar(pet.pos, pet.def.color2, 10, 1.4);
      this.hud.banner(`✨ ${pet.def.name} 進化了！`, `Lv.${pet.level}・${pet.stage === 2 ? '頭上出現了光環' : '長大了一點，戴上了蝴蝶結'}`);
    } else if (r.ups) this.hud.toast(`🐾 ${pet.def.name} 升到 Lv.${pet.level}`, 'up');
    if (r.ups) this.pets.owned[pet.def.id] = pet.toRecord();
  }

  private petActive(skill: string) { return this.pet && !this.pet.resting && this.pet.def.skill === skill ? this.pet : null; }
  private petGuard() { const g = this.petActive('guard'); return g ? (g.def.boss ? 0.15 : 0.1) : 0; }
  private petSpeedMul() { const w = this.petActive('wind'); return w ? (w.def.boss ? 1.12 : 1.08) : 1; }

  petHit(m: Monster, dmg: number) {
    if (!m.alive) return;
    const n = Math.max(1, Math.round(dmg * (0.9 + Math.random() * 0.2) * (1 - m.armorNow(this.now))));
    const killed = m.damage(n, this.now);
    this.hud.floatText(m.pos.clone().setY(m.pos.y + m.height + 0.1), this.camera, `🐾${n}`, '');
    this.vfx.burst(m.pos.clone().setY(m.pos.y + m.height * 0.5), this.pet?.def.color2 ?? '#ffffff', 6, 3, 0.35, 0.3);
    if (killed) this.onKill(m);
  }
  healHero(frac: number) { this.heal(this.player.maxHp * frac); this.vfx.burst(this.player.pos.clone().setY(this.player.pos.y + 1), '#a0ffb8', 20, 2, 0.5, 0.6, 2, 1); }
  shieldHero() {
    if (this.petShield) return;
    this.petShield = true;
    this.player.buffs.push({ id: 'pet_bubble', icon: '🫧', until: this.now + 3600 });
  }
  slow(m: Monster, seconds: number) { m.slowUntil = Math.max(m.slowUntil, this.now + seconds); }
  dot(m: Monster, dmg: number, ticks: number, radius?: number) {
    const at = m.pos.clone(), col = this.pet?.def.color2 ?? '#a8ff5a';
    if (radius) this.vfx.ring(at, col, radius, 0.5);
    for (let i = 1; i <= ticks; i++) this.later.push({ at: this.now + i * 0.8, fn: () => {
      const hit = radius ? this.monsters.filter(x => x.alive && x.pos.distanceTo(at) < radius + x.radius) : m.alive ? [m] : [];
      for (const x of hit) this.petHit(x, dmg);
      if (radius) this.vfx.burst(at.clone().setY(at.y + 0.4), col, 14, radius, 0.5, 0.5, 1, 1);
    } });
  }
  knock(m: Monster, from: THREE.Vector3, force: number) {
    const d = new THREE.Vector3(m.pos.x - from.x, 0, m.pos.z - from.z);
    if (d.lengthSq() > 1e-4) m.knock(d.normalize(), force);
  }

  /** Village pet house: hatch eggs, choose which pet follows you. Uses the same 比 1 / 比 2 choices as NPCs. */
  private renderPetHouse() {
    const box = this.pets, name = '小桃', title = '寵物屋';
    if (box.eggs.length) {
      const d = petById(box.eggs[0])!;
      this.dlgActions = [() => this.hatch(d), () => this.dismiss()];
      this.hud.dialog({ name, title, html: `哇，是「<b>${d.name}</b>」的蛋${d.boss ? '（Boss 寵物）' : ''}！已經在動了，要孵化嗎？<div class="obj">技能：${d.skillName}・${d.desc}</div>${box.eggs.length > 1 ? `<div class="obj">還有 ${box.eggs.length - 1} 顆蛋在等。</div>` : ''}`, opts: ['孵化！', '等等再說'] });
      return;
    }
    const ids = Object.keys(box.owned);
    if (!ids.length) {
      this.dlgActions = [() => this.dismiss()];
      this.hud.dialog({ name, title, html: `這裡是寵物屋！可是你還沒有寵物呢。<div class="obj">・幫小葵找回貓咪「麻糬」，牠就會想跟著你。</div><div class="obj">・打倒怪物有很低的機率掉出寵物蛋；每隻 Boss 第一次被打倒時一定會掉蛋。</div><div class="obj">・寵物會自動戰鬥，全職業共用。</div>`, opts: ['再見'] });
      return;
    }
    const id = ids[this.petPick % ids.length], d = petById(id)!, r = this.pet?.def.id === id ? this.pet.toRecord() : box.owned[id];
    const stage = r.level >= PET_EVOLVE[1] ? '完全進化' : r.level >= PET_EVOLVE[0] ? `第一次進化（Lv.${PET_EVOLVE[1]} 再進化）` : `Lv.${PET_EVOLVE[0]} 會進化`;
    const following = box.active === id;
    this.dlgActions = [
      () => { this.summonPet(following ? null : id).then(() => { this.save(); this.renderPetHouse(); }); },
      () => { this.petPick++; this.renderPetHouse(); },
    ];
    this.hud.dialog({
      name, title,
      html: `你的寵物（${ids.length} / ${PETS.length}）・全職業共用<div class="obj"><b style="color:${d.color === '#ffffff' ? '#a0a0c0' : d.color}">${d.name}</b>${d.boss ? ' 👑' : ''}　Lv.${r.level}・${stage}${following ? '・<b>跟著你中</b>' : ''}</div><div class="obj">技能：${d.skillName}・${d.desc}</div>`,
      opts: [following ? `讓${d.name}休息` : `帶${d.name}出門`, ids.length > 1 ? '看下一隻' : '再見'],
    });
  }

  private hatch(d: PetDef) {
    this.pets.eggs = this.pets.eggs.filter(e => e !== d.id);
    this.pets.owned[d.id] = { level: 1, xp: 0 };
    this.hud.banner(`🎉 孵出了 ${d.name}！`, `技能「${d.skillName}」・${this.pets.active ? '想帶牠出門就在這裡切換' : '牠會跟著你一起冒險'}`);
    this.vfx.pillar(this.player.pos, d.color2, 10, 1.3);
    this.petPick = Object.keys(this.pets.owned).indexOf(d.id);
    const go = this.pets.active ? Promise.resolve() : this.summonPet(d.id);
    go.then(() => { this.save(); this.renderPetHouse(); });
  }

  private accept(d: QuestDef) {
    this.quests.accept(d.id);
    this.hud.toast(`📜 接受任務：<b>${d.title}</b>`, 'quest');
    this.questToasts(this.quests.refresh());
    this.save();
    this.renderDialog();
  }

  private turnIn(d: QuestDef) {
    const p = this.player, r = this.quests.turnIn(d.id);
    this.hud.banner(`任務完成：${d.title}`, `獲得 ${this.rewardText(d)}`);
    this.vfx.pillar(p.pos, '#ffe680', 10, 1.2);
    if (r.potions) p.potions += r.potions;
    if (d.reward.pet && !this.pets.owned[d.reward.pet]) {
      const pd = petById(d.reward.pet)!;
      this.pets.owned[pd.id] = { level: 1, xp: 0 };
      if (!this.pets.active) { this.pets.active = pd.id; this.summonPet(pd.id); }
      setTimeout(() => this.hud.banner(`🐾 ${pd.name} 想跟著你冒險！`, `新寵物・技能「${pd.skillName}」・在村裡的寵物屋可以換寵物`), 2500);
    }
    if (r.scrollTier) {
      const pool = skillsOf(p.cls).filter(s => s.tier === r.scrollTier);
      const unl = pool.filter(s => !p.learned[s.id]);
      const pick = (unl.length ? unl : pool)[Math.floor(Math.random() * (unl.length || pool.length))];
      if (pick) this.dropLoot(p.pos.clone().add(new THREE.Vector3(0.8, 0, 0.8)), 'scroll', pick.id);
    }
    this.gainXp(r.xp);
    this.save();
    this.renderDialog();
  }

  openQuestLog() {
    const q = this.quests;
    this.hud.questLog(q.activeList().sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'main' ? -1 : 1)).map(d => ({
      id: d.id, title: d.title, side: d.kind === 'side', tracked: q.state.tracked === d.id, lines: q.progressText(d.id),
    })));
  }

  private checkPortals(dt: number) {
    this.portalBlockT -= dt;
    if (this.portalBlockT > 0 || this.traveling) return;
    const p = this.player.pos;
    for (const pt of this.map.portals) if (Math.hypot(p.x - pt.x, p.z - pt.z) < 2.6) { this.travel(pt); return; }
  }

  /** Where the tracker arrow should point: this map's target, or the portal toward another map. */
  private questTarget(d: QuestDef): { x: number; z: number; label: string; dest: { map: MapId; x: number; z: number } } | null {
    const { obj } = this.quests.nextStep(d.id);
    let map: MapId | null = null, x = 0, z = 0;
    const npcAt = (id: string) => { for (const m of Object.values(MAPS)) { const n = m.npcs.find(k => k.id === id); if (n) return { map: m.id, x: n.x, z: n.z }; } return null; };
    if (!obj) { const n = npcAt(d.turnIn ?? d.giver); if (n) ({ map, x, z } = n); }
    else if (obj.type === 'talk') { const n = npcAt(obj.npc); if (n) ({ map, x, z } = n); }
    else if (obj.type === 'boss') { map = obj.map; const b = MAPS[obj.map].bosses.find(k => k.id === obj.boss); if (b) { x = b.x; z = b.z; } }
    else if (obj.type === 'reach') { map = obj.map; }
    else if ((obj.type === 'kill' || obj.type === 'collect') && obj.map) { map = obj.map; const o = MAPS[obj.map]; x = o.start[0]; z = o.start[1]; if (map === this.map.id) return null; }
    if (!map) return null;
    const dest = { map, x, z };
    if (map !== this.map.id) {
      const pt = routeTo(this.map.id, map);
      // 'reach' / kill objectives have no point in their map: arrive at its start and let the player look around
      if (obj && (obj.type === 'reach' || obj.type === 'kill' || obj.type === 'collect')) { dest.x = MAPS[map].start[0]; dest.z = MAPS[map].start[1]; }
      return pt ? { x: pt.x, z: pt.z, label: pt.label, dest } : null;
    }
    if (obj?.type === 'reach') return null;
    return { x, z, label: '', dest };
  }

  private scrollGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.9, 12);
  private potionGeo = new THREE.SphereGeometry(0.3, 16, 12);
  private gearGeo = new THREE.OctahedronGeometry(1, 0);
  dropLoot(at: THREE.Vector3, kind: 'scroll' | 'potion' | 'egg' | 'gear', skillId?: string, petId?: string, item?: Item) {
    const g = new THREE.Group();
    if (kind === 'gear') {
      // Rarity reads from far away: gem colour + a light beam from 稀有 up (taller and brighter for 英雄+).
      const col = RARITIES[item!.rarity].color;
      const gem = new THREE.Mesh(this.gearGeo, toon({ color: col, emissive: col, emissiveIntensity: 0.5 + item!.rarity * 0.15, rim: 0.9 }));
      gem.scale.set(0.32, 0.42, 0.32);
      g.add(gem);
      if (item!.rarity >= 2) {
        const h = item!.rarity >= 3 ? 12 : 6;
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, h, 10, 1, true), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(2), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
        beam.position.y = h / 2; g.add(beam);
      }
    } else if (kind === 'egg') {
      const d = petById(petId!)!;
      const shell = new THREE.Mesh(new THREE.SphereGeometry(0.34, 20, 14), toon({ color: '#fff8ee', emissive: d.color, emissiveIntensity: 0.35, rim: 0.9, rimColor: d.color2 }));
      shell.scale.set(0.85, 1.1, 0.85);
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.05, 6, 18), toon({ color: d.color, emissive: d.color, emissiveIntensity: 0.6 }));
      band.rotation.x = Math.PI / 2;
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 6, 10, 1, true), new THREE.MeshBasicMaterial({ color: '#ffb8e8', transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
      beam.position.y = 3;
      g.add(shell, band, beam);
    } else if (kind === 'scroll') {
      const s = skillById(skillId!);
      // other-class scrolls wear that class's colour so the "rare" drop reads at a glance
      const tierCol = s.cls !== this.player.cls ? CLASSES[s.cls].color : ['#ffffff', '#7fd4ff', '#c08bff', '#ffcf4a', '#ff7ad8', '#ffffff', '#ff5a5a'][s.tier];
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
    this.loot.push({ obj: g, kind, skillId, petId, item, t: 0 });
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
        else if (l.kind === 'gear') {
          if (!this.pickGear(l.item!)) {
            // bag full: leave it on the ground (it still expires after 2 minutes) and say so once in a while
            if (l.t - (l as any).warned > 6 || !(l as any).warned) { (l as any).warned = l.t; this.hud.toast('🎒 背包滿了！按 B 整理（分解不要的裝備）'); }
            continue;
          }
        }
        else if (l.kind === 'egg') {
          const d = petById(l.petId!)!;
          if (!this.pets.owned[d.id] && !this.pets.eggs.includes(d.id)) this.pets.eggs.push(d.id);
          this.hud.banner(`🥚 撿到寵物蛋：${d.name}${d.boss ? '（Boss 寵物）' : ''}`, '帶回櫻花村的寵物屋，找小桃孵化');
          this.vfx.pillar(p.pos, '#ffb8e8', 12, 1.4);
          this.save();
        } else {
          const s = skillById(l.skillId!);
          if (s.cls !== p.cls) {
            const rec = this.recordOf(s.cls);
            rec.learned[s.id] = Math.min(10, (rec.learned[s.id] ?? 0) + 1);
            this.classRecords[s.cls] = rec;
            this.hud.banner(`✨ 稀有！${CLASSES[s.cls].name}的技能：${s.icon} ${s.name}`, `已存入「${CLASSES[s.cls].name}」的技能書・到櫻花村水晶切換職業就能使用`);
            this.vfx.pillar(p.pos, CLASSES[s.cls].color, 12, 1.4);
            this.save();
            this.vfx.burst(l.obj.position, '#fff6c0', 30, 4, 0.6, 0.6);
            this.vfx.remove(l.obj); this.loot.splice(i, 1);
            continue;
          }
          const res = p.learn(s.id);
          if (res === 'new') {
            this.hud.banner(`習得新技能：${s.icon} ${s.name}`, p.equipped.includes(s.id) ? `已裝備到欄位 ${p.equipped.indexOf(s.id) + 1}` : '按 K 打開技能書裝備');
            this.vfx.pillar(p.pos, s.color, 12, 1.4);
          } else this.hud.toast(`📜 ${s.name} 技能等級提升 → Lv${p.learned[s.id]}`, 'up');
          this.refreshSkillBar();
          this.questToasts(this.quests.refresh());
          this.save();
        }
        this.vfx.burst(l.obj.position, '#fff6c0', 30, 4, 0.6, 0.6);
        this.vfx.remove(l.obj); this.loot.splice(i, 1);
      } else if (l.t > (l.kind === 'gear' && l.item!.rarity >= 3 ? 300 : 120)) { this.vfx.remove(l.obj); this.loot.splice(i, 1); }
    }
  }

  async spawnMonster(id: string, pos: THREE.Vector3, bonus: number, hard?: { hpMul?: number; atkMul?: number; ultPace?: number }) {
    const m = new Monster(monsterById(id), pos, bonus, hard);
    this.monsters.push(m);   // reserve slot synchronously so the spawner doesn't over-spawn while loading
    const mapAt = this.map;
    await m.build();
    if (this.map !== mapAt || !this.monsters.includes(m)) return m;   // map changed while the model loaded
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
    const M = this.map;
    const near = this.monsters.filter(m => !m.def.boss && Math.hypot(m.pos.x - p.x, m.pos.z - p.z) < 80).length;
    if (M.bands.length && near < M.maxMonsters) {
      for (let tries = 0; tries < 6; tries++) {
        const a = Math.random() * Math.PI * 2, r = 28 + Math.random() * 45;
        const x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r;
        if (Math.hypot(x, z) > M.playRadius - 8) continue;
        // keep portals & arrival points calm so travel never lands you in a fight
        if (M.portals.some(pt => Math.hypot(x - pt.x, z - pt.z) < 30)) continue;
        if (heightAt(x, z) < 0.6 || normalAt(x, z).y < 0.8) continue;
        const dO = Math.hypot(x - M.spawnOrigin[0], z - M.spawnOrigin[1]);
        const pool = (M.bands.find(b => dO < b.d) ?? M.bands[M.bands.length - 1]).pool;
        const id = pool[Math.floor(Math.random() * pool.length)];
        // pack spawns feel livelier than lone wanderers
        const k = monsterById(id).kind;
        const pack = k === 'slime' || k === 'mushroom' ? 1 + Math.floor(Math.random() * 3) : k === 'golem' ? 1 : 1 + Math.floor(Math.random() * 2);
        for (let k = 0; k < pack; k++) this.spawnMonster(id, new THREE.Vector3(x + (Math.random() - 0.5) * 5, 0, z + (Math.random() - 0.5) * 5), Math.random() < 0.3 ? 1 : 0);
        break;
      }
    }
    for (const b of M.bosses) {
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
    this.hud.setVitals({ cls: p.className, color: p.classColor, level: p.level, hp: p.hp, maxHp: p.maxHp, mp: p.mp, maxMp: p.maxMp, xp: p.xp, xpNext: p.xpNext, potions: p.potions, buffs: p.buffs.map(b => (b.until - now > 600 ? b.icon : `${b.icon}${Math.ceil(b.until - now)}s`)) });
    const cds: Record<string, number> = { basic: Math.max(0, (p.cooldowns.basic ?? 0) - now) / p.def.basic.cd, dodge: Math.max(0, p.dodgeReady - now) / 0.9 };
    const mpOk: Record<string, boolean> = {};
    for (const s of p.equippedSkills()) if (s) { cds[s.id] = Math.max(0, (p.cooldowns[s.id] ?? 0) - now) / p.cdOf(s); mpOk[s.id] = p.mp >= s.mp; }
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
    this.questToasts(this.quests.refresh());
    const trackedId = this.quests.state.tracked && this.quests.isActive(this.quests.state.tracked) ? this.quests.state.tracked : this.quests.activeList()[0]?.id;
    let dir: number | null = null, dist: number | null = null;
    if (trackedId) {
      const d = questById(trackedId);
      const tgt = this.questTarget(d);
      if (tgt) {
        const dx = tgt.x - p.pos.x, dz = tgt.z - p.pos.z;
        dist = Math.hypot(dx, dz);
        // arrow relative to the camera's facing so "up" = straight ahead on screen
        const ang = Math.atan2(dx, dz), camFwd = Math.atan2(-Math.sin(this.camYaw), -Math.cos(this.camYaw));
        dir = -(ang - camFwd);
      }
      const ready = this.quests.ready(d.id);
      const lines = ready ? `<div class="qo">➡ 回去找 <b>${this.npcName(d.turnIn ?? d.giver)}</b> 回報</div>`
        : this.quests.progressText(d.id).map(l => `<div class="qo${l.done ? ' ok' : ''}">・${l.text}</div>`).join('');
      const via = tgt?.label ? `<div class="qo">🌀 經由傳送門 ${tgt.label}</div>` : '';
      this.hud.quest(d.kind === 'main' ? '📜 主線' : '📜 支線', `<div class="qt">${d.title}</div>${lines}${via}`, dir, dist);
    } else {
      const any = this.map.npcs.some(n => this.quests.offers(n.id).length);
      this.hud.quest('📜 任務', any ? '頭上有 <b>！</b> 的村民有任務可以接，走過去聊聊吧' : '目前沒有任務。回櫻花村看看有沒有人需要幫忙吧', null, null);
    }
    // NPC & portal labels
    const tags: { id: string; pos: THREE.Vector3; html: string; cls: string }[] = [];
    for (const n of this.npcs) {
      if (n.pos.distanceTo(p.pos) > 45) continue;
      const id = n.def.id, q = this.quests;
      const ready = q.turnIns(id).length > 0 || !!q.talkFor(id);
      const offer = q.offers(id)[0];
      const mk = ready ? '<span class="mk ready">？</span>' : offer ? (q.levelOk(offer) ? `<span class="mk ${offer.kind}">！</span>` : '<span class="mk lock">！</span>') : '';
      tags.push({ id: `npc_${id}`, pos: n.pos.clone().setY(n.pos.y + 2.5 * (n.def.scale ?? 1) + (n.def.model === 'cat' ? -1.2 : 0)), html: `${mk}${n.def.name}<small>${n.def.title}</small>`, cls: '' });
    }
    if (this.map.village && p.pos.length() < 45) tags.push({ id: 'crystal', pos: new THREE.Vector3(0, 6.2, 0), html: '💎 櫻花水晶<small>切換職業</small>', cls: '' });
    for (const pt of this.map.portals) {
      const pos = new THREE.Vector3(pt.x, heightAt(pt.x, pt.z) + 6.4, pt.z);
      if (pos.distanceTo(p.pos) < 70) { const need = MAPS[pt.to].minLevel, locked = this.player.level < need;
        tags.push({ id: `portal_${pt.id}${locked ? '_l' : ''}`, pos, html: locked ? `🔒 ${pt.label}（Lv.${need}）` : `🌀 ${pt.label}`, cls: 'portal' }); }
    }
    this.hud.worldTags(tags, this.camera);
    const dots: { x: number; z: number; c: string; r?: number }[] = [];
    for (const m of this.monsters) if (m.alive) dots.push({ x: m.pos.x, z: m.pos.z, c: m.def.boss ? '#ff2d6a' : '#ff6b6b', r: m.def.boss ? 6 : 3 });
    for (const l of this.loot) dots.push({ x: l.obj.position.x, z: l.obj.position.z, c: l.kind === 'scroll' ? '#ffd84a' : l.kind === 'egg' ? '#ffffff' : l.kind === 'gear' ? RARITIES[l.item!.rarity].color : '#ff9ec7', r: l.kind === 'egg' ? 5 : 3.5 });
    for (const pt of this.map.portals) dots.push({ x: pt.x, z: pt.z, c: this.player.level < MAPS[pt.to].minLevel ? '#ff8a8a' : '#7fd4ff', r: 6 });
    for (const n of this.npcs) dots.push({ x: n.pos.x, z: n.pos.z, c: this.quests.offers(n.def.id).length || this.quests.turnIns(n.def.id).length ? '#ffd23f' : '#ffffff', r: 4 });
    for (const b of this.map.bosses) dots.push({ x: b.x, z: b.z, c: '#a050ff', r: 6 });
    this.hud.minimap(p.pos, p.yaw, this.camYaw, dots, this.nav ? this.nav.path.slice(this.nav.i) : null);
  }
}
