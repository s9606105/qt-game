// Play-test for v1.9 boss 小招/大招: every boss casts both ultimates; standing still in the zone must cost about the
// advertised share of max HP, standing on the advertised safe spot must cost nothing, and out-levelling the boss
// must shrink the damage. Usage: node scripts/playtest-bossults.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/bossults'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })).newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(`error: ${m.text()}`); });
const g = (fn, a) => page.evaluate(fn, a), sleep = (ms) => page.waitForTimeout(ms);
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
const fail = [];
const check = (ok, msg) => { console.log(ok ? '  ✓' : '  ✗', msg); if (!ok) fail.push(msg); };

await page.goto(url);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await page.click('#btnNew'); if (await page.isVisible('#confirmNew')) await page.click('#btnConfirmYes');
await page.click('#btnPick'); await sleep(300); await page.click('#btnKb');
await page.waitForSelector('#tutorial:not(.hidden)', { timeout: 60000 });
await g(() => { window.__game.maxDt = 0.2; }); await page.click('#tutSkip'); await sleep(500);
await g(() => { const G = window.__game; G.quests.state.done.push('main1', 'main2', 'main3', 'main4', 'main5', 'main6', 'main7', 'main8', 'main9', 'main10', 'main11', 'main12', 'main13', 'main14', 'main15', 'main16', 'main17'); });

const plan = [
  ['meadow', 'boss_slime', [105, -60], [-168, 0]], ['graveyard', 'boss_skel', [0, -60], [0, 142]], ['swamp', 'boss_mush', [80, 50], [-140, 0]],
  ['snowfield', 'boss_golem', [0, -70], [0, 160]], ['starshrine', 'boss_witch', [0, -60], [0, 135]], ['coralbay', 'boss_crab', [-30, -80], [0, 150]],
  ['volcano', 'boss_fox', [0, -80], [0, 146]], ['skycity', 'boss_sky', [0, -75], [0, 146]], ['abyss', 'boss_moon', [0, -60], [0, 132]],
  // v2.0
  ['dunes', 'boss_pharaoh', [0, -70], [0, 142]], ['jungle', 'boss_treant', [0, -70], [0, 142]], ['crystal', 'boss_crystal', [0, -60], [0, 138]],
  ['underworld', 'boss_hades', [0, -60], [0, 138]], ['heaven', 'boss_goddess', [0, -60], [0, 138]],
];
const SHOTS = new Set(['boss_slime:big', 'boss_skel:big', 'boss_crab:big', 'boss_sky:big', 'boss_fox:big', 'boss_moon:big', 'boss_pharaoh:big', 'boss_treant:big', 'boss_crystal:big', 'boss_hades:small', 'boss_goddess:big']);

/** Cast one ult with the hero at `place` ('stand' | 'safe'), return HP lost as a share of max HP. */
async function cast(id, kind, place, heroLv) {
  const r = await g(async ([id, kind, place, heroLv]) => {
    const G = window.__game, P = G.player, b = G.bossAlive.get(id);
    if (!b) return { err: 'no boss' };
    P.level = heroLv; P.hp = P.maxHp; P.dead = false; P.invulnUntil = 0; P.buffs = []; G.petShield = false;
    // keep the boss from doing anything else during the measurement
    Object.assign(b, { ultSmallT: 1e9, ultBigT: 1e9, ultMarks: [], bossSpecialT: 1e9, attackT: G.now + 1e9, hp: b.maxHp });
    b.pos.set(b.home.x, 0, b.home.z);
    // park every other monster far away so only the ult can hurt the hero
    for (const m of G.monsters) if (m !== b) { m.pos.x += 400; m.attackT = G.now + 1e9; }
    G.projectiles.filter(p => p.enemy).forEach(p => { p.life = 0; });
    G.later = [];
    P.pos.set(b.pos.x, 0, b.pos.z + 10);
    const hold = G.bossUlt(b, kind);
    b.setState('cast'); b.castUntil = G.now + hold;   // same as Monster.cast(): the boss stands still while casting
    const d = G.ultDebug;
    if (place === 'safe') { if (!d.safe) return { skip: true }; P.pos.set(d.safe.x, P.pos.y, d.safe.z); }
    return { hold, t0: G.now, scale: d.scale };
  }, [id, kind, place, heroLv]);
  if (r.err || r.skip) return r;
  if (SHOTS.has(`${id}:${kind}`) && place === 'stand') {
    await page.waitForFunction(([t0, h]) => window.__game.now > t0 + h * 0.55, [r.t0, r.hold], { timeout: 60000 });
    await g(() => { const G = window.__game; G.camDist = 22; });
    await sleep(200); await shot(`${id}-${kind}`); SHOTS.delete(`${id}:${kind}`);
  }
  await page.waitForFunction(([t0, h]) => window.__game.now > t0 + h + 0.4, [r.t0, r.hold], { timeout: 90000 });
  const lost = await g(() => { const P = window.__game.player; return P.dead ? 1 : 1 - P.hp / P.maxHp; });
  return { ...r, lost };
}

for (const [map, id, bossAt, entry] of plan) {
  await g(([m, at]) => window.__game.enterMap(m, at), [map, entry]);
  await sleep(800);
  await g(([x, z]) => { const G = window.__game; G.player.pos.set(x, 0, z + 12); }, bossAt);
  await page.waitForFunction((id) => { const b = window.__game.bossAlive.get(id); return b && b.state !== 'spawn'; }, id, { timeout: 60000 });
  const lv = await g((id) => window.__game.bossAlive.get(id).level, id);
  console.log(`[${map}] ${id} Lv.${lv}`);
  for (const kind of ['small', 'big']) {
    const pct = kind === 'big' ? 0.9 : 0.6;
    const a = await cast(id, kind, 'stand', lv);
    const rain = id === 'boss_mush' && kind === 'small' || id === 'boss_witch' && kind === 'small' || id === 'boss_fox' && kind === 'small' || id === 'boss_treant' && kind === 'big';
    const centreSafe = id === 'boss_moon' && kind === 'small';
    if (centreSafe) check(a.lost < 0.02, `${id} ${kind}: standing in the centre of the scythe ring is safe (lost ${(a.lost * 100).toFixed(0)}%)`);
    else if (rain) check(Math.abs(a.lost - pct) < 0.05, `${id} ${kind}: every drop lands on a still hero, ~${pct * 100}% in total (lost ${(a.lost * 100).toFixed(0)}%)`);
    else check(Math.abs(a.lost - pct) < 0.04, `${id} ${kind}: still hero loses ~${pct * 100}% (lost ${(a.lost * 100).toFixed(0)}%, hold ${a.hold?.toFixed(1)}s)`);
    const s = await cast(id, kind, 'safe', lv);
    if (!s.skip) check(s.lost < 0.02, `${id} ${kind}: safe spot takes no damage (lost ${(s.lost * 100).toFixed(0)}%)`);
  }
  // v2.0 two-wave ults: the second wave is drawn only after its delay, around where the hero is THEN.
  if (id === 'boss_pharaoh') {
    // 法老的詛咒: run to the boss (inside the donut), then out of the inner circle once it appears
    const r = await g(async (id) => { const G = window.__game, P = G.player, b = G.bossAlive.get(id); P.hp = P.maxHp; P.dead = false; P.invulnUntil = 0; G.later = [];
      Object.assign(b, { ultSmallT: 1e9, ultBigT: 1e9, ultMarks: [], bossSpecialT: 1e9, attackT: G.now + 1e9 });
      P.pos.set(b.pos.x, 0, b.pos.z + 10); const h = G.bossUlt(b, 'big'); b.setState('cast'); b.castUntil = G.now + h; P.pos.set(b.pos.x + 2, 0, b.pos.z + 2); return { h, t0: G.now }; }, id);
    await page.waitForFunction(([t0]) => window.__game.now > t0 + 2.85, [r.t0], { timeout: 60000 });
    await g((id) => { const G = window.__game, b = G.bossAlive.get(id); G.player.pos.set(b.pos.x, 0, b.pos.z + 12); }, id);
    await page.waitForFunction(([t0, h]) => window.__game.now > t0 + h + 0.4, [r.t0, r.h], { timeout: 60000 });
    check(await g(() => window.__game.player.hp === window.__game.player.maxHp), 'boss_pharaoh big: in → out dodges both waves');
  }
  if (id === 'boss_hades') {
    // 冥府鎖鏈: stay in the hole for the ring, then step out before the centre lands
    const r = await g(async (id) => { const G = window.__game, P = G.player, b = G.bossAlive.get(id); P.hp = P.maxHp; P.dead = false; P.invulnUntil = 0; G.later = [];
      Object.assign(b, { ultSmallT: 1e9, ultBigT: 1e9, ultMarks: [], bossSpecialT: 1e9, attackT: G.now + 1e9 });
      P.pos.set(b.pos.x, 0, b.pos.z + 10); const h = G.bossUlt(b, 'small'); b.setState('cast'); b.castUntil = G.now + h; return { h, t0: G.now }; }, id);
    await page.waitForFunction(([t0]) => window.__game.now > t0 + 1.8, [r.t0], { timeout: 60000 });
    await g(() => { const P = window.__game.player; P.pos.x += 5; });
    await page.waitForFunction(([t0, h]) => window.__game.now > t0 + h + 0.4, [r.t0, r.h], { timeout: 60000 });
    check(await g(() => window.__game.player.hp === window.__game.player.maxHp), 'boss_hades small: stay, then leave dodges both waves');
  }
  if (id === 'boss_skel') {
    const o = await cast(id, 'big', 'stand', lv + 10);
    check(o.scale < 0.4 && Math.abs(o.lost - 0.9 * o.scale) < 0.05, `out-levelled by 10: damage ×${o.scale.toFixed(2)} (lost ${(o.lost * 100).toFixed(0)}%)`);
    const i = await g(async (id) => { const G = window.__game, P = G.player, b = G.bossAlive.get(id); P.hp = P.maxHp; P.dead = false; P.pos.set(b.pos.x, 0, b.pos.z + 10); const h = G.bossUlt(b, 'big'); return { h, t0: G.now }; }, id);
    // roll right before impact → i-frames
    await page.waitForFunction(([t0, h]) => window.__game.now > t0 + 2.8 - 0.25, [i.t0, i.h], { timeout: 60000 });
    await g(() => { const P = window.__game.player; P.invulnUntil = window.__game.now + 0.5; });
    await page.waitForFunction(([t0, h]) => window.__game.now > t0 + h + 0.4, [i.t0, i.h], { timeout: 60000 });
    check(await g(() => window.__game.player.hp === window.__game.player.maxHp), 'roll i-frames dodge a 大招');
  }
}

// natural scheduling: a boss left alone casts its ultimates on its own, with the HUD warning
await g(() => window.__game.enterMap('graveyard', [0, 142])); await sleep(800);
await g(() => { const G = window.__game; G.player.level = 18; G.player.hp = G.player.maxHp = G.player.maxHp; G.player.pos.set(0, 0, -48); });
await page.waitForFunction(() => window.__game.bossAlive.get('boss_skel'), null, { timeout: 60000 });
const seen = await g(async () => {
  const G = window.__game, b = G.bossAlive.get('boss_skel'); b.ultSmallT = 0.5; b.setState('chase');
  const t0 = performance.now(); let warn = '';
  while (performance.now() - t0 < 20000 && !warn) { await new Promise(r => setTimeout(r, 100)); G.player.hp = G.player.maxHp; if (document.getElementById('ultWarn').classList.contains('show')) warn = document.getElementById('ultWarn').textContent; }
  return { warn, state: b.state };
});
check(/小招/.test(seen.warn) && /斷罪十字/.test(seen.warn), `boss casts 小招 on its own with a warning: ${seen.warn.slice(0, 40)}`);
await shot('hud-warning');
const big = await g(async () => {
  const G = window.__game, b = G.bossAlive.get('boss_skel'); b.hp = b.maxHp * 0.69;
  const t0 = performance.now(); let warn = '';
  while (performance.now() - t0 < 25000 && !/大招/.test(warn)) { await new Promise(r => setTimeout(r, 100)); G.player.hp = G.player.maxHp; if (document.getElementById('ultWarn').classList.contains('show')) warn = document.getElementById('ultWarn').textContent; }
  return { warn, edge: document.body.classList.contains('ultBig') };
});
check(/大招/.test(big.warn) && big.edge, `dropping below 70% HP triggers the 大招 with red screen edge: ${big.warn.slice(0, 40)}`);
await shot('hud-warning-big');

console.log('errors:', errors.length ? errors : 'none');
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASS');
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
