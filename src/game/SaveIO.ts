/**
 * MODULE: SaveIO
 * Purpose: Export the save as a downloadable JSON file and validate an imported one before it may replace the
 *          current save. Pure functions (no DOM) except `downloadSave`, so the validator is unit-testable.
 * Use case: Settings → 存檔 tab and the title screen ("匯入存檔"). Moving progress to another browser/computer,
 *           or keeping a backup before clearing browser data.
 *
 * Ids are checked with Object.hasOwn (never `in`/truthy lookups): `"__proto__"` or `"toString"` in a crafted file must not match.
 * Trust model: an imported file is untrusted user input. It is parsed as JSON only (never eval'd), size-capped,
 * migrated through the same chain as localStorage saves, and every id is checked against the game's own tables
 * so a hand-edited or corrupt file can neither crash the game nor inject markup (the preview only renders
 * names looked up from our tables and numbers).
 */
import { DUNGEON_RUNS_PER_DAY, DUNGEON_TIME, RIFTS, RIFT_CHESTS_PER_DAY, RIFT_TIME, type RiftStates } from './dungeon';
import { SAVE_VERSION, migrate, type SaveData, type ClassRecord } from './Save';
import { CLASSES, SKILLS, MAX_LEVEL, ADVANCES, MONSTERS, type ClassId } from './data';
import { MAPS, type MapId } from '../world/maps';
import { QUESTS } from './quests';
import { PETS } from './pets';
import { SLOT_IDS, STAT_NAME, PCT_STATS, MAX_ILVL, MAX_PLUS, BAG_SIZE, statBound, type Item, type Slot, type StatKey } from './gear';

export const EXPORT_APP = 'qt-gesture-rpg';
export const EXPORT_FORMAT = 1;
export const MAX_IMPORT_BYTES = 512 * 1024;   // a real save is ~2–6 KB; anything huge is not ours

export interface ExportFile { app: string; format: number; exportedAt: string; save: SaveData; }

export type ImportResult =
  | { ok: true; save: SaveData; fromVersion: number; warnings: string[] }
  | { ok: false; error: string };

/** @return the export wrapper for `save`. Time: O(save) */
export function buildExport(save: SaveData): ExportFile {
  return { app: EXPORT_APP, format: EXPORT_FORMAT, exportedAt: new Date().toISOString(), save };
}

/** File name with local date/time so several backups sort naturally. */
export function exportFileName(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `gesture-quest-save-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const int = (x: unknown, lo: number, hi: number, d: number) =>
  typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.floor(x))) : d;
const SKILL_IDS = new Set(SKILLS.map(s => s.id));
const QUEST_IDS = new Set(QUESTS.map(q => q.id));
const PET_IDS = new Set(PETS.map(p => p.id));
const BOSS_IDS = new Set(MONSTERS.filter(m => m.boss).map(m => m.id));
const ADV_IDS = new Set(ADVANCES.map(a => a.id));

/**
 * Parse + validate an imported file's text.
 * @param text raw file contents
 * @return ok + a fully sanitised current-version save, or a zh-TW error message
 * Time: O(file size)
 */
export function parseImport(text: string): ImportResult {
  if (text.length > MAX_IMPORT_BYTES) return { ok: false, error: '檔案太大，這不是本遊戲的存檔。' };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: '檔案不是有效的 JSON，可能已損毀。' }; }
  if (!isObj(raw)) return { ok: false, error: '檔案內容不是存檔格式。' };

  // Accept our export wrapper, or a bare save (e.g. copied straight out of localStorage).
  let body: unknown = raw;
  if ('app' in raw || 'format' in raw) {
    if (raw.app !== EXPORT_APP) return { ok: false, error: '這個檔案不是「手勢物語」的存檔。' };
    if (typeof raw.format !== 'number' || raw.format > EXPORT_FORMAT) return { ok: false, error: '存檔來自較新版本的遊戲，請先重新整理頁面更新遊戲再匯入。' };
    body = raw.save;
  }
  if (!isObj(body)) return { ok: false, error: '檔案裡找不到存檔資料。' };
  const v = typeof body.v === 'number' ? body.v : 1;
  if (v > SAVE_VERSION) return { ok: false, error: `存檔版本 v${v} 比遊戲新（目前 v${SAVE_VERSION}），請先重新整理頁面更新遊戲再匯入。` };

  // Deep copy first: migrate() may return the same object, and sanitising must never touch the caller's data.
  const migrated = migrate(JSON.parse(JSON.stringify(body)));
  if (!migrated) return { ok: false, error: '存檔資料不完整或已損毀，無法讀取。' };
  const warnings: string[] = [];
  const save = sanitizeSave(migrated, warnings);
  if (!save) return { ok: false, error: '存檔裡沒有任何有效的職業資料。' };
  return { ok: true, save, fromVersion: v, warnings };
}

/**
 * Clamp numbers and drop unknown ids in place. Unknown content is removed (with a warning), not rejected,
 * so a save from a slightly different build still loads.
 * @return the save, or null if no valid class remains
 */
export function sanitizeSave(s: SaveData, warn: string[]): SaveData | null {
  const classes: Partial<Record<ClassId, ClassRecord>> = {};
  for (const [id, rec] of Object.entries(isObj(s.classes) ? s.classes : {})) {
    if (!Object.hasOwn(CLASSES, id) || !isObj(rec)) { warn.push(`略過未知的職業「${String(id).slice(0, 20)}」`); continue; }
    const cls = id as ClassId;
    const learned: Record<string, number> = {};
    for (const [sk, lv] of Object.entries(isObj(rec.learned) ? rec.learned : {})) {
      if (SKILL_IDS.has(sk) && SKILLS.find(x => x.id === sk)!.cls === cls) learned[sk] = int(lv, 1, 99, 1);
      else warn.push('略過一個未知的技能');
    }
    const eq = Array.isArray(rec.equipped) ? rec.equipped : [];
    const equipped = [0, 1, 2, 3, 4].map(i => (typeof eq[i] === 'string' && Object.hasOwn(learned, eq[i] as string) ? eq[i] as string : null));
    const level = int(rec.level, 1, MAX_LEVEL, 1);
    const adv = typeof rec.advance === 'string' && ADV_IDS.has(rec.advance) && ADVANCES.find(a => a.id === rec.advance)!.cls === cls ? rec.advance : undefined;
    if (rec.advance !== undefined && !adv) warn.push('略過無效的轉職資料');
    const gear: Partial<Record<Slot, Item>> = {};
    for (const [slot, it] of Object.entries(isObj(rec.gear) ? rec.gear : {})) {
      const clean = sanitizeItem(it, cls);
      if (clean && clean.slot === slot) gear[clean.slot] = clean; else warn.push('略過一件無效的已穿戴裝備');
    }
    classes[cls] = { level, xp: int(rec.xp, 0, 1e9, 0), learned, equipped, kills: int(rec.kills, 0, 1e9, 0), ...(adv ? { advance: adv } : {}), gear };
  }
  const ids = Object.keys(classes) as ClassId[];
  if (!ids.length) return null;
  const active = Object.hasOwn(classes, s.active) ? s.active : ids[0];

  const done = (Array.isArray(s.quests?.done) ? s.quests.done : []).filter((q): q is string => typeof q === 'string' && QUEST_IDS.has(q));
  const active_: Record<string, number[]> = {};
  for (const [q, prog] of Object.entries(isObj(s.quests?.active) ? s.quests.active : {}))
    if (QUEST_IDS.has(q) && Array.isArray(prog)) active_[q] = prog.map(n => int(n, 0, 1e6, 0));
  const tracked = typeof s.quests?.tracked === 'string' && QUEST_IDS.has(s.quests.tracked) ? s.quests.tracked : null;

  const owned: Record<string, { level: number; xp: number }> = {};
  const po = isObj(s.shared?.pets?.owned) ? s.shared.pets.owned : {};
  for (const [pid, st] of Object.entries(po)) if (PET_IDS.has(pid) && isObj(st)) owned[pid] = { level: int(st.level, 1, MAX_LEVEL, 1), xp: int(st.xp, 0, 1e9, 0) };
  const eggs = (Array.isArray(s.shared?.pets?.eggs) ? s.shared.pets.eggs : []).filter((e): e is string => typeof e === 'string' && PET_IDS.has(e)).slice(0, 50);
  const petActive = typeof s.shared?.pets?.active === 'string' && Object.hasOwn(owned, s.shared.pets.active) ? s.shared.pets.active : null;

  const mapOk = isObj(s.world) && typeof s.world.map === 'string' && Object.hasOwn(MAPS, s.world.map);
  const world = mapOk && Number.isFinite(s.world.x) && Number.isFinite(s.world.z)
    ? (MAPS[s.world.map as MapId].instance ? { map: 'village' as MapId, x: MAPS.village.start[0], z: MAPS.village.start[1] } : { map: s.world.map as MapId, x: s.world.x, z: s.world.z })
    : { map: 'village' as MapId, x: MAPS.village.start[0], z: MAPS.village.start[1] };
  if (!mapOk) warn.push('位置資料無效，將從櫻花村開始');

  return {
    v: SAVE_VERSION, savedAt: int(s.savedAt, 0, 8.64e15, Date.now()), active, classes,
    shared: { potions: int(s.shared?.potions, 0, 999, 3), pets: { owned, active: petActive, eggs }, bag: sanitizeBag(s.shared?.bag, warn), stones: int(s.shared?.stones, 0, 1e6, 0),
      dungeon: dayState(s.shared?.dungeon, DUNGEON_RUNS_PER_DAY, DUNGEON_TIME),
      rifts: sanitizeRifts(s.shared?.rifts),
      autoSalvage: int(s.shared?.autoSalvage, -1, 2, -1) },
    world, quests: { active: active_, done, tracked },
    bossKills: (Array.isArray(s.bossKills) ? s.bossKills : []).filter((b): b is string => typeof b === 'string' && BOSS_IDS.has(b)),
  };
}

/** One daily-chest record: a real calendar day, runs within the daily cap, best time within the clock. */
function dayState(x: any, perDay: number, time: number) {
  return {
    day: typeof x?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.day) ? x.day : '',
    runs: int(x?.runs, 0, perDay, 0),
    best: x?.best == null ? null : int(x.best, 1, time, time),
  };
}
/** 秘境 records: only known dungeon ids survive (an imported file can't add keys the game doesn't know). */
function sanitizeRifts(x: unknown): RiftStates {
  const out: RiftStates = {};
  if (!isObj(x)) return out;
  for (const r of RIFTS) if (isObj((x as any)[r.id])) out[r.id] = dayState((x as any)[r.id], RIFT_CHESTS_PER_DAY, RIFT_TIME);
  return out;
}

const STAT_KEYS = new Set(Object.keys(STAT_NAME));
const clampStat = (k: StatKey, v: number, L: number, r: number) => { const c = Math.min(v, statBound(k, L, r)); return PCT_STATS.has(k) ? +c.toFixed(3) : Math.floor(c); };
/**
 * Validate one item from an imported file: known slot/class, item level 1..100, rarity 0..5, +0..+10, every stat line
 * a known stat clamped to what that item level + rarity can actually roll. Names are re-derived from text length only
 * (they're rendered escaped anyway). @return a clean Item or null
 */
export function sanitizeItem(x: unknown, wearer?: ClassId): Item | null {
  if (!isObj(x)) return null;
  if (typeof x.slot !== 'string' || !SLOT_IDS.includes(x.slot as Slot)) return null;
  const slot = x.slot as Slot;
  const cls = typeof x.cls === 'string' && Object.hasOwn(CLASSES, x.cls) ? x.cls as ClassId : undefined;
  if (slot === 'weapon' && !cls) return null;
  if (wearer && cls && cls !== wearer) return null;
  const ilvl = int(x.ilvl, 1, MAX_ILVL, 1), rarity = int(x.rarity, 0, 5, 0);
  const line = (k: unknown, v: unknown): [StatKey, number] | null =>
    typeof k === 'string' && STAT_KEYS.has(k) && typeof v === 'number' && Number.isFinite(v) && v > 0 ? [k as StatKey, clampStat(k as StatKey, v, ilvl, rarity)] : null;
  const base: Partial<Record<StatKey, number>> = {};
  for (const [k, v] of Object.entries(isObj(x.base) ? x.base : {})) { const l = line(k, v); if (l) base[l[0]] = l[1]; }
  const affixes = (Array.isArray(x.affixes) ? x.affixes : []).slice(0, 5).map(a => (Array.isArray(a) ? line(a[0], a[1]) : null)).filter((a): a is [StatKey, number] => !!a);
  const name = typeof x.name === 'string' && x.name.length <= 24 ? x.name : '神秘的裝備';
  const uid = typeof x.uid === 'string' && /^[a-z0-9]{1,40}$/i.test(x.uid) ? x.uid : `imp${Math.random().toString(36).slice(2, 12)}`;
  return { uid, slot, cls, name, ilvl, rarity, plus: int(x.plus, 0, MAX_PLUS, 0), base, affixes };
}

function sanitizeBag(raw: unknown, warn: string[]): Item[] {
  const arr = Array.isArray(raw) ? raw : [];
  const out = arr.map(x => sanitizeItem(x)).filter((x): x is Item => !!x);
  if (out.length < arr.length) warn.push(`略過 ${arr.length - out.length} 件無效的背包裝備`);
  if (out.length > BAG_SIZE) { warn.push(`背包超過 ${BAG_SIZE} 格，多出的裝備被略過`); out.length = BAG_SIZE; }
  const seen = new Set<string>();
  for (const it of out) { if (seen.has(it.uid)) it.uid += Math.random().toString(36).slice(2, 6); seen.add(it.uid); }
  return out;
}

/** One-line human summary for the confirmation dialog. Only table names + numbers → safe for innerHTML. */
export function summarize(s: SaveData) {
  const cls = (Object.keys(s.classes) as ClassId[]).map(c => `${CLASSES[c].name} Lv.${s.classes[c]!.level}`).join('、');
  const main = s.quests.done.filter(q => q.startsWith('main')).length;
  const pets = Object.keys(s.shared.pets.owned).length;
  const gear = s.shared.bag.length + Object.values(s.classes).reduce((a, c) => a + Object.keys(c?.gear ?? {}).length, 0);
  const when = new Date(s.savedAt).toLocaleString('zh-TW', { hour12: false });
  return { cls, main, pets, gear, map: MAPS[s.world.map].name, when };
}

/** Trigger a browser download of the save. DOM-only helper. */
export function downloadSave(save: SaveData) {
  const blob = new Blob([JSON.stringify(buildExport(save), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = exportFileName();
  document.body.appendChild(a); a.click(); a.remove();
  // Why delay: revoking synchronously can cancel the download in Safari/Firefox.
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
