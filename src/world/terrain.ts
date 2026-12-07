/**
 * MODULE: terrain
 * Purpose: Single source of truth for world height + biome masks (CPU), and the baked GPU texture mirror of it.
 * Use case: Character grounding, monster placement, grass shader, foliage scattering.
 */
import * as THREE from 'three';
import { fbm, simplex2, smoothstep, clamp, lerp } from '../core/noise';

export const WORLD_SIZE = 640;          // metres, square
export const WORLD_HALF = WORLD_SIZE / 2;
export const PLAY_RADIUS = 270;         // soft wall: mountains rise beyond this
export const WATER_LEVEL = 0;

export interface Lake { x: number; z: number; r: number; }
export const LAKES: Lake[] = [
  { x: -62, z: 48, r: 26 },
  { x: 120, z: 150, r: 34 },
  { x: -150, z: -120, r: 30 },
];

/** Dirt paths from the village plaza toward each region (straight segments, cheap distance test). */
export const PATHS: [number, number, number, number][] = [
  [0, 0, 95, -10], [95, -10, 150, -95],
  [0, 0, -40, -110], [-40, -110, -60, -205],
  [0, 0, 20, 120], [20, 120, -150, 175],
];

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
  const cx = ax + dx * t - px, cz = az + dz * t - pz;
  return Math.sqrt(cx * cx + cz * cz);
}

/** @return distance (m) to nearest path. Time: O(paths) */
export function pathDistance(x: number, z: number) {
  let d = 1e9;
  for (const p of PATHS) d = Math.min(d, segDist(x, z, p[0], p[1], p[2], p[3]));
  return d;
}

/**
 * Terrain height in metres.
 * @param x number world X @param z number world Z
 * @return number
 * Time: O(1) (fixed octave count) / Space: O(1)
 */
export function heightAt(x: number, z: number): number {
  const r = Math.sqrt(x * x + z * z);
  let h = 1.2 + (fbm(x * 0.0055, z * 0.0055, 4) * 0.5 + 0.5) * 11;
  h += Math.max(0, simplex2(x * 0.014 + 50, z * 0.014)) * 4;
  // Village plaza: flat so the start area is calm and readable.
  h = lerp(1.0, h, smoothstep(22, 55, r));
  // Lakes carve below the water line with soft banks.
  for (const l of LAKES) {
    const d = Math.hypot(x - l.x, z - l.z) / l.r;
    const bank = smoothstep(1.25, 0.55, d);
    h = lerp(h, -2.6, bank);
  }
  // Paths are slightly sunk & smoothed so they read as trodden ground.
  const pd = pathDistance(x, z);
  h -= smoothstep(4, 0, pd) * 0.35;
  // Ring of mountains = natural world boundary (no invisible walls).
  const ridge = 1 - Math.abs(simplex2(x * 0.02, z * 0.02));
  h += smoothstep(PLAY_RADIUS - 30, PLAY_RADIUS + 40, r) * (40 + ridge * 30);
  return h;
}

/** Normal via central differences. Time: O(1) */
export function normalAt(x: number, z: number, out = new THREE.Vector3()) {
  const e = 0.6;
  return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
}

export const TEX_RES = 512;

/**
 * Bakes height (R), grass mask (G) and colour variation (B) so the grass vertex shader can follow the terrain.
 * @return THREE.DataTexture
 * Time: O(TEX_RES^2) / Space: O(TEX_RES^2)
 */
export function bakeTerrainTexture(): THREE.DataTexture {
  const data = new Float32Array(TEX_RES * TEX_RES * 4);
  for (let j = 0; j < TEX_RES; j++) {
    for (let i = 0; i < TEX_RES; i++) {
      const x = (i / (TEX_RES - 1)) * WORLD_SIZE - WORLD_HALF;
      const z = (j / (TEX_RES - 1)) * WORLD_SIZE - WORLD_HALF;
      const h = heightAt(x, z);
      const n = normalAt(x, z);
      const r = Math.hypot(x, z);
      let mask = smoothstep(0.35, 1.2, h) * smoothstep(0.8, 0.92, n.y) * smoothstep(2.2, 4.5, pathDistance(x, z));
      mask *= smoothstep(14, 20, r) * smoothstep(PLAY_RADIUS + 25, PLAY_RADIUS - 10, r);
      const k = (j * TEX_RES + i) * 4;
      data[k] = h; data[k + 1] = mask; data[k + 2] = simplex2(x * 0.03, z * 0.03) * 0.5 + 0.5; data[k + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, TEX_RES, TEX_RES, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Terrain colour palette: pastel anime meadow. */
const C = {
  grassA: new THREE.Color('#8fd16a'), grassB: new THREE.Color('#b9e37a'), grassDark: new THREE.Color('#5aa85a'),
  sand: new THREE.Color('#f1dfae'), path: new THREE.Color('#e2c08a'), rock: new THREE.Color('#a9a3b8'),
  snow: new THREE.Color('#fbfbff'), plaza: new THREE.Color('#e9d7b8'),
};

/**
 * Builds the visible terrain mesh with baked vertex colours.
 * @return THREE.Mesh
 * Time: O(seg^2)
 */
export function buildTerrainMesh(material: THREE.Material, seg = 320): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    normalAt(x, z, n);
    const r = Math.hypot(x, z);
    const v = simplex2(x * 0.03, z * 0.03) * 0.5 + 0.5;
    c.copy(C.grassA).lerp(C.grassB, v * 0.8).lerp(C.grassDark, clamp(simplex2(x * 0.011 + 9, z * 0.011) * 0.5, 0, 0.5));
    c.lerp(C.path, smoothstep(3.8, 1.2, pathDistance(x, z)));
    c.lerp(C.plaza, smoothstep(17, 12, r));
    c.lerp(C.sand, smoothstep(0.9, 0.1, h));
    c.lerp(C.rock, smoothstep(0.86, 0.7, n.y));
    c.lerp(C.snow, smoothstep(38, 52, h));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}
