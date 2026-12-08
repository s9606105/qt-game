// Play-test for maps / NPC dialogue / quests / save: keyboard only, headless Chromium (SwiftShader).
// Usage: node scripts/playtest-maps.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/maps'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(`error: ${m.text()}`); });
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
const g = (fn, arg) => page.evaluate(fn, arg);
const sleep = (ms) => page.waitForTimeout(ms);
const state = () => g(() => { const G = window.__game, q = G.quests.state; return { map: G.map.id, pos: [G.player.pos.x.toFixed(1), G.player.pos.z.toFixed(1)], lv: G.player.level, active: JSON.stringify(q.active), done: q.done.join(','), tracked: q.tracked, dialog: document.querySelector('#dialog').classList.contains('hidden') ? null : document.querySelector('#dlgText').innerText.slice(0, 60), quest: document.querySelector('#questText').innerText.replace(/\n/g, ' | ') }; });
const mem = () => g(() => { const i = window.__game.renderer.renderer.info.memory; return { geo: i.geometries, tex: i.textures, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : -1, monsters: window.__game.monsters.length }; });
const tp = (x, z) => g(([x, z]) => { const p = window.__game.player; p.pos.set(x, 0, z); }, [x, z]);
const walkTo = async (x, z) => { await tp(x, z); await sleep(1200); };

await page.goto(url);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await page.click('#btnNew');
await page.click('.ccard[data-id="knight"]'); await sleep(1500);
await page.click('#btnPick'); await sleep(300);
await page.click('#btnKb');
await page.waitForSelector('#tutorial:not(.hidden)', { timeout: 60000 });
await g(() => { window.__game.maxDt = 0.2; });
await page.click('#tutSkip'); await sleep(800);
console.log('start', await state(), await mem());
await shot('01-village');

// ── talk to the elder: 3 pages then accept ──
await walkTo(-7, -4.5);
console.log('near elder', await state());
await shot('02-elder-dialog');
for (let i = 0; i < 3; i++) { await page.keyboard.press('1'); await sleep(500); }
console.log('after accept', await state());
// side quest from florist
await walkTo(15, -5.5); for (let i = 0; i < 2; i++) { await page.keyboard.press('1'); await sleep(500); }
console.log('florist', await state());
// kid → cat quest
await walkTo(-12, 7.5); for (let i = 0; i < 2; i++) { await page.keyboard.press('1'); await sleep(500); }
console.log('kid', await state());
await walkTo(0, 9); await page.keyboard.press('l'); await sleep(500); await shot('03-questlog'); await page.keyboard.press('l');

// ── travel east → meadow ──
const t0 = Date.now();
await walkTo(57, 0);
await page.waitForFunction(() => window.__game.map.id === 'meadow' && !window.__game.traveling, null, { timeout: 60000 });
console.log('travel ms', Date.now() - t0, await state(), await mem());
await sleep(2000); await shot('04-meadow');
// kill slimes: spawn near and one-shot
for (let k = 0; k < 14; k++) {
  await g(async () => { const G = window.__game, p = G.player.pos; const m = await G.spawnMonster('slime_g', p.clone().add(new p.constructor(3, 0, 0)), 0); });
  await sleep(500);
  await g(() => { const G = window.__game; for (const m of G.monsters) if (m.alive && m.pos.distanceTo(G.player.pos) < 8) { m.hp = 1; } });
  await page.keyboard.down('j'); await sleep(900); await page.keyboard.up('j');
}
console.log('after slimes', await state());
// cat
await walkTo(40, 93.5); await sleep(500);
console.log('cat', await state());
await shot('05-cat');
await page.keyboard.press('1'); await sleep(300);
// back to village
await walkTo(-177, 0);
await page.waitForFunction(() => window.__game.map.id === 'village' && !window.__game.traveling, null, { timeout: 60000 });
console.log('back', await state(), await mem());
await walkTo(-7, -4.5); await sleep(300); await shot('06-turnin');
for (let i = 0; i < 3; i++) { await page.keyboard.press('1'); await sleep(500); }
console.log('after turn-in elder', await state());
await walkTo(0, 9); await walkTo(-12, 7.5); for (let i = 0; i < 3; i++) { await page.keyboard.press('1'); await sleep(500); }
console.log('after kid', await state());

// ── memory: bounce between maps a few times ──
// The forest is level-gated (Lv.4, since v1.5); make sure the hero may enter regardless of how much XP this run earned.
await g(() => { const p = window.__game.player; if (p.level < 4) { p.level = 4; p.xp = 0; } });
for (let r = 0; r < 3; r++) {
  await walkTo(0, -57);
  await page.waitForFunction(() => window.__game.map.id === 'forest' && !window.__game.traveling, null, { timeout: 60000 });
  await sleep(1500);
  if (r === 0) await shot('07-forest');
  await walkTo(0, 169);
  await page.waitForFunction(() => window.__game.map.id === 'village' && !window.__game.traveling, null, { timeout: 60000 });
  await sleep(800);
  console.log('round', r, await mem());
}
// graveyard view
await g(() => window.__game.enterMap('graveyard', [0, 142]));
await sleep(2500); await shot('08-graveyard');
// ── save / reload / continue ──
await g(() => window.__game.save());
const saved = await g(() => localStorage.getItem('qt-gesture-rpg-save'));
console.log('save bytes', saved.length, saved.slice(0, 200));
await page.reload();
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
console.log('continue visible', await g(() => !document.getElementById('btnCont').classList.contains('hidden')));
await page.click('#btnCont'); await sleep(1500);
await page.click('#btnKb'); await sleep(4000);
await g(() => { document.getElementById('helpClose')?.click(); });
await sleep(1000);
console.log('after continue', await state());
await shot('09-continue');
console.log('ERRORS', errors.length); for (const e of [...new Set(errors)].slice(0, 30)) console.log(' ', e);
await browser.close();
