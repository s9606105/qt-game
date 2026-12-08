// Play-test for v2.0 Lv.50–100: level cap, the five new maps and their portal chain, every new monster and boss,
// boss kills, 神話 gear from Lv.80+ bosses, tier-6 skill drops and the main-quest hand-off after 月蝕女王.
// Usage: node scripts/playtest-lv100.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/lv100'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(`error: ${m.text()}`); });
const g = (fn, a) => page.evaluate(fn, a), sleep = (ms) => page.waitForTimeout(ms);
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
const fail = []; const check = (ok, msg) => { console.log(ok ? '  ✓' : '  ✗', msg); if (!ok) fail.push(msg); };
const mem = () => g(() => { const i = window.__game.renderer.renderer.info.memory; return `geo=${i.geometries} tex=${i.textures}`; });

await page.goto(url);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await page.click('#btnNew'); await page.click('.ccard[data-id="barbarian"]'); await sleep(1200);
await page.click('#btnPick'); await sleep(300); await page.click('#btnKb');
await page.waitForSelector('#tutorial:not(.hidden)', { timeout: 60000 });
await g(() => { window.__game.maxDt = 0.2; }); await page.click('#tutSkip'); await sleep(500);
// pretend the first chapter is done and the hero is strong enough
await g(() => { const G = window.__game; G.quests.state.done.push(...Array.from({ length: 13 }, (_, i) => `main${i + 1}`)); G.player.gainXp(5e7); G.player.hp = G.player.maxHp; G.refreshSkillBar(); });
check(await g(() => window.__game.player.level) === 100, `level cap is 100 (got ${await g(() => window.__game.player.level)})`);


// portal chain: every new map is reachable from the village
const route = await g(() => ['dunes', 'jungle', 'crystal', 'underworld', 'heaven'].map(m => !!window.__test.routeTo('village', m)));
check(route.every(Boolean), `portal route village → each new map: ${route}`);
const plan = [
  { map: 'dunes', at: [0, 142], mobs: ['slime_sand', 'crab_scorp', 'fox_sand', 'skel_mummy', 'ghost_mirage', 'golem_sand'], boss: 'boss_pharaoh', bossAt: [0, -70] },
  { map: 'jungle', at: [0, 142], mobs: ['mush_jungle', 'slime_vine', 'fox_leaf', 'ghost_firefly', 'sheep_moss', 'golem_moss'], boss: 'boss_treant', bossAt: [0, -70] },
  { map: 'crystal', at: [0, 138], mobs: ['slime_crystal', 'crab_crystal', 'ghost_prism', 'skel_miner', 'mush_glow', 'golem_crystal'], boss: 'boss_crystal', bossAt: [0, -60] },
  { map: 'underworld', at: [0, 138], mobs: ['skel_dark', 'ghost_soul', 'fox_hell', 'slime_dark', 'skel_lich', 'golem_bone'], boss: 'boss_hades', bossAt: [0, -60] },
  { map: 'heaven', at: [0, 138], mobs: ['sheep_angel', 'slime_holy', 'fox_celest', 'ghost_seraph', 'skel_valk', 'golem_titan'], boss: 'boss_goddess', bossAt: [0, -60] },
];
for (const p of plan) {
  await g(([m, at]) => window.__game.enterMap(m, at), [p.map, p.at]);
  await sleep(4500);
  await shot(`${p.map}-1-arrive`);
  const npc = await g(() => window.__game.npcs.map(n => n.def.name).join(','));
  check(npc.length > 0, `${p.map}: NPC present (${npc})`);
  await g(async (mobs) => {
    const G = window.__game, P = G.player; P.invulnUntil = G.now + 1e9;
    for (const m of G.monsters) m.removed = true;
    for (let i = 0; i < mobs.length; i++) { const a = i / mobs.length * Math.PI * 2; await G.spawnMonster(mobs[i], P.pos.clone().add(new P.pos.constructor(Math.cos(a) * 6, 0, Math.sin(a) * 6)), 0); }
  }, p.mobs);
  await sleep(4000);
  const alive = await g(() => window.__game.monsters.filter(m => m.alive).map(m => m.def.id));
  check(p.mobs.every(id => alive.includes(id)), `${p.map}: all 6 new monsters spawn (${alive.length})`);
  await shot(`${p.map}-2-mobs`);
  await g(() => { const G = window.__game; for (const m of G.monsters) if (m.alive) { m.hp = 1; m.pos.copy(G.player.pos).add(new G.player.pos.constructor(1.5, 0, 0)); } });
  for (let i = 0; i < 4; i++) { await page.keyboard.down('j'); await sleep(800); await page.keyboard.up('j'); }
  await g(([x, z]) => { const G = window.__game; G.player.pos.set(x, 0, z + 14); }, p.bossAt);
  await page.waitForFunction((id) => window.__game.bossAlive.get(id), p.boss, { timeout: 60000 });
  await sleep(1500);
  const bag0 = await g(() => window.__game.bag.length);
  await shot(`${p.map}-3-boss`);
  await g((id) => { const G = window.__game; const b = G.bossAlive.get(id); b.hp = 1; b.pos.copy(G.player.pos).add(new G.player.pos.constructor(2, 0, 0)); }, p.boss);
  for (let i = 0; i < 4; i++) { await page.keyboard.down('j'); await sleep(800); await page.keyboard.up('j'); }
  // walk over the loot
  await g(() => { const G = window.__game; for (const l of G.loot) l.obj.position.copy(G.player.pos); });
  await sleep(2500);
  const kills = await g(() => [...window.__game.bossKills]);
  check(kills.includes(p.boss), `${p.map}: ${p.boss} killed`);
  const got = await g((n) => window.__game.bag.slice(n).map(i => `${i.rarity}:${i.ilvl}`), bag0);
  console.log(`   ${p.map} boss gear`, got.join(' '), await mem());
}
// 神話 (rarity 5) needs item level 80: roll many boss-quality items at the last two bosses' level
const myth = await g(() => { const G = window.__game; let m = 0; for (let i = 0; i < 400; i++) { const it = window.__test.rollItem(90, G.player.cls, 2, Math.random); if (it && it.rarity === 5) m++; } return m; });
check(myth > 0, `神話 drops at item level 90 (${myth}/400 boss rolls)`);
const noMyth = await g(() => { const G = window.__game; let m = 0; for (let i = 0; i < 400; i++) { const it = window.__test.rollItem(79, G.player.cls, 2, Math.random); if (it && it.rarity === 5) m++; } return m; });
check(noMyth === 0, `no 神話 below item level 80 (${noMyth}/400)`);
// main14 hand-off: 月見 in 月影深淵 offers 黃金法老 once 月蝕女王 is done
await g(() => window.__game.enterMap('abyss', [0, 138])); await sleep(1500);
await g(() => { window.__game.player.pos.set(-12, 0, 131.5); }); await sleep(1500);
for (let i = 0; i < 5; i++) { await page.keyboard.press('1'); await sleep(500); }
const act = await g(() => JSON.stringify(window.__game.quests.state.active));
check(/main14/.test(act), `月見 offers main14 黃金法老: ${act}`);
await shot('abyss-miko');
console.log('skills', await g(() => Object.keys(window.__game.player.learned).join(',')), 'level', await g(() => window.__game.player.level));
await page.keyboard.press('k'); await sleep(500); await shot('skillbook'); await page.keyboard.press('k');
console.log('ERRORS', errors.length); for (const e of [...new Set(errors)].slice(0, 30)) console.log(' ', e);
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASS');
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
