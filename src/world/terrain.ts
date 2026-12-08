/**
 * MODULE: terrain
 * Purpose: Single source of truth for the *current map's* height + biome masks (CPU), and the baked GPU mirror of it.
 * Use case: Character grounding, monster placement, grass shader, foliage scattering. `setTerrain(def)` switches maps;
 *           every caller keeps using heightAt()/normalAt() unchanged.
 */
import * as THREE from 'three';
import { fbm, simplex2, smoothstep, clamp, lerp } from '../core/noise';
import type { MapDef } from './maps';

export const WATER_LEVEL = 0;

// Why module state instead of passing the map everywhere: heightAt is called from hot paths in ~15 places
// (physics, AI, VFX). Exactly one map is live at a time, so a single swap point keeps those call sites trivial.
let M: MapDef;
let ox = 0, oz = 0;
let pathColor: THREE.Color, plazaColor: THREE.Color;

export function setTerrain(def: MapDef) {
  M = def;
  ox = def.seed * 37.1; oz = def.seed * -23.7;
  pathColor = new THREE.Color(def.palette.path); plazaColor = new THREE.Color(def.palette.plaza);
}
export const terrain = () => M;

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
  const cx = ax + dx * t - px, cz = az + dz * t - pz;
  return Math.sqrt(cx * cx + cz * cz);
}

/** @return distance (m) to nearest path. Time: O(paths) */
export function pathDistance(x: number, z: number) {
  let d = 1e9;
  for (const p of M.paths) d = Math.min(d, segDist(x, z, p.a[0], p.a[1], p.b[0], p.b[1]));
  return d;
}

/** 0 outside every flat zone, 1 at a flat's centre. Time: O(flats) */
function flatMask(x: number, z: number) {
  let k = 0;
  for (const f of M.flats) k = Math.max(k, smoothstep(f.r1, f.r0, Math.hypot(x - f.x, z - f.z)));
  return k;
}

/**
 * Terrain height in metres for the current map.
 * @param x number world X @param z number world Z
 * @return number
 * Time: O(flats + lakes + paths) (fixed octave count) / Space: O(1)
 */
export function heightAt(x: number, z: number): number {
  const r = Math.sqrt(x * x + z * z);
  const nx = x + ox, nz = z + oz;
  let h = M.base + (fbm(nx * 0.0055, nz * 0.0055, 4) * 0.5 + 0.5) * M.amp;
  h += Math.max(0, simplex2(nx * 0.014 + 50, nz * 0.014)) * M.hills;
  for (const f of M.flats) h = lerp(h, f.h, smoothstep(f.r1, f.r0, Math.hypot(x - f.x, z - f.z)));
  for (const l of M.lakes) {
    const d = Math.hypot(x - l.x, z - l.z) / l.r;
    h = lerp(h, -2.6, smoothstep(1.25, 0.55, d));
  }
  // Paths are slightly sunk & smoothed so they read as trodden ground.
  h -= smoothstep(4, 0, pathDistance(x, z)) * 0.35;
  // Ring of mountains = natural boundary (no invisible walls). Starts at the play radius so edge portals stay walkable.
  const ridge = 1 - Math.abs(simplex2(nx * 0.02, nz * 0.02));
  h += smoothstep(M.playRadius - 2, M.playRadius + 50, r) * (40 + ridge * 30);
  return h;
}

/** Normal via central differences. Time: O(1) */
export function normalAt(x: number, z: number, out = new THREE.Vector3()) {
  const e = 0.6;
  return out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e)).normalize();
}

/** Texture resolution scales with map size (~1.1 m per texel) so small maps bake faster. */
export const texRes = () => Math.min(512, 1 << Math.ceil(Math.log2(M.size / 1.25)));

/**
 * Bakes height (R), grass mask (G) and colour variation (B) so the grass vertex shader can follow the terrain.
 * @return THREE.DataTexture (caller owns it and must dispose on map unload)
 * Time: O(res^2) / Space: O(res^2)
 */
export function bakeTerrainTexture(): THREE.DataTexture {
  const RES = texRes(), S = M.size, H = S / 2;
  const data = new Float32Array(RES * RES * 4);
  const n = new THREE.Vector3();
  for (let j = 0; j < RES; j++) {
    for (let i = 0; i < RES; i++) {
      const x = (i / (RES - 1)) * S - H;
      const z = (j / (RES - 1)) * S - H;
      const h = heightAt(x, z);
      normalAt(x, z, n);
      const r = Math.hypot(x, z);
      let mask = smoothstep(0.35, 1.2, h) * smoothstep(0.8, 0.92, n.y) * smoothstep(2.2, 4.5, pathDistance(x, z));
      mask *= (1 - flatMask(x, z) * (M.village ? 1 : 0.35)) * smoothstep(M.playRadius + 25, M.playRadius - 10, r);
      const k = (j * RES + i) * 4;
      data[k] = h; data[k + 1] = mask; data[k + 2] = simplex2(x * 0.03, z * 0.03) * 0.5 + 0.5; data[k + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, RES, RES, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const sand = new THREE.Color('#f1dfae'), snow = new THREE.Color('#fbfbff');

/**
 * Builds the visible terrain mesh with baked vertex colours from the map palette.
 * @return THREE.Mesh
 * Time: O(seg^2)
 */
export function buildTerrainMesh(material: THREE.Material): THREE.Mesh {
  const seg = Math.round(M.size / 2);
  const geo = new THREE.PlaneGeometry(M.size, M.size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const pal = M.palette;
  const gA = new THREE.Color(pal.grassA), gB = new THREE.Color(pal.grassB), gD = new THREE.Color(pal.grassDark), rock = new THREE.Color(pal.rock);
  const c = new THREE.Color(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    normalAt(x, z, n);
    const v = simplex2(x * 0.03, z * 0.03) * 0.5 + 0.5;
    c.copy(gA).lerp(gB, v * 0.8).lerp(gD, clamp(simplex2(x * 0.011 + 9, z * 0.011) * 0.5, 0, 0.5));
    c.lerp(pathColor, smoothstep(3.8, 1.2, pathDistance(x, z)));
    if (M.village) c.lerp(plazaColor, smoothstep(17, 12, Math.hypot(x, z)));
    else c.lerp(plazaColor, flatMask(x, z) * 0.22);
    c.lerp(sand, smoothstep(0.9, 0.1, h));
    c.lerp(rock, smoothstep(0.86, 0.7, n.y));
    c.lerp(snow, smoothstep(38, 52, h));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}
