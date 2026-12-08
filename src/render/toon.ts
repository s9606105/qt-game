/**
 * MODULE: toon
 * Purpose: Anime cel-shading helpers: stepped gradient ramp + rim light injected into MeshToonMaterial.
 * Use case: Converting CC0 PBR glTF assets and procedural props into one consistent "Japanese cute" look.
 */
import * as THREE from 'three';

let ramp: THREE.DataTexture | null = null;

/** Shared per-frame uniforms for the "see-through" cut-out that keeps the hero visible behind trees/houses. */
export const occluder = {
  uFocusScreen: { value: new THREE.Vector2(-9999, -9999) },  // drawing-buffer pixels
  uFocusDepth: { value: 0 },                                  // view-space depth of the hero
  uOccR: { value: 160 },                                      // radius in pixels
};

/** 4-step ramp: shadow / mid / lit / highlight. Nearest filter keeps the bands crisp. */
export function toonRamp(): THREE.DataTexture {
  if (ramp) return ramp;
  const steps = [135, 190, 235, 255];
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((v, i) => data.set([v, v, v, 255], i * 4));
  ramp = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
  ramp.generateMipmaps = false;
  ramp.needsUpdate = true;
  return ramp;
}

export interface ToonOpts {
  color?: THREE.ColorRepresentation;
  map?: THREE.Texture | null;
  rim?: number;                 // rim light strength
  rimColor?: THREE.ColorRepresentation;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  vertexColors?: boolean;
  transparent?: boolean;
  opacity?: number;
  side?: THREE.Side;
  occlude?: boolean;           // dither away when between camera and hero
}

/**
 * @param o ToonOpts
 * @return THREE.MeshToonMaterial with rim-light patch
 * Time: O(1)
 */
export function toon(o: ToonOpts = {}): THREE.MeshToonMaterial {
  const m = new THREE.MeshToonMaterial({
    color: o.color ?? 0xffffff, map: o.map ?? null, gradientMap: toonRamp(),
    vertexColors: !!o.vertexColors, transparent: !!o.transparent, opacity: o.opacity ?? 1,
    side: o.side ?? THREE.FrontSide,
    emissive: new THREE.Color(o.emissive ?? 0x000000), emissiveIntensity: o.emissiveIntensity ?? 1,
  });
  const rim = o.rim ?? 0.35;
  if (rim > 0 || o.occlude) {
    const rimColor = new THREE.Color(o.rimColor ?? 0xfff2e0);
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uRim = { value: rim };
      sh.uniforms.uRimColor = { value: rimColor };
      Object.assign(sh.uniforms, occluder);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uRim; uniform vec3 uRimColor; uniform vec2 uFocusScreen; uniform float uFocusDepth; uniform float uOccR;')
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          ${o.occlude ? `{
            // Why: gesture players can't easily orbit the camera, so occluders dissolve instead of hiding the hero.
            float dpx = distance(gl_FragCoord.xy, uFocusScreen);
            if (vViewPosition.z < uFocusDepth - 1.5 && dpx < uOccR) {
              float k = smoothstep(uOccR, uOccR * 0.45, dpx);
              vec2 q = mod(floor(gl_FragCoord.xy), 4.0);
              float bayer = mod(q.x * 2.0 + q.y * 3.0 + q.x * q.y, 4.0) / 4.0 + 0.125;
              if (k * 0.9 > bayer) discard;
            }
          }` : ''}`)
        .replace('#include <opaque_fragment>', `
          {
            // Why: a soft view-dependent rim separates chibi silhouettes from busy meadow backgrounds.
            float fres = 1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0);
            outgoingLight += uRimColor * smoothstep(0.55, 0.85, fres) * uRim;
          }
          #include <opaque_fragment>`);
    };
    m.customProgramCacheKey = () => (o.occlude ? 'toonRimOcc' : 'toonRim');
  }
  return m;
}

/**
 * Replace every material in a loaded glTF scene with toon equivalents (keeps texture atlas).
 * @param root THREE.Object3D
 * Time: O(meshes)
 */
export function toonify(root: THREE.Object3D, rim = 0.4, tint?: THREE.ColorRepresentation) {
  const cache = new Map<THREE.Material, THREE.Material>();
  root.traverse((o: any) => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    const conv = (mat: any) => {
      if (cache.has(mat)) return cache.get(mat)!;
      const t = toon({ map: mat.map ?? null, color: tint ?? (mat.color ?? 0xffffff), rim });
      if (t.map) t.map.colorSpace = THREE.SRGBColorSpace;
      cache.set(mat, t);
      return t;
    };
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
  });
}

/** Material.clone() drops onBeforeCompile; keep the rim patch on per-instance copies. Time: O(1) */
export function cloneToon<T extends THREE.Material>(m: T): T {
  const c = m.clone() as T;
  c.onBeforeCompile = m.onBeforeCompile;
  c.customProgramCacheKey = m.customProgramCacheKey;
  return c;
}
