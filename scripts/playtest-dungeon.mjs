// Play-test for v2.1 試煉之塔 (dungeon) + auto-salvage.
// Unit part (vite SSR): level-matched plans for every level, save sanitising of the new fields.
// Browser part: talk to 諾娃 → enter → 4 waves → boss → chest (gear rarity floor, stones, potions, daily counter),
// a save made inside the tower resumes in the village, the 4th run of the day has no chest, dying fails the run,
// and auto-salvage turns low-rarity pickups into 強化石.
// Usage: node scripts/playtest-dungeon.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';
import { createServer } from 'vite';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/dungeon'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const fail = []; const check = (ok, msg) => { console.log(ok ? '  ✓' : '  ✗', msg); if (!ok) fail.push(msg); };

// ── unit ──
{
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
  const D = await server.ssrLoadModule('/src/game/dungeon.ts');
  const { monsterById } = await server.ssrLoadModule('/src/game/data.ts');
  const IO = await server.ssrLoadModule('/src/game/SaveIO.ts');
  let ok = true, worst = '';
  for (let L = D.DUNGEON_MIN_LEVEL; L <= 100; L++) {
    const p = D.planDungeon(L);
    if (!D.planValid(p)) { ok = false; worst = `invalid plan at ${L}`; break; }
    const bl = monsterById(p.boss.id).level + p.boss.bonus;
    const mobs = p.waves.flat().map(e => monsterById(e.id).level + e.bonus);
    // boss within reach (≤ +8) and never trivial (≥ L − 12); mobs around the hero
    if (bl > L + 8 || bl < L - 12 || Math.max(...mobs) > L + 6) { ok = false; worst = `L${L}: boss Lv${bl}, mobs ${Math.min(...mobs)}–${Math.max(...mobs)} (${p.source.id})`; break; }
  }
  check(ok, `plans for Lv.${D.DUNGEON_MIN_LEVEL}–100 are valid and level-matched ${worst}`);
  check(D.planDungeon(100).reward.minRarity === 4 && D.planDungeon(30).reward.minRarity === 2, 'chest gear: best two unlocked rarities (Lv.100 → 傳說+, Lv.30 → 稀有+)');
  check(D.runsLeft({ day: D.today(), runs: 2, best: null }) === 1 && D.runsLeft({ day: '2000-01-01', runs: 3, best: null }) === 3, 'daily counter resets on a new day');
  const base = { v: 5, savedAt: 1, active: 'knight', classes: { knight: { level: 20, xp: 0, learned: {}, equipped: [] } }, shared: { potions: 3, pets: { owned: {}, active: null, eggs: [] }, bag: [], stones: 0 }, world: { map: 'tower', x: 0, z: 0 }, quests: { active: {}, done: [] }, bossKills: [] };
  const evil = structuredClone(base); evil.shared.dungeon = { day: '<img src=x onerror=alert(1)>', runs: 99, best: -5 }; evil.shared.autoSalvage = 5;
  const s = IO.sanitizeSave(evil, []);
  check(s.shared.dungeon.day === '' && s.shared.dungeon.runs === 3 && s.shared.dungeon.best === 1 && s.shared.autoSalvage === 2, `hostile dungeon / autoSalvage values are clamped: ${JSON.stringify(s.shared.dungeon)} ${s.shared.autoSalvage}`);
  check(s.world.map === 'village', 'an imported save inside the tower starts in the village');
  const old = IO.sanitizeSave(structuredClone(base), []);
  check(old.shared.dungeon.runs === 0 && old.shared.autoSalvage === -1, 'v1.9 saves without the new fields get defaults');
  await server.close();
}

// ── browser ──
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(`error: ${m.text()}`); });
const g = (fn, a) => page.evaluate(fn, a), sleep = (ms) => page.waitForTimeout(ms);
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };

await page.goto(url);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await page.click('#btnNew'); if (await page.isVisible('#confirmNew')) await page.click('#btnConfirmYes');
await page.click('#btnPick'); await sleep(300); await page.click('#btnKb');
await page.waitForSelector('#tutorial:not(.hidden)', { timeout: 60000 });
await g(() => { window.__game.maxDt = 0.2; }); await page.click('#tutSkip'); await sleep(500);

// below Lv.10 諾娃 refuses
await g(() => { window.__game.player.pos.set(16, 0, 15); }); await sleep(1500);
check(/需要 Lv\.10/.test(await page.textContent('#dialog')), '諾娃 asks for Lv.10 first');
await g(() => { window.__game.player.pos.set(0, 0, 30); }); await sleep(800);
await g(() => { const G = window.__game; G.player.gainXp(160000); G.player.hp = G.player.maxHp; G.refreshSkillBar(); });
const lv = await g(() => window.__game.player.level);
await g(() => { window.__game.player.pos.set(16, 0, 15); }); await sleep(1500);
const dlg = await page.textContent('#dialog');
check(/這次的試煉/.test(dlg) && /3 \/ 3/.test(dlg), `諾娃 shows the plan at Lv.${lv}: ${dlg.replace(/\s+/g, ' ').slice(0, 90)}`);
await shot('01-nova');
await page.keyboard.press('1');
await page.waitForFunction(() => window.__game.map.id === 'tower' && window.__game.run, null, { timeout: 60000 });
check(true, 'entered 試煉之塔');
await sleep(4000);
await shot('02-wave1');

const bag0 = await g(() => window.__game.bag.length), stones0 = await g(() => window.__game.stones), pots0 = await g(() => window.__game.player.potions);
// clear the waves: hero is invulnerable, each wave's monsters are brought to 1 HP next to the hero and swatted
const t0 = Date.now(); let boss = false, shotBoss = false;
while (Date.now() - t0 < 240000) {
  const st = await g(() => { const G = window.__game, r = G.run; return r ? { wave: r.wave, done: r.done, n: r.mobs.length, boss: r.mobs.some(m => m.def.boss) } : null; });
  if (!st || st.done) break;
  if (st.boss && !shotBoss) { boss = true; await sleep(1500); await shot('03-boss'); shotBoss = true; }
  await g(() => { const G = window.__game, P = G.player; P.invulnUntil = G.now + 1e9; P.hp = P.maxHp; for (const m of G.run.mobs) if (m.alive && m.state !== 'spawn') { m.hp = 1; m.pos.copy(P.pos).add(new P.pos.constructor(1.2, 0, 0)); } });
  await page.keyboard.down('j'); await sleep(700); await page.keyboard.up('j'); await sleep(300);
}
const res = await g(() => { const G = window.__game; return { done: !!G.run?.done, runs: G.dungeon.runs, best: G.dungeon.best, loot: G.loot.filter(l => l.kind === 'gear').map(l => l.item.rarity), bag: G.bag.map(i => i.rarity), min: G.run?.plan.reward.minRarity, stones: G.stones, pots: G.player.potions }; });
check(boss, 'boss wave reached');
check(res.done && res.runs === 1 && res.best > 0, `run cleared, daily counter 1/3, time ${res.best}s`);
// chest gear lands at the hero's feet and is picked up at once; the last 5 pickups are the boss's 2 + the chest's 3
// (both floors are ≥ 稀有), earlier ones are ordinary wave drops
const got = [...res.bag.slice(bag0), ...res.loot].slice(-5);
check(got.length === 5 && got.every(r => r >= res.min), `boss + chest: ${got.length} gear at rarity ≥ ${res.min} (${got})`);
check(res.stones > stones0 && res.pots >= pots0 + 3, `chest: 強化石 ${stones0} → ${res.stones}, potions ${pots0} → ${res.pots}`);
await shot('04-clear');
check(await g(() => window.__game.snapshot().world.map) === 'village', 'a save made inside the tower resumes in the village');
// walk out through the exit portal
await g(() => { window.__game.player.pos.set(0, 0, 33.5); });
await page.waitForFunction(() => window.__game.map.id === 'village', null, { timeout: 60000 });
check(await g(() => window.__game.run === null), 'leaving through the exit portal ends the run');

// 4th run today: no chest
await g(() => { const G = window.__game; G.dungeon.runs = 3; });
await g(() => window.__game.startDungeon());
await page.waitForFunction(() => window.__game.map.id === 'tower' && window.__game.run, null, { timeout: 60000 });
const noChest = await g(async () => { const G = window.__game, r = G.run; for (const m of G.monsters) m.removed = true; r.mobs = []; r.wave = r.plan.waves.length; r.nextAt = 0; const before = G.loot.length;
  await new Promise(res => setTimeout(res, 1500)); return { done: r.done, gear: G.loot.length - before, runs: G.dungeon.runs }; });
check(noChest.done && noChest.gear === 0 && noChest.runs === 3, `after 3 chests a clear gives no chest (${JSON.stringify(noChest)})`);

// dying fails the run
await g(() => { const G = window.__game; G.dungeon.runs = 0; G.enterMap('village', [0, 9]); }); await sleep(1500);
await g(() => window.__game.startDungeon());
await page.waitForFunction(() => window.__game.map.id === 'tower' && window.__game.run, null, { timeout: 60000 });
await sleep(3500);
await g(() => { const G = window.__game, P = G.player; P.invulnUntil = 0; P.hp = 1; G.hurtPlayer(99999); });
await page.waitForFunction(() => window.__game.map.id === 'village', null, { timeout: 60000 });
check(await g(() => window.__game.run === null && !window.__game.player.dead && window.__game.dungeon.runs === 0), 'dying in the tower fails the run, back in the village, no chest used');

// auto-salvage
const sal = await g(() => { const G = window.__game; G.autoSalvage = 1; const n0 = G.bag.length, s0 = G.stones;
  const lo = window.__test.rollItem(20, G.player.cls, 0, () => 0.01); lo.rarity = 1; const ok = G.pickGear(lo);
  const hi = window.__test.rollItem(20, G.player.cls, 2, Math.random); const ok2 = G.pickGear(hi);
  return { ok, ok2, bag: G.bag.length - n0, stones: G.stones - s0, hiR: hi.rarity }; });
check(sal.ok && sal.stones > 0 && sal.bag === 1, `auto-salvage 高級以下 → 強化石 +${sal.stones}, the ${sal.hiR >= 2 ? '稀有+' : ''} item goes to the bag`);
await page.keyboard.press('b'); await sleep(500);
check(/自動分解：高級以下/.test(await page.textContent('#bpAutoSalv')), 'backpack button shows the auto-salvage level');
await shot('05-backpack');
await page.keyboard.press('b');

console.log('ERRORS', errors.length); for (const e of [...new Set(errors)].slice(0, 20)) console.log(' ', e);
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASS');
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
