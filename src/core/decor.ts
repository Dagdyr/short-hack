import type { WallChange } from "./api";
import type { Angle, Apartment, Placement } from "./types";
import { SQ } from "./model";
import { checkPlan, computeAccess, itemAccessible, itemRects, nearWindowDetail, rectStatic, wallsOf } from "./validate";
import { FRONT, SPEC, gap, inEntryZone, kindOf, roomLayout, sideOnWall, sideOnWindow, zoneOk, type CR, type Dir } from "./rules";

export interface DecorItem {
  id: string;
  kind: "nightstand" | "plant" | "rug" | "floor_lamp" | "tv_stand" | "coffee_table" | "picture";
  name: string;
  x: number; y: number; w: number; h: number;
  angle: 0 | 90 | 180 | 270;
  walkable: boolean;
}

const names: Record<DecorItem["kind"], string> = {
  nightstand: "Прикроватная тумбочка", plant: "Растение", rug: "Ковёр", floor_lamp: "Торшер",
  tv_stand: "ТВ-тумба", coffee_table: "Журнальный столик", picture: "Картина",
};

// Локальные координаты от заднего края предмета в сторону его фасада.
// u — поперёк предмета, v — от спинки к лицевой стороне.
function relative(r: CR, dir: Dir, u: number, v: number, w: number, h: number): CR {
  const vertical = dir === "N" || dir === "S";
  const x0 = vertical ? r.x0 + u : dir === "E" ? r.x0 + v : r.x1 - v - h;
  const y0 = !vertical ? r.y0 + u : dir === "N" ? r.y0 + v : r.y1 - v - h;
  return { x0, y0, x1: x0 + (vertical ? w : h), y1: y0 + (vertical ? h : w) };
}

/** Самостоятельный слой интерфейса. Ни квартира, ни Placement[] не изменяются. */
export function suggestDecor(apartment: Apartment, change: WallChange | null, items: Placement[]): DecorItem[] {
  const walls = wallsOf(apartment, change?.remove, change?.add);
  const check = checkPlan(apartment, walls, items, { requireAll: false });
  if (!check.ok) return [];
  const m = check.model, rooms = roomLayout(m), rects = itemRects(m, apartment, items, []);
  const occ = new Uint8Array(m.W * m.H), result: DecorItem[] = [];
  const solid: CR[] = [...rects];
  const limits = m.roomCells.map(cells => ({
    remaining: cells < 800 ? 1 : cells <= 1400 ? 2 : 4,
    extraNightstand: cells < 800,
  }));
  const used = new Set(apartment.furniture.map(f => f.id));
  const at = (r: CR) => m.roomId[r.x0 * m.H + r.y0];
  function mark(r: CR, value: number) {
    for (let x = r.x0; x < r.x1; x++) for (let y = r.y0; y < r.y1; y++) occ[x * m.H + y] = value;
  }
  rects.forEach((r, i) => mark(r, i + 1));
  const daylight = rects.map((r, i) => ({ r, i })).filter(({ r }) =>
    check.wishes.some(w => w.type === "near_window" && w.satisfied && w.items[0] === r.id));
  let next = 1;
  function offer(kind: DecorItem["kind"], r: CR, room: number, angle: Angle = 0): boolean {
    const limit = limits[room], extra = kind === "nightstand" && m.roomCells[room] < 800;
    if (extra ? !limit.extraNightstand : !limit.remaining) return false;
    if (rectStatic(m, r) || at(r) !== room) return false;
    if (inEntryZone(rooms[room], r)) return false;
    for (let x = r.x0; x < r.x1; x++) for (let y = r.y0; y < r.y1; y++) if (occ[x * m.H + y]) return false;
    const walkable = kind === "rug";
    if (walkable) {
      if (m.roomCells[room] < 1200 || solid.some(t => at(t) === room && gap(r, t) < SQ)) return false;
      mark(r, 254); // Ковры добавляются последними, только для исключения наложений.
    } else {
      // Новый предмет может перекрыть единственный подход к уже принятому декору.
      mark(r, 255);
      const access = computeAccess(m, occ, []);
      if (!access.roomOk.every(Boolean) || !access.doorOk.every(Boolean) ||
          !itemAccessible(m, access.reachable, r) || solid.some(t => !itemAccessible(m, access.reachable, t)) ||
          daylight.some(({ r, i }) => !nearWindowDetail(m, occ, r, i).ok)) {
        mark(r, 0);
        return false;
      }
      solid.push(r);
    }
    if (extra) limit.extraNightstand = false;
    else limit.remaining--;
    let id: string;
    do { id = "decor-" + next++; } while (used.has(id));
    result.push({ id, kind, name: names[kind], angle, walkable,
      x: m.minX + r.x0 * 10, y: m.minY + r.y0 * 10, w: (r.x1 - r.x0) * 10, h: (r.y1 - r.y0) * 10 });
    return true;
  }

  const anchors = rects.map((r, i) => {
    const angle = items[i].angle, dir = FRONT[angle], room = at(r);
    const width = r.f.size[0] / 10, depth = r.f.size[1] / 10;
    const box = (u: number, v: number, w: number, h: number) => relative(r, dir, u, v, w, h);
    const centered = (v: number, w: number, h: number) => box(Math.floor((width - w) / 2), v, w, h);
    return { r, room, angle, dir, width, depth, box, centered, kind: kindOf(r.f.name) };
  });
  for (const { room, angle, width, box, kind } of anchors) if (SPEC[kind].bed) {
    for (const u of [-SQ, width]) offer("nightstand", box(u, 0, SQ, 4), room, angle);
  }
  for (const { room, angle, dir, depth, centered, kind } of anchors) if (kind === "sofa") {
    // От дивана до экрана должна оставаться прямая видимость в той же комнате.
    for (let v = depth; v < Math.max(m.W, m.H); v++) {
      const ray = centered(v, 2, 1);
      if (rectStatic(m, ray) || at(ray) !== room || occ[ray.x0 * m.H + ray.y0] || occ[(ray.x1 - 1) * m.H + ray.y1 - 1]) break;
      if (v < depth + 12) continue;
      const tv = centered(v, 12, 4);
      if (!rectStatic(m, tv) && sideOnWall(m, tv, dir) === 1 && !sideOnWindow(m, tv, dir) &&
        offer("tv_stand", tv, room, ((angle + 180) % 360) as Angle)) break;
    }
    for (const distance of [4, 5, 6]) if (offer("coffee_table", centered(depth + distance, 8, 5), room, angle)) break;
  }
  // Диваны и кресла с промежутками до 150 см образуют общую зону отдыха.
  const seating = anchors.filter(a => a.kind === "armchair" || a.kind === "sofa");
  const pending = new Set(seating);
  for (const seat of pending) {
    const group = [seat];
    pending.delete(seat);
    for (const a of group) for (const b of pending) if (a.room === b.room && gap(a.r, b.r) <= 15) {
      group.push(b);
      pending.delete(b);
    }
    group.some(({ room, width, box, angle }) => [-SQ, width].some(u =>
      offer("floor_lamp", box(u, 0, SQ, 3), room, angle)));
  }

  // Проверяем обзор из середины комнаты, в том числе в нишах за высокой мебелью.
  const centers = rooms.map(() => ({ x: 0, y: 0 }));
  m.roomId.forEach((room, cell) => {
    if (room < 0) return;
    centers[room].x += Math.floor(cell / m.H) + 0.5;
    centers[room].y += cell % m.H + 0.5;
  });
  const tall = rects.map(t => SPEC[kindOf(t.f.name)].tall);
  function visible(r: CR, room: number) {
    const x = r.x0 + SQ / 2, y = r.y0 + SQ / 2;
    const dx = centers[room].x / m.roomCells[room] - x, dy = centers[room].y / m.roomCells[room] - y;
    const steps = Math.ceil(2 * Math.max(Math.abs(dx), Math.abs(dy)));
    for (let i = 1; i <= steps; i++) {
      const cell = Math.floor(x + dx * i / steps) * m.H + Math.floor(y + dy * i / steps);
      if (m.roomId[cell] !== room || tall[occ[cell] - 1]) return false;
    }
    return true;
  }
  const plants: { r: CR; distance: number }[][] = rooms.map(() => []);
  const sides: Dir[] = ["N", "S", "E", "W"];
  for (let x = 0; x + SQ <= m.W; x++) for (let y = 0; y + SQ <= m.H; y++) {
    const r = { x0: x, y0: y, x1: x + SQ, y1: y + SQ };
    const room = at(r);
    if (!limits[room]?.remaining || rectStatic(m, r)) continue;
    const corner = (sideOnWall(m, r, "N") === 1 || sideOnWall(m, r, "S") === 1) &&
      (sideOnWall(m, r, "E") === 1 || sideOnWall(m, r, "W") === 1);
    if (!corner && !sides.some(d => sideOnWindow(m, r, d) >= SQ)) continue;
    if (!sides.some(d => zoneOk(m, r, d, 12, occ))) continue;
    if (!visible(r, room) || rects.some((t, i) => tall[i] && at(t) === room && gap(r, t) < SQ)) continue;
    plants[room].push({ r, distance: Math.min(...rooms[room].windows.map(w => gap(r, w))) });
  }
  plants.forEach((candidates, room) => {
    candidates.sort((a, b) => a.distance - b.distance).some(({ r }) => offer("plant", r, room));
  });

  // Ковры кладём последними на видимую часть пола у изножья или перед диваном.
  // Отмечаем их только для исключения наложения ковров друг на друга.
  for (const { room, angle, depth, width, centered, kind } of anchors) if (SPEC[kind].bed || kind === "sofa") {
    for (const [w, h, offset] of [[width + 4, 10, SQ], [width, 8, SQ], [12, 6, SQ], [12, 6, 10], [10, 4, SQ]]) {
      if (offer("rug", centered(depth + offset, w, h), room, angle)) break;
    }
  }
  return result;
}
