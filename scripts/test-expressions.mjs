// Unit check for the 😲 / 😮 / 😊 separation (v1.9.1). Run: node scripts/test-expressions.mjs
import { createServer } from 'vite';
const server = await createServer({ root: new URL('..', import.meta.url).pathname, server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { Controls } = await server.ssrLoadModule('/src/input/Controls.ts');
const { sanitize } = await server.ssrLoadModule('/src/input/tuning.ts');
let fails = 0; const check = (ok, msg) => { console.log(ok ? '  ✓' : '  ✗', msg); if (!ok) fails++; };
function run(face) {
  const c = new Controls({ addEventListener() {} }); const fired = [];
  for (let t = 0; t <= 600; t += 33) { c.onVision({ hands: [], face: { yaw: 0, ...face }, t }); if (c.status.fired) { fired.push(c.status.fired); c.status.fired = ''; } }
  return [...new Set(fired)];
}
check(run({ jawOpen: 0.05, smile: 0.05, browUp: 0.34 }).includes('BrowUp'), 'mid surprise (brow 0.34) rolls');
check(!run({ jawOpen: 0.05, smile: 0.05, browUp: 0.2 }).includes('BrowUp'), 'neutral face (brow 0.2) does not roll');
const big = run({ jawOpen: 0.75, smile: 0.05, browUp: 0.6 });
check(big.includes('MouthOpen') && !big.includes('BrowUp'), `big scared face is 😮 only: ${big}`);
const sm = run({ jawOpen: 0.05, smile: 0.8, browUp: 0.4 });
check(!sm.includes('BrowUp'), `smiling with raised brows does not roll: ${sm}`);
check(sanitize({ v: 1, browDelta: 0.38 }).browDelta === 0.24, 'old v1 saved 0.38 migrates to new default');
check(sanitize({ v: 2, browDelta: 0.3 }).browDelta === 0.3, 'v2 saved value is kept');
await server.close();
console.log(fails ? `FAILED ${fails}` : 'ALL PASS'); process.exit(fails ? 1 : 0);
