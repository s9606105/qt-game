/**
 * MODULE: main
 * Purpose: App flow — boot → title → class pick (live 3D preview) → control mode → camera calibration → play.
 * Use case: Entry point loaded by index.html.
 */
import { rollItem } from './game/gear';
import { routeTo } from './world/maps';
import './style.css';
import { Game } from './game/Game';
import { localStore } from './game/Save';
import { CLASSES, skillsOf, type ClassId } from './game/data';
import { Vision } from './input/Vision';
import { loadModel } from './core/assets';
import { Tutorial } from './game/Tutorial';
import { SettingsPanel } from './ui/Settings';
import { Backpack } from './ui/Backpack';
import { WorldMap } from './ui/WorldMap';
import { Dungeons } from './ui/Dungeons';

const $ = (id: string) => document.getElementById(id)!;
const show = (id: string, on = true) => $(id).classList.toggle('hidden', !on);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

let game: Game;
let picked: ClassId = 'knight';
let continuing = false;
let settings: SettingsPanel;
let backpack: Backpack;
let worldMap: WorldMap;
let dungeons: Dungeons;

async function boot() {
  try {
    game = new Game($('game') as HTMLCanvasElement);
  } catch (e) {
    $('bootText').textContent = '你的瀏覽器不支援 WebGL2，請改用最新版 Chrome / Edge。';
    throw e;
  }
  (window as any).__game = game;   // test/debug hook (used by the automated play-test)
  (window as any).__test = { rollItem, routeTo };   // pure helpers for play-tests (drop tables, portal graph)
  settings = new SettingsPanel(game);
  backpack = new Backpack(game);
  worldMap = new WorldMap(game);
  dungeons = new Dungeons(game);
  // 比 1 / 比 2 while one of these pausing panels is open
  game.pausedIntent = it => { worldMap.intent(it) || dungeons.intent(it); };
  (window as any).__wm = worldMap; (window as any).__dg = dungeons;
  (window as any).__bag = backpack;
  (window as any).__settings = settings;
  const loop = () => { game.tick(); requestAnimationFrame(loop); };
  loop();
  $('bootText').textContent = '載入角色模型…';
  // Warm the cache for all heroes + common monsters so class switching & first spawns are instant.
  await Promise.all([...Object.values(CLASSES).map(c => loadModel(c.model)), loadModel('Skeleton_Minion')]);
  await game.preview(picked);
  show('boot', false);
  show('title');
  if (localStore.load()) show('btnCont');
}

/** v2.3 classes get a NEW badge on the picker so returning players notice them. */
const NEW_CLASSES = new Set<ClassId>(['summoner', 'healer']);

function buildClassCards() {
  const wrap = $('classCards');
  wrap.innerHTML = Object.values(CLASSES).map(c => {
    const st = skillsOf(c.id).filter(s => s.starter).map(s => `${s.icon}${s.name}`).join('、');
    return `<div class="ccard ${c.id === picked ? 'sel' : ''}" data-id="${c.id}" style="border-left: 10px solid ${c.color}">
      <span class="cn">${c.name}</span><span class="ce">${c.en}</span>
      <p>${c.desc}</p><div class="sk">初始技能：${st}${c.passive ? `<br>被動：${c.passive}` : ''}</div>${NEW_CLASSES.has(c.id) ? '<span class="cnew">NEW</span>' : ''}</div>`;
  }).join('');
  wrap.querySelectorAll<HTMLElement>('.ccard').forEach(el => el.onclick = async () => {
    picked = el.dataset.id as ClassId;
    buildClassCards();
    await game.preview(picked);
  });
}

const goNew = () => { continuing = false; show('confirmNew', false); show('title', false); show('classSel'); buildClassCards(); };
// Overwriting is irreversible (one save slot holding every class), so ask first and say exactly what is lost.
$('btnNew').onclick = () => {
  const s = localStore.load();
  if (!s) { goNew(); return; }
  const list = (Object.keys(s.classes) as ClassId[]).map(c => `${CLASSES[c].name} Lv.${s.classes[c]!.level}`).join('、');
  $('confirmText').innerHTML = `目前的存檔：<b>${list}</b>，主線完成 ${s.quests.done.filter(q => q.startsWith('main')).length} 章。<br>開始新冒險會<b>刪除所有職業的進度</b>，而且無法復原。`;
  show('confirmNew');
};
$('btnConfirmNo').onclick = () => show('confirmNew', false);
$('btnConfirmYes').onclick = goNew;
$('btnCont').onclick = async () => {
  const s = localStore.load()!;
  continuing = true; picked = s.active;
  await game.preview(picked);
  show('title', false); show('ctrlSel');
};
$('btnBack').onclick = () => { show('classSel', false); show('title'); };
$('btnPick').onclick = () => { show('classSel', false); show('ctrlSel'); };

$('btnKb').onclick = async () => { show('ctrlSel', false); await enterGame(); };
$('btnCam').onclick = async () => {
  const status = $('ctrlStatus');
  const v = new Vision();
  try {
    await v.init(s => (status.textContent = s));
  } catch (e) {
    console.error(e);
    status.textContent = '⚠️ 無法開啟攝影機或載入模型，已改用鍵盤滑鼠模式。（' + ((e as Error).message || e) + '）';
    await wait(2500);
    show('ctrlSel', false); await enterGame();
    return;
  }
  game.vision = v;
  game.controls.visionOn = true;
  v.onFrame = f => game.controls.onVision(f);
  v.start();
  show('ctrlSel', false);
  await calibrate(v);
  await enterGame();
};

/** Two-step calibration: neutral face baseline, then the palm "joystick centre" where the player's hand rests naturally. */
async function calibrate(v: Vision) {
  show('calib');
  const cv = $('calCanvas') as HTMLCanvasElement, g = cv.getContext('2d')!;
  let drawing = true;
  const draw = () => {
    if (!drawing) return;
    g.save(); g.translate(cv.width, 0); g.scale(-1, 1); g.drawImage(v.video, 0, 0, cv.width, cv.height); g.restore();
    for (const h of v.latest.hands) { g.fillStyle = '#ff8fc8'; for (const p of h.landmarks) { g.beginPath(); g.arc((1 - p.x) * cv.width, p.y * cv.height, 3, 0, 7); g.fill(); } }
    requestAnimationFrame(draw);
  };
  draw();
  let skip = false;
  $('calSkip').onclick = () => { skip = true; };
  // Each step only advances while the face/palm is actually seen, but never blocks forever (maxMs) → defaults are used.
  const prog = async (ms: number, text: string, cond: () => boolean = () => true, maxMs = 9000) => {
    $('calText').innerHTML = text;
    skip = false;
    let t = 0, last = performance.now();
    const t0 = last;
    while (t < ms && performance.now() - t0 < maxMs && !skip) {
      await wait(50);
      const now = performance.now();
      if (cond()) t += Math.min(200, now - last);   // real time, so a slow frame rate can't stall calibration
      last = now;
      $('calFill').style.width = `${(t / ms) * 100}%`;
    }
    return t >= ms;
  };
  $('calTitle').textContent = '步驟 1／2：放鬆表情';
  game.controls.beginCalibration();
  const okFace = await prog(2500, '請正對鏡頭，<b>放鬆、面無表情</b>，記錄你的自然表情…', () => !!v.latest.face);
  game.controls.finishCalibration();
  if (!okFace) { $('calText').innerHTML = '⚠️ 沒有清楚看到臉，將使用預設值（可在暫停選單重新校正）'; await wait(1500); }
  $('calTitle').textContent = '步驟 2／2：手掌中心點';
  $('calRing').style.display = 'block';
  const xs: number[] = [], ys: number[] = [];
  await prog(1800, '把<b>張開的手掌 ✋（數字 5）</b> 舉到胸前「最舒服的位置」並保持不動，這裡會成為移動搖桿的中心。', () => {
    const h = v.latest.hands.find(h => h.gesture === 'OPEN');
    if (h) { xs.push(h.x); ys.push(h.y); }
    return !!h;
  });
  if (xs.length <= 5) { $('calText').innerHTML = '⚠️ 沒有偵測到張開的手掌，搖桿中心使用預設位置'; await wait(1500); }
  if (xs.length > 5) {
    const med = (a: number[]) => a.slice().sort((p, q) => p - q)[a.length >> 1];
    // Clamp so the anchor never sits near the frame edge (would make one direction unreachable).
    game.controls.cal.palmX = Math.min(0.7, Math.max(0.3, med(xs)));
    game.controls.cal.palmY = Math.min(0.72, Math.max(0.35, med(ys)));
  }
  $('calRing').style.display = 'none';
  $('calText').innerHTML = '校正完成！🎉';
  await wait(600);
  drawing = false;
  show('calib', false);
}

async function enterGame() {
  await game.start(picked, continuing);
  // New players go straight into the hands-on training ground; returning players get the cheat-sheet.
  if (!continuing) startTutorial();
  else { show('help'); game.paused = true; }
}

function startTutorial() {
  game.tutorial?.finish(true);
  const t = new Tutorial(game, () => { if (game.tutorial === t) game.tutorial = null; });
  game.tutorial = t;
  t.start();
}
$('btnTut').onclick = () => { show('pause', false); game.paused = false; startTutorial(); };

$('helpClose').onclick = () => { show('help', false); game.paused = false; };
$('btnHelp').onclick = () => { show('help'); game.paused = true; };
$('btnBook').onclick = () => { const p = game.player; if (game.hud.skillBookOpen) game.hud.closeSkillBook(); else game.hud.openSkillBook(p.skillPool, p.learned, p.equipped); };
$('sbClose').onclick = () => game.hud.closeSkillBook();
const toggleLog = () => { if (game.hud.questLogOpen) game.hud.questLog(null); else game.openQuestLog(); };
$('btnLog').onclick = toggleLog;
/** Only one pausing panel at a time: opening one closes the others. */
const openOnly = (which: 'map' | 'dungeon') => {
  if (which === 'map') { dungeons.close(); backpack.close(); worldMap.toggle(); }
  else { worldMap.close(); backpack.close(); dungeons.toggle(); }
};
$('btnMap').onclick = () => openOnly('map');
$('mapWrap').onclick = () => openOnly('map');
$('btnDungeon').onclick = () => openOnly('dungeon');
$('qlClose').onclick = () => game.hud.questLog(null);
const pause = (on: boolean) => { if (game.mode !== 'play') return; game.paused = on; show('pause', on); };
$('btnPause').onclick = () => pause(true);
$('btnResume').onclick = () => pause(false);
$('btnTitle').onclick = () => { game.save(); location.reload(); };
$('btnBag').onclick = () => backpack.toggle();
$('btnSettings').onclick = () => settings.open('gest', 'pause');
$('btnTitleSettings').onclick = () => settings.open('gfx', 'title');
$('btnTitleImport').onclick = () => settings.pickFile();
$('btnRecal').onclick = async () => { if (!game.vision) { pause(false); return; } show('pause', false); await calibrate(game.vision); game.paused = false; };
window.addEventListener('keydown', e => {
  if (e.key === 'F2' && game?.mode === 'play') {
    e.preventDefault();
    if (settings.isOpen) settings.close(); else settings.open('gest', game.paused ? 'pause' : 'play');
    return;
  }
  if (e.key === 'Escape' && !$('importConfirm').classList.contains('hidden')) { show('importConfirm', false); return; }
  if (e.key === 'Escape' && settings?.isOpen) { settings.close(); return; }
  if (settings?.isOpen) return;   // panel owns the keyboard (sliders use arrow keys)
  if (e.key === 'Escape' && backpack?.isOpen) { backpack.close(); return; }
  if (e.key === 'Escape' && worldMap?.isOpen) { worldMap.close(); return; }
  if (e.key === 'Escape' && dungeons?.isOpen) { dungeons.close(); return; }
  const k = e.key.toLowerCase(), free = game?.mode === 'play' && $('help').classList.contains('hidden') && $('pause').classList.contains('hidden') && !backpack?.isOpen;
  if (k === 'm' && free && !dungeons.isOpen) { openOnly('map'); return; }
  if (k === 'u' && free && !worldMap.isOpen) { openOnly('dungeon'); return; }
  // 1 / 2 reach the panels through Controls → game.pausedIntent, same path as the 比 1 / 比 2 gestures
  if (worldMap?.isOpen || dungeons?.isOpen) return;
  if (e.key.toLowerCase() === 'b' && game?.mode === 'play' && $('help').classList.contains('hidden') && $('pause').classList.contains('hidden')) { backpack.toggle(); return; }
  if (backpack?.isOpen) return;
  if (e.key.toLowerCase() === 'h' && game?.mode === 'play') {
    const open = $('help').classList.contains('hidden');
    show('help', open); show('pause', false); game.paused = open;
  }
  if (e.key === 'Escape') {
    if (!$('help').classList.contains('hidden')) { show('help', false); game.paused = false; }
    else if (game.hud.skillBookOpen) game.hud.closeSkillBook();
    else if (game.hud.questLogOpen) game.hud.questLog(null);
    else pause(!game.paused);
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && game?.mode === 'play' && !game.paused && !settings.isOpen) pause(true); });

boot();
