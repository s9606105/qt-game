/**
 * MODULE: Tutorial
 * Purpose: Village "training ground" — walks a new player through every gesture once, with immediate feedback,
 *          on harmless pudding dummies. Skippable; replayable from the pause menu.
 * Use case: Started by main.ts for a new game; Game forwards executed actions via onAction().
 */
import * as THREE from 'three';
import type { Game } from './Game';
import type { Monster } from './Monster';
import type { Intent } from '../input/Controls';

interface Step { icon: string; title: string; text: string; key: string; need: number; kbd: string; }

const STEPS: Step[] = [
  { icon: '✋', title: '移動（比 5）', text: '五指張開，把手移出畫面上的虛線圈，角色就會往那個方向走；手放回圈內就停下。走到布丁旁邊吧！', key: 'move', need: 6, kbd: 'WASD' },
  { icon: '✊', title: '普通攻擊（握拳）', text: '握拳！握住不放會連續攻擊，並自動打向頭上有 ◆ 的目標。打布丁 3 下。', key: 'basic', need: 3, kbd: 'J / 左鍵' },
  { icon: '☝️', title: '輕技能 1（比 1）', text: '食指比 1，維持到頭上的 ⭕ 轉滿就會施放。', key: 'slot0', need: 1, kbd: '1' },
  { icon: '✌️', title: '輕技能 2（比 2）', text: '比 2（YA）。小技巧：動作還沒做完時先比好，會被「暫存」，前一招一結束就接著放。', key: 'slot1', need: 1, kbd: '2' },
  { icon: '🖖', title: '中技能 3（比 3）', text: '比 3：食指、中指、無名指（大拇指壓住小指）；用拇指扣住食指、伸出後三指的比法也可以。這格要靠打怪掉落的技能填滿。', key: 'slot2', need: 1, kbd: '3' },
  { icon: '🤙', title: '中技能 4（比 6）', text: '比 6：大拇指和小指伸出、中間三指收起來。', key: 'slot3', need: 1, kbd: '4' },
  { icon: '🙌', title: '大招（雙手舉高）', text: '兩隻手都張開，舉到畫面上方，維持到 ⭕ 轉滿。只有最強的 T3 技能能放在這格。', key: 'slot4', need: 1, kbd: '5' },
  { icon: '🔫', title: '切換目標（比 8）', text: '比 8（拇指＋食指的 L 形），或張大嘴巴 😮，◆ 準星就會換到下一個敵人。Boss 出現時會自動優先鎖定。', key: 'target', need: 1, kbd: 'Tab' },
  { icon: '😲', title: '翻滾閃避', text: '用力挑眉做出驚訝臉！翻滾期間無敵，看到紅色圓圈時就靠它躲開。攻擊命中後也能立刻翻滾取消後搖。', key: 'dodge', need: 1, kbd: 'Space' },
  { icon: '👍', title: '喝藥水', text: '比讚。喝藥水時會短暫停下，戰鬥中要抓好時機。', key: 'potion', need: 1, kbd: 'R' },
  { icon: '↔️', title: '轉動鏡頭', text: '頭明顯轉向左邊或右邊，鏡頭就會跟著轉。轉頭回正就停。', key: 'cam', need: 1.2, kbd: 'Q / E' },
];

export class Tutorial {
  i = 0;
  private prog = 0;
  private dummies: Monster[] = [];
  private lastPos = new THREE.Vector3();
  private lastYaw = 0;
  done = false;
  private el = document.getElementById('tutorial')!;

  constructor(private game: Game, private onFinish: () => void) {}

  async start() {
    const g = this.game;
    this.i = 0; this.prog = 0; this.done = false;
    this.lastPos.copy(g.player.pos); this.lastYaw = g.camYaw;
    for (const [x, z] of [[-5, 17], [5, 17]]) this.dummies.push(await g.spawnMonster('dummy', new THREE.Vector3(x, 0, z), 0));
    this.el.classList.remove('hidden');
    (document.getElementById('tutSkip') as HTMLButtonElement).onclick = () => this.finish(true);
    g.onAction = (k) => this.event(k, 1);
    this.render();
  }

  /** Per-frame: tracks walked distance and camera rotation. Time: O(1) */
  update(_it: Intent) {
    if (this.done) return;
    const g = this.game;
    const moved = Math.hypot(g.player.pos.x - this.lastPos.x, g.player.pos.z - this.lastPos.z);
    this.lastPos.copy(g.player.pos);
    if (moved < 2) this.event('move', moved);   // ignore teleports/respawns
    const dy = Math.abs(g.camYaw - this.lastYaw); this.lastYaw = g.camYaw;
    if (dy < 1) this.event('cam', dy);
  }

  private event(key: string, amt: number) {
    const s = STEPS[this.i];
    if (this.done || !s || s.key !== key) return;
    this.prog += amt;
    if (this.prog >= s.need) {
      this.game.hud.toast(`✅ ${s.title} 完成！`, 'quest');
      this.game.vfx.burst(this.game.player.pos.clone().setY(this.game.player.pos.y + 2), '#ffe680', 30, 4, 0.6, 0.8);
      this.i++; this.prog = 0;
      if (this.i >= STEPS.length) { this.finish(false); return; }
    }
    this.render();
  }

  private render() {
    const s = STEPS[this.i];
    const pct = Math.min(100, (this.prog / s.need) * 100);
    document.getElementById('tutBody')!.innerHTML = `
      <div class="tstep">訓練場 ${this.i + 1} / ${STEPS.length}</div>
      <div class="ticon">${s.icon}</div>
      <div class="ttitle">${s.title}</div>
      <p>${s.text}</p>
      <div class="tkbd">鍵盤：<kbd>${s.kbd}</kbd></div>
      <div class="tbar"><div style="width:${pct}%"></div></div>
      <div class="tdots">${STEPS.map((_, k) => `<i class="${k < this.i ? 'ok' : k === this.i ? 'cur' : ''}"></i>`).join('')}</div>`;
  }

  finish(skipped: boolean) {
    if (this.done) return;
    this.done = true;
    const g = this.game;
    g.onAction = null;
    for (const d of this.dummies) { d.removed = true; d.hp = 0; d.state = 'dead'; }
    this.dummies = [];
    this.el.classList.add('hidden');
    if (!skipped) {
      g.player.potions += 2;
      g.hud.banner('訓練完成！🎉', '獲得回復藥水 ×2。往村外出發，打倒史萊姆吧！');
    }
    g.player.save();
    this.onFinish();
  }
}
