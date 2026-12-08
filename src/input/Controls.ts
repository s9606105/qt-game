/**
 * MODULE: Controls
 * Purpose: Merge keyboard/mouse and webcam (gesture + expression) into one per-frame Intent.
 *          All anti-misfire logic lives here: score gates, hold-time debounce, edge triggering with re-arm,
 *          hysteresis on blendshapes, per-user neutral-face calibration, and large dead-zones for the palm joystick.
 * Use case: Game reads `intent` once per frame; it never sees raw camera data.
 */
import type { VisionFrame } from './Vision';

export interface Intent {
  move: { x: number; y: number };      // camera-relative: x = right, y = forward, magnitude ≤ 1
  attack: boolean;                      // held
  skill: [boolean, boolean, boolean, boolean]; // edge-triggered this frame
  dodge: boolean; potion: boolean;
  camYaw: number;                       // radians/sec request
  zoom: number;
  smiling: boolean;
}

/** Per-gesture minimum hold before it counts. Bigger = safer; fist is shorter because it is a "hold" action. */
const HOLD_MS: Record<string, number> = {
  Open_Palm: 120, Closed_Fist: 150, Victory: 230, Pointing_Up: 230, ILoveYou: 260, Thumb_Up: 380, Thumb_Down: 380,
};
/** Fast path: when the classifier is very sure for ≥2 consecutive frames, the hold shrinks to this. */
const FAST_HOLD_MS: Record<string, number> = {
  Open_Palm: 90, Closed_Fist: 100, Victory: 100, Pointing_Up: 100, ILoveYou: 110, Thumb_Up: 220, Thumb_Down: 220,
};
const HI_CONF = 0.85;
const MIN_SCORE = 0.62;
const REARM_MS = 220;      // edge actions need the gesture to be released this long before firing again
const SKILL_GESTURES = ['Victory', 'Pointing_Up', 'ILoveYou'];

interface HandTrack { label: string; since: number; lastFired: string; releasedAt: number; hiConf: number; }

const holdFor = (tr: HandTrack) => (tr.hiConf >= 2 ? FAST_HOLD_MS[tr.label] : HOLD_MS[tr.label]) ?? 300;

export interface Calibration { jaw: number; brow: number; smile: number; yaw: number; palmX: number; palmY: number; }

export class Controls {
  keys = new Set<string>();
  intent: Intent = this.blank();
  mouseDown = false;
  private dragging = false; private lastMX = 0; private dragYaw = 0; private wheel = 0;
  private edges = new Set<string>();

  // vision state
  visionOn = false;
  private tracks: HandTrack[] = [{ label: 'None', since: 0, lastFired: '', releasedAt: 0, hiConf: 0 }, { label: 'None', since: 0, lastFired: '', releasedAt: 0, hiConf: 0 }];
  /** Skill-gesture confirmation progress for the ⭕ ring (null = nothing charging). Movement never charges. */
  charge: { key: string; p: number } | null = null;
  private jawOn = false; private browOn = false; private smileOn = false;
  private jawSince = 0; private browSince = 0;
  cal: Calibration = { jaw: 0.05, brow: 0.1, smile: 0.1, yaw: 0, palmX: 0.5, palmY: 0.55 };
  /** Debug/HUD: what the vision layer currently believes. */
  status = { hands: [] as { label: string; stable: boolean; x: number; y: number }[], jaw: 0, brow: 0, smile: 0, yaw: 0, face: false, fired: '' };
  private frame: VisionFrame | null = null;
  private visEdges = new Set<string>();
  private calSamples: { jaw: number; brow: number; smile: number; yaw: number }[] | null = null;

  constructor(private canvas: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const k = e.key.toLowerCase();
      if (!this.keys.has(k)) this.edges.add(k);
      this.keys.add(k);
      if ([' ', 'tab', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 0) this.mouseDown = true;
      if (e.button === 2 || e.button === 1) { this.dragging = true; this.lastMX = e.clientX; }
    });
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.mouseDown = false; else this.dragging = false; });
    window.addEventListener('mousemove', (e) => { if (this.dragging) { this.dragYaw += (e.clientX - this.lastMX) * 0.006; this.lastMX = e.clientX; } });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => { this.wheel += Math.sign(e.deltaY); }, { passive: true });
  }

  private blank(): Intent {
    return { move: { x: 0, y: 0 }, attack: false, skill: [false, false, false, false], dodge: false, potion: false, camYaw: 0, zoom: 0, smiling: false };
  }

  /** consume a keyboard edge */
  pressed(k: string) { if (this.edges.has(k)) { this.edges.delete(k); return true; } return false; }

  /** Start collecting a neutral-face baseline (call finishCalibration after ~2s). */
  beginCalibration() { this.calSamples = []; }
  finishCalibration(): boolean {
    const s = this.calSamples; this.calSamples = null;
    if (!s || s.length < 8) return false;
    const avg = (f: (x: typeof s[0]) => number) => s.reduce((a, b) => a + f(b), 0) / s.length;
    this.cal.jaw = avg(x => x.jaw); this.cal.brow = avg(x => x.brow); this.cal.smile = avg(x => x.smile); this.cal.yaw = avg(x => x.yaw);
    return true;
  }

  /** Called on every processed camera frame. Time: O(hands) */
  onVision(f: VisionFrame) {
    this.frame = f;
    const now = f.t;
    // hands: track by slot index (MediaPipe keeps ordering stable frame to frame in VIDEO mode)
    this.status.hands = [];
    let charge: { key: string; p: number } | null = null;
    for (let i = 0; i < 2; i++) {
      const h = f.hands[i];
      const tr = this.tracks[i];
      const label = h && h.score >= MIN_SCORE ? h.gesture : 'None';
      if (label !== tr.label) {
        if (tr.label === tr.lastFired) tr.releasedAt = now;
        tr.label = label; tr.since = now; tr.hiConf = 0;
      }
      tr.hiConf = h && h.score >= HI_CONF && label !== 'None' ? tr.hiConf + 1 : 0;
      // once released long enough, the same gesture can fire again
      if (tr.lastFired && tr.label !== tr.lastFired && now - tr.releasedAt > REARM_MS) tr.lastFired = '';
      const stable = label !== 'None' && now - tr.since >= holdFor(tr);
      if (h) this.status.hands.push({ label, stable, x: h.x, y: h.y });
      if ((SKILL_GESTURES.includes(label) || label === 'Thumb_Up') && tr.lastFired !== label) {
        const p = Math.min(1, (now - tr.since) / holdFor(tr));
        if (!charge || p > charge.p) charge = { key: label, p };
      }
      if (stable && (SKILL_GESTURES.includes(label) || label === 'Thumb_Up') && tr.lastFired !== label) {
        tr.lastFired = label;
        this.visEdges.add(label);
        this.status.fired = label;
      }
    }
    const face = f.face;
    this.status.face = !!face;
    if (face) {
      if (this.calSamples) this.calSamples.push({ jaw: face.jawOpen, brow: face.browUp, smile: face.smile, yaw: face.yaw });
      this.status.jaw = face.jawOpen; this.status.brow = face.browUp; this.status.smile = face.smile; this.status.yaw = face.yaw - this.cal.yaw;
      // Hysteresis: must clearly exceed "on", and drop well below before re-arming → no chatter at the boundary.
      const jawOnT = Math.max(0.42, this.cal.jaw + 0.35), jawOffT = jawOnT - 0.22;
      if (!this.jawOn && face.jawOpen > jawOnT) { if (!this.jawSince) this.jawSince = now; if (now - this.jawSince > 200) { this.jawOn = true; this.visEdges.add('MouthOpen'); this.status.fired = 'MouthOpen'; } }
      else if (face.jawOpen <= jawOnT) this.jawSince = 0;
      if (this.jawOn && face.jawOpen < jawOffT) this.jawOn = false;
      if (this.jawSince && !this.jawOn) { const p = Math.min(1, (now - this.jawSince) / 200); if (!charge || p > charge.p) charge = { key: 'MouthOpen', p }; }
      const browOnT = Math.max(0.45, this.cal.brow + 0.38), browOffT = browOnT - 0.2;
      if (!this.browOn && face.browUp > browOnT) { if (!this.browSince) this.browSince = now; if (now - this.browSince > 150) { this.browOn = true; this.visEdges.add('BrowUp'); this.status.fired = 'BrowUp'; } }
      else if (face.browUp <= browOnT) this.browSince = 0;
      if (this.browOn && face.browUp < browOffT) this.browOn = false;
      const smOn = Math.max(0.5, this.cal.smile + 0.35);
      this.smileOn = this.smileOn ? face.smile > smOn - 0.15 : face.smile > smOn;
    }
    this.charge = charge;
  }

  /** Build the intent for this render frame. Time: O(1) */
  update(): Intent {
    const k = this.keys, it = this.blank();
    // keyboard / mouse
    it.move.x = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    it.move.y = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    it.attack = k.has('j') || this.mouseDown;
    const sk = [['1', 'u'], ['2', 'i'], ['3', 'o'], ['4', 'p']];
    sk.forEach((keys, i) => { for (const key of keys) if (this.pressed(key)) it.skill[i] = true; });
    it.dodge = this.pressed(' ') || this.pressed('shift');
    it.potion = this.pressed('r');
    it.camYaw = (k.has('e') ? 1.8 : 0) - (k.has('q') ? 1.8 : 0);
    it.camYaw += this.dragYaw * 60; this.dragYaw = 0;
    it.zoom = this.wheel; this.wheel = 0;

    // vision
    const fresh = this.visionOn && this.frame && performance.now() - this.frame.t < 400;
    if (!fresh) this.charge = null;
    if (fresh) {
      let palm: { x: number; y: number } | null = null;
      for (let i = 0; i < 2; i++) {
        const tr = this.tracks[i];
        const h = this.frame.hands[i];
        if (!h) continue;
        const stable = tr.label !== 'None' && performance.now() - tr.since >= holdFor(tr);
        if (stable && tr.label === 'Open_Palm') palm = { x: h.x, y: h.y };
        if (stable && tr.label === 'Closed_Fist') it.attack = true;
      }
      if (palm) {
        // Big dead-zone: palm must travel clearly away from the anchor before the hero moves.
        const dx = palm.x - this.cal.palmX, dy = this.cal.palmY - palm.y;
        const mag = Math.hypot(dx, dy), DEAD = 0.08, FULL = 0.24;
        if (mag > DEAD) {
          const s = Math.min(1, (mag - DEAD) / (FULL - DEAD));
          it.move.x = (dx / mag) * s; it.move.y = (dy / mag) * s;
        }
      }
      for (const e of this.visEdges) {
        const slot = ['Victory', 'Pointing_Up', 'ILoveYou', 'MouthOpen'].indexOf(e);
        if (slot >= 0) it.skill[slot] = true;
        if (e === 'BrowUp') it.dodge = true;
        if (e === 'Thumb_Up') it.potion = true;
      }
      const yaw = this.status.yaw;
      // Head-turn camera only beyond ~20°, proportional after that.
      if (this.status.face && Math.abs(yaw) > 0.16) it.camYaw += Math.sign(yaw) * Math.min(1, (Math.abs(yaw) - 0.16) / 0.14) * 1.6;
      it.smiling = this.smileOn;
    }
    this.visEdges.clear();
    const m = Math.hypot(it.move.x, it.move.y);
    if (m > 1) { it.move.x /= m; it.move.y /= m; }
    this.intent = it;
    return it;
  }
}
