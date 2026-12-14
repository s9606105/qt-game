/**
 * MODULE: Dungeons
 * Purpose: ⚔️ 副本 panel — every instanced content in one view, with its gates (level, daily chests, best time,
 *          today's line-up and reward) and a quick-teleport button, so nobody has to walk to an NPC to start a run.
 * Use case: U key or the ⚔️ button under the minimap. Pauses the game while open.
 *           Seated gesture players: 比 3 = 選下一個副本, 比 1 = 傳送進入（或離開副本）, 比 2 = 關閉.
 *
 * Gates live in Game.quickDungeon() (the same ones 諾娃 enforces), so the panel can't bypass them.
 */
import type { Game } from '../game/Game';

const $ = (id: string) => document.getElementById(id)!;

export class Dungeons {
  private wasPaused = false;
  private busy = false;

  constructor(private game: Game) {
    $('dgClose').onclick = () => this.close();
  }

  get isOpen() { return !$('dungeons').classList.contains('hidden'); }

  open() {
    if (this.game.mode !== 'play') return;
    this.wasPaused = this.game.paused;
    this.game.paused = true;
    $('dungeons').classList.remove('hidden');
    $('dgMsg').textContent = '';
    this.render();
  }

  close() {
    if (!this.isOpen) return;
    $('dungeons').classList.add('hidden');
    this.game.paused = this.wasPaused;
  }

  toggle() { if (this.isOpen) this.close(); else this.open(); }

  /** Card the gesture shortcuts act on (比 3 moves it, 比 1 enters it). */
  private sel = 0;

  /** Gesture shortcuts while open. @return true when the intent was used */
  intent(it: { skill: boolean[] }) {
    if (!this.isOpen) return false;
    if (it.skill[0]) { this.buttonOf(this.sel)?.click(); return true; }
    if (it.skill[1]) { this.close(); return true; }
    if (it.skill[2]) { this.select(this.nextOpen(this.sel)); return true; }
    return false;
  }

  private buttonOf(i: number) { return $('dgList').querySelectorAll<HTMLButtonElement>('button.go')[i] ?? null; }
  /** next card whose button works (unlocked or "leave"), wrapping around */
  private nextOpen(from: number) {
    const n = $('dgList').querySelectorAll('.dg').length;
    for (let k = 1; k <= n; k++) { const i = (from + k) % n; if (!this.buttonOf(i)?.disabled) return i; }
    return from;
  }
  private select(i: number) {
    this.sel = i;
    $('dgList').querySelectorAll('.dg').forEach((el, k) => el.classList.toggle('sel', k === i));
    $('dgList').querySelectorAll('.dg')[i]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private render() {
    const cards = this.game.dungeonCards();
    const list = $('dgList');
    list.innerHTML = cards.map(c => {
      const lock = c.level < c.minLevel;
      const btn = c.inside
        ? `<button class="go alt" data-act="leave" data-id="${c.id}">🚪 離開副本，回到原地<span class="g">☝️ 比 1 / 1</span></button>`
        : `<button class="go" data-act="enter" data-id="${c.id}" ${lock ? 'disabled' : ''}>${lock ? `🔒 需要 Lv.${c.minLevel}` : '⚡ 立即傳送進入'}<span class="g">☝️ 比 1 / 1</span></button>`;
      return `<div class="dg${lock ? ' locked' : ''}">
        <div class="dgIcon">${c.icon}</div>
        <div class="dgBody">
          <h3>${c.name} <small>Lv.${c.minLevel}+・${c.tag}</small></h3>
          <p>${c.desc}</p>
          <div class="dgStats">
            <span>🎁 今日寶箱 <b>${c.chests} / ${c.chestsMax}</b></span>
            <span>⏱ 最佳 <b>${c.best ?? '—'}</b></span>
            <span>⚔️ ${c.lineup}</span>
          </div>
          <div class="dgReward">${c.reward}${c.chests ? '' : '（今天的寶箱開完了，之後挑戰只拿打怪經驗和掉落）'}</div>
        </div>
        ${btn}
      </div>`;
    }).join('');
    list.querySelectorAll<HTMLButtonElement>('button.go').forEach(b => b.onclick = () => this.act(b.dataset.act!, b.dataset.id!));
    // gesture cursor starts on the dungeon you're in, else the highest one you can enter (the newest challenge)
    const inside = cards.findIndex(c => c.inside);
    const open = cards.map((c, i) => (c.level >= c.minLevel ? i : -1)).filter(i => i >= 0);
    this.select(inside >= 0 ? inside : open.length ? open[open.length - 1] : 0);
  }

  private async act(what: string, id: string) {
    if (this.busy) return;
    this.busy = true;
    try {
      if (what === 'leave') { this.close(); await this.game.leaveDungeon(); return; }
      // close first so the fade + banner are visible; reopen with the reason if a gate refused
      const err = this.precheck(id);
      if (err) { $('dgMsg').textContent = err; return; }
      this.close();
      const late = await this.game.quickDungeon(id);
      if (late) { this.open(); $('dgMsg').textContent = late; }
    } finally { this.busy = false; }
  }

  /** Same gates as Game.quickDungeon, checked before closing the panel. */
  private precheck(id: string): string | null {
    const g = this.game;
    if (g.tutorial && !g.tutorial.done) return '先完成或跳過訓練場教學，再挑戰副本吧！';
    if (g.player.dead) return '倒下時不能傳送';
    const c = g.dungeonCards().find(x => x.id === id);
    if (!c) return '沒有這個副本';
    if (c.level < c.minLevel) return `需要 Lv.${c.minLevel}（目前 Lv.${c.level}）`;
    return null;
  }
}
