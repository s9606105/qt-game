// Automated play-test: drives the real build in headless Chromium with a fake webcam (y4m) and keyboard input.
// Usage: node scripts/playtest.mjs <url> <fake.y4m|-> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [url = 'http://localhost:4173/', y4m = '-', out = 'test-artifacts'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
if (y4m !== '-') args.push('--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`);
const browser = await chromium.launch({ args });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, permissions: ['camera'] });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
const g = (fn, arg) => page.evaluate(fn, arg);
const sleep = (ms) => page.waitForTimeout(ms);

await page.goto(url);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await sleep(1500); await shot('01-title');
await page.click('#btnNew');
await page.click('.ccard[data-id="mage"]'); await sleep(2500); await shot('02-class-mage');
await page.click('#btnPick');
await sleep(300); await shot('03-ctrl');
if (y4m !== '-') {
  await page.click('#btnCam');
  await page.waitForSelector('#calib:not(.hidden)', { timeout: 120000 });
  await sleep(1500); await shot('04-calib');
  await page.waitForSelector('#tutorial:not(.hidden)', { timeout: 120000 });
} else {
  await page.click('#btnKb');
  await page.waitForSelector('#tutorial:not(.hidden)', { timeout: 60000 });
}
await g(() => { window.__game.maxDt = 0.2; });
await sleep(1500); await shot('05-tutorial');
if (y4m !== '-') await g(() => { const G = window.__game; window.__seen = {}; G.vision.onFrame = (f) => { G.controls.onVision(f); for (const h of f.hands) { const k = `${h.canned}->${h.gesture}(${h.states.join('')})`; window.__seen[k] = (window.__seen[k] || 0) + 1; } }; });
// ── training ground, driven by keyboard ──
const tut = () => g(() => window.__game.tutorial ? window.__game.tutorial.i : 'done');
const until = async (target, act, max = 40) => { for (let k = 0; k < max && (await tut()) === target; k++) await act(); };
await until(0, async () => { await page.keyboard.down('w'); await sleep(600); await page.keyboard.up('w'); });
console.log('tut after move', await tut());
await until(1, async () => { await page.keyboard.down('j'); await sleep(700); await page.keyboard.up('j'); });
await shot('05b-tutorial-attack');
for (const [step, key] of [[2, '1'], [3, '2'], [4, '3'], [5, '4'], [6, '5'], [7, 'Tab'], [8, ' ']]) await until(step, async () => { await page.keyboard.press(key); await sleep(900); });
await g(() => { window.__game.player.hp = 10; });
await until(9, async () => { await page.keyboard.press('r'); await sleep(900); });
await until(10, async () => { await page.keyboard.down('e'); await sleep(700); await page.keyboard.up('e'); });
console.log('tut final', await tut());
await sleep(1000); await shot('06-tutorial-done');
// ── input buffer: skill pressed mid-attack must still fire ──
const buf = await g(async () => {
  const G = window.__game, p = G.player; p.mp = 999; Object.keys(p.cooldowns).forEach(k => p.cooldowns[k] = 0);
  const sid = p.equipped[0];
  return { sid };
});
await page.keyboard.down('j'); await sleep(150); await page.keyboard.press('1'); await sleep(250); await page.keyboard.up('j');
await sleep(1500);
console.log('buffer test: skill cooldown set =', await g((sid) => window.__game.player.cooldowns[sid] > 0, buf.sid));

const info = () => g(() => { const G = window.__game; const p = G.player; return { fps: G.stats.fps, lv: p.level, xp: p.xp, hp: Math.round(p.hp), mp: Math.round(p.mp), pos: [p.pos.x.toFixed(1), p.pos.z.toFixed(1)], monsters: G.monsters.length, alive: G.monsters.filter(m => m.alive).length, learned: Object.keys(p.learned), kills: p.kills, map: G.map.id, quests: JSON.stringify(G.quests.state.active), vision: G.controls.status, visFps: G.vision?.fps, delegate: G.vision?.delegate }; });
console.log('start', JSON.stringify(await info()));

// walk forward for 2.5s
await page.keyboard.down('w'); await sleep(2500); await page.keyboard.up('w');
console.log('after walk', JSON.stringify(await info()));
await shot('07-walk');

// travel to the meadow and fight with keyboard
await g(() => window.__game.enterMap('meadow', [-60, 10]));
await g(() => { const G = window.__game; G.player.invulnUntil = G.now + 1e9; });
await sleep(4000);
for (let round = 0; round < 12; round++) {
  // pull a monster next to us to guarantee engagement
  await g(() => { const G = window.__game; const p = G.player.pos; const m = G.monsters.find(m => m.alive && m.root.parent && !m.def.boss); if (m) { m.pos.set(p.x + 3, 0, p.z + 1); } });
  await page.keyboard.down('j'); await sleep(900); await page.keyboard.up('j');
  for (const k of ['1', '2', '3', '4']) { await page.keyboard.press(k); await sleep(300); }
  if (round === 3) await shot('08-combat');
}
console.log('after fight', JSON.stringify(await info()));
await shot('09-after-fight');
// dodge + potion
await page.keyboard.press('Space'); await sleep(300); await page.keyboard.press('r');
// grant scrolls by killing with forced drops
await g(() => { const G = window.__game; G.monsters.filter(m => m.alive).forEach(m => { m.def = { ...m.def, dropRate: 1 }; }); G.player.mp = 999; });
for (let i = 0; i < 4; i++) { await g(() => { const G = window.__game; const p = G.player.pos; G.monsters.filter(m => m.alive && m.root.parent).slice(0, 3).forEach((m, k) => m.pos.set(p.x + 2 + k, 0, p.z)); }); await page.keyboard.down('j'); await sleep(1200); await page.keyboard.up('j'); }
await sleep(2500);
console.log('after loot', JSON.stringify(await info()));
await page.keyboard.press('k'); await sleep(400); await shot('10-skillbook'); await page.keyboard.press('k');
// ultimate showcase: equip & cast tier-3 if learned
await g(() => { const G = window.__game; const p = G.player; p.learn('m_star'); p.learn('m_meteor'); p.equip('m_star', 4); p.equip('m_meteor', 2); G.refreshSkillBar(); p.mp = 999; Object.keys(p.cooldowns).forEach(k => p.cooldowns[k] = 0); const pp = p.pos; G.monsters.filter(m => m.alive && m.root.parent).forEach((m, k) => m.pos.set(pp.x + 4 + (k % 4), 0, pp.z + 2 + (k >> 2))); });
await page.keyboard.press('5'); await sleep(900); await shot('11-ultimate'); await sleep(1500);
await page.keyboard.press('3'); await sleep(700); await shot('12-meteor');
// boss arena
await g(() => { const G = window.__game; G.player.pos.set(90, 0, -50); });
await sleep(5000); await shot('13-boss');
await g(() => window.__game.enterMap('graveyard', [0, -40]));
await sleep(5000); await shot('14-boss2');
// level up check
await g(() => { window.__game.player.gainXp(5000); });
console.log('final', JSON.stringify(await info()));
// death & respawn
await g(() => { const G = window.__game; G.player.invulnUntil = 0; G.player.hp = 1; });
await g(() => { window.__game['hurtPlayer'](999); });
await sleep(1500); await shot('15-death');
await sleep(5000);
console.log('respawned', JSON.stringify(await info()));
await shot('16-respawn');
if (y4m !== '-') console.log('SEEN', JSON.stringify(await g(() => window.__seen)));
console.log('lock', await g(() => window.__game.lock?.def.name ?? null));
console.log('ERRORS', errors.length); for (const e of [...new Set(errors)].slice(0, 40)) console.log(' ', e);
await browser.close();
