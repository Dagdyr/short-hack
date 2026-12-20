import { buildInside, rectOf, snapPoint, wallsOf, type Apartment, type DecorItem, type Placement, type Seg, type WallChange } from "@metrazh/core";

export const DECOR_CATALOG = [
  { kind: "plant", name: "Растение", w: 40, h: 40 },
  { kind: "rug", name: "Ковёр", w: 200, h: 140 },
  { kind: "nightstand", name: "Тумбочка", w: 40, h: 40 },
  { kind: "floor_lamp", name: "Торшер", w: 40, h: 40 },
  { kind: "tv_stand", name: "ТВ-тумба", w: 160, h: 40 },
  { kind: "coffee_table", name: "Журнальный столик", w: 100, h: 60 },
  { kind: "picture", name: "Картина", w: 80, h: 10 },
] as const satisfies Pick<DecorItem, "kind" | "name" | "w" | "h">[];

export function segMinus(line: Seg, door: Seg | null): Seg[] {
  if (!door) return [line];
  const v = line[0] === line[2];
  return v ? [[line[0], line[1], line[0], door[1]], [line[0], door[3], line[0], line[3]]] : [[line[0], line[1], door[0], line[1]], [door[2], line[1], line[2], line[1]]];
}

// Строгое пересечение: касание края мебели или стены допустимо.
function overlaps(d: DecorItem, [x0, y0, x1, y1]: Seg) {
  return d.x < x1 && d.x + d.w > x0 && d.y < y1 && d.y + d.h > y0;
}

export function decorGeometry(a: Apartment, change: WallChange | null, items: Placement[]) {
  const { minX, minY, W, H, inside } = buildInside(a);
  const walls = wallsOf(a, change?.remove, change?.add).flatMap(w => segMinus(w.line, w.door));
  const furniture = items.map(p => rectOf(a.furniture.find(f => f.id === p.id)!, p));
  function crossesWall(d: DecorItem) {
    const x0 = (d.x - minX) / 10, y0 = (d.y - minY) / 10;
    const x1 = x0 + d.w / 10, y1 = y0 + d.h / 10;
    if (x0 < 0 || y0 < 0 || x1 > W || y1 > H) return true;
    for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++)
      if (!inside[x * H + y]) return true;
    return walls.some(w => overlaps(d, w));
  }
  const onFurniture = (d: DecorItem) => furniture.some(r => overlaps(d, r));
  function warning(d: DecorItem) {
    if (d.kind === "rug" || d.kind === "picture") return "";
    if (crossesWall(d)) return "Пересекает стену или выходит за контур квартиры";
    return onFurniture(d) ? "Пересекается с мебелью" : "";
  }

  // При добавлении ищем свободное место поближе к центру плана.
  function create(kind: DecorItem["kind"], decor: DecorItem[]): DecorItem {
    const template = DECOR_CATALOG.find(c => c.kind === kind)!;
    const { w, h } = template;
    const center = snapPoint({ x: minX + (W * 10 - w) / 2, y: minY + (H * 10 - h) / 2 });
    const ids = new Set([...a.furniture, ...decor].map(item => item.id));
    let n = 1;
    while (ids.has("decor-" + n)) n++;
    const item: DecorItem = { ...template, ...center, id: "decor-" + n, angle: 0, walkable: kind === "rug" || kind === "picture" };
    let best = Infinity;
    for (let x = minX; x + w <= minX + W * 10; x += 10) {
      for (let y = minY; y + h <= minY + H * 10; y += 10) {
        const distance = Math.hypot(x - center.x, y - center.y);
        if (distance >= best) continue;
        const candidate = { ...item, x, y };
        if (crossesWall(candidate)) continue;
        const occupied = decor.some(d => d.kind !== "rug" && overlaps(candidate, [d.x, d.y, d.x + d.w, d.y + d.h]));
        const score = distance + (onFurniture(candidate) ? 4000 : occupied ? 2000 : 0);
        if (score < best) { best = score; item.x = x; item.y = y; }
      }
    }
    return item;
  }
  return { warning, create };
}
