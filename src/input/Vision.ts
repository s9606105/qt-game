/**
 * MODULE: Vision
 * Purpose: Webcam → MediaPipe GestureRecognizer (hands) + FaceLandmarker (blendshapes) → raw per-frame signals.
 * Use case: Feeds Controls, which applies debounce/hysteresis before anything reaches gameplay.
 */
import { FilesetResolver, GestureRecognizer, FaceLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { readHand, type FingerState, type Sign } from './fingers';

export interface HandSignal {
  gesture: Sign;             // Taiwanese number sign from our finger-state classifier (fingers.ts)
  score: number;             // 0.6 + 0.4 × decision margin; ≥0.85 ≈ every finger far from its threshold
  states: FingerState[];     // [thumb, index, middle, ring, pinky]
  canned: string;            // MediaPipe's own label, kept as a second opinion for 👍 / ✊
  x: number; y: number;      // palm centre in *mirrored* screen space [0..1] (what the player sees)
  landmarks: NormalizedLandmark[];
  handed: string;
}

export interface FaceSignal {
  jawOpen: number; smile: number; browUp: number;
  yaw: number;               // head turn: + = player's right (mirrored view)
  landmarks: NormalizedLandmark[];
}

export interface VisionFrame { hands: HandSignal[]; face: FaceSignal | null; t: number; }

const base = import.meta.env.BASE_URL;

export class Vision {
  video: HTMLVideoElement;
  private gr!: GestureRecognizer;
  private fl!: FaceLandmarker;
  latest: VisionFrame = { hands: [], face: null, t: 0 };
  fps = 0;
  delegate: 'GPU' | 'CPU' = 'GPU';
  private lastVideoTime = -1;
  private running = false;
  private frames = 0; private fpsT = 0;
  onFrame: ((f: VisionFrame) => void) | null = null;

  constructor() {
    this.video = document.createElement('video');
    this.video.playsInline = true; this.video.muted = true; this.video.autoplay = true;
  }

  /**
   * Requests the camera and loads both models (self-hosted under /mediapipe for reliability & no CDN dependency).
   * @param onStatus progress text callback
   * @return Promise<void>
   */
  async init(onStatus: (s: string) => void) {
    onStatus('請允許瀏覽器使用攝影機…');
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
    this.video.srcObject = stream;
    await this.video.play();
    onStatus('載入手勢與表情辨識模型…');
    const fileset = await FilesetResolver.forVisionTasks(`${base}mediapipe`);
    const make = async (delegate: 'GPU' | 'CPU') => {
      this.gr = await GestureRecognizer.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: `${base}mediapipe/gesture_recognizer.task`, delegate },
        runningMode: 'VIDEO', numHands: 2,
        minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.5,
      });
      this.fl = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: `${base}mediapipe/face_landmarker.task`, delegate },
        runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true,
        minFaceDetectionConfidence: 0.5, minFacePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
    };
    try { await make('GPU'); this.delegate = 'GPU'; }
    catch (e) { console.warn('[vision] GPU delegate failed, falling back to CPU', e); await make('CPU'); this.delegate = 'CPU'; }
    onStatus('辨識引擎就緒！');
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.process();
      // rVFC fires once per decoded camera frame → no duplicate inference, lower GPU contention with the game.
      if ('requestVideoFrameCallback' in this.video) (this.video as any).requestVideoFrameCallback(loop);
      else requestAnimationFrame(loop);
    };
    loop();
  }

  stop() {
    this.running = false;
    (this.video.srcObject as MediaStream | null)?.getTracks().forEach(t => t.stop());
  }

  /** Time: O(model inference) — dominated by MediaPipe, ~5-15 ms on GPU */
  private process() {
    const v = this.video;
    if (v.readyState < 2 || v.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = v.currentTime;
    const now = performance.now();
    const hands: HandSignal[] = [];
    try {
      const r = this.gr.recognizeForVideo(v, now);
      r.landmarks.forEach((lm, i) => {
        const g = r.gestures[i]?.[0];
        // palm centre = mean of wrist + 4 MCP joints (stable even when fingers move)
        const ids = [0, 5, 9, 13, 17];
        let x = 0, y = 0; for (const k of ids) { x += lm[k].x; y += lm[k].y; }
        x /= ids.length; y /= ids.length;
        const read = readHand(lm);
        let sign = read.sign, score = 0.6 + 0.4 * read.margin;
        const canned = g?.categoryName || 'None', cs = g?.score ?? 0;
        // Second opinion: MediaPipe's trained classifier is excellent at 👍 and ✊ specifically.
        if (canned === 'Thumb_Up' && cs > 0.7 && (sign === 'FIST' || sign === 'NONE' || sign === 'THUMB_UP')) { sign = 'THUMB_UP'; score = Math.max(score, cs); }
        else if (canned === 'Closed_Fist' && cs > 0.7 && sign === 'NONE') { sign = 'FIST'; score = Math.max(score, cs * 0.95); }
        hands.push({ gesture: sign, score, states: read.states, canned, x: 1 - x, y, landmarks: lm, handed: r.handedness[i]?.[0]?.categoryName ?? '' });
      });
    } catch (e) { console.warn('[vision] gesture error', e); }
    let face: FaceSignal | null = null;
    try {
      const f = this.fl.detectForVideo(v, now + 1);
      if (f.faceLandmarks.length) {
        const bs = new Map((f.faceBlendshapes[0]?.categories ?? []).map(c => [c.categoryName, c.score]));
        const lm = f.faceLandmarks[0];
        // yaw from nose offset relative to cheek span; mirrored so "turn to your right" is positive on screen
        const L = lm[234], R = lm[454], N = lm[1];
        const mid = (L.x + R.x) / 2, w = Math.abs(R.x - L.x) || 1;
        face = {
          jawOpen: bs.get('jawOpen') ?? 0,
          smile: ((bs.get('mouthSmileLeft') ?? 0) + (bs.get('mouthSmileRight') ?? 0)) / 2,
          // 😲 "surprise" = the strongest of three signals. browInnerUp alone is weak on many faces (and on glasses /
          // fringes); outer brows and wide eyes rise with it, so taking the max makes the mid expression reliable
          // without lowering the bar for the other two. Eye-wide is damped because it also rises on a bright screen.
          browUp: Math.max(
            bs.get('browInnerUp') ?? 0,
            ((bs.get('browOuterUpLeft') ?? 0) + (bs.get('browOuterUpRight') ?? 0)) / 2,
            ((bs.get('eyeWideLeft') ?? 0) + (bs.get('eyeWideRight') ?? 0)) / 2 * 0.85,
          ),
          yaw: -(N.x - mid) / w,
          landmarks: lm,
        };
      }
    } catch (e) { console.warn('[vision] face error', e); }
    this.latest = { hands, face, t: now };
    this.frames++;
    if (now - this.fpsT > 1000) { this.fps = this.frames; this.frames = 0; this.fpsT = now; }
    this.onFrame?.(this.latest);
  }
}
