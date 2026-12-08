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
// v1.6 families
const shellGeo = (() => {
  // hermit-crab shell: a cone twisted into a spiral by offsetting rings
  const g = new THREE.ConeGeometry(0.55, 1.1, 20, 10);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), t = (y + 0.55) / 1.1, a = t * Math.PI * 1.6;
    p.setX(i, p.getX(i) + Math.cos(a) * 0.12 * t); p.setZ(i, p.getZ(i) + Math.sin(a) * 0.12 * t);
  }
  g.computeVertexNormals();
  return g;
})();
const clawGeo = new THREE.SphereGeometry(0.22, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.8);
const stalkGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.25, 6);
const earGeo = new THREE.ConeGeometry(0.16, 0.38, 4);
const tailGeo = (() => { const g = new THREE.CapsuleGeometry(0.16, 0.7, 6, 12); g.translate(0, 0.45, 0); return g; })();
const legGeo = new THREE.CylinderGeometry(0.07, 0.06, 0.32, 8);
const hornGeo = new THREE.TorusGeometry(0.12, 0.045, 6, 14, Math.PI * 1.5);

export const CREATURE_GEO = new Set<THREE.BufferGeometry>([sphere, capGeo, stemGeo, dotGeo, eyeGeo, rockGeo, crystalGeo, sheetGeo, armGeo, shellGeo, clawGeo, stalkGeo, earGeo, tailGeo, legGeo, hornGeo]);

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

/** Hermit crab: spiral shell on its back, eyes on stalks, two snapping claws. `shell` scales up when it hides. Time: O(1) */
export function buildCrab(color: string, shellColor: string, boss: boolean): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Group(); body.name = 'body';
  const bm = toon({ color, rim: 0.6, rimColor: '#ffffff' });
  const sm = toon({ color: shellColor, rim: 0.7, rimColor: '#ffffff', emissive: shellColor, emissiveIntensity: 0.15 });
  const torso = new THREE.Mesh(sphere, bm); torso.scale.set(0.55, 0.36, 0.48); torso.position.y = 0.42;
  const shell = new THREE.Mesh(shellGeo, sm); shell.position.set(0, 0.86, -0.18); shell.rotation.x = -0.5; shell.name = 'shell';
  for (const sx of [-1, 1]) {
    const st = new THREE.Mesh(stalkGeo, bm); st.position.set(sx * 0.16, 0.78, 0.3);
    const e = new THREE.Mesh(eyeGeo, dark); e.position.set(sx * 0.16, 0.93, 0.32); e.scale.setScalar(1.2);
    const sh = new THREE.Mesh(eyeGeo, white); sh.position.set(sx * 0.16 + 0.03, 0.97, 0.39); sh.scale.setScalar(0.4);
    const claw = new THREE.Group(); claw.name = sx < 0 ? 'armL' : 'armR'; claw.position.set(sx * 0.55, 0.45, 0.3);
    const c1 = new THREE.Mesh(clawGeo, bm); c1.scale.set(1.2, 1, 1.4);
    const c2 = new THREE.Mesh(clawGeo, bm); c2.scale.set(0.9, 0.7, 1.1); c2.position.set(0, -0.05, 0.12); c2.rotation.x = Math.PI;
    claw.add(c1, c2);
    body.add(st, e, sh, claw);
    for (let k = 0; k < 3; k++) { const l = new THREE.Mesh(legGeo, bm); l.position.set(sx * 0.42, 0.18, -0.15 + k * 0.17); l.rotation.z = sx * 0.9; body.add(l); }
  }
  if (boss) for (let i = 0; i < 4; i++) {
    const c = new THREE.Mesh(crystalGeo, toon({ color: '#ffd84a', emissive: '#ffb800', emissiveIntensity: 0.8 }));
    c.position.set((i - 1.5) * 0.18, 1.45 - Math.abs(i - 1.5) * 0.08, -0.35); c.scale.set(0.35, 0.8, 0.35); body.add(c);
  }
  body.add(torso, shell);
  g.add(body);
  g.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

/** Fox spirit (kitsune): big ears, flame-tipped fluffy tails (nine for the boss). `tails` sway, `body` bounds. Time: O(1) */
export function buildFox(fur: string, flame: string, boss: boolean): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Group(); body.name = 'body';
  const fm = toon({ color: fur, rim: 0.7, rimColor: '#ffffff' });
  const wm = toon({ color: '#fff6ea', rim: 0.4 });
  const flm = toon({ color: flame, emissive: flame, emissiveIntensity: 1.4, rim: 0.8, transparent: true, opacity: 0.9 });
  const torso = new THREE.Mesh(sphere, fm); torso.scale.set(0.34, 0.32, 0.5); torso.position.y = 0.55;
  const head = new THREE.Mesh(sphere, fm); head.scale.set(0.34, 0.3, 0.32); head.position.set(0, 0.95, 0.38);
  const snout = new THREE.Mesh(sphere, wm); snout.scale.set(0.15, 0.11, 0.16); snout.position.set(0, 0.88, 0.66);
  const nose = new THREE.Mesh(eyeGeo, dark); nose.position.set(0, 0.92, 0.81); nose.scale.setScalar(0.6);
  face(body, 1.0, 0.66, 0.14);
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, fm); ear.position.set(sx * 0.18, 1.28, 0.33); ear.rotation.z = -sx * 0.25;
    const inner = new THREE.Mesh(earGeo, flm); inner.scale.setScalar(0.55); inner.position.set(sx * 0.18, 1.25, 0.37); inner.rotation.z = -sx * 0.25;
    body.add(ear, inner);
    for (const fz of [0.25, -0.25]) { const l = new THREE.Mesh(legGeo, fm); l.position.set(sx * 0.17, 0.2, fz); body.add(l); }
  }
  const tails = new THREE.Group(); tails.name = 'tails'; tails.position.set(0, 0.6, -0.4);
  const n = boss ? 9 : 1;
  for (let i = 0; i < n; i++) {
    const t = new THREE.Group();
    const a = n === 1 ? 0 : (i / (n - 1) - 0.5) * 2.2;
    t.rotation.set(-0.9, 0, a);
    const fluff = new THREE.Mesh(tailGeo, fm);
    const tip = new THREE.Mesh(sphere, flm); tip.scale.setScalar(0.2); tip.position.y = 0.95;
    t.add(fluff, tip); tails.add(t);
  }
  body.add(torso, head, snout, nose, tails);
  g.add(body);
  g.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
  return g;
}

/** Cloud sheep: a puffy cluster of wool spheres, little face, curly horns. `body` bounces, `wool` puffs up before a ram. Time: O(1) */
export function buildSheep(wool: string, accent: string, boss: boolean): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Group(); body.name = 'body';
  const wm = toon({ color: wool, rim: 0.9, rimColor: '#ffffff', emissive: wool, emissiveIntensity: 0.08 });
  const skin = toon({ color: '#ffe3cf', rim: 0.3 });
  const hm = toon({ color: accent, rim: 0.6, emissive: accent, emissiveIntensity: 0.4 });
  const woolG = new THREE.Group(); woolG.name = 'wool';
  const puffs: [number, number, number, number][] = [[0, 0.65, 0, 0.5], [0.3, 0.7, 0.15, 0.32], [-0.3, 0.7, 0.15, 0.32], [0.28, 0.66, -0.25, 0.34], [-0.28, 0.66, -0.25, 0.34], [0, 0.95, -0.05, 0.34], [0, 0.6, -0.4, 0.3]];
  for (const [x, y, z, r] of puffs) { const m = new THREE.Mesh(sphere, wm); m.position.set(x, y, z); m.scale.setScalar(r); woolG.add(m); }
  const head = new THREE.Mesh(sphere, skin); head.scale.set(0.24, 0.24, 0.22); head.position.set(0, 0.78, 0.5);
  const tuft = new THREE.Mesh(sphere, wm); tuft.scale.setScalar(0.17); tuft.position.set(0, 1.0, 0.48);
  face(body, 0.8, 0.69, 0.1, 0.8);
  for (const sx of [-1, 1]) {
    const h = new THREE.Mesh(hornGeo, hm); h.position.set(sx * 0.22, 0.88, 0.45); h.rotation.set(0, sx * 1.4, sx > 0 ? 0 : Math.PI);
    body.add(h);
    for (const fz of [0.22, -0.22]) { const l = new THREE.Mesh(legGeo, skin); l.position.set(sx * 0.2, 0.16, fz); body.add(l); }
  }
  if (boss) { const bolt = new THREE.Mesh(crystalGeo, hm); bolt.position.set(0, 1.35, 0); bolt.scale.set(0.5, 1.2, 0.5); body.add(bolt); }
  body.add(woolG, head, tuft);
  g.add(body);
  g.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
  return g;
}
