/**
 * MODULE: NPC
 * Purpose: Friendly villager visuals (toon KayKit adventurers or a procedural chibi cat) that idle and face the player.
 * Use case: Game spawns one per MapDef.npcs entry on map load and disposes them on unload. Models are shared via the
 *           glTF cache, so only the per-instance skeleton clone is freed.
 */
import * as THREE from 'three';
import { instantiate, Animator } from '../core/assets';
import { toon } from '../render/toon';
import { heightAt } from '../world/terrain';
import { ALL_WEAPONS } from './Player';
import type { NpcDef } from '../world/maps';

const PROPS: Record<string, string[]> = { elder: ['Spellbook'], guard: ['1H_Sword', 'Round_Shield'], hunter: ['Mug'], florist: [], kid: [], botanist: ['Spellbook_open'], traveler: ['Knife'], diver: ['Knife'], smith: ['2H_Axe'], squire: ['1H_Sword', 'Round_Shield'], miko: ['2H_Staff'], petkeeper: ['Mug'] };

/** Procedural cat: owned geometry/materials, disposed with the NPC. Time: O(1) */
export function buildCat(): THREE.Group {
  const g = new THREE.Group();
  const fur = toon({ color: '#ffd6a0', rim: 0.6 }), dark = toon({ color: '#3a2a3a', rim: 0 }), pink = toon({ color: '#ff9ec7', rim: 0 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.42, 24, 16), fur); body.scale.set(1, 0.8, 1.3); body.position.y = 0.38;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.34, 24, 16), fur); head.position.set(0, 0.78, 0.42);
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 4), fur); ear.position.set(sx * 0.17, 1.08, 0.4); ear.rotation.z = -sx * 0.3;
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), dark); eye.position.set(sx * 0.12, 0.82, 0.72);
    g.add(ear, eye);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), pink); nose.position.set(0, 0.74, 0.76);
  const tail = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.06, 8, 16, Math.PI * 1.2), fur); tail.position.set(0, 0.6, -0.5); tail.rotation.y = Math.PI / 2;
  tail.name = 'tail';
  g.add(body, head, nose, tail);
  g.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

export class NPC {
  root = new THREE.Group();
  private anim: Animator | null = null;
  private model: THREE.Object3D | null = null;
  private t = Math.random() * 10;
  baseYaw: number;

  constructor(public def: NpcDef) {
    this.baseYaw = def.yaw;
    this.root.position.set(def.x, heightAt(def.x, def.z), def.z);
    this.root.rotation.y = def.yaw;
  }

  get pos() { return this.root.position; }

  async build() {
    if (this.def.model === 'cat') { this.model = buildCat(); this.root.add(this.model); return this; }
    const { root, clips } = await instantiate(this.def.model);
    const keep = PROPS[this.def.id] ?? [];
    for (const w of ALL_WEAPONS) { const o = root.getObjectByName(w); if (o) o.visible = keep.includes(w); }
    root.scale.setScalar(this.def.scale ?? 1);
    this.model = root;
    this.anim = new Animator(root, clips);
    this.anim.loop('Idle');
    this.root.add(root);
    return this;
  }

  /** Turn toward the player when close, otherwise drift back to the authored pose. Time: O(1) */
  update(dt: number, player: THREE.Vector3) {
    this.t += dt;
    this.anim?.update(dt);
    const dx = player.x - this.pos.x, dz = player.z - this.pos.z;
    const want = Math.hypot(dx, dz) < 9 ? Math.atan2(dx, dz) : this.baseYaw;
    const d = Math.atan2(Math.sin(want - this.root.rotation.y), Math.cos(want - this.root.rotation.y));
    this.root.rotation.y += d * Math.min(1, dt * 4);
    if (this.def.model === 'cat' && this.model) {
      const tail = this.model.getObjectByName('tail'); if (tail) tail.rotation.z = Math.sin(this.t * 3) * 0.4;
      this.model.position.y = Math.abs(Math.sin(this.t * 2)) * 0.05;
    }
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.root);
    this.anim?.mixer.stopAllAction();
    if (this.def.model === 'cat') this.root.traverse((o: any) => { o.geometry?.dispose(); o.material?.dispose?.(); });
    else this.root.traverse((o: any) => { if (o.isSkinnedMesh) o.skeleton?.dispose(); });
    if (this.anim && this.model) this.anim.mixer.uncacheRoot(this.model);
  }
}
