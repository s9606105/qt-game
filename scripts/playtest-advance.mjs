// Play-test for class advancement (轉職): trial quest, elder branch choice, stats, branch skills, re-choosing,
// per-class branches, casting the new skills, save/continue.
// Usage: node scripts/playtest-advance.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/advance'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(`error: ${m.text()}`); });
const g = (fn, a) => page.evaluate(fn, a), sleep = (ms) => page.waitForTimeout(ms);
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
const st = () => g(() => { const p = window.__game.player; return { cls: p.cls, name: p.className, adv: p.advance, lv: p.level, hp: p.maxHp, atk: Math.round(p.atk(0)), def: +p.defense().toFixed(1), crit: p.crit, eq: p.equipped.join(','), learned: Object.keys(p.learned).join(',') }; });
const dlg = () => g(() => document.querySelector('#dialog').classList.contains('hidden') ? null : document.querySelector('#dlgText').innerText.replace(/\n/g, ' | '));
const press = async (k, n = 1) => { for (let i = 0; i < n; i++) { await page.keyboard.press(k); await sleep(600); } };
const boot = async () => {
  await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
  await page.click('#btnCont'); await sleep(1500); await page.click('#btnKb'); await sleep(3500);
  await g(() => { document.getElementById('helpClose')?.click(); window.__game.maxDt = 0.2; }); await sleep(800);
};
const toElder = async () => { await g(() => window.__game.player.pos.set(20, 0, 10)); await sleep(1500); await g(() => window.__game.player.pos.set(-7, 0, -4.6)); await sleep(1500); };

await page.goto(url);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await g(() => localStorage.setItem('qt-gesture-rpg-save', JSON.stringify({ v: 4, savedAt: 1, active: 'knight',
  classes: { knight: { level: 32, xp: 0, learned: { k_spin: 3, k_charge: 2, k_wave: 2, k_quake: 1, k_judg: 1 }, equipped: ['k_spin', 'k_charge', 'k_wave', 'k_quake', 'k_judg'], kills: 500 }, mage: { level: 12, xp: 0, learned: { m_fire: 1, m_frost: 1 }, equipped: ['m_fire', 'm_frost', null, null, null], kills: 10 } },
  shared: { potions: 9, pets: { owned: {}, active: null, eggs: [] } }, world: { map: 'village', x: 0, z: 9 },
  quests: { active: {}, done: ['main1', 'main2', 'main3', 'main4', 'main5', 'main6', 'main7', 'main8', 'main9'], tracked: null }, bossKills: [] })));
await page.reload(); await boot();
console.log('before', await st());
// 1) trial offered by the elder
await toElder();
console.log('elder offer', await dlg());
await press('1', 3);
console.log('trial active', await g(() => JSON.stringify(window.__game.quests.state.active)));
// 2) complete the kill objective (15 coral-bay monsters)
await g(() => { const G = window.__game; for (let i = 0; i < 15; i++) G.questToasts(G.quests.onEvent({ type: 'kill', monster: 'crab_s', map: 'coralbay' })); });
await toElder();
await press('1', 3);   // turn-in pages → reward
await sleep(800);
console.log('advance dialog', await dlg());
await shot('01-advance-choice');
// 3) become a paladin
await press('1');
await sleep(1500);
console.log('paladin', await st());
await shot('02-paladin');
// 4) look at the other branch and switch to sword saint
await press('2'); console.log('other', await dlg());
await press('1'); await sleep(1200);
console.log('saint', await st());
// 5) cast the new branch skills on monsters
await g(() => window.__game.enterMap('meadow', [-150, 0])); await sleep(2000);
await g(async () => { const G = window.__game, P = G.player; P.invulnUntil = G.now + 1e9; P.mp = P.maxMp;
  for (let i = 0; i < 6; i++) await G.spawnMonster('slime_b', P.pos.clone().add(new P.pos.constructor(4 + (i % 3) * 2, 0, (i < 3 ? -2 : 2))), 0); });
await sleep(800);
const hp0 = await g(() => window.__game.monsters.filter(m => m.alive).reduce((a, m) => a + m.hp, 0));
const eq = (await st()).eq.split(',');
for (const [slot, key] of [[eq.indexOf('k_blades'), '1234'[eq.indexOf('k_blades')] ?? '4'], [4, '5']]) { console.log('cast slot', slot, eq[slot]); await page.keyboard.press(key); await sleep(2500); }
await shot('03-saint-skills');
const hp1 = await g(() => window.__game.monsters.filter(m => m.alive).reduce((a, m) => a + m.hp, 0));
console.log('monster hp before/after branch skills', hp0, hp1, 'cd k_issen', await g(() => { const G = window.__game; return +((G.player.cooldowns.k_issen ?? 0) - G.now).toFixed(1); }));
await page.keyboard.press('k'); await sleep(600); await shot('04-skillbook'); await page.keyboard.press('k');
// 6) another class: mage Lv12 can't advance yet; at Lv30 it picks its own branch (chrono)
await g(() => window.__game.enterMap('village', [0, 9])); await sleep(1500);
await g(() => window.__game.switchClass('mage')); await sleep(3000);
await toElder(); console.log('mage Lv12 at elder', await dlg());
await g(() => { const G = window.__game; G.player.gainXp(4e5); }); 
await toElder(); console.log('mage Lv', (await st()).lv, await dlg());
for (let k = 0; k < 2 && !(await dlg())?.includes('時空術士'); k++) await press('2');
await press('1'); await sleep(1200);
console.log('mage chrono', await st(), 'cdOf m_fire', await g(() => window.__game.player.cdOf({ cd: 2.5 })));
// 7) saved & restored
const saved = JSON.parse(await g(() => localStorage.getItem('qt-gesture-rpg-save')));
console.log('save', saved.v, 'knight.advance', saved.classes.knight.advance, 'mage.advance', saved.classes.mage.advance);
await page.reload(); await boot();
console.log('after reload', await st(), await g(() => document.querySelector('#clsName').innerText));
await shot('05-hud-after-reload');
console.log('ERRORS', errors.length); for (const e of [...new Set(errors)].slice(0, 30)) console.log(' ', e);
await browser.close();
