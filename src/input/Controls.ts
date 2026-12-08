/**
 * MODULE: Controls
 * Purpose: Merge keyboard/mouse and webcam (Taiwanese number hand-signs + expressions) into one per-frame Intent.
 *          All anti-misfire logic lives here: score gates, hold-time debounce with a high-confidence fast path,
 *          edge triggering with re-arm, blendshape hysteresis, neutral-face calibration, palm-joystick dead-zone,
 *          and the two-hand ultimate.
 * Use case: Game reads `intent` once per frame; it never sees raw camera data.
 */
import type { VisionFrame } from './Vision';
import type { FingerState } from './fingers';
import { TUNING, holdMs, minScore } from './tuning';

export interface Intent {
  move: { x: number; y: number };      // camera-relative: x = right, y = forward, magnitude ≤ 1
  attack: boolean;                      // held
  skill: boolean[];                     // edge-triggered per slot this frame (5 slots)
  dodge: boolean; potion: boolean; target: boolean;
  camYaw: number;                       // radians/sec request
  zoom: number;
  smiling: boolean;
}

/** Gesture → what it does. Single source for HUD/tutorial/README wording. */
export const SIGN_SLOT: Record<string, number> = { ONE: 0, TWO: 1, THREE: 2, SIX: 3, BOTH_UP: 4 };
const EDGE_SIGNS = ['ONE', 'TWO', 'THREE', 'SIX', 'THUMB_UP', 'EIGHT'];

/** Hold times / score gates are player-tunable (tuning.ts); harder/rarer signs and costly actions default to longer holds.
 *  Fast path: when the classifier margin is high (≥ TUNING.hiConf) for ≥2 consecutive frames. */
const BOTH_UP_MS = 500, BOTH_UP_Y = 0.42, REARM_MS = 220;

interface HandTrack { label: string; since: number; lastFired: string; releasedAt: number; hiConf: number; }
const holdFor = (tr: HandTrack) => holdMs(tr.label, tr.hiConf >= 2);
const newTrack = (): HandTrack => ({ label: 'NONE', since: 0, lastFired: '', releasedAt: 0, hiConf: 0 });

/** Per-hand debug snapshot (gesture panel). raw = classifier output before the score gate. */
export interface HandStatus { label: string; raw: string; score: number; gate: number; states: FingerState[]; canned: string; hold: number; stable: boolean; x: number; y: number; }

export interface Calibration { jaw: number; brow: number; smile: number; yaw: number; palmX: number; palmY: number; }

export class Controls {
  keys = new Set<string>();
  intent: Intent = this.blank();
  mouseDown = false;
  private dragging = false; private lastMX = 0; private dragYaw = 0; private wheel = 0;
  private edges = new Set<string>();

  visionOn = false;
  private tracks: HandTrack[] = [newTrack(), newTrack()];
  private bothSince = 0; private bothFired = false;
  private jawOn = false; private browOn = false; private smileOn = false;
  private jawSince = 0; private browSince = 0;
  cal: Calibration = { jaw: 0.05, brow: 0.1, smile: 0.1, yaw: 0, palmX: 0.5, palmY: 0.55 };
  /** Skill-sign confirmation progress for the ⭕ ring (null = nothing charging). Movement/attack never charge. */
  charge: { key: string; p: number } | null = null;
  /** HUD hint when exactly one hand is raised for the two-hand ultimate. */
  oneHandUp = false;
  status = { hands: [] as HandStatus[], jaw: 0, brow: 0, smile: 0, yaw: 0, face: false, fired: '' };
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
    return { move: { x: 0, y: 0 }, attack: false, skill: [false, false, false, false, false], dodge: false, potion: false, target: false, camYaw: 0, zoom: 0, smiling: false };
  }

  pressed(k: string) { if (this.edges.has(k)) { this.edges.delete(k); return true; } return false; }

  beginCalibration() { this.calSamples = []; }
  finishCalibration(): boolean {
    const s = this.calSamples; this.calSamples = null;
    if (!s || s.length < 8) return false;
    const avg = (f: (x: typeof s[0]) => number) => s.reduce((a, b) => a + f(b), 0) / s.length;
    this.cal.jaw = avg(x => x.jaw); this.cal.brow = avg(x => x.brow); this.cal.smile = avg(x => x.smile); this.cal.yaw = avg(x => x.yaw);
    return true;
  }

  /** Expression trigger levels: calibrated neutral + tunable delta, never below a floor (so a bad calibration can't make them hair-trigger). */
  jawOnT() { return Math.max(0.42, this.cal.jaw + TUNING.jawDelta); }
  browOnT() { return Math.max(0.3, this.cal.brow + TUNING.browDelta); }
  smileOnT() { return Math.max(0.5, this.cal.smile + TUNING.smileDelta); }
  /** Recent fired events (newest first) for the debug panel. */
  firedLog: { e: string; t: number }[] = [];
  private fire(e: string, t: number) { this.status.fired = e; this.firedLog.unshift({ e, t }); if (this.firedLog.length > 8) this.firedLog.length = 8; }

  private stable(tr: HandTrack, now: number) { return tr.label !== 'NONE' && now - tr.since >= holdFor(tr); }

  /** Called on every processed camera frame. Time: O(hands) */
  onVision(f: VisionFrame) {
    this.frame = f;
    const now = f.t;
    this.status.hands = [];
    let charge: { key: string; p: number } | null = null;

    // ── two-hand ultimate: both hands open AND raised into the top of the frame ──
    const up = f.hands.filter(h => h.gesture === 'OPEN' && h.score >= minScore('OPEN') && h.y < BOTH_UP_Y);
    const both = f.hands.length >= 2 && up.length >= 2;
    this.oneHandUp = up.length === 1 && f.hands.length === 1;
    if (both) {
      if (!this.bothSince) this.bothSince = now;
      const p = Math.min(1, (now - this.bothSince) / BOTH_UP_MS);
      if (!this.bothFired) charge = { key: 'BOTH_UP', p };
      if (p >= 1 && !this.bothFired) { this.bothFired = true; this.visEdges.add('BOTH_UP'); this.fire('BOTH_UP', now); }
    } else { this.bothSince = 0; this.bothFired = false; }

    for (let i = 0; i < 2; i++) {
      const h = f.hands[i];
      const tr = this.tracks[i];
      const label = h && h.score >= minScore(h.gesture) ? h.gesture : 'NONE';
      if (label !== tr.label) {
        // Any change of finger state restarts the clock → passing through 1→2→3 while opening a fist never fires.
        if (tr.label === tr.lastFired) tr.releasedAt = now;
        tr.label = label; tr.since = now; tr.hiConf = 0;
      }
      tr.hiConf = h && h.score >= TUNING.hiConf && label !== 'NONE' ? tr.hiConf + 1 : 0;
      if (tr.lastFired && tr.label !== tr.lastFired && now - tr.releasedAt > REARM_MS) tr.lastFired = '';
      const st = this.stable(tr, now);
      if (h) this.status.hands.push({ label, raw: h.gesture, score: h.score, gate: minScore(h.gesture), states: h.states, canned: h.canned, hold: label === 'NONE' ? 0 : Math.min(1, (now - tr.since) / holdFor(tr)), stable: st, x: h.x, y: h.y });
      if (both) continue;   // while performing the ultimate, single-hand signs are ignored
      const isEdge = EDGE_SIGNS.includes(label);
      if (isEdge && label !== 'EIGHT' && tr.lastFired !== label) {
        const p = Math.min(1, (now - tr.since) / holdFor(tr));
        if (!charge || p > charge.p) charge = { key: label, p };
      }
      if (st && isEdge && tr.lastFired !== label) {
        tr.lastFired = label;
        this.visEdges.add(label);
        this.fire(label, now);
      }
    }

    const face = f.face;
    this.status.face = !!face;
    if (face) {
      if (this.calSamples) this.calSamples.push({ jaw: face.jawOpen, brow: face.browUp, smile: face.smile, yaw: face.yaw });
      this.status.jaw = face.jawOpen; this.status.brow = face.browUp; this.status.smile = face.smile; this.status.yaw = face.yaw - this.cal.yaw;
      const jawOnT = this.jawOnT(), jawOffT = jawOnT - 0.22;
      if (!this.jawOn && face.jawOpen > jawOnT) { if (!this.jawSince) this.jawSince = now; if (now - this.jawSince > 200) { this.jawOn = true; this.visEdges.add('MouthOpen'); this.fire('MouthOpen', now); } }
      else if (face.jawOpen <= jawOnT) this.jawSince = 0;
      if (this.jawOn && face.jawOpen < jawOffT) this.jawOn = false;
      const browOnT = this.browOnT(), browOffT = browOnT - 0.2;
      // Keep 😲 apart from its neighbours: a wide-open mouth is 😮 (switch target) and a smile is 😊 — neither may also roll.
      const browClear = face.jawOpen < jawOnT - 0.05 && !this.smileOn;
      if (!this.browOn && browClear && face.browUp > browOnT) { if (!this.browSince) this.browSince = now; if (now - this.browSince > 120) { this.browOn = true; this.visEdges.add('BrowUp'); this.fire('BrowUp', now); } }
      else if (face.browUp <= browOnT || !browClear) this.browSince = 0;
      if (this.browOn && face.browUp < browOffT) this.browOn = false;
      const smOn = this.smileOnT();
      this.smileOn = this.smileOn ? face.smile > smOn - 0.15 : face.smile > smOn;
    }
    this.charge = charge;
  }

  /** Build the intent for this render frame. Time: O(1) */
  update(): Intent {
    const k = this.keys, it = this.blank();
    it.move.x = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    it.move.y = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    it.attack = k.has('j') || this.mouseDown;
    ['1', '2', '3', '4', '5'].forEach((key, i) => { if (this.pressed(key)) it.skill[i] = true; });
    it.dodge = this.pressed(' ') || this.pressed('shift');
    it.potion = this.pressed('r');
    it.target = this.pressed('tab');
    it.camYaw = (k.has('e') ? 1.8 : 0) - (k.has('q') ? 1.8 : 0);
    it.camYaw += this.dragYaw * 60; this.dragYaw = 0;
    it.zoom = this.wheel; this.wheel = 0;

    const now = performance.now();
    const fresh = this.visionOn && this.frame && now - this.frame.t < 400;
    if (!fresh) { this.charge = null; this.oneHandUp = false; }
    if (fresh) {
      let palm: { x: number; y: number } | null = null;
      if (!this.bothSince) for (let i = 0; i < 2; i++) {
        const tr = this.tracks[i], h = this.frame!.hands[i];
        if (!h || !this.stable(tr, now)) continue;
        if (tr.label === 'OPEN' && !palm) palm = { x: h.x, y: h.y };
        if (tr.label === 'FIST') it.attack = true;
      }
      if (palm) {
        const dx = palm.x - this.cal.palmX, dy = this.cal.palmY - palm.y;
        const mag = Math.hypot(dx, dy), DEAD = TUNING.palmDead, FULL = TUNING.palmFull;
        if (mag > DEAD) { const s = Math.min(1, (mag - DEAD) / (FULL - DEAD)); it.move.x = (dx / mag) * s; it.move.y = (dy / mag) * s; }
      }
      for (const e of this.visEdges) {
        const slot = SIGN_SLOT[e];
        if (slot !== undefined) it.skill[slot] = true;
        if (e === 'BrowUp') it.dodge = true;
        if (e === 'THUMB_UP') it.potion = true;
        if (e === 'EIGHT' || e === 'MouthOpen') it.target = true;
      }
      const yaw = this.status.yaw;
      const YD = TUNING.yawDead;
      if (this.status.face && Math.abs(yaw) > YD) it.camYaw += Math.sign(yaw) * Math.min(1, (Math.abs(yaw) - YD) / 0.14) * 1.6;
      it.smiling = this.smileOn;
    }
    this.visEdges.clear();
    const m = Math.hypot(it.move.x, it.move.y);
    if (m > 1) { it.move.x /= m; it.move.y /= m; }
    this.intent = it;
    return it;
  }
}
