// Lv.1–100 balance report + leveling-curve gap check.
// Usage: npm run balance            → prints the summary, writes docs/balance.md, exit 1 on errors
//        npm run balance -- --check → same, but does not write the file (for CI)
//        npm run balance -- --selftest → break the data on purpose and assert the checker notices
import { createServer } from 'vite';
import fs from 'node:fs';

const check = process.argv.includes('--check') || process.argv.includes('--selftest');
const selftest = process.argv.includes('--selftest');
// Load the game's TypeScript data modules through Vite's SSR loader (no build step, same resolution as the game).
const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } });
try {
  const b = await server.ssrLoadModule('/src/game/balance.ts');
  if (selftest) {
    // Mutate the loaded data modules in memory only (same instances balance.ts reads), never on disk.
    const { MAPS } = await server.ssrLoadModule('/src/world/maps.ts');
    const { MONSTERS } = await server.ssrLoadModule('/src/game/data.ts');
    const cases = [
      ['map gate gap (雪原 locked until Lv.30)', () => { const o = MAPS.snowfield.minLevel; MAPS.snowfield.minLevel = 30; const o2 = MAPS.starshrine.minLevel; MAPS.starshrine.minLevel = 30; return () => { MAPS.snowfield.minLevel = o; MAPS.starshrine.minLevel = o2; }; }, 'error'],
      ['grind wall (天空城 + 深淵 monsters give 1/10 XP)', () => { const ids = new Set([...MAPS.skycity.bands, ...MAPS.abyss.bands].flatMap(b => b.pool)); const ms = MONSTERS.filter(m => ids.has(m.id)); const o = ms.map(m => m.xp); ms.forEach(m => m.xp = Math.round(m.xp / 10)); return () => ms.forEach((m, i) => m.xp = o[i]); }, 'error'],
      ['XP outlier (星光史萊姆 ×3 XP)', () => { const m = MONSTERS.find(m => m.id === 'slime_star'); const o = m.xp; m.xp *= 3; return () => { m.xp = o; }; }, 'warn'],
    ];
    let bad = 0;
    for (const [name, mutate, want] of cases) {
      const undo = mutate();
      const got = b.checkBalance(b.buildTable());
      undo();
      const ok = got.some(i => i.level === want);
      console.log(ok ? '  ✓' : '  ✗', name, '→', got.filter(i => i.level === want).slice(0, 2).map(i => `${i.where}: ${i.msg}`).join(' | ') || 'nothing flagged');
      if (!ok) bad++;
    }
    const clean = b.checkBalance(b.buildTable()).filter(i => i.level === 'error').length === 0;
    console.log(clean ? '  ✓' : '  ✗', 'data restored → no errors');
    process.exitCode = bad || !clean ? 1 : 0;
    await server.close();
    process.exit();
  }
  const rows = b.buildTable();
  const issues = b.checkBalance(rows);
  const errs = issues.filter(i => i.level === 'error'), warns = issues.filter(i => i.level === 'warn');
  console.log('Lv  need      map            monLv   xp/kill  kills  hits  die');
  for (const r of rows) console.log(`${String(r.level).padStart(2)}  ${String(r.need).padStart(7)}  ${r.map.padEnd(8, '　')}  ${r.monLv.padEnd(6)}  ${String(r.xpPerKill).padStart(7)}  ${String(Math.round(r.kills)).padStart(5)}  ${r.hitsPerKill.toFixed(1).padStart(4)}  ${r.hitsToDie.toFixed(1).padStart(4)}`);
  for (const i of issues) console.log(`${i.level === 'error' ? 'ERROR' : 'warn '}  ${i.where}: ${i.msg}`);
  if (!check) { fs.mkdirSync('docs', { recursive: true }); fs.writeFileSync('docs/balance.md', b.toMarkdown(rows, issues)); console.log('wrote docs/balance.md'); }
  console.log(`${errs.length} error(s), ${warns.length} warning(s)`);
  process.exitCode = errs.length ? 1 : 0;
} finally { await server.close(); }
