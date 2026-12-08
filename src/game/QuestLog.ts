/**
 * MODULE: QuestLog
 * Purpose: Quest state machine (available → active → ready → done) driven by game events; serialisable state.
 * Use case: Game forwards kills/boss kills/map entries/talks; NPC dialogue asks what to offer or accept.
 *           Pure logic, no Three.js / DOM — the same code could run on a server to validate progress later.
 */
import { QUESTS, questById, type QuestDef, type Objective } from './quests';
import type { MapId } from '../world/maps';

/** Plain JSON: progress counters per objective of each active quest. */
export interface QuestState { active: Record<string, number[]>; done: string[]; tracked: string | null; }

export type QuestEvent =
  | { type: 'kill'; monster: string; map: MapId }
  | { type: 'boss'; boss: string }
  | { type: 'enter'; map: MapId }
  | { type: 'talk'; npc: string };

export interface QuestCtx { level(): number; learnedCount(): number; }
export interface Change { quest: QuestDef; obj: Objective; value: number; done: boolean; }

const need = (o: Objective) => (o.type === 'kill' || o.type === 'collect' ? o.count : o.type === 'level' ? o.level : o.type === 'learn' ? o.count : 1);

export class QuestLog {
  state: QuestState = { active: {}, done: [], tracked: null };
  constructor(private ctx: QuestCtx) {}

  load(s: QuestState | undefined) {
    this.state = { active: { ...(s?.active ?? {}) }, done: [...(s?.done ?? [])], tracked: s?.tracked ?? null };
    // drop quests that no longer exist (data changed between versions)
    for (const id of Object.keys(this.state.active)) if (!QUESTS.some(q => q.id === id)) delete this.state.active[id];
    this.refresh();
  }

  isDone(id: string) { return this.state.done.includes(id); }
  isActive(id: string) { return id in this.state.active; }

  /** Quests this NPC can offer right now, main story first. Time: O(quests) */
  offers(npc: string): QuestDef[] {
    return QUESTS.filter(q => q.giver === npc && !this.isActive(q.id) && (q.repeatable || !this.isDone(q.id))
      && (q.requires ?? []).every(r => this.isDone(r)))
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'main' ? -1 : 1));
  }
  /** Offered but blocked only by level — shown as a hint instead of silently hiding the quest. */
  levelOk(q: QuestDef) { return this.ctx.level() >= (q.minLevel ?? 1); }

  ready(id: string) {
    const q = questById(id), p = this.state.active[id];
    return !!p && q.objectives.every((o, i) => p[i] >= need(o));
  }
  /** Active quests whose turn-in NPC is `npc` and that are complete. */
  turnIns(npc: string) { return this.activeList().filter(q => (q.turnIn ?? q.giver) === npc && this.ready(q.id)); }
  activeList() { return QUESTS.filter(q => this.isActive(q.id)); }

  accept(id: string) {
    const q = questById(id);
    this.state.active[id] = q.objectives.map(() => 0);
    if (!this.state.tracked || q.kind === 'main') this.state.tracked = id;
    this.refresh();
  }

  /** @return the quest's reward; the caller applies it (XP/items live in Player). */
  turnIn(id: string) {
    const q = questById(id);
    delete this.state.active[id];
    if (!this.state.done.includes(id)) this.state.done.push(id);
    if (this.state.tracked === id) this.state.tracked = this.activeList().find(x => x.kind === 'main')?.id ?? this.activeList()[0]?.id ?? null;
    return q.reward;
  }

  /** Re-evaluate state-based objectives (level / skills learned). Time: O(active objectives) */
  refresh(): Change[] {
    const out: Change[] = [];
    for (const q of this.activeList()) {
      const p = this.state.active[q.id];
      q.objectives.forEach((o, i) => {
        let v = p[i];
        if (o.type === 'level') v = Math.min(o.level, this.ctx.level());
        if (o.type === 'learn') v = Math.min(o.count, this.ctx.learnedCount());
        if (v !== p[i]) { p[i] = v; out.push({ quest: q, obj: o, value: v, done: v >= need(o) }); }
      });
    }
    return out;
  }

  /**
   * Apply one event to every active quest.
   * @param e QuestEvent @param roll random in [0,1) (injected so collect drops are testable/deterministic)
   * @return progress changes for toasts. Time: O(active objectives)
   */
  onEvent(e: QuestEvent, roll = Math.random()): Change[] {
    const out: Change[] = [];
    for (const q of this.activeList()) {
      const p = this.state.active[q.id];
      q.objectives.forEach((o, i) => {
        if (p[i] >= need(o)) return;
        // Ordered objectives: a "reach" gate must be met before later objectives of the same quest count.
        if (q.objectives.slice(0, i).some((prev, j) => prev.type === 'reach' && p[j] < 1)) return;
        let hit = false;
        if (e.type === 'kill' && o.type === 'kill') hit = o.monsters.includes(e.monster) && (!o.map || o.map === e.map);
        if (e.type === 'kill' && o.type === 'collect') hit = o.from.includes(e.monster) && (!o.map || o.map === e.map) && roll < o.chance;
        if (e.type === 'boss' && o.type === 'boss') hit = o.boss === e.boss;
        if (e.type === 'enter' && o.type === 'reach') hit = o.map === e.map;
        if (e.type === 'talk' && o.type === 'talk') hit = o.npc === e.npc;
        if (hit) { p[i]++; out.push({ quest: q, obj: o, value: p[i], done: p[i] >= need(o) }); }
      });
    }
    return out;
  }

  /** Is there an active talk objective for this NPC? (the dialogue shows its line) */
  talkFor(npc: string): { q: QuestDef; o: Extract<Objective, { type: 'talk' }> } | null {
    for (const q of this.activeList()) {
      const p = this.state.active[q.id];
      for (let i = 0; i < q.objectives.length; i++) {
        const o = q.objectives[i];
        if (o.type === 'talk' && o.npc === npc && p[i] < 1) return { q, o };
      }
    }
    return null;
  }

  /** The objective to point the tracker at, or the turn-in when everything is done. */
  nextStep(id: string): { obj: Objective | null; index: number } {
    const q = questById(id), p = this.state.active[id];
    if (!p) return { obj: null, index: -1 };
    const i = q.objectives.findIndex((o, k) => p[k] < need(o));
    return i < 0 ? { obj: null, index: -1 } : { obj: q.objectives[i], index: i };
  }

  progressText(id: string) {
    const q = questById(id), p = this.state.active[id] ?? [];
    return q.objectives.map((o, i) => {
      const n = need(o), v = Math.min(p[i] ?? 0, n);
      const label = o.type === 'collect' ? `${o.icon} ${o.text}` : o.text;
      return { text: n > 1 ? `${label}（${v}/${n}）` : label, done: v >= n };
    });
  }
}
