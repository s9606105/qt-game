// Play-test for pets: v3→v4 migration grants 麻糬, follow + auto-battle, eggs (rare + boss first kill),
// hatching at the village pet house, XP share & evolution, crab bubble shield, resting, class switch, memory.
// Usage: node scripts/playtest-pets.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/pets'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(`error: ${m.text()}`); });
const g = (fn, a) => page.evaluate(fn, a), sleep = (ms) => page.waitForTimeout(ms);
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
const mem = () => g(() => { const i = window.__game.renderer.renderer.info.memory; return `geo=${i.geometries} tex=${i.textures}`; });
const pet = () => g(() => { const G = window.__game, q = G.pet; return q ? { id: q.def.id, lv: q.level, stage: q.stage, hp: +q.hp.toFixed(2), resting: q.resting, dist: +q.pos.distanceTo(G.player.pos).toFixed(1), box: Object.keys(G.pets.owned).join(','), eggs: G.pets.eggs.join(',') } : { none: true, box: Object.keys(G.pets.owned).join(','), eggs: G.pets.eggs.join(',') }; });
const dlg = () => g(() => document.querySelector('#dialog').classList.contains('hidden') ? null : document.querySelector('#dlgText').innerText.replace(/\n/g, ' | '));

// 1) old v3 save where 麻糬 was already found → migration gives her as the first pet
await page.goto(url);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await g(() => localStorage.setItem('qt-gesture-rpg-save', JSON.stringify({ v: 3, savedAt: 1, active: 'knight', classes: { knight: { level: 22, xp: 0, learned: { k_spin: 3, k_charge: 2, k_wave: 1 }, equipped: ['k_spin', 'k_charge', 'k_wave', null, null], kills: 99 } }, shared: { potions: 9 }, world: { map: 'village', x: 4, z: 12 }, quests: { active: {}, done: ['main1', 'main2', 'side_cat'], tracked: null }, bossKills: [] })));
await page.reload(); await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await page.click('#btnCont'); await sleep(1500); await page.click('#btnKb'); await sleep(3500);
await g(() => { document.getElementById('helpClose')?.click(); window.__game.maxDt = 0.2; }); await sleep(800);
console.log('migrated pet', await pet());
// 2) follow
await g(() => { window.__game.player.pos.set(20, 0, 20); }); await sleep(2500);
console.log('follow after hero moved', await pet());
await shot('01-mochi-follows');
// 3) auto-battle in the meadow (hero is invulnerable and does nothing)
await g(() => window.__game.enterMap('meadow', [-150, 0])); await sleep(2000);
await g(async () => { const G = window.__game, P = G.player; P.invulnUntil = G.now + 1e9; for (const m of G.monsters) m.removed = true;
  for (let i = 0; i < 3; i++) { const m = await G.spawnMonster('slime_b', P.pos.clone().add(new P.pos.constructor(3 + i, 0, 2)), 0); m.setState('chase'); } });
const hp0 = await g(() => window.__game.monsters.filter(m => m.alive && m.def.id === 'slime_b').reduce((a, m) => a + m.hp, 0));
await sleep(4000); await shot('02-mochi-fights');
await sleep(6000);
const hp1 = await g(() => window.__game.monsters.filter(m => m.alive && m.def.id === 'slime_b').reduce((a, m) => a + m.hp, 0));
console.log('slime hp total before/after pet fighting', hp0, hp1, 'kills', await g(() => window.__game.player.kills));
// 4) boss first kill → guaranteed egg
await g(async () => { const G = window.__game, P = G.player; const b = await G.spawnMonster('boss_slime', P.pos.clone().add(new P.pos.constructor(4, 0, 0)), 0); b.hp = 1; });
await sleep(500);
for (let i = 0; i < 4; i++) { await page.keyboard.down('j'); await sleep(700); await page.keyboard.up('j'); }
await sleep(2500);
console.log('after queen kill', await pet(), 'loot', await g(() => window.__game.loot.map(l => l.kind + (l.petId ? ':' + l.petId : '')).join(',')));
// a rare family egg too
await g(() => { const G = window.__game; G.dropLoot(G.player.pos.clone().add(new G.player.pos.constructor(1, 0, 0)), 'egg', undefined, 'hasami'); });
await sleep(2500);
console.log('eggs carried', await pet());
await shot('03-egg-picked');
// 5) hatch at the pet house
await g(() => window.__game.enterMap('village', [0, 9])); await sleep(2000);
await g(() => { window.__game.player.pos.set(-14.5, 0, -1); }); await sleep(1500);
console.log('pet house', await dlg());
await shot('04-pet-house-egg');
await page.keyboard.press('1'); await sleep(1500);
console.log('hatched 1', await pet(), await dlg());
await page.keyboard.press('1'); await sleep(1500);   // next egg dialog → hatch
console.log('hatched 2', await pet(), await dlg());
// choose 小螯 (crab bubble) as the active pet
for (let k = 0; k < 4 && !(await dlg())?.includes('小螯'); k++) { await page.keyboard.press('2'); await sleep(600); }
await page.keyboard.press('1'); await sleep(2000);
console.log('active now', await pet(), await dlg());
await shot('05-pet-house-list');
// 6) bubble shield blocks one hit
await g(() => { window.__game.player.pos.set(10, 0, 20); }); await sleep(13000);
console.log('shield', await g(() => window.__game.petShield), await g(() => window.__game.player.buffs.map(b => b.icon).join('')));
const hpA = await g(() => { const G = window.__game; G.player.invulnUntil = 0; const before = G.player.hp; G.hurtPlayer(50); return [before, G.player.hp, G.petShield]; });
console.log('hit with shield (hp before, after, shield left)', hpA);
// 7) XP share + evolution
await g(() => window.__game.gainXp(250000)); await sleep(1500);
console.log('after big xp', await pet(), 'hero', await g(() => window.__game.player.level));
await g(() => window.__game.gainXp(3000000)); await sleep(2500);
console.log('after huge xp', await pet());
await g(() => { const G = window.__game; G.camYaw = G.player.yaw + Math.PI; }); await sleep(800);
await shot('06-evolved');
// 8) resting after being hit by area attacks
await g(() => { const G = window.__game, q = G.pet; const fake = { alive: true, def: { color: '#fff' }, pos: q.pos }; for (let i = 0; i < 10; i++) G.telegraphHit(fake, q.pos.clone(), 4, 0.2 + i * 0.05, 1); });
await sleep(1500);
console.log('after 10 area hits', await pet());
// 9) class switch keeps the pet
await g(() => window.__game.switchClass('mage')); await sleep(3000);
console.log('after class switch', await g(() => window.__game.player.cls), await pet());
// 10) save v4
const saved = JSON.parse(await g(() => localStorage.getItem('qt-gesture-rpg-save')));
console.log('save v', saved.v, 'pets', JSON.stringify(saved.shared.pets));
// 11) memory: swap pets repeatedly
console.log('mem before swaps', await mem());
for (let k = 0; k < 9; k++) { await g((k) => window.__game.summonPet(['mochi', 'queen', 'hasami'][k % 3]), k); await sleep(300); }
console.log('mem after 9 swaps', await mem());
for (let k = 0; k < 9; k++) { await g((k) => window.__game.summonPet(['mochi', 'queen', 'hasami'][k % 3]), k); await sleep(300); }
console.log('mem after 18 swaps', await mem());
console.log('ERRORS', errors.length); for (const e of [...new Set(errors)].slice(0, 30)) console.log(' ', e);
await browser.close();
