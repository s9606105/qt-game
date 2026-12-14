// Play-test for v2.2 HUD: 🗺 大地圖 click-to-walk, the tidied top-right menu, and the ⚔️ 副本 quick-teleport panel.
// Unit part (vite SSR): on every field map, A* finds a path from the start to every portal and NPC, and paths only
// cross walkable cells. Browser part: menu layout (no 日誌 button inside the quest card, buttons under the minimap),
// M / minimap click opens the map, a click walks to an NPC, a cross-map route walks through a portal, manual input
// cancels, the 副本 panel keeps the Lv.10 gate, teleports in with 1, and leaving returns to the exact spot.
// Usage: node scripts/playtest-hud.mjs <url> <outDir>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';
import { createServer } from 'vite';

const [url = 'http://localhost:4173/?q=low', out = 'test-artifacts/hud'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const fail = []; const check = (ok, msg) => { console.log(ok ? '  ✓' : '  ✗', msg); if (!ok) fail.push(msg); };

// ── unit ──
{
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
  const N = await server.ssrLoadModule('/src/game/nav.ts');
  const T = await server.ssrLoadModule('/src/world/terrain.ts');
  const { MAPS } = await server.ssrLoadModule('/src/world/maps.ts');
  // synthetic: a wall with one gap
  const g = N.buildGrid(10, 1, (x, z) => !(Math.abs(x) < 1 && z > -6));
  const p = N.findPath(g, { x: -5, z: 5 }, { x: 5, z: 5 });
  check(!!p && p.every((q, i) => N.lineClear(g, i ? p[i - 1] : { x: -5, z: 5 }, q)) && p.some(q => q.z < -6), `synthetic wall: path goes round through the gap (${p?.length} waypoints)`);
  check(N.findPath(N.buildGrid(10, 1, (x) => Math.abs(x) > 1), { x: -5, z: 0 }, { x: 5, z: 0 }) === null, 'a fully walled-off target is unreachable');
  let worst = '', ok = true, n = 0, ms = 0;
  for (const def of Object.values(MAPS)) {
    T.setTerrain(def);
    const R = def.playRadius - 0.4;
    const t0 = performance.now();
    const grid = N.buildGrid(def.playRadius, N.cellFor(def.playRadius), (x, z) => x * x + z * z < R * R && T.heightAt(x, z) > T.WATER_LEVEL - 0.35 && T.normalAt(x, z).y > 0.55);
    ms = Math.max(ms, performance.now() - t0);
    const from = { x: def.start[0], z: def.start[1] };
    const goals = [...def.portals.map(q => ({ ...q, what: `portal ${q.id}` })), ...def.npcs.map(q => ({ ...q, what: `npc ${q.id}` }))];
    for (const q of goals) {
      n++;
      const path = N.findPath(grid, from, q);
      const end = path?.[path.length - 1];
      if (!path || Math.hypot(end.x - q.x, end.z - q.z) > (q.what.startsWith('portal') ? 2.6 : 4)) { ok = false; worst = `${def.id} → ${q.what}`; }
    }
  }
  check(ok, `every field map: start → each portal / NPC is reachable (${n} routes) ${worst}`);
  check(ms < 400, `grid build ≤ 400 ms per map in node (worst ${ms.toFixed(0)} ms)`);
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
await g(() => { window.__game.maxDt = 0.2; }); await page.click('#tutSkip'); await sleep(800);

// layout
check(await page.$('#quest button') === null, 'the quest card has no stray 日誌 button any more');
const box = async (s) => page.$eval(s, el => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
const mini = await box('#mapWrap'), menu = await box('#topBtns'), quest = await box('#quest');
check(Math.abs(menu.l - mini.l) < 2 && Math.abs(menu.r - mini.r) < 2 && menu.t >= mini.b, `menu sits exactly under the minimap (${JSON.stringify(menu)})`);
check(quest.r <= mini.l, 'quest card does not overlap the minimap');
for (const id of ['btnMap', 'btnDungeon', 'btnLog', 'btnBag', 'btnBook', 'btnHelp', 'btnPause']) {
  const b = await box(`#${id}`);
  check(b.r - b.l > 20 && b.b - b.t > 20, `#${id} visible (${Math.round(b.r - b.l)}×${Math.round(b.b - b.t)})`);
}
await page.click('#btnLog'); await sleep(300);
check(await page.isVisible('#questlog'), '📜 日誌 button opens the quest log'); await page.keyboard.press('Escape'); await sleep(200);
await shot('01-hud');

// big map: minimap click opens it, game pauses
await page.click('#mapWrap'); await sleep(500);
check(await page.isVisible('#worldmap') && await g(() => window.__game.paused), 'clicking the minimap opens the 大地圖 and pauses');
await shot('02-worldmap');
// click on the NPC 諾娃 (tower NPC in the village)
const nova = await g(() => window.__game.map.npcs.find(n => n.id === 'tower'));
const cv = await box('#wmCanvas');
const R = await g(() => window.__game.map.playRadius + 6);
const toPx = (x, z) => ({ x: cv.l + (x / R * 0.5 + 0.5) * (cv.r - cv.l), y: cv.t + (z / R * 0.5 + 0.5) * (cv.b - cv.t) });
let pt = toPx(nova.x, nova.z);
await page.mouse.move(pt.x, pt.y); await sleep(200);
await shot('03-worldmap-hover');
await page.mouse.click(pt.x, pt.y); await sleep(300);
check(!(await page.isVisible('#worldmap')) && await g(() => !!window.__game.nav && !window.__game.paused), 'a click on the map closes it and starts walking');
await sleep(1500);
await shot('04-autowalk-minimap');
await page.waitForFunction(() => !window.__game.nav, null, { timeout: 90000 }).catch(() => {});
const d = await g((n) => Math.hypot(window.__game.player.pos.x - n.x, window.__game.player.pos.z - n.z), nova);
check(d < 4.5, `hero walked to 諾娃 by itself (ends ${d.toFixed(1)} m away)`);

// manual input cancels
await g(() => window.__game.navigateTo('village', 0, 40, 'test'));
await sleep(600);
await page.keyboard.down('a'); await sleep(400); await page.keyboard.up('a');
check(await g(() => window.__game.nav === null), 'pressing a movement key cancels the auto-walk');

// cross-map: walk to the meadow through the portal
await g(() => window.__game.player.gainXp(20000));
await page.keyboard.press('m'); await sleep(400);
await page.click('.wmMap[data-id="meadow"]'); await sleep(300);
await page.waitForFunction(() => window.__game.map.id === 'meadow', null, { timeout: 150000 }).catch(() => {});
check(await g(() => window.__game.map.id === 'meadow'), 'choosing 花之草原 walks through the portal by itself');
await page.waitForFunction(() => !window.__game.nav, null, { timeout: 60000 }).catch(() => {});
const ds = await g(() => { const G = window.__game; return Math.hypot(G.player.pos.x - G.map.start[0], G.player.pos.z - G.map.start[1]); });
check(ds < 4, `…and keeps walking to its destination on the other side (${ds.toFixed(1)} m)`);
// locked map refuses
await page.keyboard.press('m'); await sleep(400);
check(await page.$$eval('.wmMap.locked', els => els.length) > 0, 'maps above the hero level are shown locked');
await page.click('.wmMap.locked'); await sleep(300);
check(await g(() => window.__game.nav === null), 'a locked map is not navigated to');
await page.keyboard.press('m'); await sleep(200);

// 副本 panel: Lv gate first
await g(() => { const G = window.__game; G.player.level = 5; });
await page.keyboard.press('u'); await sleep(400);
check(await page.isVisible('#dungeons') && await page.$eval('#dgList button.go', b => b.disabled), 'below Lv.10 the 副本 teleport button is locked');
await page.keyboard.press('u'); await sleep(200);
await g(() => { const G = window.__game; G.player.gainXp(160000); G.player.hp = G.player.maxHp; G.refreshSkillBar(); });
const here = await g(() => { const G = window.__game; G.player.pos.set(G.map.start[0] + 6, 0, G.map.start[1] + 3); return { map: G.map.id, x: G.player.pos.x, z: G.player.pos.z }; });
await page.click('#btnDungeon'); await sleep(400);
const txt = await page.textContent('#dgList');
check(/3 \/ 3/.test(txt) && /試煉之塔/.test(txt), `panel shows 試煉之塔 with today's chests: ${txt.replace(/\s+/g, ' ').slice(0, 80)}`);
await shot('05-dungeon-panel');
// v2.3: the gesture cursor opens on the newest 秘境 you can enter; 比 3 cycles (wraps back to 試煉之塔)
check(await page.$eval('#dgList', l => !l.querySelector('.dg.sel')?.textContent.includes('試煉之塔')), 'cursor starts on the highest unlocked 秘境');
for (let k = 0; k < 16 && !(await page.$eval('#dgList', l => !!l.querySelector('.dg.sel')?.textContent.includes('試煉之塔'))); k++) { await page.keyboard.press('3'); await sleep(250); }
check(await page.$eval('#dgList', l => !!l.querySelector('.dg.sel')?.textContent.includes('試煉之塔')), 'key 3 (= 比 3) cycles the cursor back to 試煉之塔');
await page.keyboard.press('1');
await page.waitForFunction(() => window.__game.map.id === 'tower' && window.__game.run, null, { timeout: 60000 }).catch(() => {});
check(await g(() => window.__game.map.id === 'tower' && !!window.__game.run), 'key 1 (= 比 1) teleports straight into 試煉之塔');
check(await g((h) => window.__game.towerReturn?.map === h.map, here), 'the spot we came from is remembered');
await sleep(2500);
await shot('06-in-tower');
await page.keyboard.press('u'); await sleep(400);
check(/離開副本/.test(await page.textContent('#dgList')), 'inside, the panel offers 離開副本');
await page.keyboard.press('1');
await page.waitForFunction((h) => window.__game.map.id === h.map, here, { timeout: 60000 }).catch(() => {});
const back = await g(() => ({ map: window.__game.map.id, x: window.__game.player.pos.x, z: window.__game.player.pos.z, run: window.__game.run }));
check(back.map === here.map && Math.hypot(back.x - here.x, back.z - here.z) < 1 && back.run === null, `leaving returns to the exact spot (${back.map} ${back.x.toFixed(1)},${back.z.toFixed(1)})`);
// the exit portal also returns there
await page.keyboard.press('u'); await sleep(300);
for (let k = 0; k < 16 && !(await page.$eval('#dgList', l => !!l.querySelector('.dg.sel')?.textContent.includes('試煉之塔'))); k++) { await page.keyboard.press('3'); await sleep(250); }
await page.keyboard.press('1');
await page.waitForFunction(() => window.__game.map.id === 'tower', null, { timeout: 60000 });
await sleep(1800);
await g(() => { window.__game.player.pos.set(0, 0, 33.5); });
await page.waitForFunction((h) => window.__game.map.id === h.map, here, { timeout: 60000 }).catch(() => {});
check(await g((h) => window.__game.map.id === h.map, here), 'the tower exit portal also brings you back to where you were');
// quest navigation from the map
await page.keyboard.press('m'); await sleep(300);
await page.click('#wmQuest'); await sleep(300);
const qn = await g(() => window.__game.nav);
check(!!qn || /沒有追蹤中的任務|就在這張地圖/.test(await page.textContent('#toasts')), `📍 導航到任務目標 → ${qn ? `${qn.map} (${qn.label})` : 'toast'}`);
await shot('07-quest-nav');

console.log('ERRORS', errors.length); for (const e of [...new Set(errors)].slice(0, 20)) console.log(' ', e);
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASS');
await browser.close();
process.exit(fail.length || errors.length ? 1 : 0);
