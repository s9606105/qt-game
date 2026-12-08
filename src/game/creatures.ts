/**
 * MODULE: creatures
 * Purpose: Procedural chibi models for the v1.4 monster families — mushrooms, ghosts and golems — in the same
 *          toon style as the slimes. Each returns a Group with named parts that Monster animates.
 * Use case: Monster.build() for kinds 'mushroom' | 'ghost' | 'golem'. Geometry is module-shared (never disposed
 *           per instance); Monster clones materials per instance for hit-flash, then disposes those clones.
 */
import * as THREE from 'three';
import { toon } from '../render/toon';

const sphere = new THREE.SphereGeometry(1, 24, 16);
const capGeo = new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, Math.PI * 0.55);
const stemGeo = new THREE.CylinderGeometry(0.32, 0.42, 0.8, 16);
const dotGeo = new THREE.CircleGeometry(0.12, 14);
const eyeGeo = new THREE.SphereGeometry(0.09, 12, 10);
const rockGeo = new THREE.DodecahedronGeometry(1, 0);
const crystalGeo = new THREE.OctahedronGeometry(0.35, 0);
const sheetGeo = (() => {
  // ghost body: lathe with a wavy hem
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector2(Math.sin(t * Math.PI * 0.62) * 0.62 + t * 0.12, 1.3 - t * 1.3)); }
  const g = new THREE.LatheGeometry(pts, 24);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y < 0.15) { const a = Math.atan2(p.getZ(i), p.getX(i)); p.setY(i, y + Math.sin(a * 6) * 0.09); }
  }
  g.computeVertexNormals();
  return g;
})();
const armGeo = new THREE.CapsuleGeometry(0.12, 0.35, 4, 8);

export const CREATURE_GEO = new Set<THREE.BufferGeometry>([sphere, capGeo, stemGeo, dotGeo, eyeGeo, rockGeo, crystalGeo, sheetGeo, armGeo]);

const dark = toon({ color: '#2a1b3d', rim: 0 });
const white = new THREE.MeshBasicMaterial({ color: '#ffffff' });

function face(g: THREE.Object3D, y: number, z: number, spread = 0.16, scale = 1) {
  for (const sx of [-1, 1]) {
    const e = new THREE.Mesh(eyeGeo, dark); e.position.set(sx * spread, y, z); e.scale.set(0.9 * scale, 1.25 * scale, 0.6 * scale);
    const s = new THREE.Mesh(eyeGeo, white); s.position.set(sx * spread + 0.03, y + 0.05, z + 0.05); s.scale.setScalar(0.35 * scale);
    g.add(e, s);
  }
}

/** Mushroom: spotted cap, chubby stem, sleepy eyes. `body` squashes when hopping. Time: O(1) */
export function buildMushroom(cap: string, spots: string, boss: boolean): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Group(); body.name = 'body';
  const stem = new THREE.Mesh(stemGeo, toon({ color: '#fff4e0', rim: 0.5 })); stem.position.y = 0.4;
  const capM = new THREE.Mesh(capGeo, toon({ color: cap, rim: 0.6, rimColor: '#ffffff' })); capM.scale.set(0.78, 0.62, 0.78); capM.position.y = 0.72; capM.name = 'cap';
  const spotMat = toon({ color: spots, rim: 0 });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2, el = i % 2 ? 0.55 : 0.9;
    const d = new THREE.Mesh(dotGeo, spotMat);
    const n = new THREE.Vector3(Math.cos(a) * Math.sin(el), Math.cos(el), Math.sin(a) * Math.sin(el));
    d.position.set(n.x * 0.79, 0.72 + n.y * 0.63, n.z * 0.79); d.lookAt(d.position.clone().add(n)); d.scale.setScalar(0.8 + (i % 3) * 0.25);
    body.add(d);
  }
  face(body, 0.45, 0.33, 0.13);
  body.add(stem, capM);
  if (boss) {
    const crown = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.05, 6, 18), toon({ color: '#ffd84a', emissive: '#ffb800', emissiveIntensity: 0.7 }));
    crown.rotation.x = Math.PI / 2; crown.position.y = 1.18; body.add(crown);
  }
  g.add(body);
  g.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

/** Ghost: floating translucent sheet with a wavy hem and little arms. Time: O(1) */
export function buildGhost(color: string, glow: string): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Group(); body.name = 'body';
  const sheet = new THREE.Mesh(sheetGeo, toon({ color, rim: 0.9, rimColor: glow, emissive: glow, emissiveIntensity: 0.25, transparent: true, opacity: 0.82 }));
  sheet.position.y = 0.4;
  face(body, 1.25, 0.52, 0.17, 1.2);
  const blush = new THREE.MeshBasicMaterial({ color: '#ff9ec7', transparent: true, opacity: 0.6, depthWrite: false });
  for (const sx of [-1, 1]) {
    const c = new THREE.Mesh(dotGeo, blush); c.position.set(sx * 0.32, 1.08, 0.5); c.rotation.y = sx * 0.5; body.add(c);
    const arm = new THREE.Mesh(armGeo, sheet.material); arm.position.set(sx * 0.62, 0.95, 0.1); arm.rotation.z = sx * 1.1; arm.name = sx < 0 ? 'armL' : 'armR';
    body.add(arm);
  }
  body.add(sheet);
  g.add(body);
  return g;
}

/** Golem: stacked boulders with glowing crystal core and heavy fists. `armL/armR` swing, `body` bobs. Time: O(1) */
export function buildGolem(stone: string, crystal: string, boss: boolean): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Group(); body.name = 'body';
  const sm = toon({ color: stone, rim: 0.4, rimColor: '#ffffff' });
  const cm = toon({ color: crystal, emissive: crystal, emissiveIntensity: 1.6, rim: 0.8 });
  const torso = new THREE.Mesh(rockGeo, sm); torso.scale.set(0.85, 0.75, 0.7); torso.position.y = 1.25;
  const head = new THREE.Mesh(rockGeo, sm); head.scale.setScalar(0.42); head.position.set(0, 2.15, 0.05);
  const core = new THREE.Mesh(crystalGeo, cm); core.position.set(0, 1.3, 0.55); core.name = 'core';
  face(body, 2.18, 0.4, 0.15);
  for (const sx of [-1, 1]) {
    const arm = new THREE.Group(); arm.name = sx < 0 ? 'armL' : 'armR'; arm.position.set(sx * 0.95, 1.6, 0);
    const up = new THREE.Mesh(rockGeo, sm); up.scale.setScalar(0.32); up.position.y = -0.25;
    const fist = new THREE.Mesh(rockGeo, sm); fist.scale.setScalar(0.42); fist.position.y = -0.8;
    arm.add(up, fist); body.add(arm);
    const leg = new THREE.Mesh(rockGeo, sm); leg.scale.set(0.34, 0.45, 0.34); leg.position.set(sx * 0.4, 0.42, 0); body.add(leg);
  }
  for (let i = 0; i < (boss ? 5 : 2); i++) {
    const c = new THREE.Mesh(crystalGeo, cm); const a = i * 1.3;
    c.position.set(Math.cos(a) * 0.5, 1.9 + (i % 2) * 0.2, -0.35 + Math.sin(a) * 0.2); c.scale.set(0.6, 1.4, 0.6); c.rotation.z = (i - 2) * 0.3;
    body.add(c);
  }
  body.add(torso, head, core);
  g.add(body);
  g.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
  return g;
}
