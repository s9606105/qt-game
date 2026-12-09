/**
 * MODULE: WorldMap
 * Purpose: 🗺 大地圖 — a full, north-up picture of the current map (terrain, paths, water, props, NPCs, portals,
 *          bosses, the hero and any auto-walk route). Clicking a spot walks the hero there; the side list walks to
 *          the tracked quest or to another map portal by portal.
 * Use case: M key, the 🗺 button or a click on the minimap. Pauses the game while open (like the backpack).
 *           Seated gesture players: 比 1 = 導航到任務目標, 比 2 = 關閉.
 *
 * The background is rasterised once per map from the same walk grid the path finder uses, so what looks walkable
 * on the map is exactly what the hero can walk.
 */
import type { Game } from '../game/Game';
import { MAPS, type MapDef, type MapId } from '../world/maps';
import { heightAt, normalAt, pathDistance, WATER_LEVEL } from '../world/terrain';
import { RARITIES } from '../game/gear';

const $ = (id: string) => document.getElementById(id)!;
const SIZE = 560;

export class WorldMap {
  private wasPaused = false;
  private bg: { def: MapDef; img: HTMLCanvasElement } | null = null;
  private canvas = $('wmCanvas') as HTMLCanvasElement;
  private hover: { x: number; z: number } | null = null;

  constructor(private game: Game) {
    $('wmClose').onclick = () => this.close();
    $('wmQuest').onclick = () => { if (game.navigateToQuest()) this.close(); else this.draw(); };
    $('wmCancel').onclick = () => { game.cancelNav('🧭 已取消自動導路'); this.render(); };
    this.canvas.addEventListener('click', e => {
      const w = this.toWorld(e);
      if (!w) return;
      if (this.game.navigateTo(this.game.map.id, w.x, w.z, this.labelNear(w.x, w.z))) this.close();
    });
    this.canvas.addEventListener('mousemove', e => { this.hover = this.toWorld(e); this.draw(); });
    this.canvas.addEventListener('mouseleave', () => { this.hover = null; this.draw(); });
  }

  get isOpen() { return !$('worldmap').classList.contains('hidden'); }

  open() {
    if (this.game.mode !== 'play') return;
    this.wasPaused = this.game.paused;
    this.game.paused = true;
    $('worldmap').classList.remove('hidden');
    this.render();
  }

  close() {
    if (!this.isOpen) return;
    $('worldmap').classList.add('hidden');
    this.game.paused = this.wasPaused;
  }

  toggle() { if (this.isOpen) this.close(); else this.open(); }

  /** Gesture shortcuts while open. @return true when the intent was used */
  intent(it: { skill: boolean[] }) {
    if (!this.isOpen) return false;
    if (it.skill[0]) { $('wmQuest').click(); return true; }
    if (it.skill[1]) { this.close(); return true; }
    return false;
  }

  private get R() { return this.game.map.playRadius + 6; }
  private toWorld(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    const u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height;
    if (u < 0 || v < 0 || u > 1 || v > 1) return null;
    return { x: (u * 2 - 1) * this.R, z: (v * 2 - 1) * this.R };
  }
  private toPx(x: number, z: number) { return { x: (x / this.R * 0.5 + 0.5) * SIZE, y: (z / this.R * 0.5 + 0.5) * SIZE }; }

  /** NPC / portal / boss name near a clicked point, so the arrival toast says where you are. */
  private labelNear(x: number, z: number) {
    const m = this.game.map, near = (a: number, b: number, r: number) => Math.hypot(a - x, b - z) < r;
    const n = m.npcs.find(k => near(k.x, k.z, 5)); if (n) return n.name;
    const p = m.portals.find(k => near(k.x, k.z, 6)); if (p) return `傳送門 ${p.label}`;
    const b = m.bosses.find(k => near(k.x, k.z, 10)); if (b) return b.label;
    return '';
  }

  /** Side list: other maps (walk there portal by portal) + header text. */
  private render() {
    const g = this.game, m = g.map;
    $('wmTitle').innerHTML = `🗺 ${m.name} <small>${m.recLevel === '—' ? m.subtitle : `建議 ${m.recLevel}`}・點地圖任一處就會自動走過去</small>`;
    ($('wmCancel') as HTMLButtonElement).classList.toggle('hidden', !g.nav);
    const list = $('wmMaps');
    if (m.instance) { list.innerHTML = '<div class="wmNote">副本裡不能前往其他地圖。走進出口傳送門，或從 ⚔️ 副本 面板離開。</div>'; }
    else {
      const lv = g.player.level;
      list.innerHTML = Object.values(MAPS).filter(d => !d.instance && d.id !== m.id)
        .sort((a, b) => a.minLevel - b.minLevel)
        .map(d => `<button class="wmMap ${lv < d.minLevel ? 'locked' : ''}" data-id="${d.id}">${lv < d.minLevel ? '🔒' : '🌀'} ${d.name}<small>${d.recLevel === '—' ? '安全區' : d.recLevel}</small></button>`).join('');
      list.querySelectorAll<HTMLElement>('.wmMap').forEach(b => b.onclick = () => {
        const d = MAPS[b.dataset.id as MapId];
        if (g.navigateTo(d.id, d.start[0], d.start[1], d.name)) this.close();
      });
    }
    this.draw();
  }

  /** Terrain picture for the current map, one pixel per walk-grid cell. Time: O(cells) once per map */
  private background(): HTMLCanvasElement {
    const def = this.game.map;
    if (this.bg?.def === def) return this.bg.img;
    const R = this.R;
    const N = 360, img = document.createElement('canvas'); img.width = img.height = N;
    const ctx = img.getContext('2d')!, data = ctx.createImageData(N, N);
    const hex = (c: string) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
    const pal = def.palette, grass = hex(pal.grassA), dark = hex(pal.grassDark), path = hex(pal.path), rock = hex(pal.rock);
    const water = hex(def.water?.light ?? '#8ce0fa');
    const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = ((i + 0.5) / N * 2 - 1) * R, z = ((j + 0.5) / N * 2 - 1) * R;
      const h = heightAt(x, z), inPlay = x * x + z * z < def.playRadius ** 2;
      let c: number[];
      if (!inPlay) c = mix(rock, [60, 50, 70], 0.45);
      else if (h <= WATER_LEVEL - 0.35) c = water;
      else if (normalAt(x, z).y <= 0.55) c = rock;
      else if (pathDistance(x, z) < 2.2) c = path;
      else c = mix(grass, [255, 255, 255], Math.max(-0.2, Math.min(0.25, (h - def.base) / (def.amp * 4))));
      const k = (j * N + i) * 4;
      data.data[k] = c[0]; data.data[k + 1] = c[1]; data.data[k + 2] = c[2]; data.data[k + 3] = 255;
    }
    ctx.putImageData(data, 0, 0);
    // solid props (trees, rocks, houses) as soft round blobs — the path finder walks around exactly these
    const k = N / (2 * R);
    ctx.fillStyle = `rgba(${dark.map(v => Math.round(v * 0.8)).join(',')},.75)`;
    for (const o of this.game.world.obstacles) { ctx.beginPath(); ctx.arc((o.x + R) * k, (o.z + R) * k, Math.max(1.2, o.r * k), 0, Math.PI * 2); ctx.fill(); }
    this.bg = { def, img };
    return img;
  }

  draw() {
    if (!this.isOpen) return;
    const g = this.game, m = g.map, c = this.canvas, x = c.getContext('2d')!;
    c.width = c.height = SIZE;
    x.imageSmoothingEnabled = true;
    x.save(); x.beginPath(); x.roundRect(0, 0, SIZE, SIZE, 24); x.clip();
    x.drawImage(this.background(), 0, 0, SIZE, SIZE);
    const at = (px: number, pz: number) => this.toPx(px, pz);
    const label = (t: string, px: number, py: number, col = '#4a3156') => {
      x.font = 'bold 12px "M PLUS Rounded 1c", "Noto Sans TC", sans-serif'; x.textAlign = 'center';
      x.lineWidth = 4; x.strokeStyle = 'rgba(255,255,255,.9)'; x.strokeText(t, px, py); x.fillStyle = col; x.fillText(t, px, py);
    };
    const dot = (px: number, py: number, r: number, col: string) => { x.fillStyle = col; x.strokeStyle = '#fff'; x.lineWidth = 2; x.beginPath(); x.arc(px, py, r, 0, Math.PI * 2); x.fill(); x.stroke(); };
    // monsters & loot (live positions)
    for (const mo of g.monsters) if (mo.alive && !mo.def.boss) { const p = at(mo.pos.x, mo.pos.z); dot(p.x, p.y, 3, '#ff6b6b'); }
    for (const l of g.loot) { const p = at(l.obj.position.x, l.obj.position.z); dot(p.x, p.y, 3.5, l.kind === 'gear' ? RARITIES[l.item!.rarity].color : '#ffd84a'); }
    for (const b of m.bosses) { const p = at(b.x, b.z); x.font = '22px sans-serif'; x.textAlign = 'center'; x.fillText('👑', p.x, p.y + 8); label(b.label, p.x, p.y + 24, '#8a2be2'); }
    for (const pt of m.portals) {
      const p = at(pt.x, pt.z), locked = g.player.level < MAPS[pt.to].minLevel;
      dot(p.x, p.y, 8, locked ? '#ff8a8a' : '#7fd4ff');
      label(`${locked ? '🔒' : '🌀'} ${MAPS[pt.to].name}${locked ? `（Lv.${MAPS[pt.to].minLevel}）` : ''}`, p.x, p.y - 12);
    }
    for (const n of m.npcs) {
      const p = at(n.x, n.z), q = g.quests.offers(n.id).length || g.quests.turnIns(n.id).length;
      dot(p.x, p.y, 5, q ? '#ffd23f' : '#ffffff');
      label(`${q ? '❗' : ''}${n.name}`, p.x, p.y - 9);
    }
    if (m.village) { const p = at(0, 0); label('💎 櫻花水晶', p.x, p.y + 4, '#3a7bd5'); }
    // route + flag
    if (g.nav?.path.length) {
      const p0 = at(g.player.pos.x, g.player.pos.z);
      x.strokeStyle = '#ff4f8f'; x.lineWidth = 4; x.setLineDash([8, 6]); x.lineCap = 'round';
      x.beginPath(); x.moveTo(p0.x, p0.y);
      for (const q of g.nav.path.slice(g.nav.i)) { const p = at(q.x, q.z); x.lineTo(p.x, p.y); }
      x.stroke(); x.setLineDash([]);
      const e = g.nav.path[g.nav.path.length - 1], p = at(e.x, e.z);
      x.font = '24px sans-serif'; x.textAlign = 'center'; x.fillText('🚩', p.x + 6, p.y);
    }
    // hero
    const hp = at(g.player.pos.x, g.player.pos.z);
    x.save(); x.translate(hp.x, hp.y); x.rotate(-g.player.yaw + Math.PI);
    x.fillStyle = '#ff5c8a'; x.strokeStyle = '#fff'; x.lineWidth = 2.5;
    x.beginPath(); x.moveTo(0, -12); x.lineTo(9, 9); x.lineTo(0, 4); x.lineTo(-9, 9); x.closePath(); x.fill(); x.stroke();
    x.restore();
    // hover cursor: where a click would walk to
    if (this.hover) {
      const p = at(this.hover.x, this.hover.z);
      x.strokeStyle = '#ff4f8f'; x.lineWidth = 2.5; x.beginPath(); x.arc(p.x, p.y, 10, 0, Math.PI * 2); x.stroke();
      const near = this.labelNear(this.hover.x, this.hover.z);
      if (near) label(`前往 ${near}`, p.x, p.y + 26, '#ff4f8f');
    }
    x.restore();
    // compass
    label('▲ N', 26, 24, '#ff4f8f');
  }
}
