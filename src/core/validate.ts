import { evaluateRules } from "./rules";
import type { Apartment, Placement, WallSpec, Violation, WishResult, PlanCheck, RoomInfo, Seg, Id, Furniture } from "./types";
import { buildModel, buildInside, rectOf, SQ, type Model } from "./model";

export interface ItemRect { id: Id; f: Furniture; x0: number; y0: number; x1: number; y1: number } // в клетках

const fname = (apt: Apartment, id: Id) => apt.furniture.find((f) => f.id === id)?.name ?? id;

// ---------- Стены ----------
function onSeg(px: number, py: number, s: Seg) { // точка на замкнутом отрезке (оси)
  return px >= s[0] && px <= s[2] && py >= s[1] && py <= s[3] && (s[0] === s[2] ? px === s[0] : py === s[1]);
}

export function checkWallGeometry(apt: Apartment, walls: WallSpec[]): Violation[] {
  const out: Violation[] = [];
  const { minX, minY, W, H, inside } = buildInside(apt);
  const isIn = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && inside[x * H + y] === 1;
  const edgeOwner = new Map<string, string>();
  for (const w of walls) {
    const [x1, y1, x2, y2] = w.line;
    const name = w.added ? "новая перегородка" : "стена " + w.id;
    const vals = [...w.line, ...(w.door ?? [])];
    if (vals.some((n) => !Number.isInteger(n) || n % 10 !== 0) || !((x1 === x2 && y2 > y1) || (y1 === y2 && x2 > x1))) {
      out.push({ code: "WALL_BAD_GEOMETRY", message: name + ": линия должна идти по сетке 10 см вправо или вверх", walls: [w.id] }); continue;
    }
    if (w.door) {
      const d = w.door; const vert = x1 === x2;
      const okDir = vert ? d[0] === x1 && d[2] === x1 && d[3] > d[1] : d[1] === y1 && d[3] === y1 && d[2] > d[0];
      const len = vert ? d[3] - d[1] : d[2] - d[0];
      const m1 = vert ? d[1] - y1 : d[0] - x1, m2 = vert ? y2 - d[3] : x2 - d[2];
      if (!okDir || m1 < 10 || m2 < 10 || (w.added && (len < 80 || len > 120)))
        out.push({ code: "WALL_DOOR_BAD", message: name + ": проём должен лежать строго внутри стены с отступом от 10 см" + (w.added ? " и иметь ширину 80–120 см" : ""), walls: [w.id] });
    } else if (w.added) out.push({ code: "WALL_DOOR_BAD", message: name + ": у новой перегородки должен быть один проём", walls: [w.id] });
    // внутри контура и без наложений
    let outside = false;
    if (x1 === x2) {
      const X = (x1 - minX) / 10;
      for (let y = (y1 - minY) / 10; y < (y2 - minY) / 10; y++) {
        if (!isIn(X - 1, y) || !isIn(X, y)) outside = true;
        const k = "v" + X + ":" + y; const o = edgeOwner.get(k);
        if (o && o !== w.id) out.push({ code: "WALL_OVERLAP", message: name + " накладывается на стену " + o, walls: [w.id, o] }); else edgeOwner.set(k, w.id);
      }
    } else {
      const Y = (y1 - minY) / 10;
      for (let x = (x1 - minX) / 10; x < (x2 - minX) / 10; x++) {
        if (!isIn(x, Y - 1) || !isIn(x, Y)) outside = true;
        const k = "h" + x + ":" + Y; const o = edgeOwner.get(k);
        if (o && o !== w.id) out.push({ code: "WALL_OVERLAP", message: name + " накладывается на стену " + o, walls: [w.id, o] }); else edgeOwner.set(k, w.id);
      }
    }
    if (outside) out.push({ code: "WALL_OUTSIDE", message: name + " выходит за контур или идёт по нему", walls: [w.id] });
    // касание входа и окон (включая концы)
    const pts: [number, number][] = [];
    if (x1 === x2) for (let y = y1; y <= y2; y += 10) pts.push([x1, y]); else for (let x = x1; x <= x2; x += 10) pts.push([x, y1]);
    const opening = [apt.entry, ...apt.windows];
    if (pts.some(([px, py]) => opening.some((s) => onSeg(px, py, s))))
      out.push({ code: "WALL_TOUCHES_OPENING", message: name + " касается входа или окна", walls: [w.id] });
  }
  // пересечения крест-накрест, касание чужих проёмов, коллинеарное касание
  for (let i = 0; i < walls.length; i++) for (let j = 0; j < walls.length; j++) {
    if (i === j) continue;
    const A = walls[i], B = walls[j];
    const [ax1, ay1, ax2, ay2] = A.line, [bx1, by1, bx2, by2] = B.line;
    const aV = ax1 === ax2, bV = bx1 === bx2;
    if (B.door && (onSeg(ax1, ay1, B.door) || onSeg(ax2, ay2, B.door)))
      out.push({ code: "WALL_TOUCHES_OPENING", message: (A.added ? "новая перегородка" : "стена " + A.id) + " касается проёма стены " + B.id, walls: [A.id, B.id] });
    if (i < j && aV !== bV) {
      const V = aV ? A.line : B.line, Hh = aV ? B.line : A.line;
      const px = V[0], py = Hh[1];
      if (px > Hh[0] && px < Hh[2] && py > V[1] && py < V[3])
        out.push({ code: "WALL_CROSS", message: "стены " + A.id + " и " + B.id + " пересекаются крест-накрест", walls: [A.id, B.id] });
    }
    if (i < j && aV === bV) {
      const coll = aV ? ax1 === bx1 : ay1 === by1;
      if (coll) {
        const touch = aV ? ay2 === by1 || by2 === ay1 : ax2 === bx1 || bx2 === ax1;
        if (touch) out.push({ code: "WALL_OVERLAP", message: "стены " + A.id + " и " + B.id + " продолжают друг друга по одной линии", walls: [A.id, B.id] });
      }
    }
  }
  return out;
}

export function checkWallRooms(m: Model): Violation[] {
  const out: Violation[] = [];
  const { W, H, roomId, minX, minY } = m;
  for (const w of m.walls) {
    const [x1, y1, x2, y2] = w.line; let bad = false;
    if (x1 === x2) {
      const X = (x1 - minX) / 10;
      for (let y = (y1 - minY) / 10; y < (y2 - minY) / 10; y++) {
        if (X <= 0 || X >= W) { bad = true; break; }
        const a = roomId[(X - 1) * H + y], b = roomId[X * H + y];
        if (a < 0 || b < 0 || a === b) { bad = true; break; }
      }
    } else {
      const Y = (y1 - minY) / 10;
      for (let x = (x1 - minX) / 10; x < (x2 - minX) / 10; x++) {
        if (Y <= 0 || Y >= H) { bad = true; break; }
        const a = roomId[x * H + Y - 1], b = roomId[x * H + Y];
        if (a < 0 || b < 0 || a === b) { bad = true; break; }
      }
    }
    if (bad) out.push({ code: "WALL_SAME_ROOM", message: (w.added ? "Новая перегородка" : "Стена " + w.id) + " не разделяет разные комнаты (свободный конец)", walls: [w.id] });
  }
  return out;
}

// ---------- Мебель ----------
export function itemRects(m: Model, apt: Apartment, items: Placement[], out: Violation[]): ItemRect[] {
  const rects: ItemRect[] = []; const seen = new Set<Id>();
  for (const p of items) {
    const f = apt.furniture.find((ff) => ff.id === p.id);
    if (!f) { out.push({ code: "ITEM_UNKNOWN", message: "Неизвестный предмет " + p.id, items: [p.id] }); continue; }
    if (seen.has(p.id)) { out.push({ code: "ITEM_DUPLICATE", message: "Предмет " + f.name + " указан дважды", items: [p.id] }); continue; }
    seen.add(p.id);
    if (![0, 90, 180, 270].includes(p.angle)) { out.push({ code: "ITEM_BAD_ANGLE", message: f.name + ": угол должен быть 0, 90, 180 или 270", items: [p.id] }); continue; }
    if (![p.x, p.y].every((n) => Number.isInteger(n) && n % 10 === 0)) { out.push({ code: "ITEM_OFF_GRID", message: f.name + ": координаты должны быть кратны 10 см", items: [p.id] }); continue; }
    const [ax0, ay0, ax1, ay1] = rectOf(f, p);
    rects.push({ id: p.id, f, x0: (ax0 - m.minX) / 10, y0: (ay0 - m.minY) / 10, x1: (ax1 - m.minX) / 10, y1: (ay1 - m.minY) / 10 });
  }
  return rects;
}

export type RectProblem = null | "outside" | "wall" | "door";
export function rectStatic(m: Model, r: { x0: number; y0: number; x1: number; y1: number }): RectProblem {
  const { W, H, inside, v, h, forbidden } = m;
  if (r.x0 < 0 || r.y0 < 0 || r.x1 > W || r.y1 > H) return "outside";
  for (let x = r.x0; x < r.x1; x++) for (let y = r.y0; y < r.y1; y++) if (!inside[x * H + y]) return "outside";
  for (let x = r.x0 + 1; x < r.x1; x++) for (let y = r.y0; y < r.y1; y++) if (v[x * H + y]) return "wall";
  for (let y = r.y0 + 1; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) if (h[y * W + x]) return "wall";
  for (let x = r.x0; x < r.x1; x++) for (let y = r.y0; y < r.y1; y++) if (forbidden[x * H + y]) return "door";
  return null;
}

// ---------- Проходы ----------
export interface Access {
  reachable: Uint8Array; free: Uint8Array;
  roomOk: boolean[]; doorOk: boolean[]; itemOk: Map<Id, boolean>;
}

export function computeAccess(m: Model, occ: Uint8Array, rects: ItemRect[]): Access {
  const { W, H, staticSq, starts } = m;
  // префиксные суммы занятости
  const ps = new Int32Array((W + 1) * (H + 1));
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++)
    ps[(x + 1) * (H + 1) + y + 1] = (occ[x * H + y] ? 1 : 0) + ps[x * (H + 1) + y + 1] + ps[(x + 1) * (H + 1) + y] - ps[x * (H + 1) + y];
  const sum = (x0: number, y0: number, x1: number, y1: number) => ps[x1 * (H + 1) + y1] - ps[x0 * (H + 1) + y1] - ps[x1 * (H + 1) + y0] + ps[x0 * (H + 1) + y0];
  const free = new Uint8Array(W * H);
  for (let px = 0; px + SQ <= W; px++) for (let py = 0; py + SQ <= H; py++) {
    const p = px * H + py;
    if (staticSq[p] && sum(px, py, px + SQ, py + SQ) === 0) free[p] = 1;
  }
  const reachable = new Uint8Array(W * H); const q: number[] = [];
  for (const s of starts) if (free[s] && !reachable[s]) { reachable[s] = 1; q.push(s); }
  // шаг квадрата на 1 клетку: допустим, если обе позиции свободны (ширина 60, ребро внутри уже проверено staticSq обеих)
  while (q.length) {
    const p = q.pop()!; const px = Math.floor(p / H), py = p % H;
    const nb = [[px - 1, py], [px + 1, py], [px, py - 1], [px, py + 1]];
    for (const [nx, ny] of nb) {
      if (nx < 0 || ny < 0 || nx + SQ > W || ny + SQ > H) continue;
      const n = nx * H + ny;
      if (free[n] && !reachable[n]) { reachable[n] = 1; q.push(n); }
    }
  }
  const roomOk: boolean[] = new Array(m.roomCount).fill(false);
  for (let p = 0; p < W * H; p++) if (reachable[p] && m.sqRoom[p] >= 0) roomOk[m.sqRoom[p]] = true;
  const doorOk = m.doors.map((d) => {
    for (let s = d.a; s + SQ <= d.b; s++) {
      let ok = true;
      for (let t = d.g - SQ; t <= d.g && ok; t++) {
        const p = d.vertical ? t * H + s : s * H + t;
        const tx = d.vertical ? t : s, ty = d.vertical ? s : t;
        if (tx < 0 || ty < 0 || tx + SQ > W || ty + SQ > H || !free[p]) ok = false;
      }
      const p0 = d.vertical ? (d.g - SQ) * H + s : s * H + d.g - SQ;
      if (ok && reachable[p0]) return true;
    }
    return false;
  });
  const itemOk = new Map<Id, boolean>();
  for (const r of rects) itemOk.set(r.id, itemAccessible(m, reachable, r));
  return { reachable, free, roomOk, doorOk, itemOk };
}

export function itemAccessible(m: Model, reachable: Uint8Array, r: { x0: number; y0: number; x1: number; y1: number }): boolean {
  const { W, H, v, h } = m;
  const ok = (px: number, py: number) => px >= 0 && py >= 0 && px + SQ <= W && py + SQ <= H && reachable[px * H + py] === 1;
  for (let py = r.y0; py + SQ <= r.y1; py++) {
    if (ok(r.x0 - SQ, py)) { let wall = false; for (let j = 0; j < SQ; j++) if (v[r.x0 * H + py + j] === 1) wall = true; if (!wall) return true; }
    if (ok(r.x1, py)) { let wall = false; for (let j = 0; j < SQ; j++) if (v[r.x1 * H + py + j] === 1) wall = true; if (!wall) return true; }
  }
  for (let px = r.x0; px + SQ <= r.x1; px++) {
    if (ok(px, r.y0 - SQ)) { let wall = false; for (let i = 0; i < SQ; i++) if (h[r.y0 * W + px + i] === 1) wall = true; if (!wall) return true; }
    if (ok(px, r.y1)) { let wall = false; for (let i = 0; i < SQ; i++) if (h[r.y1 * W + px + i] === 1) wall = true; if (!wall) return true; }
  }
  return false;
}

// ---------- Пожелания ----------
export function nearWindowDetail(m: Model, occ: Uint8Array, r: ItemRect, selfIdx: number): { ok: boolean; why: string } {
  const { W, H, inside, v, h, minX, minY } = m;
  let best = "ни одно окно не находится рядом";
  for (const w of m.apt.windows) {
    const horiz = w[1] === w[3];
    const a = horiz ? (w[0] - minX) / 10 : (w[1] - minY) / 10, b = horiz ? (w[2] - minX) / 10 : (w[3] - minY) / 10;
    const L = horiz ? (w[1] - minY) / 10 : (w[0] - minX) / 10;
    const i0 = horiz ? r.x0 : r.y0, i1 = horiz ? r.x1 : r.y1;
    const o0 = Math.max(a, i0), o1 = Math.min(b, i1);
    const near = horiz ? (r.y1 <= L ? L - r.y1 : r.y0 >= L ? r.y0 - L : -1) : (r.x1 <= L ? L - r.x1 : r.x0 >= L ? r.x0 - L : -1);
    if (near < 0) continue;
    if (o1 - o0 < 6) { if (near <= 5) best = "перекрытие с окном меньше 60 см"; continue; }
    if (near > 5) { best = "до окна больше 50 см"; continue; }
    // полоса между предметом и окном
    let blocked = "";
    const lo = horiz ? (r.y1 <= L ? r.y1 : L) : (r.x1 <= L ? r.x1 : L);
    const hi = horiz ? (r.y1 <= L ? L : r.y0) : (r.x1 <= L ? L : r.x0);
    for (let s = o0; s < o1 && !blocked; s++) for (let t = lo; t < hi && !blocked; t++) {
      const x = horiz ? s : t, y = horiz ? t : s;
      if (x < 0 || y < 0 || x >= W || y >= H || !inside[x * H + y]) blocked = "между предметом и окном участок вне квартиры";
      else if (occ[x * H + y] && occ[x * H + y] !== selfIdx + 1) blocked = "окно заслоняет другой предмет";
    }
    if (!blocked) {
      // сплошные стены между предметом и окном: линии параллельно окну от стороны предмета до окна (не включая окно)
      for (let t = lo; t < hi && !blocked; t++) for (let s = o0; s < o1; s++) {
        const e = horiz ? h[(r.y1 <= L ? t : t + 1) * W + s] : v[(r.x1 <= L ? t : t + 1) * H + s];
        if (e === 1) { blocked = "между предметом и окном стена"; break; }
      }
      for (let s = o0 + 1; s < o1 && !blocked; s++) for (let t = lo; t < hi; t++) {
        const e = horiz ? v[s * H + t] : h[s * W + t];
        if (e === 1) { blocked = "между предметом и окном стена"; break; }
      }
    }
    if (!blocked) return { ok: true, why: "" };
    best = blocked;
  }
  return { ok: false, why: best };
}

export function evalWishes(m: Model, apt: Apartment, rects: ItemRect[], occ: Uint8Array): WishResult[] {
  const byId = new Map(rects.map((r, i) => [r.id, { r, i }]));
  const room = (id: Id) => { const e = byId.get(id); return e ? m.roomId[e.r.x0 * m.H + e.r.y0] : -1; };
  return apt.wishes.map((w) => {
    const missing = w.items.filter((id) => !byId.has(id));
    const names = w.items.map((id) => fname(apt, id));
    if (missing.length) return { id: w.id, type: w.type, items: w.items, satisfied: false, reason: "не размещён: " + missing.map((id) => fname(apt, id)).join(", ") };
    if (w.type === "near_window") {
      const e = byId.get(w.items[0])!; const d = nearWindowDetail(m, occ, e.r, e.i);
      return { id: w.id, type: w.type, items: w.items, satisfied: d.ok, reason: d.ok ? names[0] + " стоит у окна" : names[0] + ": " + d.why };
    }
    const ra = room(w.items[0]), rb = room(w.items[1]);
    if (w.type === "same_room") return { id: w.id, type: w.type, items: w.items, satisfied: ra === rb, reason: ra === rb ? names.join(" и ") + " в одной комнате" : names.join(" и ") + " оказались в разных комнатах" };
    const sat = ra !== rb;
    const reason = sat ? names.join(" и ") + " в разных комнатах" : (m.roomCount === 1 ? "в квартире одна комната — разделить " + names.join(" и ") + " можно только перепланировкой" : names.join(" и ") + " стоят в одной комнате");
    return { id: w.id, type: w.type, items: w.items, satisfied: sat, reason };
  });
}

// ---------- Полная проверка плана ----------
export function checkPlan(apt: Apartment, walls: WallSpec[], items: Placement[], opts: { requireAll?: boolean } = {}): PlanCheck & { model: Model } {
  const violations: Violation[] = [];
  violations.push(...checkWallGeometry(apt, walls));
  const m = buildModel(apt, walls);
  violations.push(...checkWallRooms(m));
  const rects = itemRects(m, apt, items, violations);
  const occ = new Uint8Array(m.W * m.H);
  rects.forEach((r, idx) => {
    const prob = rectStatic(m, r);
    if (prob === "outside") violations.push({ code: "ITEM_OUTSIDE", message: r.f.name + " выходит за пределы квартиры", items: [r.id] });
    if (prob === "wall") violations.push({ code: "ITEM_CROSSES_WALL", message: r.f.name + " пересекает стену", items: [r.id] });
    if (prob === "door") violations.push({ code: "ITEM_BLOCKS_DOOR", message: r.f.name + " перекрывает вход или дверной проём", items: [r.id] });
    if (prob === "outside") return;
    for (let x = r.x0; x < r.x1; x++) for (let y = r.y0; y < r.y1; y++) {
      const c = x * m.H + y;
      if (occ[c] && occ[c] !== idx + 1) {
        const other = rects[occ[c] - 1];
        if (!violations.some((v) => v.code === "ITEM_OVERLAP" && v.items?.includes(r.id) && v.items?.includes(other.id)))
          violations.push({ code: "ITEM_OVERLAP", message: r.f.name + " пересекается с предметом " + other.f.name, items: [r.id, other.id] });
      } else occ[c] = idx + 1;
    }
  });
  if (opts.requireAll !== false) for (const f of apt.furniture) if (f.required && !items.some((p) => p.id === f.id))
    violations.push({ code: "REQUIRED_MISSING", message: "Не размещён обязательный предмет: " + f.name, items: [f.id] });
  if (!m.starts.length) violations.push({ code: "NO_ENTRY_START", message: "От входа нельзя начать проход 60 см" });
  const acc = computeAccess(m, occ, rects);
  acc.roomOk.forEach((ok, r) => { if (!ok) violations.push({ code: "ROOM_UNREACHABLE", message: "Нет прохода 60 см от входа в комнату №" + (r + 1) }); });
  acc.doorOk.forEach((ok, i) => { if (!ok) { const d = m.doors[i]; violations.push({ code: "DOOR_NO_PASSAGE", message: "Нет прямого прохода 60 см через проём стены " + (d.wallId.startsWith("new") ? "(новой)" : d.wallId), walls: [d.wallId] }); } });
  for (const r of rects) if (acc.itemOk.get(r.id) === false) violations.push({ code: "ITEM_NO_ACCESS", message: "К предмету " + r.f.name + " нельзя подойти: нет свободной площадки 60×60 у одной из сторон", items: [r.id] });
  const wishes = evalWishes(m, apt, rects, occ);
  const rooms: RoomInfo[] = m.roomCells.map((c, i) => ({ id: i, areaM2: Math.round(c) / 100, hasEntry: m.entryRooms.has(i), windows: m.windowRooms.get(i) ?? 0 }));
  const itemRoom: Record<Id, number> = {}; for (const r of rects) itemRoom[r.id] = m.roomId[r.x0 * m.H + r.y0];
  const rules = evaluateRules(m, apt, items);
  return { ok: violations.length === 0, violations, wishes, rooms, itemRoom, rules, model: m };
}

export function wallsOf(apt: Apartment, remove: Id[] = [], add: { line: Seg; door: Seg }[] = []): WallSpec[] {
  return [
    ...apt.walls.filter((w) => !remove.includes(w.id)).map((w) => ({ ...w })),
    ...add.map((a, i) => ({ id: "new" + (i + 1), line: a.line, door: a.door, load_bearing: false, added: true })),
  ];
}
