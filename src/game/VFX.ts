/**
 * MODULE: VFX
 * Purpose: Pooled additive particles + short-lived mesh effects (rings, slashes, pillars, telegraphs, lightning).
 * Use case: All skill/hit feedback. HDR colours (>1) feed the bloom pass so magic actually glows.
 */
import * as THREE from 'three';

interface Fx { t: number; life: number; obj: THREE.Object3D; tick: (k: number, dt: number) => void; }

const MAX_P = 8000;

export class VFX {
  private fx: Fx[] = [];
  private pPos = new Float32Array(MAX_P * 3);
  private pCol = new Float32Array(MAX_P * 3);
  private pSize = new Float32Array(MAX_P);
  private pAlpha = new Float32Array(MAX_P);
  private pVel = new Float32Array(MAX_P * 3);
  private pLife = new Float32Array(MAX_P);
  private pMax = new Float32Array(MAX_P);
  private pGrav = new Float32Array(MAX_P);
  private cursor = 0;
  private geo: THREE.BufferGeometry;
  private ringGeo = new THREE.RingGeometry(0.85, 1, 64);
  private discGeo = new THREE.CircleGeometry(1, 48);
  private orbGeo = new THREE.SphereGeometry(1, 16, 12);

  constructor(private scene: THREE.Scene) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.pAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo = g;
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
      vertexShader: `attribute float aSize; attribute float aAlpha; varying vec3 vC; varying float vA;
        void main(){ vC = color; vA = aAlpha; vec4 mv = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = aSize * (300.0 / -mv.z); }`,
      fragmentShader: `varying vec3 vC; varying float vA; void main(){ vec2 c = gl_PointCoord-0.5; float d = length(c); if(d>0.5) discard;
        float core = smoothstep(0.5, 0.0, d); gl_FragColor = vec4(vC * (core*core*2.5 + core), vA * core); }`,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    scene.add(pts);
  }

  /**
   * Emit a radial burst of glowing particles.
   * @param pos origin @param color css colour @param n count
   * Time: O(n)
   */
  burst(pos: THREE.Vector3, color: THREE.ColorRepresentation, n = 30, speed = 6, size = 0.5, life = 0.8, gravity = -4, up = 2) {
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      const k = this.cursor; this.cursor = (this.cursor + 1) % MAX_P;
      const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      const s = speed * (0.4 + Math.random() * 0.6);
      this.pPos.set([pos.x, pos.y, pos.z], k * 3);
      this.pVel.set([Math.sin(ph) * Math.cos(th) * s, Math.abs(Math.cos(ph)) * s * 0.6 + up * Math.random(), Math.sin(ph) * Math.sin(th) * s], k * 3);
      const v = 0.75 + Math.random() * 0.5;
      this.pCol.set([c.r * v, c.g * v, c.b * v], k * 3);
      this.pSize[k] = size * (0.5 + Math.random());
      this.pLife[k] = this.pMax[k] = life * (0.6 + Math.random() * 0.6);
      this.pGrav[k] = gravity;
    }
  }

  /** Thin continuous trail point. Time: O(1) */
  trail(pos: THREE.Vector3, color: THREE.ColorRepresentation, size = 0.6, life = 0.35) {
    const c = new THREE.Color(color);
    const k = this.cursor; this.cursor = (this.cursor + 1) % MAX_P;
    this.pPos.set([pos.x + (Math.random() - 0.5) * 0.3, pos.y + (Math.random() - 0.5) * 0.3, pos.z + (Math.random() - 0.5) * 0.3], k * 3);
    this.pVel.set([(Math.random() - 0.5), Math.random() * 0.8, (Math.random() - 0.5)], k * 3);
    this.pCol.set([c.r, c.g, c.b], k * 3);
    this.pSize[k] = size; this.pLife[k] = this.pMax[k] = life; this.pGrav[k] = 0;
  }

  private add(obj: THREE.Object3D, life: number, tick: Fx['tick']) {
    this.scene.add(obj);
    this.fx.push({ t: 0, life, obj, tick });
  }

  private glowMat(color: THREE.ColorRepresentation, intensity = 2.5, opacity = 1) {
    return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: true });
  }

  /** Expanding ground shockwave. */
  ring(pos: THREE.Vector3, color: THREE.ColorRepresentation, radius: number, life = 0.5) {
    const m = new THREE.Mesh(this.ringGeo, this.glowMat(color, 3));
    m.rotation.x = -Math.PI / 2; m.position.copy(pos).y += 0.15;
    this.add(m, life, (k) => { const s = radius * (0.2 + 0.8 * Math.sqrt(k)); m.scale.set(s, s, s); (m.material as any).opacity = 1 - k; });
    const d = new THREE.Mesh(this.discGeo, this.glowMat(color, 1.2, 0.4));
    d.rotation.x = -Math.PI / 2; d.position.copy(pos).y += 0.1;
    this.add(d, life * 0.8, (k) => { d.scale.setScalar(radius * Math.sqrt(k)); (d.material as any).opacity = 0.45 * (1 - k); });
  }

  /** Crescent slash arc in front of an attacker. */
  slash(pos: THREE.Vector3, yaw: number, color: THREE.ColorRepresentation, radius = 2.5, tilt = 0) {
    const geo = new THREE.RingGeometry(radius * 0.55, radius, 40, 1, -Math.PI * 0.45, Math.PI * 0.9);
    const m = new THREE.Mesh(geo, this.glowMat(color, 3.2));
    m.position.copy(pos).y += 1.0;
    // forward = (sin yaw, 0, cos yaw); arc is centred on local +X, so yaw - 90° aligns it.
    m.rotation.set(-Math.PI / 2 + tilt, yaw - Math.PI / 2, 0, 'YXZ');
    this.add(m, 0.28, (k) => { (m.material as any).opacity = 1 - k; m.scale.setScalar(0.8 + k * 0.4); });
  }

  /** Vertical light pillar (level up, loot, spawn). */
  pillar(pos: THREE.Vector3, color: THREE.ColorRepresentation, height = 8, life = 1.2, radius = 1.2) {
    const geo = new THREE.CylinderGeometry(radius, radius, height, 24, 1, true);
    geo.translate(0, height / 2, 0);
    const m = new THREE.Mesh(geo, this.glowMat(color, 1.1, 0.3));
    m.position.copy(pos);
    this.add(m, life, (k) => { m.scale.set(1 - k * 0.7, 1, 1 - k * 0.7); (m.material as any).opacity = 0.3 * (1 - k); });
  }

  /** Red warning disc that fills up; the hit lands when it is full. Gives gesture players time to react. */
  telegraph(pos: THREE.Vector3, radius: number, life: number, color: THREE.ColorRepresentation = '#ff3355') {
    const outer = new THREE.Mesh(this.ringGeo, this.glowMat(color, 1.6, 0.9));
    outer.rotation.x = -Math.PI / 2; outer.position.copy(pos).y += 0.12; outer.scale.setScalar(radius);
    const inner = new THREE.Mesh(this.discGeo, this.glowMat(color, 0.8, 0.35));
    inner.rotation.x = -Math.PI / 2; inner.position.copy(pos).y += 0.1;
    this.add(outer, life, () => {});
    this.add(inner, life, (k) => inner.scale.setScalar(Math.max(0.01, radius * k)));
  }

  /**
   * Boss-ultimate ground zone: translucent fill that sweeps/fills up over `life`, a bright pulsing edge ("紅線"),
   * drawn on top of terrain (depthTest off) so slopes or the boss's own body never hide it.
   * @param fill zone shape in the XZ plane (y = 0) @param edge outline shape @param sweep how the inner fill grows
   * Time: O(1) per frame
   */
  ultZone(fill: THREE.BufferGeometry, edge: THREE.BufferGeometry, pos: THREE.Vector3, rotY: number, life: number, color: THREE.ColorRepresentation, sweep: 'radial' | 'forward' | 'fade', safe = false) {
    const g = new THREE.Group();
    g.position.copy(pos).y += 0.25; g.rotation.y = rotY;
    const mat = (op: number, c = color) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: op, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    const base = new THREE.Mesh(fill, mat(safe ? 0.28 : 0.16)); base.renderOrder = safe ? 8 : 5;
    const grow = new THREE.Mesh(fill, mat(safe ? 0 : 0.3)); grow.renderOrder = 6;
    const line = new THREE.Mesh(edge, mat(1, new THREE.Color(color).multiplyScalar(1.6))); line.renderOrder = safe ? 9 : 7;
    g.add(base, grow, line);
    this.add(g, life, (k) => {
      const pulse = 0.55 + 0.45 * Math.sin(k * life * (6 + k * 14));      // speeds up as the hit gets close
      (line.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.45 * pulse;
      if (safe) { (base.material as THREE.MeshBasicMaterial).opacity = 0.22 + 0.14 * pulse; return; }
      if (sweep === 'radial') grow.scale.setScalar(Math.max(0.01, k));
      else if (sweep === 'forward') grow.scale.set(1, 1, Math.max(0.01, k));
      (grow.material as THREE.MeshBasicMaterial).opacity = sweep === 'fade' ? 0.45 * k : 0.34;
    });
  }

  /** Glowing orb mesh (projectile body). Caller owns its lifetime via remove(). */
  orb(color: THREE.ColorRepresentation, size = 0.35) {
    const g = new THREE.Group();
    const core = new THREE.Mesh(this.orbGeo, this.glowMat('#ffffff', 2.5));
    core.scale.setScalar(size * 0.55);
    const halo = new THREE.Mesh(this.orbGeo, this.glowMat(color, 2.2, 0.6));
    halo.scale.setScalar(size);
    g.add(core, halo);
    this.scene.add(g);
    return g;
  }

  remove(o: THREE.Object3D) {
    this.scene.remove(o);
    const shared = [this.ringGeo, this.discGeo, this.orbGeo];
    o.traverse((c: any) => {
      if (c.material) c.material.dispose();
      if (c.geometry && !shared.includes(c.geometry)) c.geometry.dispose();
    });
  }

  /** Jagged lightning polyline between points. */
  lightning(points: THREE.Vector3[], color: THREE.ColorRepresentation) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1];
      for (let s = 0; s < 8; s++) {
        const p = a.clone().lerp(b, s / 8);
        if (s > 0) p.add(new THREE.Vector3((Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.9));
        pts.push(p);
      }
    }
    pts.push(points[points.length - 1].clone());
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, pts.length * 2, 0.09, 5, false);
    const m = new THREE.Mesh(geo, this.glowMat(color, 4));
    this.add(m, 0.35, (k) => { (m.material as any).opacity = 1 - k; });
  }

  /** Falling glowing projectile from the sky (meteor / sword / star / arrow). Calls onHit at impact. */
  fallFrom(target: THREE.Vector3, color: THREE.ColorRepresentation, size: number, delay: number, onHit: () => void) {
    const o = this.orb(color, size);
    const start = target.clone().add(new THREE.Vector3(3, 18, -2));
    o.position.copy(start);
    let done = false;
    // Why game-time (not setTimeout): impacts must stay in sync with pause / tab-throttling.
    this.add(o, delay, (k) => {
      o.position.lerpVectors(start, target, k * k); this.trail(o.position, color, size * 1.5, 0.4);
      if (k >= 1 && !done) { done = true; onHit(); }
    });
  }

  /** @param dt seconds. Time: O(MAX_P + effects) */
  update(dt: number) {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.t += dt;
      const k = Math.min(1, f.t / f.life);
      f.tick(k, dt);
      if (f.t >= f.life) { this.remove(f.obj); this.fx.splice(i, 1); }
    }
    for (let k = 0; k < MAX_P; k++) {
      if (this.pLife[k] <= 0) { this.pAlpha[k] = 0; continue; }
      this.pLife[k] -= dt;
      const i3 = k * 3;
      this.pVel[i3 + 1] += this.pGrav[k] * dt;
      this.pVel[i3] *= 0.97; this.pVel[i3 + 2] *= 0.97;
      this.pPos[i3] += this.pVel[i3] * dt; this.pPos[i3 + 1] += this.pVel[i3 + 1] * dt; this.pPos[i3 + 2] += this.pVel[i3 + 2] * dt;
      this.pAlpha[k] = Math.max(0, this.pLife[k] / this.pMax[k]);
    }
    for (const n of ['position', 'color', 'aSize', 'aAlpha']) (this.geo.attributes[n] as THREE.BufferAttribute).needsUpdate = true;
  }
}
