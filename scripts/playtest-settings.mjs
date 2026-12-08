// Play-test for v1.8 settings: gesture debug panel + threshold persistence, save export/import validation,
// and FPS auto quality. Usage: node scripts/playtest-settings.mjs <baseUrl> <fake.y4m> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [base = 'http://localhost:4173/', y4m = '/tmp/media/fake.y4m', out = 'test-artifacts/settings'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required',
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`];
const browser = await chromium.launch({ args });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, permissions: ['camera'], acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !/XNNPACK/.test(m.text())) errors.push(`${m.type()}: ${m.text()}`); });
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
const g = (fn, arg) => page.evaluate(fn, arg);
const sleep = (ms) => page.waitForTimeout(ms);
const fail = [];
const check = (ok, msg) => { console.log(ok ? '  ✓' : '  ✗', msg); if (!ok) fail.push(msg); };

async function newGame(url, cam) {
  await page.goto(url);
  await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
  await page.click('#btnNew');
  if (await page.isVisible('#confirmNew')) await page.click('#btnConfirmYes');
  await page.click('#btnPick');
  await page.click(cam ? '#btnCam' : '#btnKb');
  if (cam) { await page.waitForSelector('#calib:not(.hidden)', { timeout: 120000 }); await page.click('#calSkip'); await sleep(300); await page.click('#calSkip'); }
  await page.waitForSelector('#tutorial:not(.hidden)', { timeout: 120000 });
  await g(() => { window.__game.maxDt = 0.2; window.__game.tutorial?.finish(true); });
  await sleep(500);
}

// ── 1) auto quality: full-quality boot on SwiftShader must step down by itself ──
console.log('[auto quality]');
await page.goto(base);
await g(() => localStorage.clear());
await newGame(base, false);
const q0 = await g(() => ({ mode: window.__game.quality.mode, first: window.__game.quality.history[0]?.from ?? window.__game.quality.level }));
check(q0.mode === 'auto' && q0.first === 0, `starts at max in auto mode (${JSON.stringify(q0)})`);
let lv = 0;
for (let i = 0; i < 40 && lv < 3; i++) { await sleep(1000); lv = await g(() => window.__game.quality.level); }
const q1 = await g(() => ({ lv: window.__game.quality.level, pr: window.__game.renderer.renderer.getPixelRatio(), shadow: window.__game.world.sun.castShadow, bloom: window.__game.renderer.bloom.enabled, fps: window.__game.quality.fps }));
check(q1.lv > 0, `stepped down under low FPS (${JSON.stringify(q1)})`);
await shot('01-auto-quality-toast');
await page.keyboard.press('Escape'); await sleep(200);
await page.click('#btnSettings'); await sleep(200);
await page.click('.tab[data-tab="gfx"]'); await sleep(700);
await shot('02-gfx-tab');
await page.click('.gfxOpt:nth-child(2)'); await sleep(500);   // fixed 極致
const q2 = await g(() => ({ lv: window.__game.quality.level, mode: window.__game.quality.mode, saved: localStorage.getItem('qt-quality') }));
check(q2.lv === 0 && q2.mode === 0 && q2.saved === '0', `manual 極致 sticks (${JSON.stringify(q2)})`);
await page.click('.gfxOpt:nth-child(1)'); await sleep(300);
check(await g(() => localStorage.getItem('qt-quality')) === 'auto', 'back to auto');
await page.click('#setClose');

// ── 2) save export / import ──
console.log('[save io]');
await page.click('#btnSettings'); await page.click('.tab[data-tab="save"]'); await sleep(300);
await shot('03-save-tab');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnExport')]);
const file = `${out}/${dl.suggestedFilename()}`;
await dl.saveAs(file);
const exp = JSON.parse(fs.readFileSync(file, 'utf8'));
check(exp.app === 'qt-gesture-rpg' && exp.save?.v === 4 && /gesture-quest-save-\d{8}-\d{4}\.json/.test(dl.suggestedFilename()), `export file ok (${dl.suggestedFilename()})`);
const imp = (name, obj) => { const p = `${out}/${name}`; fs.writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj)); return p; };
const tryImport = async (path) => {
  await g(() => { document.getElementById('saveMsg').textContent = ''; });
  await page.setInputFiles('#importFile', path);
  await page.waitForFunction(() => !document.getElementById('importConfirm').classList.contains('hidden') || document.getElementById('saveMsg').textContent, null, { timeout: 5000 });
  return { confirm: await page.isVisible('#importConfirm'), msg: await page.textContent('#saveMsg') };
};
let r = await tryImport(imp('bad.json', '{not json'));
check(!r.confirm && /JSON/.test(r.msg), `broken JSON rejected: ${r.msg}`);
r = await tryImport(imp('newer.json', { ...exp, save: { ...exp.save, v: 9 } }));
check(!r.confirm && /較新|版本/.test(r.msg), `newer version rejected: ${r.msg}`);
r = await tryImport(imp('other.json', { app: 'other-game', format: 1, save: exp.save }));
check(!r.confirm && /不是/.test(r.msg), `foreign file rejected: ${r.msg}`);
r = await tryImport(imp('proto.json', { ...exp, save: { ...exp.save, active: '__proto__', classes: JSON.parse('{"__proto__":{"level":50}}') } }));
check(!r.confirm, `__proto__ class rejected: ${r.msg}`);
// a v2 (old single-class) save must be migrated and previewed
const v2 = { v: 2, savedAt: Date.now(), player: { cls: 'rogue', level: 23, xp: 10, learned: { r_basic: 1, bogus_skill: 3 }, equipped: [null, null, null, null, null], potions: 7, kills: 99 }, world: { map: 'snowfield', x: 0, z: 150 }, quests: { active: {}, done: ['main1', 'main2', 'nope'], tracked: null }, bossKills: ['boss_slime'] };
r = await tryImport(imp('v2.json', v2));
check(r.confirm, 'old v2 save → confirmation dialog');
await shot('04-import-confirm');
const body = await page.textContent('#impBody');
check(/遊俠 Lv\.23/.test(body) && /v2/.test(body) && /冰晶雪原/.test(body), 'confirmation shows imported classes/version/map');
await page.click('#impNo'); await sleep(200);
const after = await g(() => JSON.parse(localStorage.getItem('qt-gesture-rpg-save')).active);
check(after !== 'rogue', 'cancel leaves the current save untouched');
// real import: our export with the hero bumped to Lv.37 and a pet
const mod = JSON.parse(JSON.stringify(exp)); const act = mod.save.active;
mod.save.classes[act].level = 37; mod.save.shared.pets.owned.mochi = { level: 12, xp: 0 }; mod.save.shared.pets.active = 'mochi';
r = await tryImport(imp('mod.json', mod));
check(r.confirm, 'valid export → confirmation');
await Promise.all([page.waitForEvent('load'), page.click('#impYes')]);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
const saved = await g(() => JSON.parse(localStorage.getItem('qt-gesture-rpg-save')));
check(saved.classes[act].level === 37 && saved.shared.pets.active === 'mochi', 'import replaced the save after reload');
check(await page.isVisible('#btnCont'), 'title offers 繼續冒險 after import');

// ── 3) gesture debug panel with the fake webcam ──
console.log('[gesture debug]');
await page.click('#btnCont');
await page.click('#btnCam');
await page.waitForSelector('#calib:not(.hidden)', { timeout: 120000 });
await page.waitForSelector('#help:not(.hidden)', { timeout: 120000 });
await page.click('#helpClose');
await g(() => { window.__game.maxDt = 0.2; });
check(await g(() => window.__game.player.level) === 37, 'continued at the imported level');
await page.keyboard.press('F2'); await sleep(300);
check(await page.isVisible('#settings') && await g(() => window.__game.paused), 'F2 opens the panel and pauses');
let seen = false;
for (let i = 0; i < 30 && !seen; i++) { await sleep(500); seen = await g(() => window.__game.controls.status.hands.length > 0 || window.__game.controls.status.face); }
await sleep(1500);
await shot('05-gesture-debug');
const hands = await g(() => document.querySelectorAll('.gdHand .gdFingers').length);
check(seen, `vision feeds the panel (hand cards: ${hands})`);
// threshold slider → TUNING + localStorage
await page.$eval('input[data-path="sign.ONE.minScore"]', el => { el.value = '0.9'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
await page.$eval('input[data-path="palmDead"]', el => { el.value = '0.12'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
const t = await g(() => JSON.parse(localStorage.getItem('qt-gesture-tuning')));
check(t?.sign?.ONE?.minScore === 0.9 && t.palmDead === 0.12, 'slider values persisted');
await page.$eval('.gdTune', el => el.scrollTop = 0);
await shot('06-gesture-sliders');
await page.keyboard.press('Escape'); await sleep(200);
check(!(await g(() => window.__game.paused)), 'Esc closes the panel and resumes');
await page.reload();
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
check(await g(() => JSON.parse(localStorage.getItem('qt-gesture-tuning')).sign.ONE.minScore) === 0.9, 'thresholds survive reload');
await page.click('#btnTitleSettings'); await page.click('.tab[data-tab="gest"]'); await sleep(300);
await page.click('#gdReset'); await sleep(200);
check(await g(() => localStorage.getItem('qt-gesture-tuning')) === null, 'reset clears stored thresholds');
await shot('07-title-settings-nocam');

console.log('errors:', errors.length ? errors : 'none');
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASS');
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
