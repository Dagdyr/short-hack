// Правила обустройства (эргономика жилья). Это НЕ правила FORMAT.md: они не влияют на корректность results.json,
// а задают качество расстановки. Солвер старается их выполнить, но никогда не жертвует ради них
// обязательной мебелью, необязательными предметами или пожеланиями. Источники — docs/FURNITURE_RULES.md.
import type { Apartment, Furniture, Placement, Id, Angle, Seg } from "./types";
import type { Model } from "./model";
import { rectOf, SQ } from "./model";

import { kindOf, planRooms, compatible, ROOM_MATRIX, type FurnitureKind, type RoomAssignment, type Role } from "./planner";
export { kindOf, type FurnitureKind } from "./planner";

export type Dir = "N" | "S" | "E" | "W";
/** Куда смотрит «лицо» предмета при данном угле. В собственных координатах предмета спинка/изголовье — сторона v = глубина. */
export const FRONT: Record<Angle, Dir> = { 0: "S", 90: "E", 180: "N", 270: "W" };
const OPP: Record<Dir, Dir> = { N: "S", S: "N", E: "W", W: "E" };
const SIDES: Record<Dir, [Dir, Dir]> = { N: ["W", "E"], S: ["W", "E"], E: ["S", "N"], W: ["S", "N"] };

export interface CR { x0: number; y0: number; x1: number; y1: number }

interface Spec { back?: boolean; front?: number; sides?: number; sidesNeed?: "all" | "any"; longSides?: number; tall?: boolean; bed?: boolean }
/** Глубины свободных зон в клетках по 10 см. */
export const SPEC: Record<FurnitureKind, Spec> = {
  double_bed: { back: true, sides: 6, sidesNeed: "all", bed: true },   // изголовье к стене, подход 60 см с двух сторон
  bed: { back: true, sides: 6, sidesNeed: "any", bed: true },          // изголовье к стене, подход 60 см хотя бы с одной стороны
  sofa: { back: true, front: 9 },                                      // перед диваном 90 см
  armchair: { front: 6 },                                              // перед креслом 60 см для ног
  chair: {},                                                           // стул — у стола
  wardrobe: { back: true, front: 7, tall: true },                      // спинкой к стене, перед ним 70 см (дверцы + человек), не закрывает окно
  shelf: { back: true, front: 5, tall: true },
  piano: { back: true, front: 6, tall: true },                         // перед пианино 60 см для банкетки
  dresser: { back: true, front: 6 },                                   // ящики выдвигаются: 60 см
  dining_table: { longSides: 7 },                                      // 70 см для стульев вдоль обеих длинных сторон
  desk: { back: true, front: 7 },                                      // 70 см перед столом для стула
  other: {},
};
/** Глубина зоны (клетки) с учётом отодвинутых стульев и прохода за ними. */
export const TABLE_PASS = { dining: 11, desk: 9 };
export const usesFourAngles = (k: FurnitureKind) => k !== "dining_table" && k !== "other";

export function strip(r: CR, d: Dir, depth: number): CR {
  switch (d) {
    case "S": return { x0: r.x0, x1: r.x1, y0: r.y0 - depth, y1: r.y0 };
    case "N": return { x0: r.x0, x1: r.x1, y0: r.y1, y1: r.y1 + depth };
    case "W": return { x0: r.x0 - depth, x1: r.x0, y0: r.y0, y1: r.y1 };
    case "E": return { x0: r.x1, x1: r.x1 + depth, y0: r.y0, y1: r.y1 };
  }
}

/** Зона перед стороной предмета свободна: внутри квартиры, без стен и проёмов между предметом и зоной, без чужой мебели. */
export function zoneOk(m: Model, r: CR, d: Dir, depth: number, occ?: Uint8Array | null, allow?: (idx: number) => boolean): boolean {
  const z = strip(r, d, depth); const { W, H, inside, v, h } = m;
  if (z.x0 < 0 || z.y0 < 0 || z.x1 > W || z.y1 > H) return false;
  for (let x = z.x0; x < z.x1; x++) for (let y = z.y0; y < z.y1; y++) {
    const c = x * H + y; if (!inside[c]) return false;
    if (occ && occ[c] && !(allow && allow(occ[c] - 1))) return false;
  }
  if (d === "S") { for (let x = r.x0; x < r.x1; x++) for (let y = r.y0; y > r.y0 - depth; y--) if (h[y * W + x] !== 0) return false; }
  else if (d === "N") { for (let x = r.x0; x < r.x1; x++) for (let y = r.y1; y < r.y1 + depth; y++) if (h[y * W + x] !== 0) return false; }
  else if (d === "W") { for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x > r.x0 - depth; x--) if (v[x * H + y] !== 0) return false; }
  else { for (let y = r.y0; y < r.y1; y++) for (let x = r.x1; x < r.x1 + depth; x++) if (v[x * H + y] !== 0) return false; }
  return true;
}

/** Доля стороны предмета, прилегающей к сплошной стене или контуру. */
export function sideOnWall(m: Model, r: CR, d: Dir): number {
  const { W, H, inside, v, h } = m;
  const out = (x: number, y: number) => x < 0 || y < 0 || x >= W || y >= H || !inside[x * H + y];
  let n = 0, t = 0;
  if (d === "N" || d === "S") for (let x = r.x0; x < r.x1; x++) { t++; const y = d === "N" ? r.y1 : r.y0; if (out(x, d === "N" ? y : y - 1) || h[y * W + x] === 1) n++; }
  else for (let y = r.y0; y < r.y1; y++) { t++; const x = d === "E" ? r.x1 : r.x0; if (out(d === "E" ? x : x - 1, y) || v[x * H + y] === 1) n++; }
  return t ? n / t : 0;
}

/** Сколько клеток стороны предмета лежит вплотную к окну. */
export function sideOnWindow(m: Model, r: CR, d: Dir): number {
  let best = 0;
  for (const w of m.apt.windows) {
    const horiz = w[1] === w[3];
    if (horiz !== (d === "N" || d === "S")) continue;
    const L = horiz ? (w[1] - m.minY) / 10 : (w[0] - m.minX) / 10;
    const a = horiz ? (w[0] - m.minX) / 10 : (w[1] - m.minY) / 10, b = horiz ? (w[2] - m.minX) / 10 : (w[3] - m.minY) / 10;
    const line = d === "N" ? r.y1 : d === "S" ? r.y0 : d === "E" ? r.x1 : r.x0;
    if (line !== L) continue;
    const o = Math.min(b, horiz ? r.x1 : r.y1) - Math.max(a, horiz ? r.x0 : r.y0);
    if (o > best) best = o;
  }
  return best;
}

export type ZoneCode = "front_space" | "chair_space" | "bed_sides" | "chairs_space";
export interface ZoneGroup { code: ZoneCode; sides: Dir[]; depth: number; need: "all" | "any" }
export interface StaticInfo { kind: FurnitureKind; groups: ZoneGroup[]; groupsStatic: boolean[]; back: boolean; headWindow: boolean; windowBlock: boolean; entryRoom: boolean; entryStorage: boolean; hard: boolean; score: number }

export function zoneGroups(kind: FurnitureKind, r: CR, angle: Angle): ZoneGroup[] {
  const sp = SPEC[kind]; const fd = FRONT[angle]; const g: ZoneGroup[] = [];
  if (sp.front) g.push({ code: kind === "desk" ? "chair_space" : "front_space", sides: [fd], depth: sp.front, need: "all" });
  if (sp.sides) g.push({ code: "bed_sides", sides: [...SIDES[fd]], depth: sp.sides, need: sp.sidesNeed ?? "all" });
  if (sp.longSides) g.push({ code: "chairs_space", sides: r.x1 - r.x0 >= r.y1 - r.y0 ? ["S", "N"] : ["W", "E"], depth: sp.longSides, need: "all" });
  return g;
}
// Для подхода к односпальной кровати достаточно площадки 60×60 на любом участке бока.
function sideFree(m: Model, r: CR, g: ZoneGroup, d: Dir, occ?: Uint8Array | null, allow?: (i: number) => boolean) {
  if (g.code !== "bed_sides" || g.need !== "any") return zoneOk(m, r, d, g.depth, occ, allow);
  const alongX = d === "N" || d === "S";
  const end = alongX ? r.x1 : r.y1;
  for (let a = alongX ? r.x0 : r.y0; a + SQ <= end; a++) {
    const edge = alongX ? { ...r, x0: a, x1: a + SQ } : { ...r, y0: a, y1: a + SQ };
    if (zoneOk(m, edge, d, g.depth, occ)) return true;
  }
  return false;
}
export const groupOk = (m: Model, r: CR, g: ZoneGroup, occ?: Uint8Array | null, allow?: (i: number) => boolean) => {
  const res = g.sides.map((d) => sideFree(m, r, g, d, occ, allow));
  return g.need === "all" ? res.every(Boolean) : res.some(Boolean);
};
/** В зонах для стульев (у стола) стулья стоять могут. */
export const allowsChairs = (c: ZoneCode) => c === "chair_space" || c === "chairs_space";

// Окна и проёмы в координатах сетки. side — направление из комнаты наружу.
interface Opening extends CR { x: number; y: number; side: Dir }
interface RoomLayout { entry?: Opening; doors: Opening[]; windows: Opening[]; maxima: Map<string, number> }
interface Layout { rooms: RoomLayout[]; routes?: Int32Array }
const layouts = new WeakMap<Model, Layout>();

export function roomLayout(m: Model): RoomLayout[] {
  const cached = layouts.get(m);
  if (cached) return cached.rooms;
  const rooms: RoomLayout[] = m.roomCells.map(() => ({ doors: [], windows: [], maxima: new Map() }));
  function register(s: Seg, key: "doors" | "windows") {
    const x0 = (s[0] - m.minX) / 10, y0 = (s[1] - m.minY) / 10;
    const x1 = (s[2] - m.minX) / 10, y1 = (s[3] - m.minY) / 10;
    const x = (x0 + x1) / 2, y = (y0 + y1) / 2;
    function attach(cx: number, cy: number, side: Dir) {
      if (cx < 0 || cy < 0 || cx >= m.W || cy >= m.H) return;
      rooms[m.roomId[cx * m.H + cy]]?.[key].push({ x0, y0, x1, y1, x, y, side });
    }
    if (x0 === x1) { attach(x - 1, Math.floor(y), "E"); attach(x, Math.floor(y), "W"); }
    else { attach(Math.floor(x), y - 1, "N"); attach(Math.floor(x), y, "S"); }
  }
  register(m.apt.entry, "doors");
  for (const room of rooms) room.entry = room.doors[0];
  for (const w of m.walls) if (w.door) register(w.door, "doors");
  for (const w of m.apt.windows) register(w, "windows");
  layouts.set(m, { rooms });
  return rooms;
}

export function gap(a: CR, b: CR): number {
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1), dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
  return Math.sqrt(dx * dx + dy * dy);
}
export function inEntryZone(room: RoomLayout, r: CR): boolean {
  return !!room.entry && gap(r, room.entry) < 15;
}
function toDoor(x: number, y: number, doors: Opening[]) {
  let best = Infinity;
  for (const d of doors) {
    const dx = Math.max(0, d.x0 - x, x - d.x1), dy = Math.max(0, d.y0 - y, y - d.y1);
    best = Math.min(best, dx * dx + dy * dy);
  }
  return Math.sqrt(best);
}

// Максимум по допустимым центрам именно этой кровати в обоих поворотах.
// Скользящее окно по строкам считает свободные прямоугольники за O(W·H).
function farthest(m: Model, id: number, room: RoomLayout, w: number, h: number) {
  const key = Math.min(w, h) + "x" + Math.max(w, h);
  const cached = room.maxima.get(key);
  if (cached !== undefined) return cached;
  let best = 0;
  function scan(width: number, height: number) {
    const free = new Int16Array(m.H);
    for (let x = 0; x < m.W; x++) {
      let run = 0;
      for (let y = 0; y < m.H; y++) {
        const k = x * m.H + y;
        free[y] = m.roomId[k] === id && !m.forbidden[k] ? free[y] + 1 : 0;
        run = free[y] >= width ? run + 1 : 0;
        if (run >= height) best = Math.max(best, toDoor(x + 1 - width / 2, y + 1 - height / 2, room.doors));
      }
    }
  }
  scan(w, h);
  if (w !== h) scan(h, w);
  room.maxima.set(key, best);
  return best;
}

// Растр полос шириной 80 см между серединами проёмов и окон своей комнаты.
// Префиксная сумма позволяет проверять каждый новый прямоугольник за O(1).
function routeMap(m: Model, rooms: RoomLayout[]) {
  const { W, H } = m, stride = H + 1;
  const ps = new Int32Array((W + 1) * stride);
  rooms.forEach(({ doors, windows }, id) => {
    function connect(a: Opening, b: Opening) {
      const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy || 1;
      const left = Math.max(0, Math.floor(Math.min(a.x, b.x) - 4)), right = Math.min(W, Math.max(a.x, b.x) + 4);
      const bottom = Math.max(0, Math.floor(Math.min(a.y, b.y) - 4)), top = Math.min(H, Math.max(a.y, b.y) + 4);
      for (let x = left; x < right; x++) for (let y = bottom; y < top; y++) {
        if (m.roomId[x * H + y] !== id) continue;
        const u = x + 0.5 - a.x, v = y + 0.5 - a.y;
        const t = Math.min(1, Math.max(0, (u * dx + v * dy) / len2));
        if ((u - t * dx) ** 2 + (v - t * dy) ** 2 < 16) ps[(x + 1) * stride + y + 1] = 1;
      }
    }
    doors.forEach((d, i) => {
      for (let j = 0; j < i; j++) connect(d, doors[j]);
      for (const w of windows) connect(d, w);
    });
  });
  for (let x = 1; x <= W; x++) for (let y = 1; y <= H; y++) {
    const k = x * stride + y;
    ps[k] += ps[k - 1] + ps[k - stride] - ps[k - stride - 1];
  }
  return ps;
}
export function routeCells(m: Model, r: CR) {
  const rooms = roomLayout(m), layout = layouts.get(m)!;
  const ps = layout.routes ??= routeMap(m, rooms);
  const a = r.x0 * (m.H + 1), b = r.x1 * (m.H + 1);
  return ps[b + r.y1] - ps[a + r.y1] - ps[b + r.y0] + ps[a + r.y0];
}

const designText = {
  entry_zone: ["вне входной зоны", "стоит у входной двери — так не делают"],
  door_zone: ["вдали от межкомнатного проёма", "стоит у межкомнатного проёма — так не делают"],
  entry_storage: ["шкаф у входа", "шкаф вне входной зоны"],
  bed_wall: ["изголовье у стены напротив двери или сбоку от неё", "изголовье стоит у стены с дверью или без опоры"],
  bed_distance: ["кровать в глубине комнаты", "кровать слишком близко к проёму"],
  bedroom_light: ["в комнате есть окно", "в комнате для сна нет окна"],
  bedroom_private: ["спальня непроходная", "через спальную зону проходят в другие комнаты"],
  desk_window: ["стол стоит длинной стороной вплотную к окну", "поставьте стол длинной стороной вплотную к окну"],
  desk_light: ["дневной свет падает сбоку или спереди", "нет бокового или фронтального света от окна"],
  desk_door: ["дверь сбоку или впереди сидящего", "дверь за спиной сидящего"],
  living_room: ["общая зона у входа", "общая зона удалена от входа"],
  storage_door: ["хранение рядом с дверью", "до двери больше 120 см"],
  solid_wall: ["у глухого участка стены", "нужен глухой участок стены"],
  main_path: ["главный проход шириной 80 см свободен у предмета", "предмет заходит в полосу прохода шириной 80 см"],
  anchored: ["у края комнаты", "занимает центр комнаты вдали от стен"],
} as const;
type DesignCode = keyof typeof designText;
type ReportDesign = (code: DesignCode, ok: boolean, detail?: string) => void;
const directions: Dir[] = ["N", "S", "W", "E"];

/** Общая реализация для поиска и отчёта. При поиске не создаём тексты правил. */
function designScore(m: Model, r: CR, kind: FurnitureKind, fd: Dir, back: boolean, report?: ReportDesign, nearWished = true) {
  const id = m.roomId[r.x0 * m.H + r.y0], room = roomLayout(m)[id];
  if (!room) return { score: 0, clearOfDoors: false, entryStorage: false };
  const { doors, windows } = room, head = OPP[fd], sp = SPEC[kind];
  const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
  let score = 0;
  function test(code: DesignCode, ok: boolean, weight = 1) {
    if (ok) score += weight;
    report?.(code, ok);
  }
  // Расстояние от ближайшего края предмета до отрезка проёма в той же комнате.
  const nearEntry = inEntryZone(room, r);
  const entryStorage = kind === "wardrobe" && nearEntry;
  let clearOfDoors = true;
  if (entryStorage) test("entry_storage", true, 6);
  if (room.entry && kind !== "wardrobe" && kind !== "dresser" && kind !== "shelf") {
    clearOfDoors = !nearEntry;
    if (nearEntry) score -= 26;
    report?.("entry_zone", !nearEntry);
  }
  if ((sp.bed || kind === "piano") && doors.length > (room.entry ? 1 : 0)) {
    const nearDoor = doors.some(d => d !== room.entry && gap(r, d) < 10);
    if (nearDoor) clearOfDoors = false;
    if (nearDoor) score -= 20;
    report?.("door_zone", !nearDoor);
  }
  const crossings = routeCells(m, r);
  if (doors.length && (windows.length || doors.length > 1)) {
    test("main_path", !crossings, sp.bed ? 2 : 1);
    score -= Math.min(1, crossings / 60);
    if (kind === "piano" && crossings) { clearOfDoors = false; score -= 24; }
  }
  if (sp.bed) {
    test("bedroom_light", !!windows.length, 3);
    test("bedroom_private", doors.length <= 1, 2);
    if (doors.length) {
      test("bed_wall", back && doors.every(d => d.side !== head), 2);
      const dist = toDoor(cx, cy, doors);
      const max = farthest(m, id, room, r.x1 - r.x0, r.y1 - r.y0);
      const far = dist >= max * 0.6;
      if (far) score += 4;
      score += 2.5 * dist / (max || 1);
      report?.("bed_distance", far, Math.round(dist * 10) + " см до проёма при цели от " + Math.ceil(max * 6) + " см");
    }
    let light = Infinity;
    for (const w of windows) light = Math.min(light, gap(r, w));
    score += 0.8 / (1 + light / 10);
  }
  if (kind === "desk" && windows.length) {
    let side = false, facing = false;
    for (const w of windows) if (gap(r, w) <= 5) {
      if (w.side === head) facing = true;
      else if (w.side !== fd) side = true;
    }
    const aligned = deskAtWindow(m, r, fd);
    // Без пожелания near_window стол у окна — слабое правило: свободное место важнее.
    if (nearWished) test("desk_window", aligned, 10);
    test("desk_light", side || facing);

    // Сидящий находится со стороны FRONT и смотрит в противоположную сторону.
    if (doors.length) test("desk_door", doors.every(d => {
      const dx = d.x - cx, dy = d.y - cy;
      const behind = fd === "N" ? dy : fd === "S" ? -dy : fd === "E" ? dx : -dx;
      const vertical = fd === "N" || fd === "S";
      const seat = (vertical ? r.y1 - r.y0 : r.x1 - r.x0) / 2 + 3;
      return behind - seat <= Math.abs(vertical ? dx : dy);
    }));
  }
  if ((kind === "sofa" || kind === "dining_table") && m.roomCount > 1) {
    const near = m.entryRooms.has(id) || room.doors.some(d => {
      const x = Math.floor(d.x) - Number(d.side === "W"), y = Math.floor(d.y) - Number(d.side === "S");
      return m.entryRooms.has(m.roomId[x * m.H + y]);
    });
    test("living_room", near, 2);
  }
  if (kind === "wardrobe" && doors.length) {
    let dist = Infinity;
    for (const d of doors) dist = Math.min(dist, gap(r, d));
    test("storage_door", dist <= 12, 1.5);
    score += 0.5 / (1 + dist / 6);
  }
  if (kind === "piano" || kind === "shelf" || kind === "dresser")
    test("solid_wall", back && sideOnWall(m, r, head) === 1 && !sideOnWindow(m, r, head));
  if (sp.back || kind === "armchair") {
    // У окна или у стены есть функциональная причина занять край комнаты.
    const edge = back && !!sp.back || directions.some(d => sideOnWall(m, r, d) > 0);
    test("anchored", edge || windows.some(w => gap(r, w) <= 5), 0.6);
  }
  return { score, clearOfDoors, entryStorage };
}

// Проверяем реальную длину ребра после поворота, включая столы с глубиной больше ширины.
export function deskAtWindow(m: Model, r: CR, fd: Dir) {
  const w = r.x1 - r.x0, h = r.y1 - r.y0;
  return directions.some(d => d !== fd && (d === "N" || d === "S" ? w >= h : h >= w)
    && sideOnWindow(m, r, d) >= SQ && sideOnWall(m, r, d) === 1);
}

/** Неизменная часть правил для положения предмета (стены, окна, комнаты) — считается один раз на кандидата. */
export function staticInfo(m: Model, f: Furniture, r: CR, angle: Angle, kind = kindOf(f.name)): StaticInfo {
  const sp = SPEC[kind]; const fd = FRONT[angle];
  const groups = zoneGroups(kind, r, angle);
  const groupsStatic = groups.map((g) => groupOk(m, r, g));
  const back = sp.back ? sideOnWall(m, r, OPP[fd]) >= 0.8 : true;
  const headWindow = !!sp.bed && sideOnWindow(m, r, OPP[fd]) > 0;
  const windowBlock = !!sp.tall && (["N", "S", "E", "W"] as Dir[]).some((d) => sideOnWindow(m, r, d) > 0);
  const room = m.roomId[r.x0 * m.H + r.y0];
  const entryRoom = !!sp.bed && bedRoomRuleApplies(m) && m.entryRooms.has(room);
  const aligned = kind === "desk" && deskAtWindow(m, r, fd);
  const design = designScore(m, r, kind, fd, back, undefined, m.apt.wishes.some(w => w.type === "near_window" && w.items[0] === f.id));
  const hard = design.clearOfDoors && (back || aligned) && !headWindow && !windowBlock && !entryRoom && groupsStatic.every(Boolean);
  const score = design.score + (back ? 2 : 0) - (headWindow ? 3 : 0)
    - (windowBlock ? 2 : 0) - (entryRoom ? 3 : 0) + groupsStatic.filter(Boolean).length;
  return { kind, groups, groupsStatic, back, headWindow, windowBlock, entryRoom, entryStorage: design.entryStorage, hard, score };
}
/** «Кровать не в комнате со входом» имеет смысл, только если есть комната без входа. */
export const bedRoomRuleApplies = (m: Model) => m.roomCount > 1 && m.roomCount > m.entryRooms.size;

export function groupsOkNow(m: Model, r: CR, groups: ZoneGroup[], occ: Uint8Array, kindOfIdx: (i: number) => FurnitureKind): boolean {
  return groups.every((g) => groupOk(m, r, g, occ, allowsChairs(g.code) ? (i) => kindOfIdx(i) === "chair" : undefined));
}

export function sofaCenter(r: CR, fd: Dir): CR {
  if (fd === "N" || fd === "S") {
    const x0 = Math.floor((r.x0 + r.x1 - 6) / 2);
    return { ...r, x0, x1: x0 + 6 };
  }
  const y0 = Math.floor((r.y0 + r.y1 - 6) / 2);
  return { ...r, y0, y1: y0 + 6 };
}

// ---------- Отчёт по готовому плану ----------
export type RuleCode = DesignCode | "room_role" | "sofa_view" | "sofa_dining" | "back_wall" | ZoneCode | "not_entry_room" | "head_window" | "window_block" | "chair_at_table" | "dining_not_bedroom" | "table_pass";
export interface RuleResult { item: Id; code: RuleCode; ok: boolean; text: string; zones: [number, number, number, number][] }
export interface RuleReport { rooms?: RoomAssignment[]; results: RuleResult[]; ok: number; total: number }

const inRoom: Record<Role, string> = {
  "кухня-столовая": "в кухне-столовой", гостиная: "в гостиной", спальня: "в спальне",
  детская: "в детской", кабинет: "в кабинете", "прихожая/коридор": "в прихожей или коридоре",
  гардеробная: "в гардеробной",
};

export const furnitureOnly = (items: Placement[]) => items.filter(p => !p.id.startsWith("decor"));

export function evaluateRules(m: Model, apt: Apartment, items: Placement[]): RuleReport {
  // Назначения зависят от исходного состава, а не от того, куда передвинули предмет.
  const { rooms } = planRooms(m);
  const placed = furnitureOnly(items).map((p) => { const f = apt.furniture.find((x) => x.id === p.id); if (!f) return null;
    const [x0, y0, x1, y1] = rectOf(f, p); const r = { x0: (x0 - m.minX) / 10, y0: (y0 - m.minY) / 10, x1: (x1 - m.minX) / 10, y1: (y1 - m.minY) / 10 };
    if (![r.x0, r.y0, r.x1, r.y1].every(Number.isInteger) || r.x0 < 0 || r.y0 < 0 || r.x1 > m.W || r.y1 > m.H || ![0, 90, 180, 270].includes(p.angle)) return null;
    return { p, f, r, kind: kindOf(f.name) }; }).filter((x): x is NonNullable<typeof x> => !!x);
  const occ = new Uint8Array(m.W * m.H);
  placed.forEach((it, i) => { for (let x = it.r.x0; x < it.r.x1; x++) for (let y = it.r.y0; y < it.r.y1; y++) if (!occ[x * m.H + y]) occ[x * m.H + y] = i + 1; });
  const cm = (z: CR): [number, number, number, number] => [m.minX + z.x0 * 10, m.minY + z.y0 * 10, m.minX + z.x1 * 10, m.minY + z.y1 * 10];
  const roomOf = (r: CR) => m.roomId[r.x0 * m.H + r.y0];
  const out: RuleResult[] = [];
  const add = (item: Id, code: RuleCode, ok: boolean, text: string, zones: CR[] = []) => out.push({ item, code, ok, text, zones: zones.map(cm) });
  const tableZones: CR[] = []; const tables: CR[] = [];
  for (const it of placed) if (it.kind === "desk" || it.kind === "dining_table") { tables.push(it.r); for (const g of zoneGroups(it.kind, it.r, it.p.angle)) for (const d of g.sides) tableZones.push(strip(it.r, d, g.depth)); }
  const bedRooms = new Set(placed.filter((x) => SPEC[x.kind].bed).map((x) => roomOf(x.r)));

  for (const it of placed) {
    const { f, r, kind, p } = it; const sp = SPEC[kind]; const fd = FRONT[p.angle]; const N = "«" + f.name + "»";
    const role = rooms[roomOf(r)]?.role;
    if (role && ROOM_MATRIX[kind]) {
      const entryStorage = kind === "wardrobe" && inEntryZone(roomLayout(m)[roomOf(r)], r);
      const ok = entryStorage || compatible(kind, role, rooms);
      const where = entryStorage ? "во входной зоне" : sp.bed && rooms.length === 1 && role === "гостиная" ? "в общей комнате студии" : inRoom[role];
      add(f.id, "room_role", ok, f.name + " стоит " + where + (ok ? "" : " — так не делают"));
    }
    designScore(m, r, kind, fd, !!sp.back && sideOnWall(m, r, OPP[fd]) >= 0.8, (code, ok, detail) => {
      if (!ok && (code === "entry_zone" || code === "door_zone")) {
        add(f.id, code, ok, f.name + " " + designText[code][1]);
        return;
      }
      add(f.id, code, ok, N + " — " + designText[code][ok ? 0 : 1] + (detail ? " (" + detail + ")" : ""));
    }, apt.wishes.some(w => w.type === "near_window" && w.items[0] === f.id));
    if (kind === "sofa") {
      const center = sofaCenter(r, fd);
      const view = zoneOk(m, center, fd, 12, occ);
      add(f.id, "sofa_view", view, N + (view ? " обращён в свободное пространство" : " — перед центром дивана меньше 120 см"), [strip(center, fd, 12)]);
      const dining = placed.filter(t => t.kind === "dining_table");
      if (dining.length && !(rooms.some(r => r.role === "кухня-столовая") && rooms.some(r => r.role === "гостиная"))) {
        const near = dining.some(t => roomOf(t.r) === roomOf(r) && gap(r, t.r) <= 25);
        add(f.id, "sofa_dining", near, N + (near ? " рядом с обеденной зоной" : " далеко от обеденной зоны"));
      }
    }
    if (sp.back) { const ok = sideOnWall(m, r, OPP[fd]) >= 0.8 || (kind === "desk" && deskAtWindow(m, r, fd)); add(f.id, "back_wall", ok, sp.bed ? (ok ? N + ": изголовье у стены" : N + ": изголовье не у стены") : (ok ? N + " стоит спинкой к стене" : N + " не прислонён спинкой к стене")); }
    for (const g of zoneGroups(kind, r, p.angle)) {
      const allow = allowsChairs(g.code) ? (i: number) => placed[i].kind === "chair" : undefined;
      const ok = groupOk(m, r, g, occ, allow);
      const cmD = g.depth * 10; const zones = g.sides.map((d) => strip(r, d, g.depth));
      const text = g.code === "bed_sides" ? (g.need === "all" ? (ok ? N + ": подход по " + cmD + " см с обеих сторон" : N + ": нет подхода " + cmD + " см с обеих сторон") : (ok ? N + ": подход " + cmD + " см сбоку" : N + ": нет подхода " + cmD + " см ни с одной стороны"))
        : g.code === "chairs_space" ? (ok ? N + ": " + cmD + " см для стульев с двух сторон" : N + ": нет " + cmD + " см для стульев с двух сторон")
        : g.code === "chair_space" ? (ok ? N + ": " + cmD + " см перед столом для стула" : N + ": перед столом меньше " + cmD + " см для стула")
        : (ok ? N + ": перед ним свободно " + cmD + " см" : N + ": перед ним нет свободных " + cmD + " см");
      add(f.id, g.code, ok, text, zones);
    }
    if (sp.bed) {
      if (bedRoomRuleApplies(m)) { const ok = !m.entryRooms.has(roomOf(r)); add(f.id, "not_entry_room", ok, ok ? N + " не в комнате со входом" : N + " стоит в комнате со входом"); }
      const hw = sideOnWindow(m, r, OPP[fd]) > 0; add(f.id, "head_window", !hw, hw ? N + ": изголовье под окном" : N + ": изголовье не под окном");
    }
    if (sp.tall) { const wb = (["N", "S", "E", "W"] as Dir[]).some((d) => sideOnWindow(m, r, d) > 0); add(f.id, "window_block", !wb, wb ? N + " загораживает окно" : N + " не загораживает окно"); }
    if (kind === "chair" && tables.length) {
      const inter = (a: CR, b: CR) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
      const touch = (a: CR, b: CR) => (a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1);
      const ok = tableZones.some((z) => inter(z, r)) || tables.some((t) => touch(t, r));
      add(f.id, "chair_at_table", ok, ok ? N + " у стола" : N + " стоит отдельно от стола");
    }
    if (kind === "dining_table" || kind === "desk") {
      // мягкое удобство: стул отодвигается и за ним можно пройти (обеденный: 70+50 см с обеих длинных сторон, письменный: 70+20 см)
      const dining = kind === "dining_table";
      const sides: Dir[] = dining ? (r.x1 - r.x0 >= r.y1 - r.y0 ? ["S", "N"] : ["W", "E"]) : [fd];
      const depth = dining ? TABLE_PASS.dining : TABLE_PASS.desk;
      const allow = (i: number) => placed[i].kind === "chair";
      const ok = sides.every(d => zoneOk(m, r, d, depth, occ, allow));
      add(f.id, "table_pass", ok, N + (dining ? (ok ? ": со стульями остаётся проход за спиной сидящих" : ": за обеденным столом не пройти, когда стулья отодвинуты") : (ok ? ": стул можно отодвинуть и пройти" : ": за письменным столом тесно, стул не отодвинуть с проходом")), sides.map(d => strip(r, d, depth)));
    }
    if (kind === "dining_table" && m.roomCount > 1 && bedRooms.size) { const ok = !bedRooms.has(roomOf(r)); add(f.id, "dining_not_bedroom", ok, ok ? N + " не в спальне" : N + " стоит в одной комнате с кроватью"); }
  }
  return { rooms, results: out, ok: out.filter((x) => x.ok).length, total: out.length };
}
