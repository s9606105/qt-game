/**
 * MODULE: nav
 * Purpose: Click-to-walk path finding for the 大地圖 (world map): a walkability grid over the current map
 *          (water, cliffs, the mountain ring and solid props are walls) and 8-way A* with string-pulling.
 * Use case: Game.navigateTo() builds the grid once per map (cached), asks findPath() for waypoints and steers the
 *           hero along them; the world map draws the same grid as its background picture.
 *
 * Pure: no engine imports — the walk test is injected, so the play-test can run it under vite SSR.
 * Why a grid and not a navmesh: maps are procedural height fields generated at load time; a 1–2 m grid built in
 * ≈50 ms per map is exact enough for a hero with a 0.5 m radius and needs no baking step.
 */

export interface NavGrid {
  /** metres per cell */
  cell: number;
  /** cells per side */
  n: number;
  /** world coordinate of cell 0's lower edge (same on x and z: grids are square around the map centre) */
  origin: number;
  /** 1 = walkable */
  walk: Uint8Array;
}
export interface Pt { x: number; z: number }

/**
 * @param radius half-width of the area to cover (the map's play radius)
 * @param cell metres per cell
 * @param ok walk test at a world point (terrain: not water, not too steep, inside the play circle)
 * @param obstacles solid circles (trees, rocks, houses) — inflated by `pad` so the hero's body fits past them
 * @return NavGrid
 * Time: O(n² + Σ obstacle area) · Space: O(n²)
 */
export function buildGrid(radius: number, cell: number, ok: (x: number, z: number) => boolean, obstacles: { x: number; z: number; r: number }[] = [], pad = 0.6): NavGrid {
  const n = Math.ceil((radius * 2) / cell), origin = -radius;
  const walk = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) walk[j * n + i] = ok(origin + (i + 0.5) * cell, origin + (j + 0.5) * cell) ? 1 : 0;
  for (const o of obstacles) {
    const r = o.r + pad;
    const i0 = Math.max(0, Math.floor((o.x - r - origin) / cell)), i1 = Math.min(n - 1, Math.floor((o.x + r - origin) / cell));
    const j0 = Math.max(0, Math.floor((o.z - r - origin) / cell)), j1 = Math.min(n - 1, Math.floor((o.z + r - origin) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cx = origin + (i + 0.5) * cell, cz = origin + (j + 0.5) * cell;
      if ((cx - o.x) ** 2 + (cz - o.z) ** 2 < r * r) walk[j * n + i] = 0;
    }
  }
  return { cell, n, origin, walk };
}

const toCell = (g: NavGrid, p: Pt) => ({ i: Math.floor((p.x - g.origin) / g.cell), j: Math.floor((p.z - g.origin) / g.cell) });
const center = (g: NavGrid, k: number): Pt => ({ x: g.origin + ((k % g.n) + 0.5) * g.cell, z: g.origin + (Math.floor(k / g.n) + 0.5) * g.cell });
const inside = (g: NavGrid, i: number, j: number) => i >= 0 && j >= 0 && i < g.n && j < g.n;

/** @return true when the world point lies on a walkable cell. Time: O(1) */
export function walkable(g: NavGrid, p: Pt) { const { i, j } = toCell(g, p); return inside(g, i, j) && g.walk[j * g.n + i] === 1; }

/**
 * Nearest walkable cell to p (ring search) — a click on a lake or a tree still walks to its shore.
 * @return cell index or -1 when nothing walkable lies within maxRing cells. Time: O(maxRing²)
 */
export function nearestWalkable(g: NavGrid, p: Pt, maxRing = 12): number {
  const { i, j } = toCell(g, p);
  if (inside(g, i, j) && g.walk[j * g.n + i]) return j * g.n + i;
  let best = -1, bd = Infinity;
  for (let r = 1; r <= maxRing; r++) {
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
      const a = i + di, b = j + dj;
      if (!inside(g, a, b) || !g.walk[b * g.n + a]) continue;
      const d = di * di + dj * dj;
      if (d < bd) { bd = d; best = b * g.n + a; }
    }
    if (best >= 0) return best;   // first ring with a hit holds the closest cell (up to √2 — fine for a click)
  }
  return -1;
}

/** Straight walk between two points stays on walkable cells (sampled every half cell). Time: O(distance / cell) */
export function lineClear(g: NavGrid, a: Pt, b: Pt) {
  const d = Math.hypot(b.x - a.x, b.z - a.z), steps = Math.ceil(d / (g.cell * 0.5));
  for (let s = 0; s <= steps; s++) {
    const t = steps ? s / steps : 0;
    if (!walkable(g, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })) return false;
  }
  return true;
}

/**
 * 8-way A* (no corner cutting) followed by string-pulling, so the hero walks straight lines instead of a zig-zag.
 * @param from hero position @param to clicked point (snapped to the nearest walkable cell)
 * @return waypoints ending at the (snapped) target, excluding the start; null when unreachable
 * Time: O(V log V) with V = n² in the worst case (≈36k cells on the biggest map) · Space: O(V)
 */
export function findPath(g: NavGrid, from: Pt, to: Pt): Pt[] | null {
  const s = nearestWalkable(g, from, 4), t = nearestWalkable(g, to);
  if (s < 0 || t < 0) return null;
  const goal = t === toCell(g, to).j * g.n + toCell(g, to).i ? to : center(g, t);
  if (s === t) return [goal];
  const N = g.n, V = N * N;
  const gs = new Float32Array(V).fill(Infinity), came = new Int32Array(V).fill(-1), closed = new Uint8Array(V);
  const tx = t % N, tz = Math.floor(t / N);
  const h = (k: number) => { const dx = Math.abs((k % N) - tx), dz = Math.abs(Math.floor(k / N) - tz); return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz); };
  // binary min-heap of (f, k)
  const hk: number[] = [], hf: number[] = [];
  const push = (k: number, f: number) => {
    let i = hk.length; hk.push(k); hf.push(f);
    while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= f) break; hk[i] = hk[p]; hf[i] = hf[p]; i = p; }
    hk[i] = k; hf[i] = f;
  };
  const pop = () => {
    const top = hk[0], lk = hk.pop()!, lf = hf.pop()!;
    if (hk.length) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1; let m = i, mf = lf;
        if (l < hk.length && hf[l] < mf) { m = l; mf = hf[l]; }
        if (r < hk.length && hf[r] < mf) { m = r; mf = hf[r]; }
        if (m === i) break;
        hk[i] = hk[m]; hf[i] = hf[m]; i = m;
      }
      hk[i] = lk; hf[i] = lf;
    }
    return top;
  };
  gs[s] = 0; push(s, h(s));
  const D = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  let found = false;
  while (hk.length) {
    const k = pop();
    if (closed[k]) continue;
    if (k === t) { found = true; break; }
    closed[k] = 1;
    const ci = k % N, cj = Math.floor(k / N);
    for (const [di, dj, c] of D) {
      const a = ci + di, b = cj + dj;
      if (!inside(g, a, b)) continue;
      const nk = b * N + a;
      if (!g.walk[nk] || closed[nk]) continue;
      // Edge case: diagonal steps need both orthogonal neighbours free, or the hero clips a tree/cliff corner.
      if (di && dj && (!g.walk[cj * N + a] || !g.walk[b * N + ci])) continue;
      const ng = gs[k] + c;
      if (ng < gs[nk]) { gs[nk] = ng; came[nk] = k; push(nk, ng + h(nk)); }
    }
  }
  if (!found) return null;
  const cells: Pt[] = [];
  for (let k = t; k !== s && k >= 0; k = came[k]) cells.push(center(g, k));
  cells.reverse();
  cells[cells.length - 1] = goal;
  // string-pulling: from each anchor jump to the farthest waypoint still in straight line of sight
  const out: Pt[] = [];
  let anchor: Pt = from, i = 0;
  while (i < cells.length) {
    let j = cells.length - 1;
    while (j > i && !lineClear(g, anchor, cells[j])) j--;
    out.push(cells[j]); anchor = cells[j]; i = j + 1;
  }
  return out;
}

/** Cell size for a map: ≈1 m in the village, ≈2 m on the big field maps (keeps the grid ≤ 200² cells). */
export const cellFor = (radius: number) => Math.max(1, Math.ceil((radius * 2) / 200 * 2) / 2);
