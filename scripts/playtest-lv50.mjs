// Play-test for v1.6 Lv.30–50 maps & monsters: visit each new map, spawn every new monster family and boss,
// let them use their signature moves on an invulnerable hero, then kill them and check quest events.
// Usage: node scripts/playtest-lv50.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/lv50'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(`error: ${m.text()}`); });
const g = (fn, a) => page.evaluate(fn, a), sleep = (ms) => page.waitForTimeout(ms);
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
const mem = () => g(() => { const i = window.__game.renderer.renderer.info.memory; return `geo=${i.geometries} tex=${i.textures}`; });

await page.goto(url);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await page.click('#btnNew'); await page.click('.ccard[data-id="barbarian"]'); await sleep(1200);
await page.click('#btnPick'); await sleep(300); await page.click('#btnKb');
await page.waitForSelector('#tutorial:not(.hidden)', { timeout: 60000 });
await g(() => { window.__game.maxDt = 0.2; }); await page.click('#tutSkip'); await sleep(500);
// pretend the first chapter is done and the hero is strong enough
await g(() => { const G = window.__game; G.quests.state.done.push('main1', 'main2', 'main3', 'main4', 'main5', 'main6', 'main7', 'main8'); G.player.gainXp(5e6); G.player.hp = G.player.maxHp; G.refreshSkillBar(); });
console.log('level', await g(() => window.__game.player.level));

const plan = [
  { map: 'coralbay', at: [0, 150], mobs: ['crab_s', 'slime_sea', 'ghost_jelly', 'crab_big'], boss: 'boss_crab', bossAt: [-30, -80] },
  { map: 'volcano', at: [0, 146], mobs: ['fox_s', 'slime_lava', 'ghost_fire', 'golem_lava'], boss: 'boss_fox', bossAt: [0, -80] },
  { map: 'skycity', at: [0, 146], mobs: ['sheep_s', 'skel_sky', 'ghost_wind', 'sheep_big'], boss: 'boss_sky', bossAt: [0, -75] },
  { map: 'abyss', at: [0, 132], mobs: ['slime_moon', 'crab_moon', 'fox_moon', 'ghost_moon', 'golem_moon'], boss: 'boss_moon', bossAt: [0, -60] },
];
for (const p of plan) {
  await g(([m, at]) => window.__game.enterMap(m, at), [p.map, p.at]);
  await sleep(5500);
  await shot(`${p.map}-1-arrive`);
  // spawn one of each family next to the hero and let them fight
  await g(async (mobs) => {
    const G = window.__game, P = G.player; P.invulnUntil = G.now + 1e9;
    for (const m of G.monsters) m.removed = true;
    for (let i = 0; i < mobs.length; i++) { const a = i / mobs.length * Math.PI * 2; await G.spawnMonster(mobs[i], P.pos.clone().add(new P.pos.constructor(Math.cos(a) * 6, 0, Math.sin(a) * 6)), 0); }
  }, p.mobs);
  const seen = new Set();
  for (let t = 0; t < 14; t++) {
    await sleep(500);
    for (const s of await g(() => { const G = window.__game; return G.monsters.flatMap(m => [m.shellUntil > G.now ? `${m.def.id}:shell` : null, m.dash ? `${m.def.id}:dash` : null]).filter(Boolean); })) seen.add(s);
    if (t === 8) await shot(`${p.map}-2-mobs`);
  }
  console.log(p.map, 'specials seen', [...seen].join(' ') || '-', 'fire', await g(() => window.__game.monsters.reduce((a, m) => a + m.trails, 0)), 'telegraphs/later', await g(() => window.__game.later.length));
  const fam = await g(() => window.__game.monsters.filter(m => m.alive).map(m => `${m.def.id}:${m.state}`).join(' '));
  console.log(p.map, 'mobs', fam);
  // kill them all with attacks → quest kill events
  await g(() => { const G = window.__game; for (const m of G.monsters) if (m.alive) { m.hp = 1; m.pos.copy(G.player.pos).add(new G.player.pos.constructor(1.5, 0, 0)); } });
  for (let i = 0; i < 4; i++) { await page.keyboard.down('j'); await sleep(800); await page.keyboard.up('j'); }
  // boss: walk to the arena, force its special twice
  await g(([x, z]) => { const G = window.__game; G.player.pos.set(x, 0, z + 14); }, p.bossAt);
  await sleep(4000);
  const boss = await g(async (id) => {
    const G = window.__game; const b = G.bossAlive.get(id);
    if (!b) return 'no boss';
    for (let k = 0; k < 2; k++) { b.bossSpecialT = 0; b.setState('chase'); await new Promise(r => setTimeout(r, 2500)); }
    return `${b.def.name} hp=${b.hp}/${b.maxHp} phase=${b.phase}`;
  }, p.boss);
  console.log(p.map, 'boss', boss);
  await shot(`${p.map}-3-boss`);
  await g((id) => { const G = window.__game; const b = G.bossAlive.get(id); if (b) { b.hp = 1; b.pos.copy(G.player.pos).add(new G.player.pos.constructor(2, 0, 0)); } }, p.boss);
  for (let i = 0; i < 3; i++) { await page.keyboard.down('j'); await sleep(800); await page.keyboard.up('j'); }
  console.log(p.map, 'bossKills', await g(() => [...window.__game.bossKills].join(',')), await mem());
}
// main9 flow: elder offers the second part at Lv.28+, diver turn-in in the coral bay
await g(() => window.__game.enterMap('village', [0, 9]));
await sleep(1500);
await g(() => { window.__game.player.pos.set(-7, 0, -4.5); }); await sleep(1200);
for (let i = 0; i < 5; i++) { await page.keyboard.press('1'); await sleep(500); }
console.log('main9 accepted', await g(() => JSON.stringify(window.__game.quests.state.active)));
await g(() => window.__game.enterMap('coralbay', [0, 158])); await sleep(1500);
await g(() => { window.__game.player.pos.set(-14, 0, 152.5); }); await sleep(1500);
await shot('coral-diver');
for (let i = 0; i < 6; i++) { await page.keyboard.press('1'); await sleep(500); }
console.log('after diver', await g(() => [window.__game.quests.state.done.slice(-3).join(','), JSON.stringify(window.__game.quests.state.active)]));
console.log('skills', await g(() => Object.keys(window.__game.player.learned).join(',')), 'level', await g(() => window.__game.player.level));
await page.keyboard.press('k'); await sleep(500); await shot('skillbook'); await page.keyboard.press('k');
console.log('ERRORS', errors.length); for (const e of [...new Set(errors)].slice(0, 30)) console.log(' ', e);
await browser.close();
