// Play-test for per-class progress: v2 save migration, crystal class switch, rare other-class drops, overwrite confirm.
// Usage: node scripts/playtest-classes.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/classes'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(`error: ${m.text()}`); });
const g = (fn, a) => page.evaluate(fn, a), sleep = (ms) => page.waitForTimeout(ms);
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
const st = () => g(() => { const G = window.__game, p = G.player; return { cls: p.cls, lv: p.level, learned: Object.keys(p.learned).join(','), eq: p.equipped.join(','), potions: p.potions, done: G.quests.state.done.join(','), records: Object.fromEntries(Object.entries(G.classRecords).map(([k, r]) => [k, `Lv${r.level}:${Object.keys(r.learned).join('+')}`])), dialog: document.querySelector('#dialog').classList.contains('hidden') ? null : document.querySelector('#dlgText').innerText.replace(/\n/g, ' | ') }; });

// 1) seed an old v2 single-class save
await page.goto(url);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await g(() => localStorage.setItem('qt-gesture-rpg-save', JSON.stringify({ v: 2, savedAt: 1, player: { cls: 'mage', level: 8, xp: 10, learned: { m_fire: 2, m_frost: 1, m_chain: 1 }, equipped: ['m_fire', 'm_frost', 'm_chain', null, null], potions: 7, kills: 40 }, world: { map: 'village', x: 0, z: 12 }, quests: { active: {}, done: ['main1'], tracked: null }, bossKills: [] })));
await page.reload();
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
// overwrite confirmation
await page.click('#btnNew'); await sleep(400);
console.log('confirm shown', await g(() => !document.getElementById('confirmNew').classList.contains('hidden')), await g(() => document.getElementById('confirmText').innerText));
await shot('01-confirm-overwrite');
await page.click('#btnConfirmNo'); await sleep(300);
console.log('save kept after cancel', await g(() => !!localStorage.getItem('qt-gesture-rpg-save')));
// continue → migrated
await page.click('#btnCont'); await sleep(1500); await page.click('#btnKb'); await sleep(3000);
await g(() => { document.getElementById('helpClose')?.click(); window.__game.maxDt = 0.2; }); await sleep(800);
console.log('migrated', await st());
// 2) crystal: cycle once, switch
await g(() => { window.__game.player.pos.set(0, 0, 5.8); }); await sleep(1500);
console.log('crystal', (await st()).dialog);
await shot('02-crystal-dialog');
await page.keyboard.press('2'); await sleep(600);
console.log('crystal next', (await st()).dialog);
await page.keyboard.press('1'); await sleep(3000);
console.log('switched', await st());
await shot('03-switched');
// 3) rare drop of a mage ultimate while playing another class
await g(() => { const G = window.__game; G.player.pos.set(0, 0, 14); G.dropLoot(G.player.pos.clone().add(new G.player.pos.constructor(1, 0, 0)), 'scroll', 'm_star'); });
await sleep(2500);
console.log('after rare pickup', await st());
await shot('04-rare-drop');
// 4) back to mage: level kept, stored ultimate auto-equipped
await g(() => { window.__game.player.pos.set(0, 0, 5.8); }); await sleep(1500);
for (let k = 0; k < 3 && !(await st()).dialog?.includes('法師'); k++) { await page.keyboard.press('2'); await sleep(500); }
await page.keyboard.press('1'); await sleep(3000);
console.log('back to mage', await st());
// 5) saved format
const saved = JSON.parse(await g(() => localStorage.getItem('qt-gesture-rpg-save')));
console.log('save v', saved.v, 'active', saved.active, 'classes', Object.keys(saved.classes), 'shared', JSON.stringify(saved.shared));
// 6) skill book shows only own-class skills
await page.keyboard.press('k'); await sleep(500); await shot('05-skillbook'); await page.keyboard.press('k');
console.log('ERRORS', errors.length); for (const e of [...new Set(errors)].slice(0, 30)) console.log(' ', e);
await browser.close();
