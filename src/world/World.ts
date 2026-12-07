/**
 * MODULE: World
 * Purpose: Builds the open-world scenery: sky dome, sun + shadow rig, terrain, lakes, GPU grass, sakura & round trees,
 *          rocks, flowers, a chibi village, toon clouds and drifting cherry-blossom petals.
 * Use case: Constructed once at boot; update(dt, focus) drives wind/water/petal animation and the shadow frustum.
 */
import * as THREE from 'three';
import { toon } from '../render/toon';
import { QUALITY } from '../core/quality';
import { rand, simplex2 } from '../core/noise';
import {
  buildTerrainMesh, bakeTerrainTexture, heightAt, normalAt, pathDistance, LAKES, WORLD_SIZE, WORLD_HALF, PLAY_RADIUS, WATER_LEVEL,
} from './terrain';

export interface Obstacle { x: number; z: number; r: number; }

export class World {
  scene = new THREE.Scene();
  sun: THREE.DirectionalLight;
  obstacles: Obstacle[] = [];
  private time = { value: 0 };
  private focus = { value: new THREE.Vector3() };
  private terrainTex: THREE.DataTexture;
  private petals!: THREE.Points;
  private clouds = new THREE.Group();

  constructor() {
    const s = this.scene;
    s.fog = new THREE.Fog(new THREE.Color('#cfe6ff'), 120, 380);
    this.terrainTex = bakeTerrainTexture();

    // Lights: warm key sun + cool sky fill gives the classic anime two-tone.
    s.add(new THREE.HemisphereLight('#e5f3ff', '#8cc46c', 0.95));
    this.sun = new THREE.DirectionalLight('#fff1d6', 2.4);
    this.sun.position.set(-45, 90, -60);
    this.sun.castShadow = QUALITY.shadows;
    this.sun.shadow.mapSize.set(QUALITY.shadowMap, QUALITY.shadowMap);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 260;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.04;
    s.add(this.sun, this.sun.target);

    this.buildSky();
    s.add(buildTerrainMesh(toon({ vertexColors: true, rim: 0 })));
    this.buildWater();
    this.buildGrass();
    this.buildTrees();
    this.buildRocksAndFlowers();
    this.buildVillage();
    this.buildLandmarks();
    this.buildClouds();
    this.buildPetals();
  }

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
    this.scene.add(sky);
  }

  private buildWater() {
    const mat = new THREE.ShaderMaterial({
      transparent: true, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
      vertexShader: `
        varying vec3 vW;
        #include <fog_pars_vertex>
        void main(){
          vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz;
          vec4 mvPosition = viewMatrix*w; gl_Position = projectionMatrix*mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform float uTime; varying vec3 vW;
        #include <common>
        #include <fog_pars_fragment>
        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
        void main(){
          vec2 p = vW.xz*0.35; float w = n2(p + uTime*0.25) * 0.6 + n2(p*2.3 - uTime*0.3)*0.4;
          vec3 c = mix(vec3(0.30,0.62,0.95), vec3(0.55,0.88,0.98), w);
          c += step(0.82, n2(p*3.0 + vec2(uTime*0.6, -uTime*0.4))) * 0.45;
          gl_FragColor = vec4(c, 0.82);
          #include <fog_fragment>
        }`,
    });
    (mat as any).userData.time = true;
    mat.uniforms.uTime = this.time as any;
    for (const l of LAKES) {
      const m = new THREE.Mesh(new THREE.CircleGeometry(l.r * 1.3, 64), mat);
      m.rotation.x = -Math.PI / 2; m.position.set(l.x, WATER_LEVEL, l.z);
      this.scene.add(m);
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
    geo.instanceCount = COUNT;
    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uTime: { value: 0 }, uFocus: { value: new THREE.Vector3() }, uTerrain: { value: null }, uR: { value: R }, uWorld: { value: WORLD_SIZE },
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
        varying float vH; varying float vVar; varying float vFade;
        #include <common>
        #include <fog_pars_fragment>
        void main(){
          vec3 base = mix(vec3(0.26,0.52,0.22), vec3(0.40,0.64,0.25), vVar);
          vec3 tip = mix(vec3(0.58,0.80,0.33), vec3(0.74,0.86,0.40), vVar);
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
    this.scene.add(mesh);
  }

  private canPlace(x: number, z: number, minSlope = 0.82) {
    const h = heightAt(x, z);
    return h > 0.6 && normalAt(x, z).y > minSlope && pathDistance(x, z) > 5 && Math.hypot(x, z) < PLAY_RADIUS + 20 && Math.hypot(x, z) > 26;
  }

  private buildTrees() {
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.45, 3.2, 8); trunkGeo.translate(0, 1.6, 0);
    const blobGeo = new THREE.IcosahedronGeometry(1, 2);
    const trunkMat = toon({ color: '#8a5a44', rim: 0.2, occlude: true });
    const sakuraMat = toon({ color: '#ffb7d0', rim: 0.5, rimColor: '#fff0f6', occlude: true });
    const greenMat = toon({ color: '#6cc46a', rim: 0.35, rimColor: '#f4ffd8', occlude: true });
    const trees: { x: number; z: number; s: number; sakura: boolean }[] = [];
    for (let i = 0; i < 2600 && trees.length < 900; i++) {
      const x = (rand() - 0.5) * WORLD_SIZE * 0.92, z = (rand() - 0.5) * WORLD_SIZE * 0.92;
      // forests cluster where low-frequency noise is high -> readable groves & open meadows
      const dens = simplex2(x * 0.012 + 3, z * 0.012 - 7);
      if (dens < 0.15 && rand() > 0.08) continue;
      if (!this.canPlace(x, z)) continue;
      const sakura = Math.hypot(x, z) < 90 ? rand() < 0.55 : rand() < 0.22;
      trees.push({ x, z, s: 0.8 + rand() * 0.7, sakura });
    }
    // village ring of sakura for a strong first impression
    for (let a = 0; a < 14; a++) {
      const ang = (a / 14) * Math.PI * 2 + 0.2, r = 30 + rand() * 6;
      const x = Math.cos(ang) * r, z = Math.sin(ang) * r;
      if (pathDistance(x, z) > 5) trees.push({ x, z, s: 1.1 + rand() * 0.3, sakura: true });
    }
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
    const nSak = trees.filter(t => t.sakura).length;
    const sak = new THREE.InstancedMesh(blobGeo, sakuraMat, nSak * 5);
    const grn = new THREE.InstancedMesh(blobGeo, greenMat, (trees.length - nSak) * 5);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    let is = 0, ig = 0;
    const col = new THREE.Color();
    trees.forEach((t, i) => {
      const y = heightAt(t.x, t.z) - 0.2;
      m.compose(p.set(t.x, y, t.z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6.28), sc.setScalar(t.s));
      trunks.setMatrixAt(i, m);
      const blobs = [[0, 3.9, 0, 1.9], [1.2, 3.4, 0.3, 1.3], [-1.1, 3.5, -0.4, 1.35], [0.2, 3.5, 1.1, 1.25], [-0.2, 4.8, -0.2, 1.3]];
      for (const b of blobs) {
        m.compose(p.set(t.x + b[0] * t.s, y + b[1] * t.s, t.z + b[2] * t.s), q.identity(), sc.setScalar(b[3] * t.s * (0.9 + rand() * 0.2)));
        if (t.sakura) { sak.setMatrixAt(is, m); sak.setColorAt(is, col.setHSL(0.94 + rand() * 0.03, 0.85, 0.82 + rand() * 0.08)); is++; }
        else { grn.setMatrixAt(ig, m); grn.setColorAt(ig, col.setHSL(0.28 + rand() * 0.06, 0.5, 0.5 + rand() * 0.1)); ig++; }
      }
      this.obstacles.push({ x: t.x, z: t.z, r: 0.7 * t.s });
    });
    for (const im of [trunks, sak, grn]) { im.castShadow = true; im.receiveShadow = true; this.scene.add(im); }
  }

  private buildRocksAndFlowers() {
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const rocks = new THREE.InstancedMesh(rockGeo, toon({ color: '#b8b3c9', rim: 0.3, occlude: true }), 260);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    let n = 0;
    while (n < 260) {
      const x = (rand() - 0.5) * WORLD_SIZE * 0.9, z = (rand() - 0.5) * WORLD_SIZE * 0.9;
      if (!this.canPlace(x, z, 0.7)) continue;
      const s = 0.4 + rand() * rand() * 2.2;
      m.compose(p.set(x, heightAt(x, z) + s * 0.2, z), q.setFromEuler(e.set(rand(), rand() * 6, rand())), sc.set(s * (1 + rand() * 0.5), s * 0.7, s));
      rocks.setMatrixAt(n++, m);
      if (s > 1) this.obstacles.push({ x, z, r: s * 0.9 });
    }
    rocks.castShadow = rocks.receiveShadow = true;
    this.scene.add(rocks);

    // Flowers: tiny emissive-tinted petals so meadows sparkle under bloom.
    const fGeo = new THREE.IcosahedronGeometry(0.16, 0);
    const flowers = new THREE.InstancedMesh(fGeo, toon({ color: '#ffffff', rim: 0.2 }), 6000);
    const palette = ['#ffffff', '#ffd1e8', '#fff28a', '#c6b5ff', '#ff9ec7', '#a5e3ff'].map(c => new THREE.Color(c));
    n = 0;
    while (n < 6000) {
      const x = (rand() - 0.5) * WORLD_SIZE * 0.85, z = (rand() - 0.5) * WORLD_SIZE * 0.85;
      if (simplex2(x * 0.05, z * 0.05) < 0.25 || !this.canPlace(x, z)) continue;
      m.compose(p.set(x, heightAt(x, z) + 0.35, z), q.identity(), sc.setScalar(0.8 + rand() * 0.6));
      flowers.setMatrixAt(n, m); flowers.setColorAt(n, palette[Math.floor(rand() * palette.length)]); n++;
    }
    this.scene.add(flowers);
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
      const a = (i / 10) * Math.PI * 2, r = 20;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 2.6, 6), postMat);
      post.position.set(x, heightAt(x, z) + 1.3, z);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), lampMat);
      lamp.position.set(x, heightAt(x, z) + 2.7, z);
      g.add(post, lamp);
    }
    g.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
    this.scene.add(g);
    this.crystal = crystal;
  }
  crystal!: THREE.Mesh;

  /** Visual anchors for the two boss arenas so players can see goals from afar. */
  private buildLandmarks() {
    const stone = toon({ color: '#c9c2d8', rim: 0.3, occlude: true });
    const ruins = (cx: number, cz: number, n: number, glow: string) => {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, r = 16;
        const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        const h = 2.2 + (i % 3) * 1.3;
        const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.65, h, 8), stone);
        pillar.position.set(x, heightAt(x, z) + h / 2 - 0.3, z); pillar.rotation.y = a;
        pillar.castShadow = pillar.receiveShadow = true;
        this.scene.add(pillar);
        this.obstacles.push({ x, z, r: 0.8 });
      }
      const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 60, 12, 1, true),
        new THREE.MeshBasicMaterial({ color: glow, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
      beacon.position.set(cx, heightAt(cx, cz) + 30, cz);
      this.scene.add(beacon);
    };
    ruins(150, -95, 9, '#7fffd4');
    ruins(-150, 175, 11, '#c08bff');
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
      const a = rand() * Math.PI * 2, r = 120 + rand() * 260;
      c.position.set(Math.cos(a) * r, 70 + rand() * 40, Math.sin(a) * r);
      c.userData.speed = 0.6 + rand();
      this.clouds.add(c);
    }
    this.scene.add(this.clouds);
  }

  private buildPetals() {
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
          p.y = mod(p.y - t*1.2, 20.0); p.x += sin(t + aSeed*20.0)*2.0 + t*1.5; p.z += cos(t*0.7+aSeed*9.0)*1.5;
          vec2 rel = mod(p.xz - uFocus.xz + uR, 2.0*uR) - uR;
          vec3 w = vec3(uFocus.x + rel.x, uFocus.y + p.y - 4.0, uFocus.z + rel.y);
          vec4 mv = viewMatrix*vec4(w,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = min(12.0, (4.0 + aSeed*4.0) * (30.0 / -mv.z)); vS = aSeed; }`,
      fragmentShader: `varying float vS; void main(){ vec2 c = gl_PointCoord - 0.5; c.x *= 1.7; float d = length(c); if (d > 0.5) discard;
          gl_FragColor = vec4(mix(vec3(1.0,0.55,0.72), vec3(1.0,0.75,0.86), vS), 0.85 * smoothstep(0.5, 0.3, d)); }`,
    });
    this.petals = new THREE.Points(geo, mat);
    this.petals.frustumCulled = false;
    this.scene.add(this.petals);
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
    this.crystal.rotation.y += dt; this.crystal.position.y = 4.2 + Math.sin(this.time.value * 2) * 0.25;
    for (const c of this.clouds.children) { c.position.x += c.userData.speed * dt; if (c.position.x > 420) c.position.x = -420; }
  }

  /** Simple circle-vs-circle push-out against static props. Time: O(obstacles) — fine at <1.5k */
  collide(p: THREE.Vector3, radius: number) {
    for (const o of this.obstacles) {
      const dx = p.x - o.x, dz = p.z - o.z;
      const min = o.r + radius;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6) { const d = Math.sqrt(d2); p.x = o.x + (dx / d) * min; p.z = o.z + (dz / d) * min; }
    }
    const r = Math.hypot(p.x, p.z);
    if (r > PLAY_RADIUS) { p.x *= PLAY_RADIUS / r; p.z *= PLAY_RADIUS / r; }
    void WORLD_HALF;
  }
}
