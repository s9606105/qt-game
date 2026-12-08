/**
 * MODULE: Dungeons
 * Purpose: ⚔️ 副本 panel — every instanced content in one view, with its gates (level, daily chests, best time,
 *          today's line-up and reward) and a quick-teleport button, so nobody has to walk to an NPC to start a run.
 * Use case: U key or the ⚔️ button under the minimap. Pauses the game while open.
 *           Seated gesture players: 比 1 = 傳送進入（或離開副本）, 比 2 = 關閉.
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

  /** Gesture shortcuts while open. @return true when the intent was used */
  intent(it: { skill: boolean[] }) {
    if (!this.isOpen) return false;
    if (it.skill[0]) { ($('dgList').querySelector('button.go') as HTMLButtonElement | null)?.click(); return true; }
    if (it.skill[1]) { this.close(); return true; }
    return false;
  }

  private render() {
    const cards = this.game.dungeonCards();
    const list = $('dgList');
    list.innerHTML = cards.map(c => {
      const lock = c.level < c.minLevel;
      const btn = c.inside
        ? `<button class="go alt" data-act="leave">🚪 離開副本，回到原地<span class="g">☝️ 比 1 / 1</span></button>`
        : `<button class="go" data-act="enter" ${lock ? 'disabled' : ''}>${lock ? `🔒 需要 Lv.${c.minLevel}` : '⚡ 立即傳送進入'}<span class="g">☝️ 比 1 / 1</span></button>`;
      return `<div class="dg${lock ? ' locked' : ''}">
        <div class="dgIcon">${c.icon}</div>
        <div class="dgBody">
          <h3>${c.name} <small>Lv.${c.minLevel}+・配合等級</small></h3>
          <p>${c.desc}</p>
          <div class="dgStats">
            <span>🎁 今日寶箱 <b>${c.chests} / ${c.chestsMax}</b></span>
            <span>⏱ 最佳 <b>${c.best ?? '—'}</b></span>
            <span>⚔️ 今天：${c.lineup}</span>
          </div>
          <div class="dgReward">寶箱：${c.reward}${c.chests ? '' : '（今天的寶箱開完了，之後挑戰只拿打怪經驗）'}</div>
        </div>
        ${btn}
      </div>`;
    }).join('');
    list.querySelectorAll<HTMLButtonElement>('button.go').forEach(b => b.onclick = () => this.act(b.dataset.act!));
  }

  private async act(what: string) {
    if (this.busy) return;
    this.busy = true;
    try {
      if (what === 'leave') { this.close(); await this.game.leaveDungeon(); return; }
      // close first so the fade + banner are visible; reopen with the reason if a gate refused
      const err = await this.precheck();
      if (err) { $('dgMsg').textContent = err; return; }
      this.close();
      const late = await this.game.quickDungeon('tower');
      if (late) { this.open(); $('dgMsg').textContent = late; }
    } finally { this.busy = false; }
  }

  /** Same gates as Game.quickDungeon, checked before closing the panel. */
  private async precheck(): Promise<string | null> {
    const g = this.game;
    if (g.tutorial && !g.tutorial.done) return '先完成或跳過訓練場教學，再挑戰副本吧！';
    if (g.player.dead) return '倒下時不能傳送';
    const c = g.dungeonCards()[0];
    if (c.level < c.minLevel) return `需要 Lv.${c.minLevel}（目前 Lv.${c.level}）`;
    return null;
  }
}
