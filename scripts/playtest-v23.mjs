// Play-test for v2.3: 召喚師 / 補師 classes, the fixed-id advancement skills, 秘境 dungeons and the field/dungeon drop tables.
// Unit part (vite SSR): skill data integrity, drop odds, 秘境 plans, save sanitising.
// Browser part: pick the 召喚師 on the class screen → summon / guard / sacrifice / frenzy; switch to 補師 → shield soaks a
// boss-ultimate-sized hit, heal + heal-over-time, atonement leech, guardian angel; ⚔️ 副本 panel lists every 秘境;
// clear a 秘境 (waves → harder boss → berserk → chest on the dungeon table); old berserker saves get 血月隕擊.
// Usage: node scripts/playtest-v23.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';
import { createServer } from 'vite';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/v23'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const fail = []; const check = (ok, msg) => { console.log(ok ? '  ✓' : '  ✗', msg); if (!ok) fail.push(msg); };

// ── unit ──
{
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
  const D = await server.ssrLoadModule('/src/game/data.ts');
  const G = await server.ssrLoadModule('/src/game/gear.ts');
  const DG = await server.ssrLoadModule('/src/game/dungeon.ts');
  const IO = await server.ssrLoadModule('/src/game/SaveIO.ts');
  const { MAPS } = await server.ssrLoadModule('/src/world/maps.ts');
  const ids = D.SKILLS.map(s => s.id), dup = ids.filter((x, i) => ids.indexOf(x) !== i);
  check(!dup.length, `every skill id is unique (was: b_ragnarok, b_rift, m_prism shared by a 轉職 skill and a 第六階 skill) ${dup}`);
  for (const c of ['summoner', 'healer']) {
    const sk = D.skillsOf(c), tiers = t => sk.filter(s => s.tier === t && !s.branch).length;
    const adv = D.advancesOf(c);
    check(sk.filter(s => s.starter).length === 2 && tiers(1) === 2 && tiers(2) === 1 && tiers(3) === 1 && tiers(4) === 2 && tiers(6) === 2,
      `${D.CLASSES[c].name}: 2 starters + T1×2 + T2 + T3 + T4×2 + T6×2 like every class`);
    check(adv.length === 2 && adv.every(a => sk.filter(s => s.branch === a.id).length === 2 && sk.some(s => s.branch === a.id && s.ult)), `${D.CLASSES[c].name}: 2 轉職 routes, each 1 mid + 1 ult (${adv.map(a => a.name)})`);
  }
  check(D.skillsOf('summoner').filter(s => s.kind === 'summon' || s.summon).length >= 8, 'summoner: most skills call spirits');
  // drop tables
  const sum = a => a.reduce((x, y) => x + y, 0);
  const f80 = G.rarityOdds(85, 'field'), d80 = G.rarityOdds(85, 'dungeon'), f38 = G.rarityOdds(38, 'field'), d38 = G.rarityOdds(38, 'dungeon');
  check(Math.abs(sum(f80) - 1) < 1e-9 && Math.abs(sum(d38) - 1) < 1e-9 && Math.abs(sum(G.rarityOdds(1, 'field')) - 1) < 1e-9, 'odds sum to 100 % at every source (also Lv.1 with one tier)');
  check(f80[5] === 0.03 && d80[5] === 0.45 && f38[3] === 0.03 && d38[3] === 0.37 && d38[4] === 0.08 && f38[4] === 0,
    `best colour: field 3 % vs dungeon 37–45 %; Lv.38 秘境 can 越級 drop 傳說 (8 %), the open map can't  field85=${f80.map(x => x.toFixed(2))} dungeon38=${d38.map(x => x.toFixed(2))}`);
  check(G.rollItem(85, 'healer', 0, () => 0.999, 'weapon').ilvl === 85 && G.rollItem(85, 'healer', 0, () => 0.5, 'weapon').name.length > 0, 'item level = map level; new classes have weapon names');
  check(G.rarityOdds(12, 'field', 2)[1] === 1 && G.rarityOdds(40, 'field', 2)[2] > 0.9, 'field boss floor 稀有 is still capped by what the item level unlocks (Lv.12 → 高級)');
  // 秘境
  let ok = true, why = '';
  for (const r of DG.RIFTS) {
    const p = DG.planRift(r);
    if (!DG.planValid(p) || !MAPS[r.id]?.instance) { ok = false; why = `${r.id} invalid`; break; }
    const bl = D.monsterById(p.boss.id).level + p.boss.bonus;
    if (bl !== r.level || p.waves.flat().some(e => D.monsterById(e.id).level + e.bonus > r.level + 1)) { ok = false; why = `${r.id}: boss Lv${bl} vs ${r.level}`; break; }
  }
  check(ok && DG.RIFTS.length === 14, `14 秘境, boss at the 秘境 level, arenas exist ${why}`);
  check(DG.RIFTS.every((r, i, a) => !i || a[i - 1].level <= r.level), `秘境 ordered by level: ${DG.RIFTS.map(r => r.level).join(' ')}`);
  const base = { v: 5, savedAt: 1, active: 'healer', classes: { healer: { level: 20, xp: 0, learned: { h_smite: 1, h_mend: 1, k_spin: 1 }, equipped: ['h_smite', 'k_spin'] } }, shared: { potions: 3, pets: { owned: {}, active: null, eggs: [] }, bag: [], stones: 0 }, world: { map: 'rift_coral', x: 0, z: 0 }, quests: { active: {}, done: [] }, bossKills: [] };
  const evil = structuredClone(base); evil.shared.rifts = { rift_coral: { day: '2026-01-01', runs: 99, best: -3 }, rift_fake: { day: 'x', runs: 1 }, __proto__x: 1 };
  const s = IO.sanitizeSave(evil, []);
  check(s.classes.healer && !s.classes.healer.learned.k_spin && s.shared.rifts.rift_coral.runs === 2 && s.shared.rifts.rift_coral.best === 1 && !('rift_fake' in s.shared.rifts) && s.world.map === 'village',
    `save: healer kept, other-class skill dropped, 秘境 runs clamped, unknown 秘境 dropped, a save inside a 秘境 resumes in the village ${JSON.stringify(s.shared.rifts)}`);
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
await sleep(400);
check(await page.locator('.ccard').count() === 6, 'class screen shows 6 classes');
await page.click('.ccard[data-id="summoner"]'); await sleep(2500);
await shot('01-class-summoner');
await page.click('.ccard[data-id="healer"]'); await sleep(2500);
await shot('02-class-healer');
await page.click('.ccard[data-id="summoner"]'); await sleep(1500);
await page.click('#btnPick'); await sleep(300); await page.click('#btnKb');
await page.waitForSelector('#tutorial:not(.hidden)', { timeout: 60000 });
await g(() => { window.__game.maxDt = 0.2; }); await page.click('#tutSkip'); await sleep(800);
check(await g(() => window.__game.player.cls) === 'summoner', 'playing the 召喚師');

// level up, learn everything, go somewhere with monsters
await g(() => { const G = window.__game, P = G.player; P.gainXp(4e6); for (const s of P.skillPool) if (!s.branch) P.learn(s.id); P.hp = P.maxHp; P.mp = 99999; G.refreshSkillBar(); });
await g(() => window.__game.enterMap('coralbay', [0, 60])); await sleep(2500);
const spawn = (id, n) => g(([id, n]) => { const G = window.__game, P = G.player; return Promise.all(Array.from({ length: n }, (_, i) => G.spawnMonster(id, P.pos.clone().add(new P.pos.constructor(Math.cos(i) * 6, 0, Math.sin(i) * 6)), 0))).then(() => G.monsters.length); }, [id, n]);
await spawn('crab_big', 3); await sleep(1500);
const cast = (id) => g((id) => { const G = window.__game, P = G.player; P.mp = 99999; P.cooldowns = {}; P.actionUntil = 0; P.cancelAt = 0; G.tryCast(window.__skill(id), false); }, id);
await g(() => { window.__skill = id => window.__game.player.skillPool.find(s => s.id === id); });
await g(() => { window.__mine = window.__game.monsters.filter(m => m.alive && m.def.id === 'crab_big'); });
const hp0 = await g(() => window.__mine.reduce((a, m) => a + (m.alive ? m.hp : 0), 0));
await cast('s_fox'); await sleep(800); await cast('s_golem'); await sleep(800); await cast('s_wisps'); await sleep(800);
const n1 = await g(() => window.__game.summons.length);
check(n1 === 7, `summons out: 2 foxes + guardian + 4 wisps = ${n1}`);
await g(() => { const G = window.__game; G.player.invulnUntil = G.now + 1e9; });
await sleep(5000);
const hp1 = await g(() => window.__mine.reduce((a, m) => a + (m.alive ? m.hp : 0), 0));
check(hp1 < hp0, `spirits fight on their own: monster HP ${hp0} → ${hp1}`);
await shot('03-summoner-army');
const guard = await g(() => { const G = window.__game, P = G.player; P.invulnUntil = 0; const h = P.hp; G.hurtPlayer(1000, true); const a = h - P.hp; P.hp = P.maxHp; return { a, guard: G.summonGuard() }; });
check(guard.guard === 0.2 && guard.a === 800, `岩甲守衛 guard: a 1000 hit lands as ${guard.a}`);
await cast('s_titan'); await sleep(1200);
check(await g(() => window.__game.summons.some(s => s.spec.name === '星界泰坦')), '星界泰坦 ultimate is summoned');
await shot('04-titan');
await cast('s_frenzy'); await sleep(300);
check(await g(() => window.__game.summons.every(s => s.bonus >= 0.6)), '狂靈咆哮 empowers every spirit');
const beforeSac = await g(() => ({ n: window.__game.summons.length, hp: window.__game.monsters.filter(m => m.alive).reduce((a, m) => a + m.hp, 0) }));
await g(() => { const G = window.__game; G.player.hp = G.player.maxHp * 0.3; });
const hpSelf0 = await g(() => window.__game.player.hp);
await cast('s_sacrifice'); await sleep(1500);
const afterSac = await g(() => ({ n: window.__game.summons.length, hp: window.__game.monsters.filter(m => m.alive).reduce((a, m) => a + m.hp, 0), self: window.__game.player.hp }));
check(beforeSac.n > 0 && afterSac.n === 0 && afterSac.self > hpSelf0, `靈魂獻祭: ${beforeSac.n} spirits explode, hero healed ${Math.round(hpSelf0)} → ${Math.round(afterSac.self)}`);
await shot('05-sacrifice');
await cast('s_frenzy'); await sleep(300);
check(await g(() => window.__game.summons.length === 2), '狂靈咆哮 with no spirits calls 2 foxes first');
const capN = await g(async () => { const G = window.__game; for (let i = 0; i < 4; i++) { G.summonSpirits(window.__skill('s_wisps').summon); } return G.summons.length; });
check(capN === 9, `spirit cap: ${capN} (oldest leave first)`);
await g(() => window.__game.enterMap('village', [0, 12])); await sleep(2500);
check(await g(() => window.__game.summons.length === 0 && window.__game.world.scene.children.length > 0), 'spirits are dismissed on map change');

// ── 補師 ──
await g(() => window.__game.switchClass('healer')); await sleep(2500);
await g(() => { const G = window.__game, P = G.player; P.gainXp(4e6); for (const s of P.skillPool) if (!s.branch) P.learn(s.id); P.hp = P.maxHp; P.mp = 99999; G.refreshSkillBar(); });
check(await g(() => window.__game.player.cls === 'healer' && window.__game.player.lifesteal >= 0.05), '補師 has the 慈光 5 % passive');
await shot('06-healer');
await cast('h_shield'); await sleep(500);
const sh = await g(() => { const G = window.__game, P = G.player; P.invulnUntil = 0; const h0 = P.hp, s0 = P.shieldHp; G.hurtPlayer(Math.round(P.maxHp * 0.3), true); return { s0, h0, h1: P.hp, s1: P.shieldHp, max: P.maxHp, icon: P.buffs.some(b => b.id === 'shield') }; });
check(sh.s0 === Math.round(sh.max * 0.35) && sh.h1 === sh.h0 && sh.s1 > 0 && sh.icon, `光之護盾 ${sh.s0} soaks a 30 % boss-ult hit (HP unchanged, ${sh.s1} left)`);
const heal = await g(() => { const G = window.__game, P = G.player; P.shieldHp = 0; P.hp = Math.round(P.maxHp * 0.3); return P.hp; });
await cast('h_mend'); await sleep(700);
const healMid = await g(() => window.__game.player.hp);
await sleep(4200);
const healEnd = await g(() => window.__game.player.hp);
check(healMid > heal && healEnd > healMid, `治癒術: ${heal} → ${healMid} → (heal over time) ${healEnd}`);
await g(() => window.__game.enterMap('coralbay', [0, 60])); await sleep(2500);
await spawn('crab_big', 2); await sleep(1500);
const lee = await g(async () => { const G = window.__game, P = G.player; P.invulnUntil = G.now + 1e9; P.hp = Math.round(P.maxHp * 0.4); const h0 = P.hp; G.lock = G.monsters.find(m => m.alive); P.cooldowns = {}; P.actionUntil = 0; P.cancelAt = 0; G.tryCast(window.__skill('h_smite'), false); await new Promise(r => setTimeout(r, 1500)); return { h0, h1: P.hp }; });
check(lee.h1 > lee.h0, `聖光懲擊 atonement: dealing damage heals ${lee.h0} → ${Math.round(lee.h1)}`);
await shot('07-healer-fight');
const sav = await g(() => { const G = window.__game, P = G.player; P.advanceTo('bishop'); G.refreshSkillBar(); P.mp = 99999; P.cooldowns = {}; P.actionUntil = 0; P.cancelAt = 0; G.tryCast(window.__skill('h_redeem'), false); return 0; });
await sleep(600);
const sav2 = await g(() => { const G = window.__game, P = G.player; P.invulnUntil = 0; P.shieldHp = 0; P.hp = 10; G.hurtPlayer(999999, true); return { dead: P.dead, hp: P.hp, max: P.maxHp }; });
check(!sav2.dead && Math.abs(sav2.hp - sav2.max * 0.5) <= 1, `聖光救贖 (大主教) cheats one lethal hit → ${sav2.hp}/${sav2.max}`);
await sleep(1600);
const sav3 = await g(() => { const G = window.__game, P = G.player; P.invulnUntil = 0; P.shieldHp = 0; P.hp = 10; G.hurtPlayer(999999, true); const d = P.dead; return d; });
check(sav3, 'only once per cast');
await sleep(6000);

// ── ⚔️ 副本 panel + a 秘境 run ──
await g(() => { const G = window.__game, P = G.player; if (P.dead) G.respawn(); P.invulnUntil = 0; });
await sleep(1500);
await g(() => { const G = window.__game; G.player.level = 40; G.player.hp = G.player.maxHp; });
await page.keyboard.press('u'); await sleep(700);
const cards = await page.locator('#dgList .dg').count();
const sel = await g(() => document.querySelector('#dgList .dg.sel h3')?.textContent);
check(cards === 15, `副本 panel: tower + 14 秘境 (${cards}), cursor on the newest one you can enter: ${sel}`);
await shot('08-dungeon-panel');
await page.keyboard.press('u');
const bag0 = await g(() => window.__game.bag.length), st0 = await g(() => window.__game.stones);
const err = await g(() => window.__game.quickDungeon('rift_coral'));
check(err === null, 'teleport into 沉沒的珊瑚神殿 (Lv.38, needs Lv.35)');
await page.waitForFunction(() => window.__game.map.id === 'rift_coral' && window.__game.run, null, { timeout: 60000 });
await sleep(3500);
await shot('09-rift-wave');
const t0 = Date.now(); let boss = null, enr = false;
while (Date.now() - t0 < 240000) {
  const st = await g(() => { const G = window.__game, r = G.run; const b = r?.mobs.find(m => m.def.boss); return r ? { done: r.done, boss: b ? { hp: b.maxHp, atk: b.atk, lv: b.level, pace: b.ultPace, enraged: b.enraged } : null } : null; });
  if (!st || st.done) break;
  if (st.boss && !boss) {
    boss = st.boss; await sleep(1500); await shot('10-rift-boss');
    // jump to the last minute: berserk
    await g(() => { const G = window.__game; G.run.endsAt = G.now + 50; }); await sleep(800);
    enr = await g(() => window.__game.run.mobs.find(m => m.def.boss)?.enraged);
    await shot('11-rift-berserk');
  }
  await g(() => { const G = window.__game, P = G.player; P.invulnUntil = G.now + 1e9; P.hp = P.maxHp; for (const m of G.run.mobs) if (m.alive && m.state !== 'spawn') { m.hp = 1; m.pos.copy(P.pos).add(new P.pos.constructor(1.2, 0, 0)); } });
  await page.keyboard.down('j'); await sleep(700); await page.keyboard.up('j'); await sleep(300);
}
check(boss && boss.lv === 38 && boss.pace === 0.7, `秘境 boss: 珊瑚蟹王 Lv.${boss?.lv}, HP ${boss?.hp}, ATK ${boss?.atk}, ult timers ×${boss?.pace}`);
check(enr, 'boss goes berserk in the last minute');
await sleep(2500);
const res = await g(() => { const G = window.__game; return { done: !!G.run?.done, st: G.rifts.rift_coral, bag: G.bag.slice(-6).map(i => [i.rarity, i.ilvl]), stones: G.stones }; });
check(res.done && res.st?.runs === 1 && res.st.best > 0, `秘境 cleared, its own chest counter 1/2 (${JSON.stringify(res.st)})`);
check(res.bag.length >= 6 && res.bag.every(([r, l]) => r >= 2 && l === 38), `boss 3 + chest 3 gear at item level 38, rarity ≥ 稀有: ${JSON.stringify(res.bag)}`);
check(res.stones > st0, `chest 強化石 ${st0} → ${res.stones}`);
await shot('12-rift-clear');
check(await g(() => window.__game.snapshot().shared.rifts.rift_coral.runs) === 1, 'the 秘境 counter is saved');
await page.keyboard.press('u'); await sleep(600);
check(/離開副本/.test(await page.textContent('#dgList .dg.sel')), 'inside: the panel cursor sits on this 秘境 with a leave button');
await page.keyboard.press('1');
await page.waitForFunction(() => window.__game.map.id === 'coralbay', null, { timeout: 60000 });
check(true, 'leaving returns to where you teleported from');

// ── drop tables in play (10 000 rolls each) ──
const dist = await g(() => { const r = (src) => { const c = [0, 0, 0, 0, 0, 0]; for (let i = 0; i < 10000; i++) c[window.__test.rollItem(85, 'mage', 0, Math.random, undefined, undefined, src).rarity]++; return c.map(x => x / 100); }; return { field: r('field'), dungeon: r('dungeon') }; });
check(dist.field[5] < 5 && dist.dungeon[5] > 35, `Lv.85 rolls — field 神話 ${dist.field[5]}% vs dungeon ${dist.dungeon[5]}%`);

// ── old berserker save (advanced before the id fix) ──
await g(() => localStorage.setItem('qt-gesture-rpg-save', JSON.stringify({ v: 5, savedAt: 1, active: 'barbarian', classes: { barbarian: { level: 40, xp: 0, learned: { b_leap: 1, b_roar: 1, b_blood: 1, b_ragnarok: 1 }, equipped: ['b_leap', 'b_roar', 'b_blood', null, 'b_ragnarok'], kills: 0, advance: 'berserker', gear: {} } }, shared: { potions: 3, pets: { owned: {}, active: null, eggs: [] }, bag: [], stones: 0 }, world: { map: 'village', x: 0, z: 12 }, quests: { active: {}, done: ['main1'], tracked: null }, bossKills: [] })));
await page.reload();
await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
await page.click('#btnCont'); await sleep(1500); await page.click('#btnKb'); await sleep(3500);
const mig = await g(() => ({ eq: window.__game.player.equipped, learned: Object.keys(window.__game.player.learned) }));
check(mig.eq[4] === 'b_bloodmoon' && mig.learned.includes('b_ragnarok'), `old 狂戰神 save: ult slot now 血月隕擊, the 第六階 諸神黃昏 stays learned (${mig.eq})`);

console.log('ERRORS', errors.length); for (const e of [...new Set(errors)].slice(0, 20)) console.log(' ', e);
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASS');
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
