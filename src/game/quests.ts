/**
 * MODULE: quests
 * Purpose: Data-only quest definitions — main story and side quests, their givers, objectives, dialogue and rewards.
 * Use case: QuestLog evaluates these; adding a quest = adding an entry (no engine code).
 */
import type { MapId } from '../world/maps';

export type Objective =
  | { type: 'kill'; text: string; monsters: string[]; count: number; map?: MapId }
  | { type: 'collect'; text: string; item: string; icon: string; from: string[]; chance: number; count: number; map?: MapId }
  | { type: 'boss'; text: string; boss: string; map: MapId }
  | { type: 'reach'; text: string; map: MapId }
  | { type: 'talk'; text: string; npc: string; map: MapId; line: string }
  | { type: 'level'; text: string; level: number }
  | { type: 'learn'; text: string; count: number };

export interface QuestDef {
  id: string;
  kind: 'main' | 'side';
  title: string;
  giver: string;              // NPC id
  turnIn?: string;            // NPC id, defaults to giver
  requires?: string[];        // quest ids that must be done first
  minLevel?: number;
  repeatable?: boolean;
  offer: string[];            // dialogue when offered
  progress: string;           // dialogue while active
  complete: string[];         // dialogue on turn-in
  objectives: Objective[];
  reward: { xp: number; potions?: number; scrollTier?: number };
}

const SLIMES = ['slime_g', 'slime_p', 'slime_b'];
const SKELS = ['skel_min', 'skel_rog', 'skel_mag', 'skel_war'];

export const QUESTS: QuestDef[] = [
  // ───────── 主線 ─────────
  {
    id: 'main1', kind: 'main', title: '櫻花村的新人', giver: 'elder',
    offer: ['哎呀，是新來的冒險者呀！我是村長莉莉。', '最近東邊花園草原的史萊姆越來越多，連花田都被踩壞了。', '可以幫忙打倒 5 隻史萊姆嗎？從村子東邊的櫻花門出去就是了。'],
    progress: '史萊姆在東邊的花園草原，從東邊的櫻花門出去喔。',
    complete: ['做得好！草原安靜多了。', '這些藥水你帶著，路上小心。'],
    objectives: [{ type: 'kill', text: '擊敗史萊姆', monsters: SLIMES, count: 5, map: 'meadow' }],
    reward: { xp: 80, potions: 2 },
  },
  {
    id: 'main2', kind: 'main', title: '修行之路', giver: 'elder', requires: ['main1'],
    offer: ['草原深處住著「史萊姆女王」，牠才是史萊姆大量出現的原因。', '不過以你現在的實力還太勉強了。', '先升到 Lv.4，並從怪物身上多學一招技能再來找我吧。'],
    progress: '升到 Lv.4，並從怪物掉落的卷軸再學會一招技能。',
    complete: ['嗯，眼神不一樣了呢。', '收下這本卷軸，它會幫上忙的。'],
    objectives: [{ type: 'level', text: '升到 Lv.4', level: 4 }, { type: 'learn', text: '學會 3 招技能', count: 3 }],
    reward: { xp: 120, scrollTier: 1 },
  },
  {
    id: 'main3', kind: 'main', title: '花園的女王', giver: 'elder', requires: ['main2'],
    offer: ['是時候了。史萊姆女王就在草原東南方的石柱遺跡裡。', '看到綠色的光柱就是那裡。打倒牠，讓草原恢復和平吧！'],
    progress: '史萊姆女王在花園草原東南方、綠色光柱的遺跡裡。',
    complete: ['你真的辦到了！整個村子都要謝謝你！', '……不過，守衛雷歐好像有事要找你，去北門看看吧。'],
    objectives: [{ type: 'boss', text: '擊敗史萊姆女王', boss: 'boss_slime', map: 'meadow' }],
    reward: { xp: 400, potions: 3 },
  },
  {
    id: 'main4', kind: 'main', title: '森林的異變', giver: 'guard', requires: ['main3'],
    offer: ['你就是打倒女王的冒險者？太好了。', '北邊的迷霧森林最近出現了會動的骷髏，巡邏隊都不敢進去。', '幫我進森林看看，順便清掉 6 隻骷髏。'],
    progress: '迷霧森林在村子北門外。清掉 6 隻骷髏。',
    complete: ['骷髏都是從森林更北邊的墓地跑出來的……', '看來事情沒那麼簡單。'],
    objectives: [
      { type: 'reach', text: '前往迷霧森林', map: 'forest' },
      { type: 'kill', text: '擊敗骷髏', monsters: SKELS, count: 6, map: 'forest' },
    ],
    reward: { xp: 500, potions: 2 },
  },
  {
    id: 'main5', kind: 'main', title: '亡靈騎士王', giver: 'guard', turnIn: 'elder', requires: ['main4'], minLevel: 10,
    offer: ['墓地深處有一位「亡靈騎士王」，所有骷髏都聽牠的命令。', '這是最後的戰鬥了。準備好藥水，穿過森林北邊的門吧。', '打倒牠之後，回去向村長報告。'],
    progress: '亡靈騎士王在亡靈墓地深處、紫色光柱的地方。',
    complete: ['你打倒了亡靈騎士王！？', '櫻花村……不，整個王國都會記得你的名字。', '（主線完成！可以繼續自由探索、收集全部技能。）'],
    objectives: [{ type: 'boss', text: '擊敗亡靈騎士王', boss: 'boss_skel', map: 'graveyard' }],
    reward: { xp: 1500, potions: 5 },
  },

  // ───────── 支線 ─────────
  {
    id: 'side_jelly', kind: 'side', title: '果凍布丁', giver: 'florist',
    offer: ['我想做櫻花果凍布丁，可是材料「史萊姆果凍」不夠……', '草原的史萊姆偶爾會掉，幫我收集 5 個好嗎？'],
    progress: '史萊姆果凍要打草原的史萊姆才會掉喔。',
    complete: ['哇，好 Q 彈！布丁做好了分你吃～', '這些藥水是謝禮。'],
    objectives: [{ type: 'collect', text: '收集史萊姆果凍', item: 'jelly', icon: '🍮', from: SLIMES, chance: 0.45, count: 5, map: 'meadow' }],
    reward: { xp: 60, potions: 3 },
  },
  {
    id: 'side_cat', kind: 'side', title: '走失的麻糬', giver: 'kid',
    offer: ['嗚嗚……我的貓咪「麻糬」跑到草原去了。', '牠最喜歡湖邊了，可以幫我找找看嗎？'],
    progress: '麻糬應該在草原北邊的湖附近……',
    complete: ['麻糬！你回來了！', '謝謝大哥哥／大姊姊！這個給你！'],
    objectives: [{ type: 'talk', text: '在草原找到麻糬', npc: 'cat', map: 'meadow', line: '喵～（麻糬蹭了蹭你的腳，好像願意回家了）' }],
    reward: { xp: 100, potions: 1 },
  },
  {
    id: 'side_hunt', kind: 'side', title: '史萊姆討伐令', giver: 'hunter', requires: ['main1'], repeatable: true,
    offer: ['想多賺點經驗？我這裡長期收史萊姆討伐。', '打倒 10 隻史萊姆就來找我領賞，可以一直重複接。'],
    progress: '10 隻史萊姆，草原上多的是。',
    complete: ['幹得漂亮，這是賞金！', '還想再來的話隨時找我。'],
    objectives: [{ type: 'kill', text: '擊敗史萊姆', monsters: SLIMES, count: 10 }],
    reward: { xp: 150, potions: 2 },
  },
  {
    id: 'side_rogue', kind: 'side', title: '森林盜賊', giver: 'guard', requires: ['main3'],
    offer: ['森林裡有一種會偷東西的「骷髏盜賊」，跑得特別快。', '商隊被搶了好幾次，幫我打倒 5 隻吧。'],
    progress: '骷髏盜賊在迷霧森林，動作很快，記得用翻滾躲攻擊。',
    complete: ['商隊終於能安心上路了。', '這本卷軸是商隊送你的謝禮。'],
    objectives: [{ type: 'kill', text: '擊敗骷髏盜賊', monsters: ['skel_rog'], count: 5, map: 'forest' }],
    reward: { xp: 400, scrollTier: 2 },
  },
];

export const questById = (id: string) => QUESTS.find(q => q.id === id)!;
