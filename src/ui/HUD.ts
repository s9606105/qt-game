/**
 * MODULE: HUD
 * Purpose: DOM overlay — vitals, skill bar with cooldown sweeps, minimap, quest tracker, camera preview with
 *          landmark overlay, floating damage numbers / nameplates, toasts, skill book and help panels.
 * Use case: Game pushes state each frame; HUD never mutates game state except through explicit callbacks.
 */
import * as THREE from 'three';
import type { SkillDef } from '../game/data';
import { Player } from '../game/Player';
import { SLOT_BINDINGS, weightOf } from '../game/data';
import type { Controls } from '../input/Controls';
import type { Vision } from '../input/Vision';
import { TUNING } from '../input/tuning';

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
export const GESTURE_ZH: Record<string, string> = {
  OPEN: '✋ 移動', FIST: '✊ 攻擊', ONE: '☝️1 技能', TWO: '✌️2 技能', THREE: '🖖3 技能', SIX: '🤙6 技能',
  EIGHT: '🔫8 換目標', THUMB_UP: '👍 藥水', NONE: '…', MouthOpen: '😮 換目標', BrowUp: '😲 閃避', BOTH_UP: '🙌 大招！',
};

export class HUD {
  root = $('#hud');
  private labels = new Map<string, HTMLElement>();
  private labelLayer = $('#labels');
  private mini = $<HTMLCanvasElement>('#minimap');
  private camCanvas = $<HTMLCanvasElement>('#camPreview');
  /** Minimap ground colour: the current map's grass (sand in the dunes, snow on the snowfield…). */
  miniBg = 'rgba(160,220,140,.85)';
  onEquip: ((skillId: string, slot: number) => void) | null = null;

  show(on: boolean) { this.root.classList.toggle('hidden', !on); }

  /** Pet companion panel under the vitals; null hides it. */
  setPet(p: { name: string; level: number; hp: number; xp: number; resting: boolean; skill: string; color: string } | null) {
    const el = $('#petBar');
    el.classList.toggle('hidden', !p);
    if (!p) return;
    el.classList.toggle('resting', p.resting);
    $('#petName').textContent = `🐾 ${p.name} Lv.${p.level}${p.resting ? ' 💤' : ''}`;
    $('#petSkill').textContent = p.skill;
    $('#petHp').style.width = `${Math.round(p.hp * 100)}%`;
    $('#petXp').style.width = `${Math.min(100, p.xp * 100)}%`;
  }

  setVitals(p: { cls: string; color: string; level: number; hp: number; maxHp: number; mp: number; maxMp: number; xp: number; xpNext: number; potions: number; buffs: string[] }) {
    $('#lvl').textContent = `Lv.${p.level}`;
    $('#clsName').textContent = p.cls;
    $('#badge').style.background = p.color;
    $('#hpFill').style.width = `${(p.hp / p.maxHp) * 100}%`;
    $('#hpText').textContent = `${Math.ceil(p.hp)} / ${p.maxHp}`;
    $('#mpFill').style.width = `${(p.mp / p.maxMp) * 100}%`;
    $('#mpText').textContent = `${Math.floor(p.mp)} / ${p.maxMp}`;
    $('#xpFill').style.width = `${Math.min(100, (p.xp / p.xpNext) * 100)}%`;
    const pc = $('#potionCount'); if (pc) pc.textContent = `×${p.potions}`;
    $('#buffs').textContent = p.buffs.join(' ');
  }

  /** Builds the skill bar once per equip change. */
  buildSkillBar(basic: SkillDef, slots: (SkillDef | null)[], levels: Record<string, number>) {
    const bar = $('#skillbar');
    bar.innerHTML = '';
    const mk = (id: string, icon: string, name: string, bind: string, lv?: number) => {
      const d = document.createElement('div');
      d.className = 'slot'; d.dataset.id = id;
      d.innerHTML = `<div class="icon">${icon}</div><div class="cd"></div><div class="sname">${name}</div><div class="bind">${bind}</div>${lv && lv > 1 ? `<div class="slv">+${lv - 1}</div>` : ''}`;
      bar.appendChild(d);
    };
    mk('basic', '⚔️', basic.name, '✊ 握拳 / J');
    slots.forEach((s, i) => {
      const b = SLOT_BINDINGS[i];
      if (s) mk(s.id, s.icon, s.name, `${b.label} / ${b.key}`, levels[s.id]);
      else mk(`empty${i}`, '🔒', b.weight === 'ult' ? '大招欄' : '空欄位', `${b.label} / ${b.key}`);
    });
    mk('dodge', '💨', '翻滾閃避', '😲 挑眉 / Space');
    mk('target', '🎯', '切換目標', '🔫 比 8 / 😮 / Tab');
    mk('potion', '🧪', '回復藥水', '👍 讚 / R');
    const cnt = document.createElement('div'); cnt.id = 'potionCount'; cnt.className = 'slv';
    bar.lastElementChild!.appendChild(cnt);
  }

  setCooldowns(cds: Record<string, number>, mpOk: Record<string, boolean>) {
    for (const el of Array.from($('#skillbar').children) as HTMLElement[]) {
      const k = cds[el.dataset.id!] ?? 0;
      const cd = el.querySelector('.cd') as HTMLElement;
      cd.style.background = k > 0 ? `conic-gradient(rgba(30,20,50,.72) ${k * 360}deg, transparent 0)` : 'transparent';
      el.classList.toggle('nomp', mpOk[el.dataset.id!] === false);
    }
  }

  flashSlot(id: string) {
    const el = $(`#skillbar .slot[data-id="${id}"]`);
    if (!el) return;
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }

  /** ⭕ confirmation ring over the hero while a skill gesture is being held (movement never shows it). */
  chargeRing(screen: { x: number; y: number } | null, icon: string, p: number, slotId: string | null) {
    const el = $('#chargeRing');
    document.querySelectorAll('.slot.charging').forEach(s => s.classList.remove('charging'));
    if (!screen) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.classList.toggle('full', p >= 1);
    el.style.left = `${screen.x}px`; el.style.top = `${screen.y}px`;
    ($('#chargeArc') as unknown as SVGCircleElement).style.strokeDashoffset = String(264 * (1 - p));
    $('#chargeIcon').textContent = icon;
    if (slotId) $(`#skillbar .slot[data-id="${slotId}"]`)?.classList.add('charging');
  }

  bufferHint(text: string) { $('#bufferHint').textContent = text; }

  toast(html: string, cls = '') {
    const t = document.createElement('div');
    t.className = `toast ${cls}`; t.innerHTML = html;
    const box = $('#toasts');
    box.appendChild(t);
    while (box.children.length > 4) box.firstElementChild!.remove();
    setTimeout(() => t.remove(), 3600);
  }

  banner(text: string, sub = '') {
    const b = $('#banner');
    b.innerHTML = `<div class="big">${text}</div><div class="sub">${sub}</div>`;
    b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  }

  /** Floating combat text projected from world space. */
  floatText(world: THREE.Vector3, camera: THREE.Camera, text: string, cls = '') {
    const p = world.clone().project(camera);
    if (p.z > 1) return;
    const el = document.createElement('div');
    el.className = `float ${cls}`; el.textContent = text;
    el.style.left = `${(p.x * 0.5 + 0.5) * innerWidth + (Math.random() - 0.5) * 30}px`;
    el.style.top = `${(-p.y * 0.5 + 0.5) * innerHeight}px`;
    this.labelLayer.appendChild(el);
    setTimeout(() => el.remove(), 900);
  }

  /** Nameplates: create/update/remove per visible monster. Time: O(monsters) */
  nameplates(items: { id: string; pos: THREE.Vector3; name: string; level: number; hp: number; max: number; boss: boolean; show: boolean }[], camera: THREE.Camera) {
    const seen = new Set<string>();
    const v = new THREE.Vector3();
    for (const it of items) {
      if (!it.show) continue;
      v.copy(it.pos).project(camera);
      if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) continue;
      seen.add(it.id);
      let el = this.labels.get(it.id);
      if (!el) {
        el = document.createElement('div'); el.className = `plate${it.boss ? ' boss' : ''}`;
        el.innerHTML = `<div class="pn"></div><div class="pb"><div class="pf"></div></div>`;
        this.labelLayer.appendChild(el); this.labels.set(it.id, el);
      }
      (el.firstChild as HTMLElement).textContent = `Lv.${it.level} ${it.name}`;
      (el.querySelector('.pf') as HTMLElement).style.width = `${(it.hp / it.max) * 100}%`;
      el.style.transform = `translate(${(v.x * 0.5 + 0.5) * innerWidth}px, ${(-v.y * 0.5 + 0.5) * innerHeight}px) translate(-50%, -100%)`;
    }
    for (const [id, el] of this.labels) if (!seen.has(id)) { el.remove(); this.labels.delete(id); }
  }

  bossBar(b: { name: string; hp: number; max: number } | null) {
    const el = $('#bossbar');
    el.classList.toggle('hidden', !b);
    if (b) { $('#bossName').textContent = b.name; $('#bossFill').style.width = `${(b.hp / b.max) * 100}%`; }
  }

  quest(kind: string, text: string, dir: number | null, dist: number | null) {
    $('#questKind').textContent = kind;
    const qt = $('#questText');
    if (qt.innerHTML !== text) qt.innerHTML = text;
    const a = $('#questArrow');
    a.style.display = dir === null ? 'none' : 'block';
    if (dir !== null) a.style.transform = `rotate(${dir}rad)`;
    $('#questDist').textContent = dist === null ? '' : `${Math.round(dist)} m`;
  }

  setMapName(name: string, sub: string) { $('#mapName').innerHTML = `${name}<small>${sub}</small>`; }

  /** Fade to white while a map is generated; resolves once the screen is covered. */
  fade(on: boolean, text = '') {
    const f = $('#fade'); f.textContent = text; f.classList.toggle('on', on);
    return new Promise<void>(r => setTimeout(r, on ? 380 : 0));
  }

  // ── NPC dialogue ──
  dialogOpen = false;
  onDialogPick: ((i: number) => void) | null = null;
  /** @param opts labels; index i is chosen with 比 (i+1) / key (i+1) / click */
  dialog(d: { name: string; title: string; tag?: { text: string; side: boolean }; html: string; opts: string[] } | null) {
    const el = $('#dialog');
    this.dialogOpen = !!d;
    el.classList.toggle('hidden', !d);
    if (!d) return;
    $('#dlgName').textContent = d.name;
    $('#dlgTitle').innerHTML = d.title + (d.tag ? `<span class="tag${d.tag.side ? ' side' : ''}">${d.tag.text}</span>` : '');
    $('#dlgText').innerHTML = d.html;
    const box = $('#dlgOpts'); box.innerHTML = '';
    const signs = ['☝️ 比 1', '✌️ 比 2'];
    d.opts.forEach((o, i) => {
      const b = document.createElement('button'); if (i > 0) b.className = 'alt';
      b.innerHTML = `${o}<span class="g">${signs[i] ?? ''} / ${i + 1}</span>`;
      b.onclick = () => this.onDialogPick?.(i);
      box.appendChild(b);
    });
  }

  /** NPC/portal labels with quest markers. Time: O(items) */
  private tags = new Map<string, HTMLElement>();
  worldTags(items: { id: string; pos: THREE.Vector3; html: string; cls: string }[], camera: THREE.Camera) {
    const seen = new Set<string>(), v = new THREE.Vector3();
    for (const it of items) {
      v.copy(it.pos).project(camera);
      if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) continue;
      seen.add(it.id);
      let el = this.tags.get(it.id);
      if (!el) { el = document.createElement('div'); this.labelLayer.appendChild(el); this.tags.set(it.id, el); }
      el.className = `npcTag ${it.cls}`;
      if (el.dataset.h !== it.html) { el.innerHTML = it.html; el.dataset.h = it.html; }
      el.style.transform = `translate(${(v.x * 0.5 + 0.5) * innerWidth}px, ${(-v.y * 0.5 + 0.5) * innerHeight}px) translate(-50%, -100%)`;
    }
    for (const [id, el] of this.tags) if (!seen.has(id)) { el.remove(); this.tags.delete(id); }
  }

  // ── Quest log ──
  questLogOpen = false;
  onTrack: ((id: string) => void) | null = null;
  questLog(items: { id: string; title: string; side: boolean; tracked: boolean; lines: { text: string; done: boolean }[] }[] | null) {
    const el = $('#questlog');
    this.questLogOpen = !!items;
    el.classList.toggle('hidden', !items);
    if (!items) return;
    const body = $('#qlBody'); body.innerHTML = '';
    if (!items.length) body.innerHTML = '<div class="empty">目前沒有進行中的任務。去村子裡找頭上有「！」的人聊聊吧。</div>';
    for (const q of items) {
      const d = document.createElement('div'); d.className = `q${q.tracked ? ' tr' : ''}`;
      d.innerHTML = `<h4><span class="tag${q.side ? ' side' : ''}">${q.side ? '支線' : '主線'}</span>${q.title}${q.tracked ? ' 📍' : ''}</h4>` + q.lines.map(l => `<div class="${l.done ? 'ok' : ''}">・${l.text}</div>`).join('');
      d.onclick = () => this.onTrack?.(q.id);
      body.appendChild(d);
    }
  }

  /** Minimap: north-up, player-centred. Time: O(dots) */
  minimap(player: THREE.Vector3, yaw: number, camYaw: number, dots: { x: number; z: number; c: string; r?: number }[], route: { x: number; z: number }[] | null = null) {
    const c = this.mini, g = c.getContext('2d')!;
    const W = c.width, S = W / 2 / 70; // 70 m radius
    g.clearRect(0, 0, W, W);
    g.save(); g.beginPath(); g.arc(W / 2, W / 2, W / 2 - 2, 0, Math.PI * 2); g.clip();
    g.fillStyle = this.miniBg; g.globalAlpha = 0.9; g.fillRect(0, 0, W, W); g.globalAlpha = 1;
    for (const d of dots) {
      const x = W / 2 + (d.x - player.x) * S, y = W / 2 + (d.z - player.z) * S;
      g.fillStyle = d.c; g.beginPath(); g.arc(x, y, d.r ?? 3, 0, Math.PI * 2); g.fill();
    }
    // 大地圖 auto-walk route: dashed line + flag at its end
    if (route?.length) {
      g.strokeStyle = '#ff4f8f'; g.lineWidth = 3; g.setLineDash([6, 5]); g.lineCap = 'round';
      g.beginPath(); g.moveTo(W / 2, W / 2);
      for (const q of route) g.lineTo(W / 2 + (q.x - player.x) * S, W / 2 + (q.z - player.z) * S);
      g.stroke(); g.setLineDash([]);
      const e = route[route.length - 1];
      g.font = '16px sans-serif'; g.textAlign = 'center';
      g.fillText('🚩', W / 2 + (e.x - player.x) * S + 4, W / 2 + (e.z - player.z) * S - 2);
    }
    // view cone + player arrow
    g.translate(W / 2, W / 2);
    g.fillStyle = 'rgba(255,255,255,.25)'; g.beginPath(); g.moveTo(0, 0);
    g.arc(0, 0, 40, -camYaw - Math.PI / 2 - 0.6 + Math.PI, -camYaw - Math.PI / 2 + 0.6 + Math.PI); g.fill();
    g.rotate(-yaw + Math.PI);
    g.fillStyle = '#ff5c8a'; g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, -8); g.lineTo(6, 6); g.lineTo(0, 3); g.lineTo(-6, 6); g.closePath(); g.fill(); g.stroke();
    g.restore();
  }

  /** Camera preview: mirrored video + hand/face landmarks + recognised labels + expression meters. */
  drawCamera(vision: Vision | null, controls: Controls) {
    const wrap = $('#camWrap');
    if (!vision) { wrap.classList.add('hidden'); return; }
    wrap.classList.remove('hidden');
    const c = this.camCanvas, g = c.getContext('2d')!;
    const W = c.width, H = c.height;
    g.save(); g.translate(W, 0); g.scale(-1, 1);
    if (vision.video.readyState >= 2) g.drawImage(vision.video, 0, 0, W, H);
    g.restore();
    g.fillStyle = 'rgba(40,20,60,.18)'; g.fillRect(0, 0, W, H);
    // joystick anchor + dead-zone
    const ax = controls.cal.palmX * W, ay = controls.cal.palmY * H;
    g.strokeStyle = 'rgba(255,255,255,.7)'; g.setLineDash([4, 4]); g.lineWidth = 1.5;
    g.beginPath(); g.arc(ax, ay, TUNING.palmDead * W, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
    const f = vision.latest;
    for (const h of f.hands) {
      g.fillStyle = '#ff8fc8';
      for (const p of h.landmarks) { g.beginPath(); g.arc((1 - p.x) * W, p.y * H, 2.2, 0, Math.PI * 2); g.fill(); }
      g.strokeStyle = '#ffffff'; g.lineWidth = 2; g.beginPath(); g.moveTo(ax, ay); g.lineTo(h.x * W, h.y * H); g.stroke();
    }
    if (f.face) {
      g.fillStyle = 'rgba(160,230,255,.8)';
      for (let i = 0; i < f.face.landmarks.length; i += 6) { const p = f.face.landmarks[i]; g.fillRect((1 - p.x) * W, p.y * H, 1.5, 1.5); }
    }
    const st = controls.status;
    $('#gestLabel').textContent = st.hands.length ? st.hands.map(h => `${GESTURE_ZH[h.label] ?? h.label}${h.stable ? '' : '…'}`).join('  ') : '看不到手';
    const bar = (id: string, v: number) => (($(id) as HTMLElement).style.width = `${Math.min(100, v * 100)}%`);
    bar('#mJaw', st.jaw); bar('#mBrow', st.brow); bar('#mSmile', st.smile);
    $('#faceState').textContent = st.face ? `臉部 ✓  轉頭 ${st.yaw > TUNING.yawDead ? '→' : st.yaw < -TUNING.yawDead ? '←' : '·'}` : '找不到臉';
    $('#visFps').textContent = `${vision.fps} fps · ${vision.delegate}`;
    if (st.fired) { this.toast(`<b>${GESTURE_ZH[st.fired] ?? st.fired}</b>`, 'gesture'); st.fired = ''; }
  }

  private ultTimer = 0;
  /**
   * Boss-ultimate warning: big banner with the move name, a how-to-survive hint and a countdown bar;
   * 大招 also pulses the screen edges red. Shown for exactly the warning time.
   */
  ultWarn(kind: 'small' | 'big', title: string, hint: string, secs: number, note = '') {
    const el = $('#ultWarn');
    el.innerHTML = `<div class="uk">${kind === 'big' ? '⚠ 大招' : '⚠ 小招'}</div><div class="ut">${title}</div><div class="uh">${hint}</div>${note ? `<div class="un">${note}</div>` : ''}<div class="ub"><div style="animation-duration:${secs}s"></div></div>`;
    el.className = `show ${kind}`;
    document.body.classList.toggle('ultBig', kind === 'big');
    clearTimeout(this.ultTimer);
    this.ultTimer = window.setTimeout(() => { el.className = ''; document.body.classList.remove('ultBig'); }, secs * 1000 + 250);
  }

  /** Drop any pending ult banner (map change: the boss that cast it is gone). */
  ultClear() { clearTimeout(this.ultTimer); $('#ultWarn').className = ''; document.body.classList.remove('ultBig'); }

  /** Skill book: learned skills (click to pick) and 4 slots (click to equip). */
  openSkillBook(all: SkillDef[], learned: Record<string, number>, equipped: (string | null)[]) {
    const p = $('#skillbook');
    p.classList.remove('hidden');
    let picked: string | null = null;
    const list = $('#sbList'), slots = $('#sbSlots');
    const render = () => {
      list.innerHTML = all.map(s => {
        const lv = learned[s.id];
        const tier = (s.tier === 0 ? '初始' : s.tier === 5 ? '轉職技能' : s.tier === 6 ? '掉落 T6（Lv.70+ 地圖）' : s.tier === 4 ? '掉落 T4（Lv.30+ 地圖）' : `掉落 T${s.tier}`) + ' · ' + ({ light: '輕技能', mid: '中技能', ult: '大招' } as const)[weightOf(s)];
        return lv ? `<div class="sb ${picked === s.id ? 'picked' : ''}" data-id="${s.id}"><span class="i">${s.icon}</span><b>${s.name}</b> <small>Lv${lv} · ${tier} · MP${s.mp} · CD${s.cd}s</small><p>${s.desc}</p></div>`
          : `<div class="sb locked"><span class="i">❔</span><b>？？？</b> <small>${tier}</small><p>擊敗怪物有機率掉落此技能卷軸。</p></div>`;
      }).join('');
      slots.innerHTML = equipped.map((id, i) => {
        const s = all.find(x => x.id === id);
        const ok = picked ? Player.fits(picked, i) : true;
        return `<div class="sbs ${ok ? '' : 'no'}" data-slot="${i}"><div>${SLOT_BINDINGS[i].label}</div><div class="i">${s ? s.icon : '—'}</div><div>${s ? s.name : '空'}</div></div>`;
      }).join('');
      list.querySelectorAll<HTMLElement>('.sb[data-id]').forEach(el => el.onclick = () => { picked = el.dataset.id!; render(); });
      slots.querySelectorAll<HTMLElement>('.sbs').forEach(el => el.onclick = () => {
        if (!picked) return;
        if (!Player.fits(picked, Number(el.dataset.slot))) { this.toast('大招只能放在 🙌 雙手欄，一般技能不能放進大招欄'); return; }
        this.onEquip?.(picked, Number(el.dataset.slot));
        picked = null; render();
      });
    };
    render();
  }
  closeSkillBook() { $('#skillbook').classList.add('hidden'); }
  get skillBookOpen() { return !$('#skillbook').classList.contains('hidden'); }
  toggleHelp(on?: boolean) { $('#help').classList.toggle('hidden', on === undefined ? undefined : !on); }
  death(on: boolean, sec = 0) { $('#death').classList.toggle('hidden', !on); $('#deathSec').textContent = String(Math.ceil(sec)); }
}
