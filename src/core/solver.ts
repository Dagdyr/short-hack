import type { Apartment, Placement, WallSpec, Id, AddedWall, Seg, VariantResult, SolveResult, Furniture, Angle } from "./types";
import type { WallChange } from "./api";
import { verifyVariant } from "./verify";
import { compatible, planRooms, validAssignment } from "./planner";
import { buildModel, rectOf, SQ, type Model } from "./model";
import { gap, TABLE_PASS, FRONT, sofaCenter, zoneOk, SPEC, type RuleReport, staticInfo, groupsOkNow, kindOf, usesFourAngles, allowsChairs, strip, type StaticInfo, type FurnitureKind } from "./rules";
import { checkPlan, checkWallGeometry, checkWallRooms, computeAccess, itemAccessible, nearWindowDetail, rectStatic, wallsOf, type ItemRect } from "./validate";

// ---------- случайность с seed ----------
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function hashStr(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export interface RenovationPolicy { keep_walls: boolean; allow_remove: boolean; allow_add: boolean }
/** Подсказки планировщика: в какую комнату (индекс комнаты модели) желательно поставить предмет. */
export interface PlanHints { roomOfItem?: Record<Id, number> }
export interface SolveOpts { fixedChange?: WallChange; restarts?: number; budgetMs?: number; seed?: number; topK?: number; renovation?: RenovationPolicy; hints?: PlanHints }

interface Cand { contact: number; x: number; y: number; angle: Angle; w: number; h: number; score: number; info?: StaticInfo; good?: boolean }

const toPlacement = (m: Model, id: Id, c: { x: number; y: number; angle: Angle }): Placement => ({ id, x: m.minX + c.x * 10, y: m.minY + c.y * 10, angle: c.angle });

function staticCandidates(m: Model, f: Furniture): Cand[] {
  const out: Cand[] = [];
  const [fw, fd] = [f.size[0] / 10, f.size[1] / 10];
  const kind = kindOf(f.name);
  const ors: [Angle, number, number][] = usesFourAngles(kind) ? [[0, fw, fd], [90, fd, fw], [180, fw, fd], [270, fd, fw]] : [[0, fw, fd]];
  if (!usesFourAngles(kind) && fw !== fd) ors.push([90, fd, fw]);
  for (const [angle, w, h] of ors) for (let x = 0; x + w <= m.W; x++) for (let y = 0; y + h <= m.H; y++) {
    const r = { x0: x, y0: y, x1: x + w, y1: y + h };
    if (rectStatic(m, r) !== null) continue;
    const c: Cand = { x, y, angle, w, h, score: 0, contact: 0, info: staticInfo(m, f, r, angle, kind) };
    c.contact = contactScore(m, c);
    out.push(c);
  }
  return out;
}

function contactScore(m: Model, c: Cand): number {
  const { W, H, inside, v, h } = m; let s = 0;
  const isIn = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && inside[x * H + y] === 1;
  for (let y = c.y; y < c.y + c.h; y++) { if (!isIn(c.x - 1, y) || v[c.x * H + y] === 1) s++; if (!isIn(c.x + c.w, y) || v[(c.x + c.w) * H + y] === 1) s++; }
  for (let x = c.x; x < c.x + c.w; x++) { if (!isIn(x, c.y - 1) || h[c.y * W + x] === 1) s++; if (!isIn(x, c.y + c.h) || h[(c.y + c.h) * W + x] === 1) s++; }
  return s / (2 * (c.w + c.h));
}

interface State { occ: Uint8Array; rects: ItemRect[]; reserved: Uint8Array; zone: Uint8Array; chairZone: Uint8Array }

// Суммы на прямоугольнике вместо повторного обхода всех клеток кандидата.
// Младшие 16 бит — зоны эргономики, старшие — препятствия (до 10 000 клеток).
function occupancy(st: State, m: Model, isChair: boolean, ps: Int32Array) {
  const stride = m.H + 1;
  for (let x = 0; x < m.W; x++) {
    let sum = 0;
    for (let y = 0; y < m.H; y++) {
      const k = x * m.H + y;
      if (st.occ[k] || st.reserved[k]) sum += 65536;
      else if (st.zone[k] && !(isChair && st.chairZone[k])) sum++;
      const p = x * stride + y + 1;
      ps[p + stride] = ps[p] + sum;
    }
  }
  return (c: Cand) => {
    const a = c.x * stride + c.y, b = a + c.w * stride;
    return ps[b + c.h] - ps[b] - ps[a + c.h] + ps[a];
  };
}
function touchesChairZone(st: State, m: Model, c: Cand) {
  for (let x = c.x; x < c.x + c.w; x++) for (let y = c.y; y < c.y + c.h; y++) if (st.chairZone[x * m.H + y]) return true;
  return false;
}
function markZones(st: State, m: Model, c: Cand, protectSeat: boolean) {
  if (!c.info) return; const r = { x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h };
  // мягкая зона для отодвинутых стульев и прохода за ними (не резерв, лишь штраф для соседей)
  const kd = c.info.kind;
  if (kd === "dining_table" || kd === "desk") {
    const sides = kd === "desk" ? [FRONT[c.angle]] : (r.x1 - r.x0 >= r.y1 - r.y0 ? ["S", "N"] as const : ["W", "E"] as const);
    for (const d of sides) { const z = strip(r, d, kd === "desk" ? TABLE_PASS.desk : TABLE_PASS.dining);
      for (let x = Math.max(0, z.x0); x < Math.min(m.W, z.x1); x++) for (let y = Math.max(0, z.y0); y < Math.min(m.H, z.y1); y++) st.zone[x * m.H + y] = 1; }
  }
  for (const g of c.info.groups) for (const d of g.sides) { const z = strip(r, d, g.depth);
    for (let x = Math.max(0, z.x0); x < Math.min(m.W, z.x1); x++) for (let y = Math.max(0, z.y0); y < Math.min(m.H, z.y1); y++) { const k = x * m.H + y; st.zone[k] = 1; if (protectSeat) st.reserved[k] = 1; if (allowsChairs(g.code)) st.chairZone[k] = 1; } }
}

function accessOk(m: Model, st: State): boolean {
  const acc = computeAccess(m, st.occ, []);
  if (!acc.roomOk.every(Boolean) || !acc.doorOk.every(Boolean)) return false;
  for (const r of st.rects) if (!itemAccessible(m, acc.reachable, r)) return false;
  return true;
}

function reserveStrip(m: Model, st: State, r: ItemRect) {
  // резервируем полосу между предметом и окном (если стоит не вплотную), чтобы её не заняли другие
  for (const w of m.apt.windows) {
    const horiz = w[1] === w[3];
    const a = horiz ? (w[0] - m.minX) / 10 : (w[1] - m.minY) / 10, b = horiz ? (w[2] - m.minX) / 10 : (w[3] - m.minY) / 10;
    const L = horiz ? (w[1] - m.minY) / 10 : (w[0] - m.minX) / 10;
    const o0 = Math.max(a, horiz ? r.x0 : r.y0), o1 = Math.min(b, horiz ? r.x1 : r.y1);
    if (o1 - o0 < 6) continue;
    const lo = horiz ? (r.y1 <= L ? r.y1 : L) : (r.x1 <= L ? r.x1 : L);
    const hi = horiz ? (r.y1 <= L ? L : r.y0) : (r.x1 <= L ? L : r.x0);
    if (hi - lo > 5 || hi < lo) continue;
    for (let s = o0; s < o1; s++) for (let t = lo; t < hi; t++) { const x = horiz ? s : t, y = horiz ? t : s; if (x >= 0 && y >= 0 && x < m.W && y < m.H) st.reserved[x * m.H + y] = 1; }
  }
}

// За одно невыполненное пожелание нельзя расплатиться даже всеми рекомендациями.
// Качество внутри последнего уровня ограничено интервалом (-100, 0].
function quality(rules: RuleReport, geometry = 0, free = 0) {
  let loss = 0;
  for (const r of rules.results) if (!r.ok) {
    switch (r.code) {
      case "entry_zone": loss += 36; break;
      case "door_zone": loss += 24; break;
      case "room_role": loss += 14; break;
      case "desk_window": loss += 22; break;
      case "bed_distance": case "head_window": case "bedroom_light": case "not_entry_room": loss += 3; break;
      case "bed_wall": case "bedroom_private": case "back_wall": case "bed_sides": loss += 1.5; break;
      default: loss++;
    }
  }
  const storageBonus = rules.results.some(r => r.code === "entry_storage" && r.ok) ? 4 : 0;
  const penalty = Math.max(0, loss + geometry - storageBonus);
  // free ∈ [0,1] — доля комнат, занятая самым большим свободным прямоугольником. Бонус до 8 не перекрывает пожелание (100).
  return -92 * penalty / (100 + penalty) + 8 * free;
}

// ---------- Удобство передвижения: широкие проходы 90×90 и 120×120 ----------
interface Wide { S: number; free0: Uint8Array; base: WideStat }
interface WideStat { rooms: number; doors: number; items: number; reach: Uint8Array }
const wideCache = new WeakMap<Model, Map<number, Wide>>();

function wideStatic(m: Model, S: number): Uint8Array {
  const { W, H, inside, v, h } = m; const ok = new Uint8Array(W * H);
  for (let px = 0; px + S <= W; px++) for (let py = 0; py + S <= H; py++) {
    let good = true;
    for (let i = 0; i < S && good; i++) for (let j = 0; j < S; j++) if (!inside[(px + i) * H + py + j]) { good = false; break; }
    if (good) for (let i = 1; i < S && good; i++) for (let j = 0; j < S; j++) if (v[(px + i) * H + py + j] === 1) { good = false; break; }
    if (good) for (let j = 1; j < S && good; j++) for (let i = 0; i < S; i++) if (h[(py + j) * W + px + i] === 1) { good = false; break; }
    if (good) ok[px * H + py] = 1;
  }
  return ok;
}

/** Достижимость квадратом S×S от входа: число комнат, проёмов и предметов (rects), куда он доходит. */
function wideStat(m: Model, S: number, stat: Uint8Array, occ: Uint8Array | null, rects: ItemRect[]): WideStat {
  const { W, H } = m;
  const ps = new Int32Array((W + 1) * (H + 1));
  if (occ) for (let x = 0; x < W; x++) for (let y = 0; y < H; y++)
    ps[(x + 1) * (H + 1) + y + 1] = (occ[x * H + y] ? 1 : 0) + ps[x * (H + 1) + y + 1] + ps[(x + 1) * (H + 1) + y] - ps[x * (H + 1) + y];
  const sum = (x0: number, y0: number, x1: number, y1: number) => ps[x1 * (H + 1) + y1] - ps[x0 * (H + 1) + y1] - ps[x1 * (H + 1) + y0] + ps[x0 * (H + 1) + y0];
  const free = new Uint8Array(W * H);
  for (let px = 0; px + S <= W; px++) for (let py = 0; py + S <= H; py++) { const p = px * H + py; if (stat[p] && (!occ || sum(px, py, px + S, py + S) === 0)) free[p] = 1; }
  const reach = new Uint8Array(W * H); const q: number[] = [];
  for (const s of m.starts) { const sx = Math.floor(s / H), sy = s % H;
    for (let ox = 0; ox <= S - SQ; ox++) for (let oy = 0; oy <= S - SQ; oy++) { const x = sx - ox, y = sy - oy; if (x < 0 || y < 0) continue; const p = x * H + y; if (free[p] && !reach[p]) { reach[p] = 1; q.push(p); } } }
  while (q.length) { const p = q.pop()!; const px = Math.floor(p / H), py = p % H;
    for (const [nx, ny] of [[px - 1, py], [px + 1, py], [px, py - 1], [px, py + 1]]) { if (nx < 0 || ny < 0 || nx + S > W || ny + S > H) continue; const n = nx * H + ny; if (free[n] && !reach[n]) { reach[n] = 1; q.push(n); } } }
  const rooms = new Set<number>(); const small = new Uint8Array(W * H); // позиции квадратов 60×60 внутри достижимых широких
  for (let p = 0; p < W * H; p++) if (reach[p]) { const px = Math.floor(p / H), py = p % H;
    rooms.add(m.roomId[(px + (S >> 1)) * H + py + (S >> 1)]);
    for (let i = 0; i <= S - SQ; i++) for (let j = 0; j <= S - SQ; j++) small[(px + i) * H + py + j] = 1; }
  let doors = 0;
  for (const d of m.doors) { let okd = false;
    for (let s = d.a; s + S <= d.b && !okd; s++) { let g = true;
      for (let t = d.g - S; t <= d.g && g; t++) { const tx = d.vertical ? t : s, ty = d.vertical ? s : t; if (tx < 0 || ty < 0 || tx + S > W || ty + S > H || !free[tx * H + ty]) g = false; }
      const p0 = d.vertical ? (d.g - S) * H + s : s * H + d.g - S;
      if (g && p0 >= 0 && reach[p0]) okd = true; }
    if (okd) doors++; }
  let items = 0; for (const r of rects) if (itemAccessible(m, small, r)) items++;
  return { rooms: rooms.size, doors, items, reach: small };
}

function wideBase(m: Model, S: number): Wide {
  let c = wideCache.get(m); if (!c) { c = new Map(); wideCache.set(m, c); }
  let w = c.get(S);
  if (!w) { const free0 = wideStatic(m, S); w = { S, free0, base: wideStat(m, S, free0, null, []) }; c.set(S, w); }
  return w;
}

/** Мягкий бонус удобства ∈ [-4, 6]: доля комнат, проёмов и предметов, достижимых квадратом 90×90 и 120×120, относительно пустой квартиры. */
export function comfort(m: Model, rects: ItemRect[], occ: Uint8Array): number {
  let total = 0;
  for (const [S, wt] of [[9, 3.5], [12, 2.5]] as const) {
    const w = wideBase(m, S);
    const b = w.base;
    const s = wideStat(m, S, w.free0, occ, rects);
    // базовое достижение предметов: пустая квартира (все предметы считаем доступными там же, где пол достижим)
    const bi = wideStat(m, S, w.free0, null, rects).items;
    const denom = Math.max(1, b.rooms + b.doors + bi);
    const got = Math.min(s.rooms, b.rooms) + Math.min(s.doors, b.doors) + Math.min(s.items, bi);
    const lost = Math.max(0, b.doors - s.doors) + Math.max(0, b.rooms - s.rooms); // узкое место, созданное мебелью
    total += wt * got / denom - (S === 9 ? 1.5 : 0.5) * Math.min(2, lost);
  }
  return total;
}

/** Самый большой свободный прямоугольник пола в каждой комнате (в клетках) относительно площади комнат. */
export function freeSpace(m: Model, items: Placement[]): number {
  const occ = new Uint8Array(m.W * m.H);
  for (const p of items) {
    const f = m.apt.furniture.find(x => x.id === p.id);
    if (!f) continue;
    const [x0, y0, x1, y1] = rectOf(f, p);
    for (let x = (x0 - m.minX) / 10; x < (x1 - m.minX) / 10; x++) for (let y = (y0 - m.minY) / 10; y < (y1 - m.minY) / 10; y++)
      if (x >= 0 && y >= 0 && x < m.W && y < m.H) occ[x * m.H + y] = 1;
  }
  let best = 0, total = 0;
  for (let room = 0; room < m.roomCount; room++) {
    let top = 0;
    const heights = new Int32Array(m.H);
    for (let x = 0; x < m.W; x++) {
      for (let y = 0; y < m.H; y++) {
        const k = x * m.H + y;
        heights[y] = m.roomId[k] === room && !occ[k] ? heights[y] + 1 : 0;
      }
      // Наибольший прямоугольник в гистограмме (по y — основание, heights — длина по x).
      const stack: number[] = [];
      for (let y = 0; y <= m.H; y++) {
        const h = y < m.H ? heights[y] : 0;
        while (stack.length && heights[stack[stack.length - 1]] >= h) {
          const hh = heights[stack.pop()!];
          const width = stack.length ? y - stack[stack.length - 1] - 1 : y;
          top = Math.max(top, hh * width);
        }
        stack.push(y);
      }
    }
    best += top; total += m.roomCells[room];
  }
  return total ? best / total : 0;
}

// Одинаковая оценка для новой расстановки и переноса прежней мебели.
// Совместимость допускает стол в спальне, но при выделенном кабинете
// предпочитаем использовать его. Явная подсказка заменяет локальную.
function assignmentLoss(m: Model, items: Placement[], plan: ReturnType<typeof planRooms>, hints?: PlanHints) {
  let loss = 0;
  for (const p of items) {
    const actual = m.roomId[(p.x - m.minX) / 10 * m.H + (p.y - m.minY) / 10];
    const f = m.apt.furniture.find(f => f.id === p.id)!;
    const kind = kindOf(f.name);
    const preferred = hints?.roomOfItem?.[p.id];
    if (preferred !== undefined && validAssignment(m, plan.rooms, f, preferred)) {
      if (actual !== preferred) loss += 30;
      continue;
    }
    const target = plan.rooms[plan.roomOfItem[p.id]]?.role;
    if (target === plan.rooms[actual]?.role) continue;

    if (kind === "piano" && target === "кабинет") loss += 35;
    if (kind === "desk" && target === "кабинет") loss += 6;
    if (SPEC[kind].bed && (target === "детская" || target === "спальня")) loss += 4;
  }
  return loss;
}

const isSeat = (kind: FurnitureKind) => kind === "sofa" || kind === "armchair";

export interface PlacementResult { items: Placement[]; missingRequired: Furniture[]; optionalPlaced: number; wishesOk: number; rulesOk: number; score: number; rules?: RuleReport }

export function solvePlacement(apt: Apartment, walls: WallSpec[], opts: SolveOpts = {}): PlacementResult & { staticFail?: string } {
  const m = buildModel(apt, walls);
  const restarts = Math.max(1, opts.restarts ?? 24), topK = Math.max(1, opts.topK ?? 14);
  const deadline = Date.now() + (opts.budgetMs ?? 1500);
  const rand = rng(opts.seed ?? hashStr(apt.id));
  const mk = (): State => ({ occ: new Uint8Array(m.W * m.H), rects: [], reserved: new Uint8Array(m.W * m.H), zone: new Uint8Array(m.W * m.H), chairZone: new Uint8Array(m.W * m.H) });
  const sums = new Int32Array((m.W + 1) * (m.H + 1));
  const reqAll = apt.furniture.filter((f) => f.required);
  if (!accessOk(m, mk())) return { items: [], missingRequired: reqAll, optionalPlaced: 0, wishesOk: 0, rulesOk: 0, score: -1, staticFail: "Даже без мебели нет прохода 60 см от входа во все комнаты и через все проёмы" };
  const cands = new Map<Id, Cand[]>();
  const shapes = new Map<string, Cand[]>();
  for (const f of [...reqAll, ...apt.furniture.filter(f => !f.required)]) {
    const key = kindOf(f.name) + ":" + f.size.join("x");
    let list = shapes.get(key);
    if (!list) { list = staticCandidates(m, f); shapes.set(key, list); }
    cands.set(f.id, list);
    if (!list.length && f.required) break;
  }
  for (const f of reqAll) if (!cands.get(f.id)!.length)
    return { items: [], missingRequired: [f], optionalPlaced: 0, wishesOk: 0, rulesOk: 0, score: -1, staticFail: "Обязательный предмет «" + f.name + "» (" + f.size[0] + "×" + f.size[1] + " см) не помещается ни в одну комнату даже с поворотом: мешают стены, контур или зоны у проёмов" };

  const kinds = new Map<Id, FurnitureKind>(apt.furniture.map((f) => [f.id, kindOf(f.name)]));
  const nearWish = new Set(apt.wishes.filter((w) => w.type === "near_window").map((w) => w.items[0]));
  const pairWishes = apt.wishes.filter((w) => w.type !== "near_window");
  const plan = planRooms(m), { rooms, roomOfItem } = plan;
  const hints = new Map<Id, number>();
  for (const f of apt.furniture) {
    const preferred = opts.hints?.roomOfItem?.[f.id];
    if (preferred !== undefined && validAssignment(m, rooms, f, preferred))
      hints.set(f.id, preferred);
  }
  const explicit = { roomOfItem: Object.fromEntries(hints) };
  const optTotal = apt.furniture.filter((f) => !f.required).length;
  let best: (PlacementResult & { staticFail?: string }) | null = null; let lastImprove = 0;

  const hasSeat = apt.furniture.some(f => isSeat(kinds.get(f.id)!));
  for (let it = 0; ; it++) {
    // Только если строгий поиск не собрал обязательный комплект, повторяем
    // попытку без резерва перед сиденьями. Необязательные предметы его не снимают.
    const fallback = it >= restarts || it - lastImprove >= 8 || (it > 0 && Date.now() > deadline);
    if (fallback && (!hasSeat || !best?.missingRequired.length)) break;
    const rulesOn = fallback || it % 4 !== 1;          // каждый 4-й проход — без правил обустройства (страховка по числу предметов и пожеланий)
    const noise = it <= 1 ? 0 : 0.35;
    const key = (f: Furniture) => (f.required ? 1e6 : 0) + (nearWish.has(f.id) ? 5e5 : 0) + (rulesOn && kinds.get(f.id) === "chair" ? -4e5 : 0) + f.size[0] * f.size[1] * (1 + noise * (rand() - 0.5));
    const order = apt.furniture.map(f => ({ f, priority: key(f) })).sort((a, b) => b.priority - a.priority).map(e => e.f);
    const st = mk();
    const placed: Placement[] = []; const missing: Furniture[] = []; let fail = false;
    const kindOfIdx = (i: number) => kinds.get(st.rects[i].id)!;
    for (const f of order) {
      const idx = st.rects.length, kind = kinds.get(f.id)!, isChair = kind === "chair";
      const seat = isSeat(kind);
      const protect = !fallback || !f.required;
      const rolePenalty = rooms.map(({ role }) => rulesOn && !compatible(kind, role, rooms) ? 48 : 0);
      const roomBonus = m.roomCells.map((_, room) => {
        let bonus = 0;
        if (rulesOn) {
          const preferred = hints.get(f.id);
          if (preferred !== undefined) bonus += preferred === room ? 115 : 0;
          else {
            if (it % 3 !== 2 && roomOfItem[f.id] === room && compatible(kind, rooms[room].role, rooms))
              bonus += it % 4 === 0 ? 105 : 32;
          }
        }
        for (const w of pairWishes) {
          if (!w.items.includes(f.id)) continue;
          const other = st.rects.find(r => w.items.includes(r.id));
          if (other && (m.roomId[other.x0 * m.H + other.y0] === room) === (w.type === "same_room")) bonus += 145;
        }
        if (rulesOn && (kind === "dining_table" || SPEC[kind].bed) &&
          st.rects.some((r, i) => m.roomId[r.x0 * m.H + r.y0] === room &&
            (kind === "dining_table" ? SPEC[kindOfIdx(i)].bed : kindOfIdx(i) === "dining_table"))) bonus -= 8;
        return bonus;
      });
      const companions = rulesOn && (kind === "sofa" || kind === "dining_table")
        ? st.rects.filter((_, i) => kindOfIdx(i) === (kind === "sofa" ? "dining_table" : "sofa")) : [];
      const scored: Cand[] = [];
      const covered = occupancy(st, m, isChair, sums);
      for (const c of cands.get(f.id)!) {
        const intr = covered(c);
        if (intr >= 65536) continue;
        // Если сиденье ставим последним, проверяем ту же полосу против уже стоящей мебели.
        if (seat && protect && (!c.info?.groupsStatic[0] || !zoneOk(m,
          { x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h }, FRONT[c.angle], SPEC[kind].front!, st.occ))) continue;
        let s = c.contact * (rulesOn ? 4 : 10);
        const room = m.roomId[c.x * m.H + c.y];
        if (nearWish.has(f.id)) {
          const r: ItemRect = { id: f.id, f, x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h };
          if (nearWindowDetail(m, st.occ, r, idx).ok) s += 155;
        }
        // Хранение у входа допустимо независимо от основной функции комнаты.
        s += roomBonus[room] - (c.info?.entryStorage ? 0 : rolePenalty[room]);
        if (companions.length && companions.some(t => m.roomId[t.x0 * m.H + t.y0] === room &&
          gap(t, { x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h }) <= 25)) s += 6;
        if (rulesOn) {
          if (c.info) s += c.info.score * 4 + (c.info.hard ? 8 : 0);
          s -= intr * 0.4;
          if (isChair && touchesChairZone(st, m, c)) s += 20;
          if (kind === "sofa" && c.info?.hard && zoneOk(m, sofaCenter({ x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h }, FRONT[c.angle]), FRONT[c.angle], 12, st.occ)) s += 5;
        } else if (m.entryRooms.has(room) && f.size[0] * f.size[1] > 20000) s -= 2;
        s += noise * 6 * rand();
        // Кандидаты переиспользуются только последовательно, после выбора копируется Placement.
        c.score = s; c.good = false;
        scored.push(c);
      }
      scored.sort((a, b) => b.score - a.score);
      const limit = Math.min(scored.length, f.required ? topK * 4 : topK);
      let tryList: Cand[];
      if (rulesOn) {
        // сначала положения, где выполнены правила обустройства (зоны свободны, спинка к стене, нужная комната), затем остальные
        const head = scored.slice(0, Math.min(scored.length, limit * 6));
        for (const c of head) { const r = { x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h };
          c.good = !!c.info && c.info.hard && covered(c) === 0 && groupsOkNow(m, r, c.info.groups, st.occ, kindOfIdx); }
        tryList = [...head.filter((c) => c.good).slice(0, limit), ...scored.filter((c) => !c.good).slice(0, limit)];
      } else tryList = scored.slice(0, limit);
      let ok = false;
      for (const c of tryList) {
        const r: ItemRect = { id: f.id, f, x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h };
        for (let x = r.x0; x < r.x1; x++) for (let y = r.y0; y < r.y1; y++) st.occ[x * m.H + y] = idx + 1;
        st.rects.push(r);
        if (accessOk(m, st)) { ok = true; placed.push(toPlacement(m, f.id, c)); if (rulesOn || seat) markZones(st, m, c, seat && protect); if (nearWish.has(f.id) && nearWindowDetail(m, st.occ, r, idx).ok) reserveStrip(m, st, r); break; }
        st.rects.pop();
        for (let x = r.x0; x < r.x1; x++) for (let y = r.y0; y < r.y1; y++) st.occ[x * m.H + y] = 0;
      }
      if (!ok) { missing.push(f); if (f.required) { fail = true; } }
    }
    const chk = checkPlan(apt, walls, placed, { requireAll: false });
    const valid = chk.violations.length === 0;
    const wishesOk = chk.wishes.filter((w) => w.satisfied).length;
    const optionalPlaced = placed.filter((p) => !apt.furniture.find((f) => f.id === p.id)!.required).length;
    const reqMissing = missing.filter((f) => f.required);
    const rulesOk = chk.rules.ok;
    // порядок важности: корректность > обязательные > необязательные > пожелания > правила обустройства
    const hintLoss = assignmentLoss(m, placed, plan, explicit);
    const score = (valid ? 0 : -1e9) - reqMissing.length * 1e6 + optionalPlaced * 1000 + wishesOk * 100 + quality(chk.rules, hintLoss, freeSpace(m, placed)) + (valid ? comfort(m, st.rects, st.occ) : 0);
    if (!best || score > best.score) { best = { items: placed, missingRequired: reqMissing, optionalPlaced, wishesOk, rulesOk, score, rules: chk.rules }; lastImprove = it; }
    if (fallback) break;
    if (!fail && valid && wishesOk === apt.wishes.length && optionalPlaced === optTotal && rulesOk === chk.rules.total && !hintLoss) break;
  }
  return best!;
}

// ---------- Варианты ----------
function placementFailReason(apt: Apartment, r: PlacementResult & { staticFail?: string }): string {
  if (r.staticFail) return r.staticFail.slice(0, 500);
  const names = r.missingRequired.map((f) => "«" + f.name + "»").join(", ");
  return ("Не удалось разместить обязательн" + (r.missingRequired.length > 1 ? "ые предметы " : "ый предмет ") + names + ", сохранив проход 60 см от входа ко всем комнатам и предметам").slice(0, 500);
}

function summarize(apt: Apartment, items: Placement[], wishesOk: number) {
  return "Размещено предметов: " + items.length + " из " + apt.furniture.length + ". Выполнено пожеланий: " + wishesOk + " из " + apt.wishes.length + ".";
}

export function solveBase(apt: Apartment, opts: SolveOpts = {}): VariantResult {
  const walls = wallsOf(apt);
  const r = solvePlacement(apt, walls, opts);
  if (r.staticFail || r.missingRequired.length || r.score < -1e8) return { ok: false, kind: "base", reason: placementFailReason(apt, r) };
  const check = checkPlan(apt, walls, r.items);
  if (!check.ok) return { ok: false, kind: "base", reason: "Не найдена расстановка без нарушений: " + check.violations[0].message };
  return { ok: true, kind: "base", items: r.items, check, summary: summarize(apt, r.items, r.wishesOk) };
}

interface Config extends WallChange { walls: WallSpec[]; m: Model; shapePenalty: number }

function subsets<T>(arr: T[]): T[][] { const out: T[][] = [[]]; for (const x of arr) { const n = out.length; for (let i = 0; i < n; i++) out.push([...out[i], x]); } return out; }

function wallsValid(apt: Apartment, walls: WallSpec[]): Model | null {
  if (checkWallGeometry(apt, walls).length) return null;
  const m = buildModel(apt, walls);
  if (checkWallRooms(m).length) return null;
  return m;
}

/** Новая перегородка не должна нарезать «комнаты-щели»: каждая комната не меньше 1,2 м по узкой стороне и 3 м². */
function roomPenalty(m: Model): number {
  const bb = Array.from({ length: m.roomCount }, () => ({ x0: 1e9, y0: 1e9, x1: -1, y1: -1 }));
  for (let x = 0; x < m.W; x++) for (let y = 0; y < m.H; y++) { const r = m.roomId[x * m.H + y]; if (r < 0) continue; const b = bb[r]; if (x < b.x0) b.x0 = x; if (y < b.y0) b.y0 = y; if (x > b.x1) b.x1 = x; if (y > b.y1) b.y1 = y; }
  let penalty = 0;
  for (const [i, b] of bb.entries()) {
    const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1;
    const ratio = Math.max(w, h) / Math.min(w, h);
    if (m.roomCells[i] < 300 || Math.min(w, h) < 12 || ratio > 3) return Infinity;
    if (ratio > 2.5) penalty += 1 + 3 * (ratio - 2.5);
  }
  return penalty;
}

function doorOptions(len: number, start: number): [number, number][] {
  const opts: [number, number][] = []; const dw = len >= 11 ? 9 : 8;
  if (len < dw + 2) return opts;
  const mid = start + Math.floor((len - dw) / 2);
  for (const s of [start + 1, start + len - 1 - dw, mid]) if (!opts.some((o) => o[0] === s)) opts.push([s, s + dw]);
  return opts;
}

function candidateWalls(m: Model): AddedWall[] {
  const out: AddedWall[] = [];
  const { W, H, inside, v, h, roomId, minX, minY } = m;
  const isIn = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && inside[x * H + y] === 1;
  for (let X = 1; X < W; X++) {
    let y = 0;
    while (y < H) {
      const good = (yy: number) => yy < H && isIn(X - 1, yy) && isIn(X, yy) && v[X * H + yy] === 0 && roomId[(X - 1) * H + yy] === roomId[X * H + yy];
      if (!good(y)) { y++; continue; }
      const s = y; while (good(y) && roomId[X * H + y] === roomId[X * H + s]) y++;
      const collinear = (s > 0 && v[X * H + s - 1] !== 0) || (y < H && v[X * H + y] !== 0);
      if (!collinear && y - s >= 10) for (const [a, b] of doorOptions(y - s, s))
        out.push({ line: [minX + X * 10, minY + s * 10, minX + X * 10, minY + y * 10] as Seg, door: [minX + X * 10, minY + a * 10, minX + X * 10, minY + b * 10] as Seg });
    }
  }
  for (let Y = 1; Y < H; Y++) {
    let x = 0;
    while (x < W) {
      const good = (xx: number) => xx < W && isIn(xx, Y - 1) && isIn(xx, Y) && h[Y * W + xx] === 0 && roomId[xx * H + Y - 1] === roomId[xx * H + Y];
      if (!good(x)) { x++; continue; }
      const s = x; while (good(x) && roomId[x * H + Y] === roomId[s * H + Y]) x++;
      const collinear = (s > 0 && h[Y * W + s - 1] !== 0) || (x < W && h[Y * W + x] !== 0);
      if (!collinear && x - s >= 10) for (const [a, b] of doorOptions(x - s, s))
        out.push({ line: [minX + s * 10, minY + Y * 10, minX + x * 10, minY + Y * 10] as Seg, door: [minX + a * 10, minY + Y * 10, minX + b * 10, minY + Y * 10] as Seg });
    }
  }
  return out;
}

function solveFixed(apt: Apartment, change: WallChange, opts: SolveOpts): VariantResult {
  const fail = (reason: string): VariantResult => ({ ok: false, kind: "remodel", reason: reason.slice(0, 500) });
  // Проверяем и форму данных, и реальное изменение геометрии, и проход без мебели.
  // Ограничиваем координаты до обхода отрезков в геометрическом валидаторе.
  const { remove, add } = change ?? {};
  const xs = apt.outline.map(p => p[0]), ys = apt.outline.map(p => p[1]);
  const lo = [Math.min(...xs), Math.min(...ys)], hi = [Math.max(...xs), Math.max(...ys)];
  if (!Array.isArray(add) || add.some(w => [w?.line, w?.door].some(s =>
    !Array.isArray(s) || s.length !== 4 || s.some((v, i) => !Number.isInteger(v) || v < lo[i % 2] || v > hi[i % 2]))))
    return fail("Укажите для каждой перегородки линию и проём в пределах квартиры");
  const empty = verifyVariant({ ...apt, furniture: [], wishes: [] }, { remove, add, items: [] }, "remodel");
  if (!empty.ok) return fail(empty.errors[0]);
  const walls = wallsOf(apt, remove, add);
  const r = solvePlacement(apt, walls, opts);
  if (r.staticFail || r.missingRequired.length) return fail(placementFailReason(apt, r));
  const check = checkPlan(apt, walls, r.items);
  if (!check.ok) return fail(check.violations[0].message);
  return { ok: true, kind: "remodel", remove, add, items: r.items, check, summary: summarize(apt, r.items, r.wishesOk) + " Стены заданы вручную." };
}

// Чем меньше штраф, тем больше непрерывных стен остаётся под мебель.
function wallPenalty(apt: Apartment, cfg: Config) {
  let cost = (cfg.remove.length + cfg.add.length) * 0.35 + cfg.shapePenalty;
  for (const { line, door } of cfg.add) {
    const axis = line[0] === line[2] ? 0 : 1, along = 1 - axis;
    const offset = Math.min(door[along] - line[along], line[along + 2] - door[along + 2]);
    const length = line[along + 2] - line[along];
    const center = (door[along] + door[along + 2]) / 2;
    const aligned = [apt.entry, ...cfg.m.walls.filter(w => !w.added && w.door).map(w => w.door!)].some(s =>
      s[axis] === s[axis + 2] && Math.abs((s[along] + s[along + 2]) / 2 - center) <= 40);
    if (!aligned) cost += Math.min(length >= 300 ? 2 : 1, (offset - 10) / 60);
    const continues = apt.walls.some(w => w.line[axis] === line[axis] && w.line[axis + 2] === line[axis]);
    const pier = [line[along], line[along + 2]].some(end => {
      const windows = apt.windows.filter(s => s[along] === end && s[along + 2] === end);
      return windows.some(s => s[axis + 2] < line[axis]) && windows.some(s => s[axis] > line[axis]);
    });
    if (!continues && !pier) cost += 0.6;
    if (!aligned) {
      // Из двух одинаковых углов выбираем ближайший к существующему проходу.
      const entrances = [apt.entry, ...cfg.m.walls.filter(w => !w.added && w.door).map(w => w.door!)];
      const nearest = Math.min(...entrances.map(s => Math.abs(center - (s[along] + s[along + 2]) / 2)));
      cost += 0.2 + Math.min(1.2, nearest / 300);
    }
  }
  return cost;
}

function unchanged(apt: Apartment, remove: Id[], add: AddedWall[]) {
  return remove.length === add.length && add.every(a => apt.walls.some(w => remove.includes(w.id) &&
    String(w.line) === String(a.line) && String(w.door) === String(a.door)));
}

export function solveRemodel(apt: Apartment, base: VariantResult, opts: SolveOpts = {}): VariantResult {
  if (opts.fixedChange !== undefined) return solveFixed(apt, opts.fixedChange, opts);
  const start = Date.now(), budget = opts.budgetMs ?? 6400, deadline = start + budget;
  const generation = Math.min(2300, budget * 0.38);
  const pol = opts.renovation ?? { keep_walls: false, allow_remove: true, allow_add: true };
  if (pol.keep_walls) return { ok: false, kind: "remodel", reason: "Перепланировка запрещена вашими настройками («не трогать стены»)" };
  if (!base.ok) {
    const xs = apt.outline.map(p => p[0]), ys = apt.outline.map(p => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    const tooBig = apt.furniture.find(f => f.required && (f.size[0] > w || f.size[1] > h) && (f.size[1] > w || f.size[0] > h));
    if (tooBig) return { ok: false, kind: "remodel", reason: ("«" + tooBig.name + "» (" + tooBig.size.join("×") +
      " см) не помещается даже в габариты квартиры " + w + "×" + h + " см при любом повороте").slice(0, 500) };
  }
  const nonLB = pol.allow_remove ? apt.walls.filter((w) => !w.load_bearing) : [];
  const baseItems = base.ok ? base.items : null;
  const removals = subsets(nonLB.map(w => w.id));
  type Ranked = { c: Config; cost: number; priority: number };
  const ranked: Ranked[] = [];
  function rank(c: Config) {
    const plan = planRooms(c.m, 6);
    const used = new Set(Object.values(plan.roomOfItem));
    const empty = plan.rooms.filter(r => !used.has(r.room) && r.role !== "прихожая/коридор").length;
    const cost = wallPenalty(apt, c) + plan.penalty * 0.6 + empty * 2;
    // Прогноз пожеланий нужен только для отбора стен. После расстановки
    // учитывается фактическое выполнение, проверенное checkPlan.
    ranked.push({ c, cost, priority: cost + plan.unfit * 1000 + plan.missed * 100 });
  }
  function expand(parent: Config, until: number) {
    // Сначала пробуем линии через каждые 40 см в обоих направлениях,
    // затем уточняем положение по сетке. Не тратим бюджет на соседние линии.
    const phase = ({ line: l }: AddedWall) => ((l[0] === l[2] ? l[0] : l[1]) / 10) % 4;
    const options = candidateWalls(parent.m).sort((a, b) => phase(a) - phase(b));
    let rejectedLine = "";
    for (const a of options) {
      if (Date.now() >= until && ranked.length) break;
      if (String(a.line) === rejectedLine) continue;
      const add = [...parent.add, a], remove = parent.remove;
      if (unchanged(apt, remove, add)) continue;
      const walls = wallsOf(apt, remove, add), m = wallsValid(apt, walls);
      if (!m) continue;
      const shapePenalty = roomPenalty(m);
      if (!Number.isFinite(shapePenalty)) { rejectedLine = String(a.line); continue; }
      rank({ remove, add, walls, m, shapePenalty });
    }
  }
  for (const [index, remove] of removals.entries()) {
    const walls = wallsOf(apt, remove, []);
    const m = remove.length ? wallsValid(apt, walls) : buildModel(apt, walls);
    if (!m) continue;
    const parent = { remove, add: [], walls, m, shapePenalty: 0 };
    if (remove.length) rank(parent);
    if (pol.allow_add) expand(parent, start + generation * 0.46 * (index + 1) / removals.length);
  }
  // перенос проёма в ненесущей стене (запасной вариант, всегда меняет геометрию)
  if (pol.allow_add) for (const w of nonLB) if (w.door) {
    const vert = w.line[0] === w.line[2];
    const len = vert ? w.door[3] - w.door[1] : w.door[2] - w.door[0];
    if (len < 80 || len > 120) continue;
    for (const d of [-30, -20, -10, 10, 20, 30]) {
      const door = (vert ? [w.door[0], w.door[1] + d, w.door[2], w.door[3] + d] : [w.door[0] + d, w.door[1], w.door[2] + d, w.door[3]]) as Seg;
      const add = [{ line: [...w.line] as Seg, door }];
      const walls = wallsOf(apt, [w.id], add);
      const m = wallsValid(apt, walls);
      if (m) rank({ remove: [w.id], add, walls, m, shapePenalty: 0 });
    }
  }
  if (!ranked.length) return { ok: false, kind: "remodel", reason: "Не найдено допустимой перепланировки: каждая новая перегородка касается окна, входа или проёма либо не разделяет комнаты, а ненесущих стен для демонтажа нет" };

  type Eval = { cfg: Config; items: Placement[]; score: number; wishesOk: number };
  const evals: Eval[] = [];
  const byPriority = (a: Ranked, b: Ranked) => a.priority - b.priority;
  // Соседние линии и разные положения двери часто дают одну и ту же
  // планировку. Сохраняем разные оси, участки и наборы исходных стен.
  function diverse(list: Ranked[], limit: number) {
    const seen = new Set<string>(), best: Ranked[] = [];
    for (const r of list) {
      const key = r.c.remove.join(",") + "|" + r.c.add.map(a => a.line.map(n => Math.round(n / 80)).join(",")).join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      best.push(r);
      if (best.length === limit) break;
    }
    return best;
  }
  // Продолжаем разрезы внутри получившихся комнат, в том числе от новой
  // стены до контура. Кабинет или спальню можно отделить и при одном окне.
  for (const depth of [2, 3]) {
    const until = start + generation * (depth === 2 ? 0.76 : 1);
    const parents = diverse(ranked.filter(r => r.c.add.length === depth - 1).sort(byPriority), 5);
    for (const [i, { c }] of parents.entries()) {
      const now = Date.now();
      if (now >= until) break;
      expand(c, now + (until - now) / (parents.length - i));
    }
  }
  ranked.sort(byPriority);
  function record(cfg: Config, items: Placement[], wishesOk: number, optional: number, rules: RuleReport, cost: number) {
    const hintLoss = assignmentLoss(cfg.m, items, planRooms(cfg.m), opts.hints);
    const blocked = rules.results.some(r => !r.ok && r.code === "front_space" &&
      isSeat(kindOf(apt.furniture.find(f => f.id === r.item)!.name)));
    const score = (blocked ? -20000 : 0) + optional * 1000 + wishesOk * 100 + quality(rules, cost + hintLoss, freeSpace(cfg.m, items));
    evals.push({ cfg, items, wishesOk, score });
  }
  // Сначала отсекаем новые стены, пересекающие прежнюю мебель, без повторной сборки модели.
  if (baseItems) for (const { c, cost } of ranked) {
    if (Date.now() >= start + budget * 0.47) break;
    if (baseItems.some(p => {
      const f = apt.furniture.find(f => f.id === p.id)!;
      const [x0, y0, x1, y1] = rectOf(f, p);
      return rectStatic(c.m, { x0: (x0 - c.m.minX) / 10, y0: (y0 - c.m.minY) / 10,
        x1: (x1 - c.m.minX) / 10, y1: (y1 - c.m.minY) / 10 });
    })) continue;
    const chk = checkPlan(apt, c.walls, baseItems);
    if (chk.ok) record(c, baseItems, chk.wishes.filter(w => w.satisfied).length,
      baseItems.length - apt.furniture.filter(f => f.required).length, chk.rules, cost);
  }
  // В точный поиск попадают лучшие варианты каждой глубины, а также
  // варианты без новых перегородок для крупногабаритных предметов.
  const shortlist = [...new Set([
    ...diverse(ranked, 3),
    ...[0, 1, 2, 3].flatMap(n => ranked.filter(r => r.c.add.length === n).slice(0, 1)),
    ...diverse(ranked, 12), ...ranked,
  ])].slice(0, 12);
  for (const { c, cost } of shortlist) {
    const left = deadline - Date.now();
    // Даже один старт на большой квартире требует перебора всей сетки.
    if (left < Math.min(900, c.m.inside.length / 10) && (evals.length || c !== shortlist[0].c)) break;
    const r = solvePlacement(apt, c.walls, { hints: opts.hints, restarts: 5, budgetMs: Math.min(left, 400), seed: (opts.seed ?? hashStr(apt.id)) + 7 });
    if (r.staticFail || r.missingRequired.length || r.score < -1e8 || !r.rules) continue;
    record(c, r.items, r.wishesOk, r.optionalPlaced, r.rules, cost);
    if (r.optionalPlaced === apt.furniture.filter(f => !f.required).length && r.wishesOk === apt.wishes.length &&
        r.rules.ok === r.rules.total && cost <= 0.55) break;
  }
  evals.sort((a, b) => b.score - a.score);
  for (const e of evals) {
    const check = checkPlan(apt, e.cfg.walls, e.items);
    if (check.ok) return { ok: true, kind: "remodel", items: e.items, remove: e.cfg.remove, add: e.cfg.add, check, summary: summarize(apt, e.items, e.wishesOk) + changeText(e.cfg) };
  }
  return { ok: false, kind: "remodel", reason: "Перепланировки найдены, но ни в одной не удалось разместить всю обязательную мебель с проходом 60 см" };
}

function changeText(c: Config) {
  const parts: string[] = [];
  const moved = c.add.length === 1 && c.remove.length === 1 &&
    c.m.apt.walls.some(w => w.id === c.remove[0] && String(w.line) === String(c.add[0].line));
  if (c.remove.length && !moved) parts.push("убрать: " + c.remove.join(", "));
  if (moved) parts.push("перенести проём в стене " + c.remove[0]);
  else if (c.add.length) parts.push("новых перегородок: " + c.add.length);
  return parts.length ? " Изменения: " + parts.join("; ") + "." : "";
}

export function solveApartment(apt: Apartment, opts: SolveOpts = {}): SolveResult {
  const t0 = Date.now();
  let base: VariantResult, remodel: VariantResult;
  try { base = solveBase(apt, opts); } catch (e) { base = { ok: false, kind: "base", reason: "Внутренняя ошибка расчёта: " + String((e as Error).message).slice(0, 200) }; }
  try { remodel = solveRemodel(apt, base, opts); } catch (e) { remodel = { ok: false, kind: "remodel", reason: "Внутренняя ошибка расчёта: " + String((e as Error).message).slice(0, 200) }; }
  return { id: apt.id, base, remodel, ms: Date.now() - t0 };
}
