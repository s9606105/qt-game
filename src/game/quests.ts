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
  reward: { xp: number; potions?: number; scrollTier?: number; /** pet id given on turn-in */ pet?: string };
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
    complete: ['你……打倒了星夜魔女？', '天空恢復平靜了。櫻花村的英雄，謝謝你。', '……可是，星夜魔女消失前說了「月亮快被吃掉了」。', '（第一部完成！練到 Lv.28 後再來找村長，新的旅程在等著你。）'],
    objectives: [
      { type: 'reach', text: '前往星之神殿', map: 'starshrine' },
      { type: 'boss', text: '擊敗星夜魔女', boss: 'boss_witch', map: 'starshrine' },
    ],
    reward: { xp: 8000, potions: 5 },
  },

  // ───────── 第二部：Lv.30–50 ─────────
  {
    id: 'main9', kind: 'main', title: '月亮的預兆', giver: 'elder', turnIn: 'diver', requires: ['main8'], minLevel: 28,
    offer: ['你也注意到了嗎？最近的月亮一天比一天暗。', '星夜魔女只是棋子，真正的源頭在世界盡頭的「月影深淵」。', '你的力量已經接近職業的極限了……總有一天，你會需要踏上「轉職」之路。', '先往星之神殿北邊走，海灣有位叫珊娜的海女，她看過月蝕的徵兆。'],
    progress: '珊瑚海灣在星之神殿北邊的傳送門。',
    complete: ['莉莉婆婆叫你來的？', '每到滿月，海裡的珊瑚就會發出紫色的光，寄居蟹也變得好凶。'],
    objectives: [
      { type: 'reach', text: '前往珊瑚海灣', map: 'coralbay' },
      { type: 'talk', text: '找到海女珊娜', npc: 'diver', map: 'coralbay', line: '你就是打倒星夜魔女的冒險者？我一直在等你！' },
    ],
    reward: { xp: 9000, potions: 4 },
  },
  {
    id: 'main10', kind: 'main', title: '珊瑚蟹王', giver: 'diver', requires: ['main9'], minLevel: 31,
    offer: ['讓寄居蟹發狂的，是住在珊瑚王座的「珊瑚蟹王」。', '牠會縮進殼裡——那時候打牠幾乎沒傷害，趁機躲開泡泡炸彈！', '等牠從殼裡衝出來撞你，往旁邊翻滾。'],
    progress: '先清一些海灣的怪物，再去西北的珊瑚王座找蟹王。牠縮殼時別浪費大招。',
    complete: ['海水變回藍色了！', '蟹王的殼裡卡著一塊燒焦的狐毛……是從北邊的火山飄過來的嗎？'],
    objectives: [
      { type: 'kill', text: '擊敗海灣的怪物', monsters: ['crab_s', 'slime_sea', 'ghost_jelly', 'crab_big'], count: 10, map: 'coralbay' },
      { type: 'boss', text: '擊敗珊瑚蟹王', boss: 'boss_crab', map: 'coralbay' },
    ],
    reward: { xp: 18000, potions: 5, scrollTier: 4 },
  },
  {
    id: 'main11', kind: 'main', title: '九尾焰狐', giver: 'diver', turnIn: 'smith', requires: ['main10'], minLevel: 36,
    offer: ['海灣北邊是熔岩火山，有位鍛冶師葛倫住在山腳。', '聽說山頂的神社住著一隻九條尾巴的狐狸。', '小心火狐，牠們跑過的地方會燒起來。'],
    progress: '熔岩火山在珊瑚海灣北邊。九尾焰狐在山頂的狐火神社。',
    complete: ['你把焰狐打倒了？！', '牠的尾巴上纏著月光做的鎖鏈……有人在操縱牠。鎖鏈的另一端，指向天上。'],
    objectives: [
      { type: 'reach', text: '前往熔岩火山', map: 'volcano' },
      { type: 'boss', text: '擊敗九尾焰狐', boss: 'boss_fox', map: 'volcano' },
    ],
    reward: { xp: 26000, potions: 5 },
  },
  {
    id: 'main12', kind: 'main', title: '墮落的騎士團長', giver: 'smith', turnIn: 'squire', requires: ['main11'], minLevel: 42,
    offer: ['火山北邊的傳送門通往「雲上天空城」。', '城裡的天空騎士以前是守護月亮的，現在卻……', '去找見習騎士艾琳吧，她還沒被控制。'],
    progress: '雲上天空城在熔岩火山北邊。先清掉一些被控制的怪物，再去天空王座。',
    complete: ['團長大人……終於醒過來了。', '他說，月蝕女王就在深淵的最底層。謝謝你救了他。'],
    objectives: [
      { type: 'reach', text: '前往雲上天空城', map: 'skycity' },
      { type: 'kill', text: '擊敗天空城的怪物', monsters: ['sheep_s', 'skel_sky', 'ghost_wind', 'sheep_big'], count: 12, map: 'skycity' },
      { type: 'boss', text: '擊敗天空騎士團長', boss: 'boss_sky', map: 'skycity' },
    ],
    reward: { xp: 36000, potions: 6, scrollTier: 4 },
  },
  {
    id: 'main13', kind: 'main', title: '月蝕女王', giver: 'squire', turnIn: 'elder', requires: ['main12'], minLevel: 47,
    offer: ['月影深淵在天空城的北端，是世界的盡頭。', '月蝕女王會輪流使出前面所有 Boss 的招式：流星雨、兩段衝擊波、扇形彈幕。', '看清楚地上的紅圈，一個一個躲開。拜託你了！'],
    progress: '月影深淵在雲上天空城北邊。月蝕女王在深淵中央的月蝕祭壇。',
    complete: ['月亮……又亮起來了。', '你是櫻花村、不，是整個世界的英雄。', '等等……月亮雖然回來了，北方的封印卻還在震動。', '深淵北邊的傳送門打開了，去問問月之巫女月見吧。'],
    objectives: [
      { type: 'reach', text: '前往月影深淵', map: 'abyss' },
      { type: 'boss', text: '擊敗月蝕女王', boss: 'boss_moon', map: 'abyss' },
    ],
    reward: { xp: 60000, potions: 8 },
  },

  // ───────── v2.0 主線：Lv.50 → 100 ─────────
  {
    id: 'main14', kind: 'main', title: '黃金法老', giver: 'miko', turnIn: 'merchant', requires: ['main13'], minLevel: 50,
    offer: ['月蝕女王倒下後，深淵北邊的封印門打開了。', '門的另一邊是黃金沙丘……那裡沉睡著古代的法老。', '傳說他的詛咒會讓沙漠吞沒一切。去找沙漠商人莎拉吧。'],
    progress: '黃金沙丘在月影深淵北邊。法老在沙丘中央的黃金金字塔。',
    complete: ['你真的打倒法老了？！', '金字塔裡的詛咒消失了，沙丘終於恢復平靜。', '不過……北邊的森林好像也出事了。'],
    objectives: [
      { type: 'reach', text: '前往黃金沙丘', map: 'dunes' },
      { type: 'kill', text: '擊敗沙丘的怪物', monsters: ['slime_sand', 'crab_scorp', 'fox_sand', 'skel_mummy', 'ghost_mirage', 'golem_sand'], count: 15, map: 'dunes' },
      { type: 'boss', text: '擊敗黃金法老', boss: 'boss_pharaoh', map: 'dunes' },
    ],
    reward: { xp: 70000, potions: 8, scrollTier: 4 },
  },
  {
    id: 'main15', kind: 'main', title: '發狂的古樹王', giver: 'merchant', turnIn: 'ranger', requires: ['main14'], minLevel: 60,
    offer: ['沙丘北邊是翡翠密林，精靈們世代守護的森林。', '聽說森林之主「翡翠古樹王」突然發狂了。', '精靈獵人綠葉正在找幫手，去看看吧。'],
    progress: '翡翠密林在黃金沙丘北邊。古樹王在森林中央的古樹之心。',
    complete: ['古樹王……終於安靜下來了。', '它最後說了一句話：「地底的水晶在呼喚黑暗」。', '北邊的水晶洞窟，拜託你了。'],
    objectives: [
      { type: 'reach', text: '前往翡翠密林', map: 'jungle' },
      { type: 'kill', text: '擊敗密林的怪物', monsters: ['mush_jungle', 'slime_vine', 'fox_leaf', 'ghost_firefly', 'sheep_moss', 'golem_moss'], count: 15, map: 'jungle' },
      { type: 'boss', text: '擊敗翡翠古樹王', boss: 'boss_treant', map: 'jungle' },
    ],
    reward: { xp: 90000, potions: 8, scrollTier: 4 },
  },
  {
    id: 'main16', kind: 'main', title: '晶甲蟹皇', giver: 'ranger', turnIn: 'miner', requires: ['main15'], minLevel: 70,
    offer: ['水晶洞窟在密林北邊，裡面住著一位老礦工。', '洞窟深處的水晶吸收了太多魔力，養出了一隻巨大的蟹皇。', '小心，牠的晶浪會連續打兩波！'],
    progress: '水晶洞窟在翡翠密林北邊。蟹皇在洞窟中央的水晶王座。',
    complete: ['哈哈哈！蟹皇的水晶殼，夠我挖一輩子了！', '不過洞窟最深處有一道往下的裂縫……', '下面是冥界。活人去了，不一定回得來。'],
    objectives: [
      { type: 'reach', text: '前往水晶洞窟', map: 'crystal' },
      { type: 'kill', text: '擊敗洞窟的怪物', monsters: ['slime_crystal', 'crab_crystal', 'ghost_prism', 'skel_miner', 'mush_glow', 'golem_crystal'], count: 15, map: 'crystal' },
      { type: 'boss', text: '擊敗晶甲蟹皇', boss: 'boss_crystal', map: 'crystal' },
    ],
    reward: { xp: 115000, potions: 10, scrollTier: 6 },
  },
  {
    id: 'main17', kind: 'main', title: '冥王', giver: 'miner', turnIn: 'ferry', requires: ['main16'], minLevel: 80,
    offer: ['冥界幽谷……所有黑暗的源頭都在那裡。', '月蝕、法老的詛咒、古樹發狂，全是冥王搞的鬼。', '冥河擺渡人卡戎會帶你過河。'],
    progress: '冥界幽谷在水晶洞窟北邊。冥王在幽谷中央的冥王殿。',
    complete: ['……冥王竟然被活人打倒了。', '他消失前說，有人在天界操縱著一切。', '北邊的光之門通往天界神殿，那是世界誕生的地方。'],
    objectives: [
      { type: 'reach', text: '前往冥界幽谷', map: 'underworld' },
      { type: 'kill', text: '擊敗冥界的怪物', monsters: ['skel_dark', 'ghost_soul', 'fox_hell', 'slime_dark', 'skel_lich', 'golem_bone'], count: 15, map: 'underworld' },
      { type: 'boss', text: '擊敗冥王', boss: 'boss_hades', map: 'underworld' },
    ],
    reward: { xp: 140000, potions: 10, scrollTier: 6 },
  },
  {
    id: 'main18', kind: 'main', title: '創世女神', giver: 'ferry', turnIn: 'elder', requires: ['main17'], minLevel: 90,
    offer: ['天界神殿的創世女神，想把世界重新來過。', '她會先把整片大地照亮，只留下綠色的安全圈，接著光之浪潮會一排排掃過。', '躲進綠圈，再找到沒有紅色的那一條。最後一戰了，去吧！'],
    progress: '天界神殿在冥界幽谷北邊。創世女神在神殿中央的創世祭壇。',
    complete: ['你……真的回來了！', '從史萊姆到創世女神，櫻花村的新人變成了守護世界的英雄。', '（全部主線完成！可以繼續挑戰 Boss、收集神話裝備、練到 Lv.100。）'],
    objectives: [
      { type: 'reach', text: '前往天界神殿', map: 'heaven' },
      { type: 'kill', text: '擊敗天界的怪物', monsters: ['sheep_angel', 'slime_holy', 'fox_celest', 'ghost_seraph', 'skel_valk', 'golem_titan'], count: 15, map: 'heaven' },
      { type: 'boss', text: '擊敗創世女神', boss: 'boss_goddess', map: 'heaven' },
    ],
    reward: { xp: 170000, potions: 12 },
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
    complete: ['麻糬！你回來了！', '謝謝大哥哥／大姊姊！這個給你！', '……咦？麻糬好像很喜歡你耶，讓牠跟著你去冒險吧！'],
    objectives: [{ type: 'talk', text: '在草原找到麻糬', npc: 'cat', map: 'meadow', line: '喵～（麻糬蹭了蹭你的腳，好像願意回家了）' }],
    reward: { xp: 100, potions: 1, pet: 'mochi' },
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
  // ───────── 轉職 ─────────
  {
    id: 'adv_trial', kind: 'main', title: '轉職試煉', giver: 'elder', requires: ['main8'], minLevel: 30,
    offer: ['你的力量已經到達職業的極限了。', '想要更上一層樓，就得「轉職」。每個職業都有兩條路可以選。', '先去珊瑚海灣打倒 15 隻怪物，證明你能在新的土地上戰鬥。'],
    progress: '珊瑚海灣在星之神殿北邊。打倒 15 隻海灣的怪物再回來。',
    complete: ['很好，你通過試煉了。', '從今以後，任何職業到了 Lv.30 都可以來找我轉職。', '來，選一條路吧。'],
    objectives: [{ type: 'kill', text: '擊敗珊瑚海灣的怪物', monsters: ['crab_s', 'slime_sea', 'ghost_jelly', 'crab_big'], count: 15, map: 'coralbay' }],
    reward: { xp: 8000, potions: 3 },
  },

  // ───────── 第二部支線 ─────────
  {
    id: 'side_pearl', kind: 'side', title: '寄居蟹的珍珠', giver: 'diver', requires: ['main9'],
    offer: ['寄居蟹會把撿到的珍珠藏在殼裡。', '幫我收集 6 顆，我想做一條項鍊！', '記得：牠縮進殼裡時打不太動，等牠出來再打。'],
    progress: '打倒寄居小蟹或珊瑚巨蟹就有機會拿到珍珠。',
    complete: ['好漂亮！項鍊做好了。', '這本卷軸是在沉船裡找到的，送你。'],
    objectives: [{ type: 'collect', text: '收集珍珠', item: 'pearl', icon: '🦪', from: ['crab_s', 'crab_big'], chance: 0.45, count: 6, map: 'coralbay' }],
    reward: { xp: 12000, scrollTier: 4 },
  },
  {
    id: 'side_jelly2', kind: 'side', title: '漂流的水母', giver: 'diver', requires: ['main9'],
    offer: ['水母幽靈會一次射三發水彈，害我都不敢下水。', '幫我打倒 8 隻好嗎？'],
    progress: '水母幽靈在海灣的外圍飄來飄去。',
    complete: ['終於可以安心潛水了！', '這些藥水分你。'],
    objectives: [{ type: 'kill', text: '擊敗水母幽靈', monsters: ['ghost_jelly'], count: 8, map: 'coralbay' }],
    reward: { xp: 11000, potions: 4 },
  },
  {
    id: 'side_fur', kind: 'side', title: '狐火之毛', giver: 'smith', requires: ['main10'],
    offer: ['火狐的尾巴毛是最好的鍛造燃料，燒起來永遠不會熄。', '幫我收集 5 撮「狐火之毛」吧。'],
    progress: '打倒火狐就有機會掉落狐火之毛。別踩到牠留下的火圈！',
    complete: ['好燙好燙！就是這個！', '用它打了一本卷軸，拿去吧。'],
    objectives: [{ type: 'collect', text: '收集狐火之毛', item: 'fur', icon: '🔥', from: ['fox_s'], chance: 0.45, count: 5, map: 'volcano' }],
    reward: { xp: 16000, scrollTier: 4 },
  },
  {
    id: 'side_lava', kind: 'side', title: '熔岩魔像', giver: 'smith', requires: ['main10'], minLevel: 38,
    offer: ['熔岩魔像一直把我的礦坑踩垮。', '牠們很硬，舉手時快跑開。幫我打倒 6 隻！'],
    progress: '熔岩魔像在火山的上半部。',
    complete: ['礦坑安全了，謝啦！'],
    objectives: [{ type: 'kill', text: '擊敗熔岩魔像', monsters: ['golem_lava'], count: 6, map: 'volcano' }],
    reward: { xp: 18000, potions: 5 },
  },
  {
    id: 'side_wool', kind: 'side', title: '雲朵羊毛', giver: 'squire', requires: ['main11'],
    offer: ['雲朵綿羊的毛可以做成會飄的披風！', '不過牠們會低頭衝撞，被撞到會飛很遠喔。', '幫我收集 6 團羊毛吧。'],
    progress: '雲朵綿羊或雷雲綿羊身上都有雲朵羊毛。看到牠低頭蓄力就往旁邊閃。',
    complete: ['好軟好輕！', '這是騎士團的藥水，請收下。'],
    objectives: [{ type: 'collect', text: '收集雲朵羊毛', item: 'wool', icon: '☁️', from: ['sheep_s', 'sheep_big'], chance: 0.45, count: 6, map: 'skycity' }],
    reward: { xp: 24000, potions: 6 },
  },
  {
    id: 'side_abyss', kind: 'side', title: '深淵巡邏', giver: 'miko', requires: ['main12'], repeatable: true,
    offer: ['深淵的怪物會不斷從裂縫爬出來。', '每打倒 15 隻，就回來找我領賞吧。可以一直重複接。'],
    progress: '月影深淵的任何怪物都算。',
    complete: ['辛苦了，這是月之巫女的祝福。'],
    objectives: [{ type: 'kill', text: '擊敗深淵的怪物', monsters: ['slime_moon', 'crab_moon', 'fox_moon', 'ghost_moon', 'golem_moon'], count: 15, map: 'abyss' }],
    reward: { xp: 30000, potions: 3 },
  },

  // v2.0: one repeatable patrol per new map (a steady XP source besides grinding)
  ...([
    ['dunes', 'merchant', 'main13', '沙丘巡邏', ['slime_sand', 'crab_scorp', 'fox_sand', 'skel_mummy', 'ghost_mirage', 'golem_sand'], 36000, '沙漠商人的謝禮'],
    ['jungle', 'ranger', 'main14', '密林巡邏', ['mush_jungle', 'slime_vine', 'fox_leaf', 'ghost_firefly', 'sheep_moss', 'golem_moss'], 46000, '精靈的祝福'],
    ['crystal', 'miner', 'main15', '洞窟巡邏', ['slime_crystal', 'crab_crystal', 'ghost_prism', 'skel_miner', 'mush_glow', 'golem_crystal'], 58000, '礦工的私房藥水'],
    ['underworld', 'ferry', 'main16', '冥界巡邏', ['skel_dark', 'ghost_soul', 'fox_hell', 'slime_dark', 'skel_lich', 'golem_bone'], 70000, '擺渡人的船票'],
    ['heaven', 'angel', 'main17', '天界巡邏', ['sheep_angel', 'slime_holy', 'fox_celest', 'ghost_seraph', 'skel_valk', 'golem_titan'], 83000, '天使的祝福'],
  ] as const).map(([map, giver, req, title, monsters, xp, gift]): QuestDef => ({
    id: `side_${map}`, kind: 'side', title, giver, requires: [req], repeatable: true,
    offer: ['這裡的怪物會不斷出現。', '每打倒 15 隻，就回來找我領賞吧。可以一直重複接。'],
    progress: '這張地圖的任何怪物都算。',
    complete: [`辛苦了，這是${gift}。`],
    objectives: [{ type: 'kill', text: '擊敗這裡的怪物', monsters: [...monsters], count: 15, map }],
    reward: { xp, potions: 3 },
  })),
];

export const questById = (id: string) => QUESTS.find(q => q.id === id)!;
