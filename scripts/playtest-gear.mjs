// Play-test for v1.9 equipment + backpack: rarity gating by item level, drops & pickup, full bag, wear/compare,
// class-bound weapons, enhance/disassemble, auto-equip, per-class gear on class switch, save/continue,
// v4→v5 migration and hostile imported items (clamped stats, escaped names).
// Usage: node scripts/playtest-gear.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/gear'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, acceptDownloads: true })).newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(`error: ${m.text()}`); });
const g = (fn, a) => page.evaluate(fn, a), sleep = (ms) => page.waitForTimeout(ms);
const shot = async (n) => { await page.screenshot({ path: `${out}/${n}.png` }); console.log('shot', n); };
const fail = [];
const check = (ok, msg) => { console.log(ok ? '  ✓' : '  ✗', msg); if (!ok) fail.push(msg); };

await page.goto(url);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await g(() => localStorage.clear()); await page.reload();
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await page.click('#btnNew'); await page.click('#btnPick'); await sleep(300); await page.click('#btnKb');
await page.waitForSelector('#tutorial:not(.hidden)', { timeout: 60000 });
await g(() => { window.__game.maxDt = 0.2; }); await page.click('#tutSkip'); await sleep(500);

// ── rarity gating ──
const roll = (lv, boss, n) => g(([lv, boss, n]) => {
  const G = window.__game; const before = G.loot.length; const out = [];
  for (let i = 0; i < n; i++) G.dropGear({ def: { boss, level: lv }, level: lv, pos: G.player.pos.clone().add(new G.player.pos.constructor(30, 0, 30)) });
  for (const l of G.loot.slice(before)) { out.push(l.item.rarity); G.vfx.remove(l.obj); }
  G.loot.length = before;
  return out;
}, [lv, boss, n]);
const r10 = await roll(10, true, 150), r49 = await roll(49, true, 200), r50 = await roll(50, true, 300), r3 = await roll(3, false, 1500);
const max = a => Math.max(...a);
check(r10.length === 300 && max(r10) <= 1, `Lv.10 boss: 2 drops each, nothing above 高級 (max rarity ${max(r10)})`);
check(max(r49) === 3 && Math.min(...r49) >= 2, `Lv.49 boss: 稀有–英雄 only, no 傳說 yet (min ${Math.min(...r49)}, max ${max(r49)})`);
check(max(r50) === 4, `Lv.50 boss can drop 傳說 (${r50.filter(x => x === 4).length}/600)`);
check(max(r3) === 0 && r3.length > 50 && r3.length < 180, `Lv.3 monsters: ~7% drop rate, 普通 only (${r3.length}/1500)`);

// ── pickup ──
await g(() => { const G = window.__game, P = G.player; P.level = 30; P.hp = P.maxHp; G.stones = 0; G.bag = [];
  G.dropGear({ def: { boss: true, level: 30 }, level: 30, pos: P.pos.clone().add(new P.pos.constructor(2, 0, 0)) }); });
await sleep(4000);
const bag1 = await g(() => window.__game.bag.map(i => i.rarity));
check(bag1.length === 2 && bag1.every(r => r >= 2), `boss drops picked up automatically (${bag1})`);
await shot('01-pickup');

// fill the bag: Lv.30 drops for this hero
await g(() => { const G = window.__game; for (let i = 0; i < 60 && G.bag.length < 40; i++) { const before = G.loot.length; G.dropGear({ def: { boss: true, level: 30 }, level: 30, pos: G.player.pos.clone().add(new G.player.pos.constructor(40, 0, 40)) }); for (const l of G.loot.splice(before)) { G.vfx.remove(l.obj); if (G.bag.length < 40) G.bag.push(l.item); } } });
await g(() => { const G = window.__game, P = G.player; G.dropGear({ def: { boss: false, level: 30 }, level: 31, pos: P.pos.clone() }); if (G.loot.length === 0) G.dropGear({ def: { boss: true, level: 30 }, level: 30, pos: P.pos.clone() }); });
await sleep(3000);
const full = await g(() => ({ bag: window.__game.bag.length, ground: window.__game.loot.filter(l => l.kind === 'gear').length, toast: document.getElementById('toasts').textContent }));
check(full.bag === 40 && full.ground > 0 && /背包滿了/.test(full.toast), `full bag leaves loot on the ground with a hint (${JSON.stringify({ bag: full.bag, ground: full.ground })})`);

// ── backpack UI ──
await page.keyboard.press('b'); await sleep(400);
check(await page.isVisible('#backpack') && await g(() => window.__game.paused), 'B opens the backpack and pauses');
const atk0 = await g(() => Math.round(window.__game.player.atk(window.__game.now)));
await page.click('#bpAuto'); await sleep(300);
const worn = await g(() => Object.keys(window.__game.player.gear).length);
const atk1 = await g(() => Math.round(window.__game.player.atk(window.__game.now)));
check(worn >= 4 && atk1 > atk0, `一鍵穿上: ${worn} slots worn, ATK ${atk0} → ${atk1}`);
// click an unworn bag item → detail card with comparison
await page.click('#bpBag .bpCell[data-uid]'); await sleep(300);
check(await page.isVisible('.bpCard') && /比較|穿上|穿戴/.test(await page.textContent('#bpDetail')), 'item card shows stats + compare');
await shot('02-backpack');
// another class's weapon can't be worn
const foreign = await g(() => { const G = window.__game; const it = G.bag.find(x => x.cls && x.cls !== G.player.cls) ?? (() => { const x = structuredClone(G.bag[0]); x.slot = 'weapon'; x.cls = G.player.cls === 'mage' ? 'rogue' : 'mage'; x.uid = 'foreign1'; G.bag[0] = x; return x; })(); return G.equipItem(it.uid); });
check(/武器/.test(foreign), `other class's weapon refused: ${foreign}`);
// enhance +1..+5 always succeeds
const enh = await g(() => { const G = window.__game, it = Object.values(G.player.gear)[0]; G.stones = 500; const res = []; for (let i = 0; i < 5; i++) res.push(G.enhance(it.uid).ok); return { res, plus: it.plus, stones: G.stones }; });
check(enh.res.every(Boolean) && enh.plus === 5, `+1..+5 always succeed (now +${enh.plus}, stones left ${enh.stones})`);
// Deterministic: force one unlucky roll first (a real 5-in-a-row streak happens ~7% of the time), then let it run.
const hi = await g(() => { const G = window.__game, it = Object.values(G.player.gear)[0]; G.stones = 5000; const R = Math.random; Math.random = () => 0.999; const f = G.enhance(it.uid); Math.random = R; let n = 1; while (it.plus < 10 && n < 200) { n++; G.enhance(it.uid); } return { failed: !f.ok, plusAfterFail: 5, plus: it.plus, tries: n }; });
check(hi.failed && hi.plus === 10, `+6..+10 can fail, item kept (failed once, reached +10 in ${hi.tries} tries)`);
// bulk salvage: two clicks
const n01 = await g(() => window.__game.bag.filter(x => x.rarity <= 1).length);
await g(() => { const G = window.__game; for (let i = 0; i < 3 && G.bag.length < 40; i++) G.bag.push({ ...structuredClone(G.bag[0]), uid: 'junk' + i, rarity: 0, cls: undefined, slot: 'boots', affixes: [] }); });
await page.click('#bpSalvage'); await sleep(150);
const still = await g(() => window.__game.bag.filter(x => x.rarity <= 1).length);
await page.click('#bpSalvage'); await sleep(200);
const after = await g(() => ({ junk: window.__game.bag.filter(x => x.rarity <= 1).length, stones: window.__game.stones }));
check(still >= 3 && after.junk === 0, `bulk salvage needs a 2nd click (${still} → ${after.junk}, stones ${after.stones}); had ${n01}`);
await page.keyboard.press('b'); await sleep(200);
check(!(await g(() => window.__game.paused)), 'B closes and resumes');

// ── per-class gear + save/continue ──
const gearKnight = await g(() => Object.keys(window.__game.player.gear).sort().join(','));
await g(() => window.__game.switchClass('mage')); await sleep(2500);
const mage = await g(() => ({ cls: window.__game.player.cls, gear: Object.keys(window.__game.player.gear).length, bag: window.__game.bag.length }));
check(mage.cls === 'mage' && mage.gear === 0 && mage.bag > 0, `switching class: new class wears nothing, shared bag stays (${JSON.stringify(mage)})`);
await g(() => window.__game.switchClass('knight')); await sleep(2500);
check(await g(() => Object.keys(window.__game.player.gear).sort().join(',')) === gearKnight, 'switching back restores that class\'s gear');
await g(() => window.__game.save());
const saved = await g(() => JSON.parse(localStorage.getItem('qt-gesture-rpg-save')));
check(saved.v === 5 && saved.shared.bag.length > 0 && Object.keys(saved.classes.knight.gear).length > 0, 'save v5 holds bag, stones and gear');
await page.reload(); await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await page.click('#btnCont'); await sleep(500); await page.click('#btnKb');
await page.waitForSelector('#help:not(.hidden)', { timeout: 60000 }); await page.click('#helpClose');
check(await g(() => Object.keys(window.__game.player.gear).sort().join(',') + (window.__game.stones > 0 ? '' : '!nostones')) === gearKnight, 'continue restores gear + stones');

// ── v4 migration + hostile import ──
const v4 = { v: 4, savedAt: Date.now(), active: 'rogue', classes: { rogue: { level: 12, xp: 0, learned: {}, equipped: [null, null, null, null, null], kills: 0 } }, shared: { potions: 3, pets: { owned: {}, active: null, eggs: [] } }, world: { map: 'village', x: 0, z: 9 }, quests: { active: {}, done: [], tracked: null }, bossKills: [] };
const evil = JSON.parse(JSON.stringify(saved));
evil.shared.bag[0].name = '<img src=x onerror="window.__pwned=1">';
evil.shared.bag[0].base = { atk: 999999 };
evil.shared.bag[1].slot = 'hat';
evil.classes.knight.gear.weapon = { ...evil.classes.knight.gear.weapon ?? evil.shared.bag[2], slot: 'weapon', cls: 'mage' };
fs.writeFileSync(`${out}/v4.json`, JSON.stringify(v4)); fs.writeFileSync(`${out}/evil.json`, JSON.stringify({ app: 'qt-gesture-rpg', format: 1, save: evil }));
await page.keyboard.press('Escape'); await page.click('#btnSettings'); await page.click('.tab[data-tab="save"]');
await page.setInputFiles('#importFile', `${out}/v4.json`);
await page.waitForSelector('#importConfirm:not(.hidden)'); check(/v4/.test(await page.textContent('#impBody')), 'v4 save accepted for import (auto-upgrade)');
await page.click('#impNo');
await page.setInputFiles('#importFile', `${out}/evil.json`);
await page.waitForSelector('#importConfirm:not(.hidden)');
const warn = await page.textContent('#impBody');
check(/無效/.test(warn), `bad items reported: ${warn.match(/⚠️[^。]*/)?.[0]}`);
await Promise.all([page.waitForEvent('load'), page.click('#impYes')]);
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
const imp = await g(() => JSON.parse(localStorage.getItem('qt-gesture-rpg-save')));
check(imp.shared.bag[0].base.atk < 100 && !imp.shared.bag.some(i => i.slot === 'hat') && imp.classes.knight.gear.weapon?.cls !== 'mage', `imported stats clamped (atk ${imp.shared.bag[0].base.atk}), bad slot dropped, foreign weapon unequipped`);
await page.click('#btnCont'); await sleep(500); await page.click('#btnKb');
await page.waitForSelector('#help:not(.hidden)', { timeout: 60000 }); await page.click('#helpClose');
await page.keyboard.press('b'); await sleep(300);
await page.click(`#bpBag .bpCell[data-uid="${imp.shared.bag[0].uid}"]`); await sleep(300);
check(!(await g(() => window.__pwned)) && !(await g(() => !!document.querySelector('#backpack img'))), 'hostile item name rendered as text');
await shot('03-imported-item');

console.log('errors:', errors.length ? errors : 'none');
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASS');
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
