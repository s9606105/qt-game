/**
 * MODULE: Settings
 * Purpose: One settings panel with three tabs:
 *   🖐 gesture calibration/debug — live sign, confidence vs gate, finger states, hold progress, face meters with
 *      trigger lines, a fired-event log, and sliders for every threshold in tuning.ts (saved to localStorage);
 *   💾 save export / import (JSON file, validated by SaveIO, confirmed before overwriting);
 *   🎨 graphics mode (自動 = start at max, step down only on stutter; or a fixed preset).
 * Use case: Pause menu → ⚙️, F2 in game (opens the gesture tab), title screen (⚙️ / 💾 匯入存檔).
 */
import type { Game } from '../game/Game';
import { localStore, SAVE_VERSION } from '../game/Save';
import { parseImport, summarize, downloadSave, MAX_IMPORT_BYTES } from '../game/SaveIO';
import { TUNING, SIGNS, RANGES, saveTuning, resetTuning, type TunedSign } from '../input/tuning';
import { PRESETS, type QualityMode } from '../core/quality';
import { GESTURE_ZH } from './HUD';

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
type Tab = 'gest' | 'save' | 'gfx';

const FINGER = ['拇', '食', '中', '無', '小'];
/** Slider rows outside the per-sign table: [key, label, hint]. */
const GROUPS: { title: string; rows: [keyof typeof TUNING, string, string][] }[] = [
  { title: '✋ 手指判定', rows: [
    ['extAng', '手指「伸直」角度上限', '越大越容易判成伸直'],
    ['foldAng', '手指「彎曲」角度下限', '越小越容易判成彎曲'],
    ['thumbAway', '拇指張開距離', '越小越容易判成拇指張開'],
    ['eightAway', '比 8 的拇指距離', '越大越不容易和 1 搞混'],
    ['hiConf', '快速觸發信心值', '信心高於這個值時用較短的維持時間'],
  ] },
  { title: '😊 表情（相對於校正時的自然表情）', rows: [
    ['jawDelta', '😮 張嘴幅度', '越小越靈敏'],
    ['browDelta', '😲 挑眉幅度', '越小越靈敏'],
    ['smileDelta', '😊 微笑幅度', '越小越靈敏'],
    ['yawDead', '↔️ 轉頭死區', '越大越不容易誤轉鏡頭'],
  ] },
  { title: '🕹️ 手掌搖桿', rows: [
    ['palmDead', '中心死區半徑', '手在圈內不移動'],
    ['palmFull', '全速半徑', '越小越快到全速'],
  ] },
];

export class SettingsPanel {
  private tab: Tab = 'gest';
  private raf = 0;
  private lastInfo = 0;
  private returnTo: 'pause' | 'play' | 'title' = 'title';
  private pending: ReturnType<typeof parseImport> | null = null;

  constructor(private game: Game) {
    document.querySelectorAll<HTMLButtonElement>('#settings .tab').forEach(b => b.onclick = () => this.show(b.dataset.tab as Tab));
    $('setClose').onclick = () => this.close();
    $('gdReset').onclick = () => { resetTuning(); this.buildSliders(); };
    $('btnExport').onclick = () => this.exportSave();
    $('btnImport').onclick = () => this.pickFile();
    ($('importFile') as HTMLInputElement).onchange = e => this.readFile(e.target as HTMLInputElement);
    $('impNo').onclick = () => { $('importConfirm').classList.add('hidden'); this.pending = null; };
    $('impYes').onclick = () => this.commitImport();
    this.buildSliders();
  }

  get isOpen() { return !$('settings').classList.contains('hidden'); }

  /**
   * @param tab which tab to show
   * @param from where the player came from, so closing returns there (pause menu stays paused; F2 resumes play)
   */
  open(tab: Tab = 'gest', from: 'pause' | 'play' | 'title' = 'title') {
    this.returnTo = from;
    if (from !== 'title') this.game.paused = true;   // gestures still update the panel but never act in the world
    $('pause').classList.add('hidden');
    $('settings').classList.remove('hidden');
    this.show(tab);
    cancelAnimationFrame(this.raf);
    const loop = () => { if (!this.isOpen) return; this.frame(); this.raf = requestAnimationFrame(loop); };
    loop();
  }

  close() {
    $('settings').classList.add('hidden');
    cancelAnimationFrame(this.raf);
    if (this.returnTo === 'pause') $('pause').classList.remove('hidden');
    else if (this.returnTo === 'play') this.game.paused = false;
  }

  private show(t: Tab) {
    this.tab = t;
    document.querySelectorAll<HTMLButtonElement>('#settings .tab').forEach(b => { b.classList.toggle('sel', b.dataset.tab === t); b.setAttribute('aria-selected', String(b.dataset.tab === t)); });
    (['gest', 'save', 'gfx'] as Tab[]).forEach(k => $(`tab-${k}`).classList.toggle('hidden', k !== t));
    if (t === 'save') this.renderSaveInfo();
    if (t === 'gfx') this.renderGfx();
  }

  // ───────────── 🖐 gesture tab ─────────────
  private slider(key: string, val: number, label: string, hint: string, path: string) {
    const [min, max, step] = RANGES[key];
    const unit = key === 'holdMs' ? ' ms' : '';
    return `<label class="gdRow" title="${esc(hint)}"><span class="gl">${label}</span>
      <input type="range" min="${min}" max="${max}" step="${step}" value="${val}" data-path="${path}" aria-label="${esc(label)}">
      <output>${fmt(val)}${unit}</output></label>`;
  }

  private buildSliders() {
    const signRows = SIGNS.map(s => `<div class="gdSign"><b>${GESTURE_ZH[s]}</b>
      ${this.slider('minScore', TUNING.sign[s].minScore, '信心門檻', '辨識信心要高於這個值才算數', `sign.${s}.minScore`)}
      ${this.slider('holdMs', TUNING.sign[s].holdMs, '維持時間', '手勢要穩定維持多久才觸發', `sign.${s}.holdMs`)}</div>`).join('');
    const groups = GROUPS.map(g => `<h3>${g.title}</h3>` + g.rows.map(([k, l, h]) => this.slider(k, TUNING[k] as number, l, h, k)).join('')).join('');
    const box = $('gdSliders');
    box.innerHTML = `<h3>🔢 各手勢門檻</h3>${signRows}${groups}`;
    box.querySelectorAll<HTMLInputElement>('input[type=range]').forEach(inp => {
      inp.oninput = () => {
        const v = Number(inp.value), path = inp.dataset.path!.split('.');
        if (path[0] === 'sign') TUNING.sign[path[1] as TunedSign][path[2] as 'minScore' | 'holdMs'] = v;
        else (TUNING as any)[path[0]] = v;
        inp.nextElementSibling!.textContent = fmt(v) + (path[2] === 'holdMs' ? ' ms' : '');
      };
      // Persist on release (not every input tick); saveTuning also re-clamps linked pairs (fold > ext, full > dead).
      inp.onchange = () => { saveTuning(); };
    });
  }

  /** Per-frame live view. Time: O(landmarks) for the canvas + O(1) DOM writes at ~12 Hz. */
  private frame() {
    if (this.tab === 'gfx' && performance.now() - this.lastInfo > 500) { this.lastInfo = performance.now(); this.renderGfxNow(); }
    if (this.tab !== 'gest') return;
    const v = this.game.vision, c = this.game.controls;
    $('gdNoCam').classList.toggle('hidden', !!v);
    const cv = $('gdCam') as HTMLCanvasElement, g = cv.getContext('2d')!, W = cv.width, H = cv.height;
    g.fillStyle = '#2b2238'; g.fillRect(0, 0, W, H);
    if (v) {
      g.save(); g.translate(W, 0); g.scale(-1, 1);
      if (v.video.readyState >= 2) g.drawImage(v.video, 0, 0, W, H);
      g.restore();
      const ax = c.cal.palmX * W, ay = c.cal.palmY * H;
      g.strokeStyle = 'rgba(255,255,255,.8)'; g.setLineDash([5, 5]); g.lineWidth = 2;
      g.beginPath(); g.arc(ax, ay, TUNING.palmDead * W, 0, 7); g.stroke();
      g.strokeStyle = 'rgba(255,200,120,.6)'; g.beginPath(); g.arc(ax, ay, TUNING.palmFull * W, 0, 7); g.stroke(); g.setLineDash([]);
      v.latest.hands.forEach((h, i) => {
        const st = c.status.hands[i];
        g.fillStyle = st?.stable ? '#6dffb0' : '#ff8fc8';
        for (const p of h.landmarks) { g.beginPath(); g.arc((1 - p.x) * W, p.y * H, 3, 0, 7); g.fill(); }
        g.font = 'bold 16px sans-serif'; g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 3;
        const t = `${i + 1}: ${GESTURE_ZH[st?.label ?? 'NONE'] ?? ''}`;
        g.strokeText(t, h.x * W - 30, h.y * H - 40); g.fillText(t, h.x * W - 30, h.y * H - 40);
      });
    }
    const now = performance.now();
    if (now - this.lastInfo < 80) return;
    this.lastInfo = now;
    const hands = c.status.hands;
    $('gdHands').innerHTML = !v ? '' : hands.length ? hands.map((h, i) => {
      const pct = (x: number) => Math.max(0, Math.min(100, ((x - 0.5) / 0.5) * 100));
      const fingers = h.states.map((s, k) => `<span class="f${s}">${FINGER[k]}${s === 1 ? '✓' : s === 0 ? '✗' : '?'}</span>`).join('');
      const passed = h.score >= h.gate;
      return `<div class="gdHand"><div class="gh"><b>手 ${i + 1}</b> <span class="sg">${GESTURE_ZH[h.raw] ?? h.raw}</span>
          <small>MediaPipe：${esc(h.canned)}</small></div>
        <div class="gdBar ${passed ? 'ok' : 'no'}"><div style="width:${pct(h.score)}%"></div><i style="left:${pct(h.gate)}%"></i></div>
        <div class="gdNums">信心 <b>${h.score.toFixed(2)}</b> ／ 門檻 ${h.gate.toFixed(2)} ${passed ? '✅' : '❌ 未達門檻'}</div>
        <div class="gdFingers">${fingers}</div>
        <div class="gdBar hold"><div style="width:${h.hold * 100}%"></div></div>
        <div class="gdNums">${h.label === 'NONE' ? '—' : h.stable ? '✔ 已確認' : `維持中 ${Math.round(h.hold * 100)}%`}</div></div>`;
    }).join('') : '<div class="gdHand">看不到手：把手舉到鏡頭前</div>';
    const s = c.status;
    const meter = (icon: string, val: number, on: number) => `<div class="gdMeter"><span>${icon}</span><div class="gdBar ${val > on ? 'ok' : ''}"><div style="width:${Math.min(100, val * 100)}%"></div><i style="left:${Math.min(100, on * 100)}%"></i></div><small>${val.toFixed(2)} / ${on.toFixed(2)}</small></div>`;
    $('gdFace').innerHTML = !v ? '' : s.face
      ? meter('😮', s.jaw, c.jawOnT()) + meter('😲', s.brow, c.browOnT()) + meter('😊', s.smile, c.smileOnT())
        + `<div class="gdNums">↔️ 轉頭 ${s.yaw.toFixed(2)}（死區 ±${TUNING.yawDead.toFixed(2)}）${Math.abs(s.yaw) > TUNING.yawDead ? (s.yaw > 0 ? ' → 右轉' : ' ← 左轉') : ''}</div>`
      : '<div class="gdNums">找不到臉</div>';
    const log = c.firedLog.map(e => `<span>${GESTURE_ZH[e.e] ?? esc(e.e)} <small>${((now - e.t) / 1000).toFixed(1)}s</small></span>`).join('');
    $('gdLog').innerHTML = v ? `<div class="gdNums">辨識 ${v.fps} FPS · ${v.delegate} · 遊戲 ${this.game.stats.fps} FPS</div><div class="gdFired"><b>已觸發：</b>${log || '（還沒有）'}</div>` : '';
  }

  // ───────────── 💾 save tab ─────────────
  private current() {
    if (this.game.mode === 'play') this.game.save();   // export what's on screen, not the last 5 s autosave
    return localStore.load();
  }

  private renderSaveInfo() {
    const s = this.current();
    if (!s) { $('saveInfo').innerHTML = '目前沒有存檔'; return; }
    const m = summarize(s);
    $('saveInfo').innerHTML = `<b>目前存檔</b><br>職業：${m.cls}<br>主線完成 ${m.main} 章 · 寵物 ${m.pets} 隻 · 位置：${m.map}<br><small>最後存檔 ${m.when}</small>`;
  }

  private exportSave() {
    const s = this.current();
    if (!s) { this.msg('目前沒有存檔可以匯出。'); return; }
    downloadSave(s);
    this.msg('✅ 已下載存檔檔案，請保存在安全的地方。');
  }

  pickFile() {
    const inp = $('importFile') as HTMLInputElement;
    inp.value = '';   // allow re-picking the same file after a cancel
    inp.click();
  }

  private async readFile(inp: HTMLInputElement) {
    const f = inp.files?.[0];
    if (!f) return;
    if (f.size > MAX_IMPORT_BYTES) { this.msg('❌ 檔案太大，這不是本遊戲的存檔。', true); return; }
    const r = parseImport(await f.text());
    if (!r.ok) { this.msg('❌ ' + (r as { error: string }).error, true); return; }
    this.pending = r;
    const cur = localStore.load();
    const row = (t: string, s: ReturnType<typeof summarize> | null) => s
      ? `<tr><th>${t}</th><td>${s.cls}</td><td>${s.main} 章</td><td>${s.pets}</td><td>${s.map}</td><td><small>${s.when}</small></td></tr>`
      : `<tr><th>${t}</th><td colspan="5">（沒有存檔）</td></tr>`;
    $('impBody').innerHTML = `<p>檔案：<b>${esc(f.name.slice(0, 80))}</b>（存檔版本 v${r.fromVersion}${r.fromVersion < SAVE_VERSION ? '，會自動升級' : ''}）</p>
      <table class="impTable"><tr><th></th><th>職業</th><th>主線</th><th>寵物</th><th>位置</th><th>存檔時間</th></tr>${row('目前', cur ? summarize(cur) : null)}${row('匯入', summarize(r.save))}</table>
      ${r.warnings.length ? `<p class="warn">⚠️ ${[...new Set(r.warnings)].map(esc).join('、')}</p>` : ''}
      <p><b>匯入後目前的存檔會被取代，無法復原。</b>${cur ? '建議先按「匯出存檔」備份。' : ''}</p>`;
    $('importConfirm').classList.remove('hidden');
  }

  private commitImport() {
    const r = this.pending;
    if (!r?.ok) return;
    this.game.saveLocked = true;   // stop autosave from writing the old run over the import before the reload
    localStore.save(r.save);
    location.reload();
  }

  private msg(t: string, err = false) {
    // The title screen has no open settings panel, so surface errors there too.
    if (!this.isOpen) { this.open('save', this.game.mode === 'play' ? (this.game.paused ? 'pause' : 'play') : 'title'); }
    const el = $('saveMsg'); el.textContent = t; el.classList.toggle('err', err);
  }

  // ───────────── 🎨 graphics tab ─────────────
  private renderGfx() {
    const q = this.game.quality;
    const opts: [QualityMode, string, string][] = [['auto', '自動（建議）', '從最高開始，卡頓才降低'], ...PRESETS.map((p, i) => [i, p.name, presetDesc(i)] as [QualityMode, string, string])];
    $('gfxModes').innerHTML = opts.map(([m, n, d]) => `<label class="gfxOpt ${q.mode === m ? 'sel' : ''}"><input type="radio" name="gfx" value="${m}" ${q.mode === m ? 'checked' : ''}><b>${n}</b><small>${d}</small></label>`).join('');
    $('gfxModes').querySelectorAll<HTMLInputElement>('input').forEach(inp => inp.onchange = () => {
      q.setMode(inp.value === 'auto' ? 'auto' : Number(inp.value));
      this.renderGfx();
    });
    this.renderGfxNow();
  }

  private renderGfxNow() {
    const q = this.game.quality;
    $('gfxNow').innerHTML = `目前畫質：<b>${PRESETS[q.level].name}</b>${q.mode === 'auto' ? '（自動）' : '（固定）'} · 遊戲 ${this.game.stats.fps} FPS<br><small>${presetDesc(q.level)}</small>`
      + (q.history.length ? `<br><small>最近調整：${q.history.slice(-3).reverse().map(h => `${PRESETS[h.from].name}→${PRESETS[h.to].name}（${h.why}，${Math.round((performance.now() - h.at) / 1000)} 秒前）`).join('；')}</small>` : '');
  }
}

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(v < 0.2 ? 3 : 2));
function presetDesc(i: number) {
  const p = PRESETS[i];
  return `解析度 ×${p.pixelRatio.toFixed(2)} · 陰影 ${p.shadows ? p.shadowMap : '關'} · 光暈 ${p.bloom ? '開' : '關'} · 抗鋸齒 ${p.smaa ? '開' : '關'} · 草地 ${Math.round(p.grass * 100)}%`;
}
