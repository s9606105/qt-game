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
    complete: ['你打倒了亡靈騎士王！？', '櫻花村……不，整個王國都會記得你的名字。', '……只是最近，北方一直傳來奇怪的地鳴。等你準備好了再來找我。'],
    objectives: [{ type: 'boss', text: '擊敗亡靈騎士王', boss: 'boss_skel', map: 'graveyard' }],
    reward: { xp: 1500, potions: 5 },
  },

  {
    id: 'main6', kind: 'main', title: '北方的地鳴', giver: 'elder', turnIn: 'traveler', requires: ['main5'], minLevel: 15,
    offer: ['地鳴是從墓地東邊的冰晶雪原傳來的。', '有位叫席拉的旅人在雪原入口紮營，她應該知道些什麼。', '路上的雪原怪物很凶，先清掉一些再去找她吧。'],
    progress: '冰晶雪原在亡靈墓地東邊的傳送門。',
    complete: ['你就是村長說的冒險者？', '地鳴的源頭是北邊祭壇的「冰晶魔像王」，它醒過來了。'],
    objectives: [
      { type: 'reach', text: '前往冰晶雪原', map: 'snowfield' },
      { type: 'kill', text: '擊敗雪原的怪物', monsters: ['slime_ice', 'ghost_snow', 'golem_ice', 'skel_frost'], count: 8, map: 'snowfield' },
    ],
    reward: { xp: 1600, potions: 3 },
  },
  {
    id: 'main7', kind: 'main', title: '冰晶魔像王', giver: 'traveler', requires: ['main6'], minLevel: 18,
    offer: ['冰晶魔像王的拳頭會震出兩圈衝擊波。', '第一圈打完別急著靠近，第二圈更大——用翻滾穿過去！', '打倒它，地鳴應該就會停了。'],
    progress: '冰晶魔像王在雪原北邊、藍色光柱的祭壇。記得第二圈衝擊波要翻滾。',
    complete: ['地鳴停了……謝謝你。', '可是魔像的核心裡刻著星星的圖案，好像是從更北邊的「星之神殿」被操縱的。'],
    objectives: [{ type: 'boss', text: '擊敗冰晶魔像王', boss: 'boss_golem', map: 'snowfield' }],
    reward: { xp: 3500, potions: 4 },
  },
  {
    id: 'main8', kind: 'main', title: '星夜魔女', giver: 'traveler', turnIn: 'elder', requires: ['main7'], minLevel: 24,
    offer: ['星之神殿裡住著「星夜魔女」，是她把亡靈和魔像喚醒的。', '她會降下流星雨，還會瞬間移動。站著不動就會被砸中！', '這是最後的旅程了。打倒她之後，回櫻花村向村長報告吧。'],
    progress: '星之神殿在冰晶雪原北邊的傳送門。流星雨要一直移動、必要時翻滾。',
    complete: ['你……打倒了星夜魔女？', '天空恢復平靜了。櫻花村的英雄，謝謝你。', '（全部主線完成！可以繼續挑戰 Boss、收集所有技能、練到 Lv.30。）'],
    objectives: [
      { type: 'reach', text: '前往星之神殿', map: 'starshrine' },
      { type: 'boss', text: '擊敗星夜魔女', boss: 'boss_witch', map: 'starshrine' },
    ],
    reward: { xp: 8000, potions: 5 },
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
  {
    id: 'side_swamp', kind: 'side', title: '溼地調查', giver: 'hunter', requires: ['main4'],
    offer: ['森林東邊有一片溼地，聽說長滿了會走路的蘑菇。', '有個怪博士在那裡做研究，幫我去看看他還活著沒。'],
    progress: '蘑菇溼地在迷霧森林東邊的傳送門。',
    complete: ['博士沒事？那就好。', '那傢伙每次都不回信，害我擔心。'],
    objectives: [{ type: 'talk', text: '在蘑菇溼地找到菇菇博士', npc: 'botanist', map: 'swamp', line: '獵人巴魯叫你來的？我很好啊，只是忙著研究忘了回信，哈哈！' }],
    reward: { xp: 500, potions: 2 },
  },
  {
    id: 'side_spore', kind: 'side', title: '發光孢子', giver: 'botanist', requires: ['main4'],
    offer: ['你看，這些蘑菇怪身上的孢子會發光！', '幫我收集 6 個「發光孢子」做研究好嗎？打倒蘑菇怪就有機會掉落。', '小心，牠們每打三下就會噴一次孢子雲。'],
    progress: '打倒小蘑菇或毒傘蘑菇就有機會拿到發光孢子。',
    complete: ['太棒了！這樣研究就能繼續了。', '這些是用孢子做的藥水，效果很好喔。'],
    objectives: [{ type: 'collect', text: '收集發光孢子', item: 'spore', icon: '✨', from: ['mush_s', 'mush_big'], chance: 0.4, count: 6, map: 'swamp' }],
    reward: { xp: 1200, potions: 4 },
  },
  {
    id: 'side_mushking', kind: 'side', title: '蘑菇大王', giver: 'botanist', requires: ['side_spore'], minLevel: 14,
    offer: ['所有蘑菇怪都聽「蘑菇大王」的命令。', '牠會在你站的地方降下孢子雨，記得一直移動！', '打倒牠，溼地就安全了。'],
    progress: '蘑菇大王在溼地東邊、綠色光柱的王座。',
    complete: ['你連大王都打倒了！', '這本卷軸是我壓箱底的收藏，送你吧。'],
    objectives: [{ type: 'boss', text: '擊敗蘑菇大王', boss: 'boss_mush', map: 'swamp' }],
    reward: { xp: 2500, scrollTier: 3 },
  },
  {
    id: 'side_ghost', kind: 'side', title: '雪女的哭聲', giver: 'traveler', requires: ['main6'],
    offer: ['晚上總聽到雪女幽靈的哭聲，害我睡不著……', '牠們會一次射三發冰彈，從縫隙中間側身閃過就好。', '幫我打倒 8 隻吧。'],
    progress: '雪女幽靈在雪原各處飄來飄去。',
    complete: ['終於安靜了，今晚可以好好睡一覺。', '這是我在路上撿到的卷軸，給你。'],
    objectives: [{ type: 'kill', text: '擊敗雪女幽靈', monsters: ['ghost_snow'], count: 8, map: 'snowfield' }],
    reward: { xp: 2200, scrollTier: 2 },
  },
  {
    id: 'side_crystal', kind: 'side', title: '冰晶核心', giver: 'traveler', requires: ['main6'], minLevel: 19,
    offer: ['冰岩魔像胸口那顆發光的核心，可以做成很棒的暖爐。', '牠們很硬，攻擊打下去會被盔甲擋掉一部分。', '幫我收集 4 個冰晶核心好嗎？'],
    progress: '打倒冰岩魔像就有機會拿到冰晶核心。牠舉起雙手時快跑開！',
    complete: ['好暖和……謝謝你！', '藥水分你一些，路上小心。'],
    objectives: [{ type: 'collect', text: '收集冰晶核心', item: 'core', icon: '💎', from: ['golem_ice'], chance: 0.5, count: 4, map: 'snowfield' }],
    reward: { xp: 2600, potions: 4 },
  },
];

export const questById = (id: string) => QUESTS.find(q => q.id === id)!;
