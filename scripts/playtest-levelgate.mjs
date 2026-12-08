// Play-test for level protection: locked portal bounces a low-level hero; a save sitting in a too-high map is sent home.
// Usage: node scripts/playtest-levelgate.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/levelgate'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(`error: ${m.text()}`); });
const g = (fn, a) => page.evaluate(fn, a), sleep = (ms) => page.waitForTimeout(ms);
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
const st = () => g(() => { const G = window.__game, p = G.player; return { map: G.map.id, lv: p.level, x: +p.pos.x.toFixed(1), z: +p.pos.z.toFixed(1), banner: document.querySelector('#banner')?.innerText?.replace(/\n/g, ' | ') }; });
const save = (map, x, z, lv) => ({ v: 3, savedAt: 1, active: 'knight', classes: { knight: { level: lv, xp: 0, learned: {}, equipped: [null, null, null, null, null], kills: 0 } }, shared: { potions: 3 }, world: { map, x, z }, quests: { active: {}, done: ['main1', 'main2', 'main3'], tracked: null }, bossKills: [] });
const boot = async (s) => {
  await page.goto(url); await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
  await g(s => localStorage.setItem('qt-gesture-rpg-save', JSON.stringify(s)), s);
  await page.reload(); await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
  await page.click('#btnCont'); await sleep(1500); await page.click('#btnKb'); await sleep(3000);
  await g(() => { document.getElementById('helpClose')?.click(); window.__game.maxDt = 0.2; }); await sleep(800);
};
const toPortal = async (to) => { await g(to => { const G = window.__game, pt = G.map.portals.find(p => p.to === to); G.player.pos.set(pt.x, 0, pt.z); }, to); await sleep(2500); };

// 1) Lv.2 knight in the village walks into the forest portal (needs Lv.4) → bounced
await boot(save('village', 0, -30, 2));
await g(() => { const G = window.__game, pt = G.map.portals.find(p => p.to === 'forest'); G.player.pos.set(pt.x, 0, pt.z + 8); }); await sleep(1500);
await shot('01-locked-portal-tag');
await toPortal('forest');
console.log('Lv2 → forest', await st());
await shot('02-bounced');
// 2) level up to 4 → allowed
await g(() => { window.__game.player.level = 4; }); await sleep(300);
await toPortal('forest'); await sleep(2500);
console.log('Lv4 → forest', await st());
// 3) going back to an easier map is never blocked
await toPortal('village'); await sleep(2500);
console.log('forest → village', await st());
// 4) a save that sits in the star shrine with a Lv.5 class → sent home
await boot(save('starshrine', 0, 120, 5));
console.log('Lv5 save in starshrine', await st(), await g(() => [...document.querySelectorAll('.toast')].map(t => t.innerText).join(' / ')));
await shot('03-sent-home');
// 5) a matching-level save stays put
await boot(save('snowfield', 0, 120, 16));
console.log('Lv16 save in snowfield', await st());
console.log('ERRORS', errors.length); for (const e of [...new Set(errors)].slice(0, 30)) console.log(' ', e);
await browser.close();
