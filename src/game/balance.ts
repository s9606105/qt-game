/**
 * MODULE: balance
 * Purpose: Derive the Lv.1–MAX_LEVEL leveling table from the game's own data (XP curve, monsters, maps, quests, class
 *          stats) and flag gaps: levels with no fitting map, grind walls, kill-count spikes, map gates that
 *          don't match their monsters, XP outliers and monsters that are too deadly for their level.
 * Use case: `npm run balance` (scripts/balance.mjs) prints the report, writes docs/balance.md, and fails on errors,
 *           so every content change re-checks the curve. Pure data in, plain objects out (no engine imports).
 *
 * Model (deliberately simple and explainable, not a combat simulator):
 *   kill XP     = monster.xp × (1 + 0.2 × bonus) × (0.3 if monster.level < L − 6)   — same formula as Game.onKill
 *   bonus       = +1 level on 30 % of spawns (Game spawner)
 *   map at L    = among maps the hero may enter (minLevel ≤ L), the one with the best XP per hit, ignoring maps
 *                 whose average monster is > L + 4 (too dangerous)
 *   hits/kill   = monster HP (gear-compensated) ÷ (average class ATK + typical gear ATK) at L
 *   hits to die = (mage HP + gear HP) ÷ (monster ATK − 0.6 × (mage DEF + gear DEF))  — squishiest class, typical gear
 */
import { CLASSES, CORE_CLASSES, MONSTERS, MAX_LEVEL, xpToNext, monsterById, type MonsterDef } from './data';
import { MAPS, type MapDef } from '../world/maps';
import { QUESTS } from './quests';
import { RARITIES, maxRarityAt, expectedGear } from './gear';
import { gearScale } from './scaling';

export interface Row {
  level: number; need: number; total: number;
  map: string; mapId: string; monLv: string;
  xpPerKill: number; kills: number; hitsPerKill: number; hitsToDie: number; bareHits: number; bareDie: number;
  quest: string;
  /** best equipment rarity that can drop on this level's farming map */
  gear: string;
  notes: string[];
}
export interface Issue { level: 'error' | 'warn'; where: string; msg: string; }

const BONUS_P = 0.3, BONUS_HP = 0.18, BONUS_XP = 0.2, LOW_LV = 6, LOW_MUL = 0.3;
/** Thresholds for the checks. Exported so the README can quote them and tests can tweak them. */
export const LIMITS = {
  killsWarn: 45, killsError: 80,      // kills of on-level monsters needed for one level
  spike: 1.6,                         // kills(L) / kills(L−1) jump
  hitsToDieWarn: 4,                   // basic hits an on-level monster needs to kill the mage
  xpOutlier: [0.7, 1.4] as [number, number],
  tooHigh: 4,                         // a map whose average monster is this many levels above L is not "fitting"
};

const classes = CORE_CLASSES.map(c => CLASSES[c]);   // world stats are anchored to the 4 launch classes (data.ts)
const avgAtk = (L: number) => classes.reduce((a, c) => a + c.base.atk + c.grow.atk * (L - 1), 0) / classes.length;
const mage = CLASSES.mage;
const mageHp = (L: number) => mage.base.hp + mage.grow.hp * (L - 1);
const mageDef = (L: number) => mage.base.def + mage.grow.def * (L - 1);

/** Monster pool of a map, each entry weighted by how often it appears across the map's bands. */
function poolOf(map: MapDef) {
  const w = new Map<string, number>();
  for (const b of map.bands) for (const id of b.pool) w.set(id, (w.get(id) ?? 0) + 1 / b.pool.length / map.bands.length);
  return [...w].map(([id, weight]) => ({ def: monsterById(id), weight }));
}

/**
 * Expected values of fighting `map`'s monsters at hero level L.
 * @return per-kill XP, hits per kill, hits to die, average monster level. Time: O(pool)
 */
function fight(map: MapDef, L: number) {
  let xp = 0, hp = 0, lv = 0, die = Infinity, bare = Infinity;
  const g = expectedGear(L);
  for (const { def, weight } of poolOf(map)) {
    for (const [bonus, p] of [[0, 1 - BONUS_P], [1, BONUS_P]] as const) {
      const mlv = def.level + bonus;
      xp += weight * p * def.xp * (1 + bonus * BONUS_XP) * (mlv < L - LOW_LV ? LOW_MUL : 1);
      hp += weight * p * def.hp * (1 + bonus * BONUS_HP) * gearScale(mlv).hp / (1 - (def.armor ?? 0));
      lv += weight * p * mlv;
    }
    // Worst case: the +1 variant, compensated for gear exactly as Monster does (scaling.ts).
    const atk = gearScale(def.level + 1).atk(def.atk) * (1 + BONUS_HP);
    die = Math.min(die, (mageHp(L) + g.hp) / Math.max(1, atk - (mageDef(L) + g.def) * 0.6));
    bare = Math.min(bare, mageHp(L) / Math.max(1, atk - mageDef(L) * 0.6));
  }
  // The hero wears the typical set for their level (gear.ts expectedGear).
  const hits = hp / (avgAtk(L) + g.atk);
  // bare*: the same fight with no equipment at all — shows what the gear compensation costs a hero who ignores the bag.
  return { xp, hits, die, lv, xpPerHit: xp / hits, bareHits: hp / avgAtk(L), bareDie: bare };
}

const FIELD = Object.values(MAPS).filter(m => m.bands.length);

/** @return one row per level 1..MAX_LEVEL. Time: O(levels × maps × pool) */
export function buildTable(): Row[] {
  const rows: Row[] = [];
  let total = 0;
  for (let L = 1; L <= MAX_LEVEL; L++) {
    const need = L < MAX_LEVEL ? xpToNext(L) : 0;
    const open = FIELD.filter(m => m.minLevel <= L).map(m => ({ m, f: fight(m, L) }));
    const fitting = open.filter(o => o.f.lv <= L + LIMITS.tooHigh);
    const best = (fitting.length ? fitting : open).reduce((a, b) => (b.f.xpPerHit > a.f.xpPerHit ? b : a));
    const pool = poolOf(best.m).map(p => p.def.level);
    const quest = QUESTS.filter(q => (q.minLevel ?? 0) === L || (q.kind === 'main' && q.objectives.some(o => o.type === 'level' && 'level' in o && o.level === L)))
      .map(q => `${q.title}（+${q.reward.xp}）`).join('、');
    rows.push({
      level: L, need, total,
      map: best.m.name, mapId: best.m.id, monLv: `${Math.min(...pool)}–${Math.max(...pool) + 1}`,
      xpPerKill: Math.round(best.f.xp), kills: need ? need / best.f.xp : 0,
      hitsPerKill: best.f.hits, hitsToDie: best.f.die, bareHits: best.f.bareHits, bareDie: best.f.bareDie, quest, notes: [],
      gear: RARITIES[maxRarityAt(Math.max(...pool) + 1)].name,
    });
    total += need;
  }
  return rows;
}

/**
 * Run every check over the table and the raw data.
 * @return issues (errors fail `npm run balance`)
 */
export function checkBalance(rows: Row[]): Issue[] {
  const out: Issue[] = [];
  const add = (level: Issue['level'], where: string, msg: string, row?: Row) => { out.push({ level, where, msg }); row?.notes.push((level === 'error' ? '❌ ' : '⚠️ ') + msg); };

  // 1) Level coverage + grind walls + spikes
  for (const r of rows) {
    if (r.level >= MAX_LEVEL) continue;
    const map = MAPS[r.mapId as keyof typeof MAPS];
    const hasOnLevel = poolOf(map).some(p => p.def.level + 1 >= r.level - LOW_LV);
    if (!hasOnLevel) add('error', `Lv.${r.level}`, `最划算的練功地圖（${r.map}，怪物 Lv.${r.monLv}）的怪物都比你低 ${LOW_LV} 級以上，EXP 只剩 3 成`, r);
    if (r.kills > LIMITS.killsError) add('error', `Lv.${r.level}`, `升一級要打 ${Math.round(r.kills)} 隻（上限 ${LIMITS.killsError}）`, r);
    else if (r.kills > LIMITS.killsWarn) add('warn', `Lv.${r.level}`, `升一級要打 ${Math.round(r.kills)} 隻，偏多`, r);
    const prev = rows[r.level - 2];
    if (prev && r.kills - prev.kills > 5 && r.kills / prev.kills > LIMITS.spike) add('warn', `Lv.${r.level}`, `擊殺數從 ${Math.round(prev.kills)} 跳到 ${Math.round(r.kills)}（×${(r.kills / prev.kills).toFixed(2)}）`, r);
    if (r.hitsToDie < LIMITS.hitsToDieWarn) add('warn', `Lv.${r.level}`, `${r.map} 的怪物 ${r.hitsToDie.toFixed(1)} 下就能打倒法師`, r);
  }

  // 2) Map gates vs. their monsters
  for (const m of FIELD) {
    const lv = poolOf(m).map(p => p.def.level);
    const lo = Math.min(...lv), hi = Math.max(...lv), avg = poolOf(m).reduce((a, p) => a + p.def.level * p.weight, 0);
    if (m.minLevel > avg) add('warn', m.name, `進入等級 Lv.${m.minLevel} 高於怪物平均 Lv.${avg.toFixed(1)}，玩家會被擋在外面太久`);
    if (m.minLevel < lo - 8) add('warn', m.name, `進入等級 Lv.${m.minLevel} 比最弱怪物 Lv.${lo} 低很多，新手容易誤闖`);
    const rec = m.recLevel.match(/(\d+)(?:\D+(\d+))?/);
    if (rec) {
      const a = Number(rec[1]), b = rec[2] ? Number(rec[2]) : a + 6;
      if (Math.abs(a - lo) > 4 || Math.abs(b - hi) > 5) add('warn', m.name, `建議等級「${m.recLevel}」和怪物實際等級 Lv.${lo}–${hi} 不一致`);
    }
    for (const b of m.bosses) {
      const d = monsterById(b.id);
      if (d.level < hi - 2) add('warn', m.name, `Boss ${d.name} Lv.${d.level} 比地圖小怪（最高 Lv.${hi}）還弱`);
    }
  }
  // Levels where the previous map tops out before the next one opens
  const gates = [...new Set(FIELD.map(m => m.minLevel))].sort((a, b) => a - b);
  for (let i = 1; i < gates.length; i++) {
    const before = FIELD.filter(m => m.minLevel < gates[i]);
    const top = Math.max(...before.flatMap(m => poolOf(m).map(p => p.def.level + 1)));
    if (top + LOW_LV < gates[i] - 1) add('error', `Lv.${top + LOW_LV + 1}–${gates[i] - 1}`, `下一張地圖要 Lv.${gates[i]} 才能進入，但之前的怪物最高只有 Lv.${top}（EXP 會被打 3 折）`);
  }

  // 3) Monster XP outliers vs. neighbours of similar level
  const normal = MONSTERS.filter(m => !m.boss && m.xp > 0);
  for (const m of normal) {
    const near = normal.filter(o => o !== m && Math.abs(o.level - m.level) <= 2);
    if (near.length < 2) continue;
    // Reward per effort: armor raises effective HP; ranged/blinking monsters are harder to pin down (+20 % effort).
    const rate = (d: MonsterDef) => d.xp / ((d.hp / (1 - (d.armor ?? 0))) * (d.ranged || d.special === 'blink' ? 1.2 : 1));
    const med = near.map(rate).sort((a, b) => a - b)[near.length >> 1];
    const k = rate(m) / med;
    if (k < LIMITS.xpOutlier[0]) add('warn', m.name, `EXP／血量 比同等級怪物低 ${Math.round((1 - k) * 100)}%（不划算，玩家會避開）`);
    if (k > LIMITS.xpOutlier[1]) add('warn', m.name, `EXP／血量 比同等級怪物高 ${Math.round((k - 1) * 100)}%（會變成農怪首選）`);
  }

  // 4) Equipment rarities: every rarity that unlocks at or below the level cap must be obtainable somewhere
  const topMonster = Math.max(...MONSTERS.filter(m => m.xp > 0).map(m => m.level + (m.boss ? 0 : 1)));
  RARITIES.forEach((r, i) => {
    if (r.unlock <= MAX_LEVEL && maxRarityAt(topMonster) < i) add('error', `裝備：${r.name}`, `Lv.${r.unlock} 解鎖，但沒有任何怪物達到這個等級`);
  });

  // 5) Every non-boss monster must be reachable somewhere, every map monster must exist
  const used = new Set(FIELD.flatMap(m => m.bands.flatMap(b => b.pool)));
  for (const m of normal) if (!used.has(m.id) && m.id !== 'dummy') add('warn', m.name, '沒有出現在任何地圖');
  return out;
}

/** Markdown report (zh-TW), used for docs/balance.md. */
export function toMarkdown(rows: Row[], issues: Issue[]) {
  const n = (x: number) => x.toLocaleString('en-US');
  const errs = issues.filter(i => i.level === 'error'), warns = issues.filter(i => i.level === 'warn');
  const head = `# Lv.1–${MAX_LEVEL} 平衡表

> 由 \`npm run balance\` 從遊戲資料自動產生（請勿手動編輯）。改了怪物、地圖、任務或經驗曲線後重新執行即可。

- 升級所需 EXP：\`floor(40 × Lv^1.55 + 20)\`，等級上限 ${MAX_LEVEL}
- 「練功地圖」：該等級能進入、怪物平均不超過自己 ${LIMITS.tooHigh} 級的地圖中，**每一下攻擊拿到最多 EXP** 的那張
- 「打幾下」：用四個職業的平均攻擊力（含一般裝備）估算普攻幾下打倒一隻（含魔像護甲、30% 機率的 +1 級怪）
- 「法師撐幾下」：最脆的職業被該地圖最強一擊打幾下會倒（越小越危險）
- 怪物比自己低 ${LOW_LV} 級以上 → EXP 只剩 30%
- 「最高裝備」：該地圖最強的怪物能掉落的最高稀有度（裝備等級 = 怪物等級）
- 「打幾下」「法師撐幾下」假設英雄穿著該等級的**一般裝備**（物品等級 = Lv−2、該等級常見稀有度、未強化）；怪物的血量與攻擊也照這套裝備加強（scaling.ts），所以穿一般裝備的手感跟加入裝備前一樣
- 「裸裝 打/撐」：完全不穿裝備時打幾下、撐幾下，用來看不整理背包會吃多少虧；強化過或早拿到高稀有度時會比表格輕鬆

**檢查結果：${errs.length} 個錯誤、${warns.length} 個提醒**

`;
  const table = ['| Lv | 升級所需 | 累計 EXP | 練功地圖 | 怪物 Lv | EXP/隻 | 需擊殺 | 打幾下 | 法師撐幾下 | 裸裝 打/撐 | 最高裝備 | 任務 / 備註 |', '|---:|---:|---:|---|---|---:|---:|---:|---:|---:|---|---|',
    ...rows.map(r => `| ${r.level} | ${r.need ? n(r.need) : '—'} | ${n(r.total)} | ${r.map} | ${r.monLv} | ${n(r.xpPerKill)} | ${r.need ? Math.round(r.kills) : '—'} | ${r.hitsPerKill.toFixed(1)} | ${r.hitsToDie.toFixed(1)} | ${r.bareHits.toFixed(1)} / ${r.bareDie.toFixed(1)} | ${r.gear} | ${[r.quest, ...r.notes].filter(Boolean).join('<br>')} |`)].join('\n');
  const rarity = `\n\n## 裝備稀有度解鎖（以 Lv.100 規劃）\n\n| 稀有度 | 解鎖物品等級 | 額外詞條 | 基礎數值倍率 | 目前（上限 Lv.${MAX_LEVEL}） |\n|---|---:|---:|---:|---|\n` +
    RARITIES.map(r => `| ${r.name} | ${r.unlock} | ${r.affixes} | ×${r.mult} | ${r.unlock <= MAX_LEVEL ? '會掉落' : '已定義，等級上限提高後才會掉落'} |`).join('\n');
  const list = (t: string, xs: Issue[]) => xs.length ? `\n\n## ${t}\n\n${xs.map(i => `- **${i.where}**：${i.msg}`).join('\n')}` : '';
  return head + table + rarity + list('❌ 錯誤', errs) + list('⚠️ 提醒', warns) + '\n';
}
