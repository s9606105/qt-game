/**
 * MODULE: World
 * Purpose: Builds one map's scenery from its MapDef: terrain, lakes, GPU grass, trees, rocks, flowers, village, ruins,
 *          portals, clouds and petals. Sky dome, lights and fog persist and are re-tinted per map.
 * Use case: `load(def)` swaps maps — the previous map's GPU resources (geometry, materials, baked texture) are disposed
 *           first, so memory stays flat no matter how many times the player travels (README §6).
 */
import * as THREE from 'three';
import { toon } from '../render/toon';
import { QUALITY, type QualityPreset } from '../core/quality';
import { seeded, simplex2 } from '../core/noise';
import { buildTerrainMesh, bakeTerrainTexture, heightAt, normalAt, pathDistance, setTerrain, WATER_LEVEL } from './terrain';
import type { MapDef, Portal } from './maps';

// Why a module-level rng swapped per load: every map is generated from its own seed so a revisit looks identical
// (same trees, same rocks) without caching any geometry.
let rand = seeded(1);

export interface Obstacle { x: number; z: number; r: number; }

export class World {
  scene = new THREE.Scene();
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  obstacles: Obstacle[] = [];
  def!: MapDef;
  /** Everything owned by the current map; disposed as a unit on unload. */
  private content = new THREE.Group();
  private time = { value: 0 };
  private focus = { value: new THREE.Vector3() };
  private terrainTex: THREE.DataTexture | null = null;
  private clouds = new THREE.Group();
  private skyMat!: THREE.ShaderMaterial;
  private portalFx: { p: Portal; g: THREE.Group }[] = [];
  crystal: THREE.Mesh | null = null;

  constructor() {
    const s = this.scene;
    s.fog = new THREE.Fog(new THREE.Color('#cfe6ff'), 120, 380);
    // Lights: warm key sun + cool sky fill gives the classic anime two-tone.
    this.hemi = new THREE.HemisphereLight('#e5f3ff', '#8cc46c', 0.95);
    s.add(this.hemi);
    this.sun = new THREE.DirectionalLight('#fff1d6', 2.4);
    this.sun.castShadow = QUALITY.shadows;
    this.sun.shadow.mapSize.set(QUALITY.shadowMap, QUALITY.shadowMap);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 260;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.04;
    s.add(this.sun, this.sun.target);
    this.buildSky();
    s.add(this.content);
  }

  /**
   * Replace the current map. Synchronous CPU generation (~100–400 ms on desktop); caller shows a fade meanwhile.
   * @param def MapDef
   * Time: O(size^2 + foliage)
   */
  load(def: MapDef) {
    this.unload();
    this.def = def;
    setTerrain(def);
    rand = seeded(def.seed * 7919);
    const k = def.sky;
    (this.scene.fog as THREE.Fog).color.set(k.fog); (this.scene.fog as THREE.Fog).near = k.fogNear; (this.scene.fog as THREE.Fog).far = k.fogFar;
    this.hemi.color.set(k.hemi); this.hemi.groundColor.set(k.ground);
    this.sun.intensity = k.sun;
    this.skyMat.uniforms.top.value.set(k.top); this.skyMat.uniforms.mid.value.set(k.mid); this.skyMat.uniforms.bottom.value.set(k.bottom);
    this.terrainTex = bakeTerrainTexture();
    this.add(buildTerrainMesh(toon({ vertexColors: true, rim: 0 })));
    this.buildWater();
    this.buildGrass();
    this.buildTrees();
    this.buildRocksAndFlowers();
    if (def.village) this.buildVillage();
    for (const r of def.ruins ?? []) this.buildRuins(r.x, r.z, r.n, r.glow);
    this.buildPortals();
    this.buildClouds();
    for (const pr of def.foliage.props ?? []) this.buildProps(pr);
    const parts = def.foliage.particles ?? (def.foliage.petals ? 'petal' : null);
    if (parts) this.buildPetals(parts);
  }

  /** Free every GPU resource the map created. Shared assets (toon ramp, glTF models) are not owned here. Time: O(objects) */
  unload() {
    const disposeMat = (m: THREE.Material) => m.dispose();
    this.content.traverse((o: any) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(disposeMat);
      if (o.isInstancedMesh) o.dispose();
    });
    this.content.clear();
    this.clouds = new THREE.Group();
    this.terrainTex?.dispose(); this.terrainTex = null;
    this.obstacles = [];
    this.portalFx = [];
    this.crystal = null;
  }

  private add(...o: THREE.Object3D[]) { this.content.add(...o); }

  private buildSky() {
    const geo = new THREE.SphereGeometry(900, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color('#5fb4ff') }, mid: { value: new THREE.Color('#bfe3ff') }, bottom: { value: new THREE.Color('#ffe9f2') }, sunDir: { value: new THREE.Vector3(-0.45, 0.62, -0.6).normalize() } },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w; }`,
      fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; uniform vec3 sunDir; varying vec3 vDir;
        void main(){ float h = vDir.y; vec3 c = mix(bottom, mid, smoothstep(-0.05, 0.18, h)); c = mix(c, top, smoothstep(0.18, 0.75, h));
          float s = max(dot(vDir, sunDir), 0.0); c += vec3(1.0,0.92,0.75) * (smoothstep(0.9965, 0.998, s) * 2.5 + pow(s, 24.0) * 0.35);
          gl_FragColor = vec4(c, 1.0); }`,
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.frustumCulled = false; sky.renderOrder = -1;
    this.skyMat = mat;
    this.scene.add(sky);
  }

  private buildWater() {
    const mat = new THREE.ShaderMaterial({
      transparent: true, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uDeep: { value: new THREE.Color(this.def.water?.deep ?? '#4d9ef2') }, uLight: { value: new THREE.Color(this.def.water?.light ?? '#8ce0fa') } }]),
      vertexShader: `
        varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){
          vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz;
          vec4 mvPosition = viewMatrix*w; gl_Position = projectionMatrix*mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform float uTime; uniform vec3 uDeep; uniform vec3 uLight; varying vec3 vW;
        #include <common>
        #include <fog_pars_fragment>
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
        void main(){
          vec2 p = vW.xz*0.35; float w = n2(p + uTime*0.25) * 0.6 + n2(p*2.3 - uTime*0.3)*0.4;
          vec3 c = mix(uDeep, uLight, w);
          c += step(0.82, n2(p*3.0 + vec2(uTime*0.6, -uTime*0.4))) * 0.45;
          gl_FragColor = vec4(c, 0.82);
          #include <fog_fragment>
        }`,
    });
    (mat as any).userData.time = true;
    mat.uniforms.uTime = this.time as any;
    for (const l of this.def.lakes) {
      const m = new THREE.Mesh(new THREE.CircleGeometry(l.r * 1.3, 64), mat);
      m.rotation.x = -Math.PI / 2; m.position.set(l.x, WATER_LEVEL, l.z);
      this.add(m);
    }
  }

  /** Grass follows the player: a fixed 48m patch of blades whose world position wraps around the focus point. */
  private buildGrass() {
    const COUNT = QUALITY.grass, R = 48;
    const blade = new THREE.BufferGeometry();
    // 5-vertex tapered blade, lowest vertex at y=0
    const v = [-0.06, 0, 0, 0.06, 0, 0, -0.04, 0.5, 0, 0.04, 0.5, 0, 0, 1, 0];
    blade.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    blade.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = blade.index; geo.attributes.position = blade.attributes.position;
    const offs = new Float32Array(COUNT * 4);
    for (let i = 0; i < COUNT; i++) offs.set([(rand() - 0.5) * 2 * R, (rand() - 0.5) * 2 * R, rand() * Math.PI * 2, 0.3 + rand() * 0.28], i * 4);
    geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(offs, 4));
    geo.instanceCount = Math.floor(COUNT * this.grassFrac);
    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uTime: { value: 0 }, uFocus: { value: new THREE.Vector3() }, uTerrain: { value: null }, uR: { value: R }, uWorld: { value: this.def.size },
        uBase: { value: new THREE.Color(this.def.palette.bladeBase) }, uTip: { value: new THREE.Color(this.def.palette.bladeTip) },
        uSunDir: { value: new THREE.Vector3(0.5, 0.75, 0.35).normalize() },
      }]),
      vertexShader: `
        uniform float uTime; uniform vec3 uFocus; uniform sampler2D uTerrain; uniform float uR; uniform float uWorld;
        attribute vec4 aOff; varying float vH; varying float vVar; varying float vFade;
        #include <fog_pars_vertex>
        void main(){
          // wrap blade into the window centred on focus -> infinite field with fixed instance count
          vec2 rel = mod(aOff.xy - uFocus.xz + uR, 2.0*uR) - uR;
          vec2 wp = uFocus.xz + rel;
          vec2 tuv = (wp + uWorld*0.5) / uWorld;
          vec4 t = texture2D(uTerrain, tuv);
          float dist = length(rel);
          vFade = smoothstep(uR, uR*0.6, dist);
          float scale = aOff.w * t.g * vFade * (0.8 + 0.4*t.b);
          float c = cos(aOff.z), s = sin(aOff.z);
          vec3 p = position; p.xz = mat2(c,-s,s,c) * p.xz; p *= vec3(1.0, scale, 1.0) * 1.0;
          p.x *= 1.5; p.z *= 1.5;
          float wind = sin(uTime*1.7 + wp.x*0.15 + wp.y*0.1) * 0.5 + sin(uTime*3.1 + wp.x*0.5)*0.15;
          p.x += wind * position.y * position.y * 0.35 * scale;
          p.z += wind * position.y * position.y * 0.15 * scale;
          vec3 world = vec3(wp.x, t.r, wp.y) + p * vec3(1.0, 0.9, 1.0);
          vH = position.y; vVar = t.b;
          vec4 mvPosition = viewMatrix * vec4(world, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform vec3 uBase; uniform vec3 uTip;
        varying float vH; varying float vVar; varying float vFade;
        #include <common>
        #include <fog_pars_fragment>
        void main(){
          vec3 base = uBase * (0.85 + 0.3 * vVar);
          vec3 tip = uTip * (0.9 + 0.2 * vVar);
          vec3 c = mix(base, tip, smoothstep(0.1, 1.0, vH));
          gl_FragColor = vec4(c, 1.0);
          #include <fog_fragment>
        }`,
    });
    mat.uniforms.uTerrain.value = this.terrainTex;
    mat.uniforms.uTime = this.time as any;
    mat.uniforms.uFocus = this.focus as any;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.name = 'grass';
    this.add(mesh);
    this.grassGeo = geo;
  }

  private grassGeo: THREE.InstancedBufferGeometry | null = null;
  private grassFrac = 1;
  /**
   * Live quality change: grass density + sun shadows. Blades are uniformly random, so drawing a prefix of the
   * instance buffer thins the field evenly without rebuilding anything.
   * Concurrency: called between frames only (from Game.tick), never mid-render.
   */
  applyQuality(p: QualityPreset) {
    this.grassFrac = p.grass;
    if (this.grassGeo) this.grassGeo.instanceCount = Math.floor(QUALITY.grass * p.grass);
    if (this.sun.castShadow !== p.shadows) this.sun.castShadow = p.shadows;   // light-state change → three recompiles affected programs once
    if (p.shadows && this.sun.shadow.mapSize.x !== p.shadowMap) {
      this.sun.shadow.mapSize.set(p.shadowMap, p.shadowMap);
      this.sun.shadow.map?.dispose(); this.sun.shadow.map = null;          // reallocated at the new size next render
    }
  }

  private canPlace(x: number, z: number, minSlope = 0.82) {
    const h = heightAt(x, z);
    const d = this.def, r = Math.hypot(x, z);
    if (d.village ? r < 26 : d.flats.some(f => Math.hypot(x - f.x, z - f.z) < f.r0 + 4)) return false;
    if (d.portals.some(p => Math.hypot(x - p.x, z - p.z) < 10) || d.npcs.some(n => Math.hypot(x - n.x, z - n.z) < 4)) return false;
    return h > 0.6 && normalAt(x, z).y > minSlope && pathDistance(x, z) > 5 && r < d.playRadius + 20;
  }

  private buildTrees() {
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.45, 3.2, 8); trunkGeo.translate(0, 1.6, 0);
    const blobGeo = new THREE.IcosahedronGeometry(1, 2);
    const trunkMat = toon({ color: '#8a5a44', rim: 0.2, occlude: true });
    const F = this.def.foliage, S = this.def.size;
    const sakuraMat = toon({ color: '#ffb7d0', rim: 0.5, rimColor: '#fff0f6', occlude: true });
    const greenMat = toon({ color: F.leaf, rim: 0.35, rimColor: '#f4ffd8', occlude: true });
    const trees: { x: number; z: number; s: number; sakura: boolean; bare: boolean }[] = [];
    for (let i = 0; i < F.trees * 3 && trees.length < F.trees; i++) {
      const x = (rand() - 0.5) * S * 0.92, z = (rand() - 0.5) * S * 0.92;
      // forests cluster where low-frequency noise is high -> readable groves & open meadows
      const dens = simplex2(x * 0.012 + 3 + this.def.seed, z * 0.012 - 7);
      if (dens < F.cluster && rand() > 0.08) continue;
      if (!this.canPlace(x, z)) continue;
      trees.push({ x, z, s: 0.8 + rand() * 0.7, sakura: rand() < F.sakura, bare: rand() < (F.bareTrees ?? 0) });
    }
    if (this.def.village) {
      // village ring of sakura for a strong first impression
      for (let a = 0; a < 14; a++) {
        const ang = (a / 14) * Math.PI * 2 + 0.2, r = 30 + rand() * 6;
        const x = Math.cos(ang) * r, z = Math.sin(ang) * r;
        if (pathDistance(x, z) > 5 && this.canPlace(x, z, 0.5)) trees.push({ x, z, s: 1.1 + rand() * 0.3, sakura: true, bare: false });
      }
    }
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
    const nSak = trees.filter(t => t.sakura && !t.bare).length, nGrn = trees.filter(t => !t.sakura && !t.bare).length;
    const sak = new THREE.InstancedMesh(blobGeo, sakuraMat, Math.max(1, nSak * 5));
    const grn = new THREE.InstancedMesh(blobGeo, greenMat, Math.max(1, nGrn * 5));
    sak.count = nSak * 5; grn.count = nGrn * 5;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    let is = 0, ig = 0;
    const col = new THREE.Color();
    trees.forEach((t, i) => {
      const y = heightAt(t.x, t.z) - 0.2;
      m.compose(p.set(t.x, y, t.z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6.28), sc.setScalar(t.s));
      trunks.setMatrixAt(i, m);
      const blobs = [[0, 3.9, 0, 1.9], [1.2, 3.4, 0.3, 1.3], [-1.1, 3.5, -0.4, 1.35], [0.2, 3.5, 1.1, 1.25], [-0.2, 4.8, -0.2, 1.3]];
      if (t.bare) { this.obstacles.push({ x: t.x, z: t.z, r: 0.7 * t.s }); return; }
      for (const b of blobs) {
        m.compose(p.set(t.x + b[0] * t.s, y + b[1] * t.s, t.z + b[2] * t.s), q.identity(), sc.setScalar(b[3] * t.s * (0.9 + rand() * 0.2)));
        if (t.sakura) { sak.setMatrixAt(is, m); sak.setColorAt(is, col.setHSL(0.94 + rand() * 0.03, 0.85, 0.82 + rand() * 0.08)); is++; }
        else { const [hh, ss, ll] = F.leafHue; grn.setMatrixAt(ig, m); grn.setColorAt(ig, col.setHSL(hh + rand() * 0.06, ss, ll + rand() * 0.1)); ig++; }
      }
      this.obstacles.push({ x: t.x, z: t.z, r: 0.7 * t.s });
    });
    for (const im of [trunks, sak, grn]) { im.castShadow = true; im.receiveShadow = true; this.add(im); }
  }

  private buildRocksAndFlowers() {
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const F = this.def.foliage, S = this.def.size;
    const rocks = new THREE.InstancedMesh(rockGeo, toon({ color: '#b8b3c9', rim: 0.3, occlude: true }), F.rocks);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    let n = 0;
    for (let tries = 0; n < F.rocks && tries < F.rocks * 20; tries++) {
      const x = (rand() - 0.5) * S * 0.9, z = (rand() - 0.5) * S * 0.9;
      if (!this.canPlace(x, z, 0.7)) continue;
      const s = 0.4 + rand() * rand() * 2.2;
      m.compose(p.set(x, heightAt(x, z) + s * 0.2, z), q.setFromEuler(e.set(rand(), rand() * 6, rand())), sc.set(s * (1 + rand() * 0.5), s * 0.7, s));
      rocks.setMatrixAt(n++, m);
      if (s > 1) this.obstacles.push({ x, z, r: s * 0.9 });
    }
    rocks.count = n;
    rocks.castShadow = rocks.receiveShadow = true;
    this.add(rocks);

    // Flowers: tiny emissive-tinted petals so meadows sparkle under bloom.
    const fGeo = new THREE.IcosahedronGeometry(0.16, 0);
    const flowers = new THREE.InstancedMesh(fGeo, toon({ color: '#ffffff', rim: 0.2 }), F.flowers);
    const palette = (F.flowerColors ?? ['#ffffff', '#ffd1e8', '#fff28a', '#c6b5ff', '#ff9ec7', '#a5e3ff']).map(c => new THREE.Color(c));
    n = 0;
    for (let tries = 0; n < F.flowers && tries < F.flowers * 30; tries++) {
      const x = (rand() - 0.5) * S * 0.85, z = (rand() - 0.5) * S * 0.85;
      if (simplex2(x * 0.05, z * 0.05) < 0.25 || !this.canPlace(x, z)) continue;
      m.compose(p.set(x, heightAt(x, z) + 0.35, z), q.identity(), sc.setScalar(0.8 + rand() * 0.6));
      flowers.setMatrixAt(n, m); flowers.setColorAt(n, palette[Math.floor(rand() * palette.length)]); n++;
    }
    flowers.count = n;
    this.add(flowers);
  }

  private buildVillage() {
    const g = new THREE.Group();
    const wall = toon({ color: '#fff6e8', rim: 0.25, occlude: true });
    const roofs = ['#ff8fa3', '#7cc6ff', '#ffb36b', '#9be08f', '#c9a2ff'].map(c => toon({ color: c, rim: 0.3, occlude: true }));
    const wood = toon({ color: '#a8775a', occlude: true });
    const houses = [[-14, -18, 0.6], [16, -16, -0.7], [-19, 12, 2.4], [18, 15, -2.3], [0, -24, 0], [-25, -2, 1.57]];
    houses.forEach(([x, z, rot], i) => {
      const h = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(5, 3.4, 4.4), wall); body.position.y = 1.7;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(4.4, 2.8, 4), roofs[i % roofs.length]); roof.position.y = 4.8; roof.rotation.y = Math.PI / 4; roof.scale.set(1.15, 1, 1.05);
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.9, 0.2), wood); door.position.set(0, 0.95, 2.25);
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.12), toon({ color: '#ffe9a8', emissive: '#ffcf6b', emissiveIntensity: 0.6 }));
      win.position.set(1.6, 2.2, 2.23); const win2 = win.clone(); win2.position.x = -1.6;
      const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.35, 1.5, 8), wood); chimney.position.set(1.3, 5.3, -0.8);
      h.add(body, roof, door, win, win2, chimney);
      h.position.set(x, heightAt(x, z), z); h.rotation.y = rot;
      h.traverse((o: any) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
      g.add(h);
      this.obstacles.push({ x, z, r: 3.4 });
    });
    // Plaza fountain with a glowing crystal = respawn point / save beacon.
    const base = new THREE.Mesh(new THREE.CylinderGeometry(4, 4.4, 0.8, 32), toon({ color: '#e6e0f2' }));
    base.position.y = 1.2;
    const water = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 3.5, 0.2, 32), toon({ color: '#8fd8ff', emissive: '#58b8ff', emissiveIntensity: 0.4 }));
    water.position.y = 1.62;
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.1, 0), toon({ color: '#bfe9ff', emissive: '#7fd4ff', emissiveIntensity: 2.2, rim: 0.8 }));
    crystal.position.y = 4.2; crystal.name = 'crystal';
    g.add(base, water, crystal);
    this.obstacles.push({ x: 0, z: 0, r: 4.6 });
    // Lantern posts along paths out of the village
    const postMat = toon({ color: '#7a5a48' });
    const lampMat = toon({ color: '#fff0c0', emissive: '#ffc46b', emissiveIntensity: 3 });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.31, r = 20;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 2.6, 6), postMat);
      post.position.set(x, heightAt(x, z) + 1.3, z);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), lampMat);
      lamp.position.set(x, heightAt(x, z) + 2.7, z);
      g.add(post, lamp);
    }
    g.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
    this.add(g);
    this.crystal = crystal;
  }

  /** Visual anchor for a boss arena so players can see the goal from afar. */
  private buildRuins(cx: number, cz: number, n: number, glow: string) {
    const stone = toon({ color: '#c9c2d8', rim: 0.3, occlude: true });
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, r = 16;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const h = 2.2 + (i % 3) * 1.3;
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.65, h, 8), stone);
      pillar.position.set(x, heightAt(x, z) + h / 2 - 0.3, z); pillar.rotation.y = a;
      pillar.castShadow = pillar.receiveShadow = true;
      this.add(pillar);
      this.obstacles.push({ x, z, r: 0.8 });
    }
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 60, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: glow, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
    beacon.position.set(cx, heightAt(cx, cz) + 30, cz);
    this.add(beacon);
  }

  /** Swirling torii-like gate: two posts, a glowing disc and a light column visible across the map. */
  private buildPortals() {
    const post = toon({ color: '#ff8fb1', rim: 0.5, occlude: true });
    for (const p of this.def.portals) {
      const g = new THREE.Group();
      const y = heightAt(p.x, p.z);
      const face = Math.atan2(-p.x, -p.z);   // gate faces the map centre
      for (const sx of [-1, 1]) {
        const c = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 5, 10), post);
        c.position.set(sx * 2.4, 2.5, 0); g.add(c);
      }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.45, 0.6), post); beam.position.y = 5.1; g.add(beam);
      const beam2 = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.3, 0.45), post); beam2.position.y = 4.3; g.add(beam2);
      const disc = new THREE.Mesh(new THREE.CircleGeometry(2.2, 40), new THREE.MeshBasicMaterial({
        color: new THREE.Color('#bfe9ff').multiplyScalar(1.6), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      disc.position.y = 2.3; disc.name = 'disc'; g.add(disc);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 40, 12, 1, true),
        new THREE.MeshBasicMaterial({ color: '#9fe3ff', transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false }));
      col.position.y = 20; g.add(col);
      g.position.set(p.x, y, p.z); g.rotation.y = face;
      this.add(g);
      this.portalFx.push({ p, g });
      for (const sx of [-1, 1]) this.obstacles.push({ x: p.x + Math.cos(face) * sx * 2.4, z: p.z - Math.sin(face) * sx * 2.4, r: 0.4 });
    }
  }

  private buildClouds() {
    const mat = toon({ color: '#ffffff', rim: 0.6, rimColor: '#ffe6f0' });
    const geo = new THREE.IcosahedronGeometry(1, 2);
    for (let i = 0; i < 26; i++) {
      const c = new THREE.Group();
      const n = 4 + Math.floor(rand() * 4);
      for (let k = 0; k < n; k++) {
        const b = new THREE.Mesh(geo, mat);
        b.position.set((k - n / 2) * 4 + rand() * 2, rand() * 2, rand() * 3);
        b.scale.setScalar(3 + rand() * 3); b.scale.y *= 0.7;
        c.add(b);
      }
      const a = rand() * Math.PI * 2, r = 60 + rand() * this.def.size * 0.6;
      c.position.set(Math.cos(a) * r, 70 + rand() * 40, Math.sin(a) * r);
      c.userData.speed = 0.6 + rand();
      this.clouds.add(c);
    }
    this.add(this.clouds);
  }

  /** Per-type look: [colour A, colour B, fall speed, sideways drift, stretch, glow]. */
  private static PARTICLES = {
    petal: ['1.0,0.55,0.72', '1.0,0.75,0.86', 1.2, 1.5, 1.7, 0.85],
    snow: ['0.95,0.97,1.0', '0.8,0.9,1.0', 1.6, 0.6, 1.0, 0.9],
    spore: ['0.85,1.0,0.45', '0.75,1.0,0.8', -0.35, 0.4, 1.0, 0.7],
    star: ['1.0,0.92,0.55', '1.0,0.65,0.95', 0.25, 0.3, 1.0, 1.0],
    bubble: ['0.75,0.95,1.0', '1.0,1.0,1.0', -0.6, 0.3, 1.0, 0.55],
    ember: ['1.0,0.45,0.12', '1.0,0.85,0.3', -0.9, 0.6, 1.0, 1.0],
    feather: ['1.0,1.0,1.0', '1.0,0.95,0.8', 0.7, 1.2, 2.2, 0.9],
    moon: ['0.45,0.3,0.85', '0.8,0.4,0.8', -0.25, 0.2, 1.0, 0.6],
  } as const;

  private buildPetals(kind: keyof typeof World.PARTICLES) {
    const [ca, cb, fall, drift, stretch, alpha] = World.PARTICLES[kind];
    const N = 900, R = 40;
    const pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) { pos.set([(rand() - 0.5) * 2 * R, rand() * 20, (rand() - 0.5) * 2 * R], i * 3); seed[i] = rand(); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: this.time as any, uFocus: this.focus as any, uR: { value: R } },
      vertexShader: `uniform float uTime; uniform vec3 uFocus; uniform float uR; attribute float aSeed; varying float vS;
        void main(){ vec3 p = position; float t = uTime*(0.6+aSeed*0.6);
          p.y = mod(p.y - t*${fall.toFixed(2)}, 20.0); p.x += sin(t + aSeed*20.0)*2.0 + t*${drift.toFixed(2)}; p.z += cos(t*0.7+aSeed*9.0)*1.5;
          vec2 rel = mod(p.xz - uFocus.xz + uR, 2.0*uR) - uR;
          vec3 w = vec3(uFocus.x + rel.x, uFocus.y + p.y - 4.0, uFocus.z + rel.y);
          vec4 mv = viewMatrix*vec4(w,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = min(12.0, (4.0 + aSeed*4.0) * (30.0 / -mv.z)); vS = aSeed; }`,
      fragmentShader: `varying float vS; void main(){ vec2 c = gl_PointCoord - 0.5; c.x *= ${stretch.toFixed(2)}; float d = length(c); if (d > 0.5) discard;
          gl_FragColor = vec4(mix(vec3(${ca}), vec3(${cb}), vS) * ${kind === 'star' || kind === 'spore' || kind === 'ember' ? '1.6' : '1.0'}, ${alpha.toFixed(2)} * smoothstep(0.5, 0.3, d)); }`,
      blending: kind === 'star' || kind === 'spore' || kind === 'ember' || kind === 'moon' ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const petals = new THREE.Points(geo, mat);
    petals.frustumCulled = false;
    this.add(petals);
  }

  /** Giant mushrooms / glowing crystals: instanced, deterministic per seed, solid obstacles. Time: O(count) */
  private buildProps(pr: { kind: 'mushroom' | 'crystal' | 'coral' | 'cloud'; count: number; color: string; color2: string }) {
    const S = this.def.size;
    const spots: { x: number; z: number; s: number; r: number }[] = [];
    for (let t = 0; spots.length < pr.count && t < pr.count * 30; t++) {
      const x = (rand() - 0.5) * S * 0.85, z = (rand() - 0.5) * S * 0.85;
      if (!this.canPlace(x, z, 0.75)) continue;
      spots.push({ x, z, s: pr.kind === 'mushroom' ? 1.2 + rand() * 2.2 : pr.kind === 'cloud' ? 1 + rand() * 1.6 : 0.8 + rand() * 1.8, r: rand() * 6.28 });
    }
    if (pr.kind === 'coral' || pr.kind === 'cloud') { this.buildBlobProps(pr, spots); return; }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    if (pr.kind === 'mushroom') {
      const stemGeo = new THREE.CylinderGeometry(0.35, 0.5, 2.4, 10); stemGeo.translate(0, 1.2, 0);
      const capGeo = new THREE.SphereGeometry(1.4, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5); capGeo.scale(1, 0.6, 1); capGeo.translate(0, 2.3, 0);
      const stems = new THREE.InstancedMesh(stemGeo, toon({ color: '#fff1dc', rim: 0.4, occlude: true }), spots.length);
      const caps = new THREE.InstancedMesh(capGeo, toon({ color: pr.color, rim: 0.6, rimColor: pr.color2, emissive: pr.color, emissiveIntensity: 0.25, occlude: true }), spots.length);
      spots.forEach((o, i) => {
        m.compose(p.set(o.x, heightAt(o.x, o.z) - 0.1, o.z), q.setFromEuler(e.set((rand() - 0.5) * 0.25, o.r, (rand() - 0.5) * 0.25)), sc.setScalar(o.s));
        stems.setMatrixAt(i, m); caps.setMatrixAt(i, m);
        this.obstacles.push({ x: o.x, z: o.z, r: 0.45 * o.s });
      });
      for (const im of [stems, caps]) { im.castShadow = im.receiveShadow = true; this.add(im); }
    } else {
      const geo = new THREE.OctahedronGeometry(1, 0); geo.scale(0.55, 1.6, 0.55); geo.translate(0, 1.2, 0);
      const mat = toon({ color: pr.color, emissive: pr.color2, emissiveIntensity: 0.9, rim: 0.9, rimColor: '#ffffff', occlude: true });
      const im = new THREE.InstancedMesh(geo, mat, spots.length * 3);
      let n = 0;
      spots.forEach(o => {
        for (let k = 0; k < 3; k++) {
          const a = o.r + k * 2.1, off = k === 0 ? 0 : 0.7 * o.s;
          m.compose(p.set(o.x + Math.cos(a) * off, heightAt(o.x, o.z) - 0.2, o.z + Math.sin(a) * off), q.setFromEuler(e.set((rand() - 0.5) * 0.6, a, (rand() - 0.5) * 0.6)), sc.setScalar(o.s * (k === 0 ? 1 : 0.55)));
          im.setMatrixAt(n++, m);
        }
        this.obstacles.push({ x: o.x, z: o.z, r: 0.6 * o.s });
      });
      im.castShadow = true; this.add(im);
    }
  }

  /**
   * Coral (branching capsules) and ground clouds (puff clusters): one InstancedMesh of a shared part per kind.
   * Time: O(count × parts)
   */
  private buildBlobProps(pr: { kind: string; color: string; color2: string }, spots: { x: number; z: number; s: number; r: number }[]) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    const coral = pr.kind === 'coral';
    const geo = coral ? new THREE.CapsuleGeometry(0.16, 1.1, 4, 10) : new THREE.SphereGeometry(1, 18, 12);
    if (coral) geo.translate(0, 0.7, 0);
    const mat = toon({ color: pr.color, rim: 0.8, rimColor: pr.color2, emissive: pr.color2, emissiveIntensity: coral ? 0.3 : 0.12, occlude: true });
    const parts = coral ? 5 : 4;
    const im = new THREE.InstancedMesh(geo, mat, spots.length * parts);
    let n = 0;
    spots.forEach(o => {
      const y0 = heightAt(o.x, o.z);
      for (let k = 0; k < parts; k++) {
        const a = o.r + k * 1.37;
        if (coral) {
          // a fan of branches leaning outward from one root
          m.compose(p.set(o.x, y0 - 0.1, o.z), q.setFromEuler(e.set(k === 0 ? 0 : 0.5 + rand() * 0.3, a, 0)), sc.set(o.s, o.s * (k === 0 ? 1.2 : 0.8 + rand() * 0.4), o.s));
        } else {
          const off = k === 0 ? 0 : 0.9 * o.s;
          m.compose(p.set(o.x + Math.cos(a) * off, y0 + 0.4 * o.s + (k === 0 ? 0.4 * o.s : 0), o.z + Math.sin(a) * off), q.identity(), sc.setScalar(o.s * (k === 0 ? 1.1 : 0.7)));
        }
        im.setMatrixAt(n++, m);
      }
      this.obstacles.push({ x: o.x, z: o.z, r: (coral ? 0.5 : 1.2) * o.s });
    });
    im.castShadow = true; im.receiveShadow = !coral;
    this.add(im);
  }

  /** @param dt seconds @param focus player position. Time: O(clouds) */
  update(dt: number, focus: THREE.Vector3) {
    this.time.value += dt;
    this.focus.value.copy(focus);
    // Shadow frustum follows the player, snapped to texels to avoid shimmering.
    const snap = 90 / 4096;
    const fx = Math.round(focus.x / snap) * snap, fz = Math.round(focus.z / snap) * snap;
    // Sun sits behind the default camera so the hero's lit side faces the player.
    this.sun.position.set(fx - 45, focus.y + 90, fz - 60);
    this.sun.target.position.set(fx, focus.y, fz);
    if (this.crystal) { this.crystal.rotation.y += dt; this.crystal.position.y = 4.2 + Math.sin(this.time.value * 2) * 0.25; }
    const lim = this.def ? this.def.size * 0.7 : 420;
    for (const c of this.clouds.children) { c.position.x += c.userData.speed * dt; if (c.position.x > lim) c.position.x = -lim; }
    for (const { g } of this.portalFx) { const d = g.getObjectByName('disc')!; d.rotation.z += dt * 1.5; d.scale.setScalar(1 + Math.sin(this.time.value * 3) * 0.05); }
  }

  /** Simple circle-vs-circle push-out against static props. Time: O(obstacles) — fine at <1.5k */
  collide(p: THREE.Vector3, radius: number) {
    for (const o of this.obstacles) {
      const dx = p.x - o.x, dz = p.z - o.z;
      const min = o.r + radius;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6) { const d = Math.sqrt(d2); p.x = o.x + (dx / d) * min; p.z = o.z + (dz / d) * min; }
    }
    const r = Math.hypot(p.x, p.z), R = this.def.playRadius;
    if (r > R) { p.x *= R / r; p.z *= R / r; }
  }
}
