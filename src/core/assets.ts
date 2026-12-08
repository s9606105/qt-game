/**
 * MODULE: assets
 * Purpose: Cached glTF loading (meshopt-compressed CC0 KayKit models) + skinned cloning.
 * Use case: One network fetch per model; every monster instance is a SkeletonUtils clone sharing geometry/textures.
 */
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { toonify } from '../render/toon';

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<GLTF>>();
const base = import.meta.env.BASE_URL;

/**
 * @param name model file stem under /models
 * @return Promise<GLTF> (toonified once, shared)
 * Time: O(1) after first load
 */
export function loadModel(name: string, onProgress?: (f: number) => void): Promise<GLTF> {
  if (!cache.has(name)) {
    cache.set(name, new Promise((res, rej) => {
      loader.load(`${base}models/${name}.glb`, (g) => { toonify(g.scene, 0.45); res(g); },
        (e) => { if (onProgress && e.total) onProgress(e.loaded / e.total); }, rej);
    }));
  }
  return cache.get(name)!;
}

/** @return independent skinned copy + its animation clips. Time: O(bones + meshes) */
export async function instantiate(name: string) {
  const g = await loadModel(name);
  const root = SkeletonUtils.clone(g.scene) as THREE.Object3D;
  return { root, clips: g.animations };
}

export class Animator {
  mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  current: THREE.AnimationAction | null = null;
  currentName = '';
  private lockUntil = 0;
  private time = 0;

  constructor(root: THREE.Object3D, private clips: THREE.AnimationClip[]) {
    this.mixer = new THREE.AnimationMixer(root);
  }

  get(name: string) {
    if (!this.actions.has(name)) {
      const clip = this.clips.find(c => c.name === name);
      if (!clip) return null;
      this.actions.set(name, this.mixer.clipAction(clip));
    }
    return this.actions.get(name)!;
  }

  /** Looping base state (idle/run). Ignored while a one-shot is playing. */
  loop(name: string, fade = 0.2, timeScale = 1) {
    if (this.time < this.lockUntil) return;
    if (this.currentName === name) { if (this.current) this.current.timeScale = timeScale; return; }
    const a = this.get(name); if (!a) return;
    a.reset(); a.setLoop(THREE.LoopRepeat, Infinity); a.timeScale = timeScale; a.enabled = true; a.setEffectiveWeight(1);
    a.play();
    if (this.current && this.current !== a) this.current.crossFadeTo(a, fade, false);
    this.current = a; this.currentName = name;
  }

  /** One-shot (attack/hit/death). @return duration seconds */
  once(name: string, speed = 1, hold = false, fade = 0.1): number {
    const a = this.get(name); if (!a) return 0;
    a.reset(); a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = hold; a.timeScale = speed; a.enabled = true; a.setEffectiveWeight(1);
    a.play();
    if (this.current && this.current !== a) this.current.crossFadeTo(a, fade, false);
    this.current = a; this.currentName = name;
    const dur = a.getClip().duration / speed;
    this.lockUntil = this.time + (hold ? 1e9 : dur * 0.92);
    return dur;
  }

  unlock() { this.lockUntil = 0; }
  get busy() { return this.time < this.lockUntil; }

  update(dt: number) { this.time += dt; this.mixer.update(dt); }
}
