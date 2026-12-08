/**
 * MODULE: Backpack
 * Purpose: 🎒 panel — paper doll (6 worn slots) + hero stat totals, the shared 40-slot bag, an item card that
 *          compares against what's worn, and the actions: wear / take off / enhance / disassemble, plus
 *          "一鍵穿上更好的" and bulk-disassemble of 普通/高級 for gesture players who don't want to micro-manage.
 * Use case: B key or the 🎒 button. The game pauses while it is open (same as the help panel).
 *
 * Security: item names can come from an imported save file → every name goes through esc() before innerHTML.
 */
import type { Game } from '../game/Game';
import { SLOTS, RARITIES, STAT_NAME, BAG_SIZE, MAX_PLUS, itemStats, fmtStat, displayName, reqLevel, canWear, stonesFrom, enhanceCost, score, type Item, type StatKey } from '../game/gear';
import { CLASSES } from '../game/data';

const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

export class Backpack {
  private sel: string | null = null;
  private armed = '';          // two-step confirm for irreversible actions
  private wasPaused = false;

  constructor(private game: Game) {
    $('bpClose').onclick = () => this.close();
    $('bpAuto').onclick = () => { const n = game.autoEquipGear(); this.flash(n ? `換上了 ${n} 件更好的裝備` : '身上已經是最好的了'); };
    $('bpSalvage').onclick = () => this.bulkSalvage();
    $('bpAutoSalv').onclick = () => {
      // off → 普通 → 普通+高級 → 稀有以下 → off; 英雄 and above are never auto-salvaged
      game.autoSalvage = game.autoSalvage >= 2 ? -1 : game.autoSalvage + 1; game.save(); this.render();
      this.flash(game.autoSalvage < 0 ? '自動分解：關閉' : `撿到${RARITIES.slice(0, game.autoSalvage + 1).map(r => r.name).join('、')}裝備時會直接變成強化石`);
    };
    $('bpSort').onclick = () => { game.bag.sort((a, b) => b.rarity - a.rarity || b.ilvl - a.ilvl || a.slot.localeCompare(b.slot)); this.render(); };
    game.onGearChange = () => { if (this.isOpen) this.render(); };
  }

  get isOpen() { return !$('backpack').classList.contains('hidden'); }

  open() {
    if (this.game.mode !== 'play') return;
    this.wasPaused = this.game.paused;
    this.game.paused = true;
    this.sel = null; this.armed = '';
    $('backpack').classList.remove('hidden');
    this.render();
  }

  close() {
    $('backpack').classList.add('hidden');
    this.game.paused = this.wasPaused;
  }

  toggle() { if (this.isOpen) this.close(); else this.open(); }

  private flash(t: string, err = false) { const el = $('bpMsg'); el.textContent = t; el.classList.toggle('err', err); }

  private find(uid: string): { it: Item; worn: boolean } | null {
    const w = Object.values(this.game.player.gear).find(x => x?.uid === uid);
    if (w) return { it: w, worn: true };
    const b = this.game.bag.find(x => x.uid === uid);
    return b ? { it: b, worn: false } : null;
  }

  private cell(it: Item | undefined, extra = '', label = '') {
    if (!it) return `<div class="bpCell empty ${extra}">${label}</div>`;
    const r = RARITIES[it.rarity], p = this.game.player;
    const icon = SLOTS.find(s => s.id === it.slot)!.icon;
    const no = !canWear(it, p.cls, p.level) ? ' no' : '';
    return `<div class="bpCell${no} ${extra} ${this.sel === it.uid ? 'sel' : ''}" data-uid="${esc(it.uid)}" style="--rc:${r.color}" title="${esc(displayName(it))}">
      <span class="i">${icon}</span>${it.plus ? `<b class="pl">+${it.plus}</b>` : ''}<small>Lv${it.ilvl}</small></div>`;
  }

  /** Full re-render; the panel is small (≤ 46 cells) so this is cheap. Time: O(bag) */
  render() {
    const g = this.game, p = g.player;
    $('bpDoll').innerHTML = SLOTS.map(s => `<div class="bpSlot"><div class="sn">${s.icon} ${s.name}</div>${this.cell(p.gear[s.id], 'worn', s.icon)}</div>`).join('');
    const gs = p.gs, now = g.now;
    $('bpStats').innerHTML = `<b>${esc(p.className)} Lv.${p.level}</b>
      <div>攻擊 ${Math.round(p.atk(now))}${gs.atk ? ` <i>(+${gs.atk})</i>` : ''}</div><div>防禦 ${Math.round(p.defense())}${gs.def ? ` <i>(+${gs.def})</i>` : ''}</div>
      <div>生命 ${p.maxHp}${gs.hp ? ` <i>(+${gs.hp})</i>` : ''}</div><div>魔力 ${p.maxMp}${gs.mp ? ` <i>(+${gs.mp})</i>` : ''}</div>
      <div>暴擊 ${(p.crit * 100).toFixed(1)}%</div><div>冷卻縮減 ${(gs.cdr * 100).toFixed(1)}%</div>
      <div>移速 +${(gs.speed * 100).toFixed(1)}%</div><div>吸血 ${(p.lifesteal * 100).toFixed(1)}%</div>`;
    $('bpStones').textContent = `💎 強化石 ${g.stones}`;
    $('bpCount').textContent = `${g.bag.length} / ${BAG_SIZE}`;
    if (this.armed !== 'bulk') $('bpSalvage').textContent = '分解全部普通＋高級';
    $('bpAutoSalv').textContent = g.autoSalvage < 0 ? '自動分解：關' : `自動分解：${RARITIES[g.autoSalvage].name}${g.autoSalvage ? '以下' : ''}`;
    const cells: string[] = [];
    for (let i = 0; i < BAG_SIZE; i++) cells.push(this.cell(g.bag[i]));
    $('bpBag').innerHTML = cells.join('');
    document.querySelectorAll<HTMLElement>('#backpack .bpCell[data-uid]').forEach(el => el.onclick = () => { this.sel = el.dataset.uid!; this.armed = ''; this.render(); });
    this.renderDetail();
  }

  private renderDetail() {
    const box = $('bpDetail');
    const f = this.sel ? this.find(this.sel) : null;
    if (!f) { box.innerHTML = '<p class="bpHint">點一件裝備查看詳細數值、和身上的比較，以及穿上／強化／分解。<br><br>稀有度：' + RARITIES.map(r => `<span style="color:${r.color};font-weight:800">${r.name}</span><small>(Lv${r.unlock}+)</small>`).join(' ') + '</p>'; return; }
    const { it, worn } = f, p = this.game.player, r = RARITIES[it.rarity];
    const slot = SLOTS.find(s => s.id === it.slot)!;
    const cur = worn ? undefined : p.gear[it.slot];
    const mine = itemStats(it), theirs = cur ? itemStats(cur) : {};
    const keys = [...new Set([...Object.keys(mine), ...Object.keys(theirs)])] as StatKey[];
    const lines = keys.map(k => {
      const a = mine[k] ?? 0, b = theirs[k] ?? 0, d = a - b;
      const diff = worn || !cur || Math.abs(d) < 1e-6 ? '' : `<em class="${d > 0 ? 'up' : 'dn'}">${d > 0 ? '▲' : '▼'}${fmtStat(k, Math.abs(d))}</em>`;
      const isAffix = it.affixes.some(([x]) => x === k);
      return `<div class="${isAffix ? 'af' : ''}">${STAT_NAME[k]} ${a ? fmtStat(k, a) : '—'} ${diff}</div>`;
    }).join('');
    const req = reqLevel(it), canW = canWear(it, p.cls, p.level);
    const why = it.cls && it.cls !== p.cls ? `${CLASSES[it.cls].name}專用（到水晶換職業後才能穿）` : p.level < req ? `需要 Lv.${req}` : '';
    const { cost, chance } = enhanceCost(it);
    const cmp = cur ? `<div class="cmp">和身上的「${esc(displayName(cur))}」比較：綜合 ${score(it) >= score(cur) ? '<em class="up">更好</em>' : '<em class="dn">較差</em>'}</div>` : '';
    box.innerHTML = `<div class="bpCard" style="--rc:${r.color}">
      <div class="nm">${esc(displayName(it))}</div>
      <div class="meta">【${r.name}】${slot.icon} ${slot.name}・物品等級 ${it.ilvl}・需要 Lv.${req}${it.cls ? `・${CLASSES[it.cls].name}` : ''}${worn ? '・<b>穿戴中</b>' : ''}</div>
      <div class="lines">${lines}</div>${cmp}
      ${why ? `<div class="why">⚠ ${why}</div>` : ''}
      <div class="btns">
        ${worn ? '<button id="bdOff" class="alt">卸下</button>' : `<button id="bdOn" ${canW ? '' : 'disabled'}>穿上</button>`}
        <button id="bdUp" class="alt" ${it.plus >= MAX_PLUS ? 'disabled' : ''}>強化 +${it.plus + 1}（💎${cost}・成功率 ${Math.round(chance * 100)}%）</button>
        ${worn ? '' : `<button id="bdSalv" class="alt danger">${this.armed === 'salv' ? '再按一次確認分解' : `分解（+💎${stonesFrom(it)}）`}</button>`}
      </div></div>`;
    const btn = (id: string) => document.getElementById(id) as HTMLButtonElement | null;
    btn('bdOn')?.addEventListener('click', () => { const e = this.game.equipItem(it.uid); this.flash(e || `穿上了 ${displayName(it)}`, !!e); });
    btn('bdOff')?.addEventListener('click', () => { const e = this.game.unequip(it.slot); this.flash(e || '已卸下', !!e); });
    btn('bdUp')?.addEventListener('click', () => { const r = this.game.enhance(it.uid); this.flash(r.msg, !r.ok); this.render(); });
    btn('bdSalv')?.addEventListener('click', () => {
      // 稀有 and above need a second click: disassembling is permanent
      if (it.rarity >= 2 && this.armed !== 'salv') { this.armed = 'salv'; this.renderDetail(); return; }
      const got = this.game.disassemble([it.uid]); this.sel = null; this.flash(`分解完成，獲得 💎${got}`);
    });
  }

  private bulkSalvage() {
    const list = this.game.bag.filter(x => x.rarity <= 1);
    if (!list.length) { this.flash('背包裡沒有普通／高級裝備'); return; }
    if (this.armed !== 'bulk') { this.armed = 'bulk'; this.flash(`會分解 ${list.length} 件普通／高級裝備（穿在身上的不會），再按一次確認`); $('bpSalvage').textContent = '再按一次確認'; return; }
    const got = this.game.disassemble(list.map(x => x.uid));
    this.armed = ''; $('bpSalvage').textContent = '分解全部普通＋高級';
    this.flash(`分解 ${list.length} 件，獲得 💎${got}`);
  }
}
