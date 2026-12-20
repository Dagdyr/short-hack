import type { Apartment, Seg, WallSpec, Placement, Furniture } from "./types";

// Модель квартиры на сетке 10 см. Клетка (x,y) — квадрат [x,x+1)×[y,y+1) в единицах сетки.
// v[x*H+y] — вертикальное ребро на линии x между клетками (x-1,y) и (x,y); x = 0..W.
// h[y*W+x] — горизонтальное ребро на линии y между клетками (x,y-1) и (x,y); y = 0..H.
// Значения ребра: 0 — свободно, 1 — сплошная стена, 2 — проём (открыт для прохода, закрыт для комнат).
export const SQ = 6; // квадрат прохода 60×60 см = 6 клеток

export interface DoorInfo { wallId: string; vertical: boolean; g: number; a: number; b: number }

export interface Model {
  apt: Apartment;
  walls: WallSpec[];
  minX: number; minY: number; W: number; H: number;
  inside: Uint8Array;
  v: Uint8Array; h: Uint8Array;
  roomId: Int16Array; roomCount: number; roomCells: number[];
  forbidden: Uint8Array;        // клетки вдоль входа и проёмов
  staticSq: Uint8Array;         // позиция квадрата допустима без учёта мебели
  sqRoom: Int16Array;           // комната, в которой целиком лежит квадрат (-1 если в нескольких)
  starts: number[];             // стартовые позиции квадрата у входа
  doors: DoorInfo[];
  entryRooms: Set<number>;
  windowRooms: Map<number, number>;
}

export const gx = (m: Model, x: number) => (x - m.minX) / 10;
export const gy = (m: Model, y: number) => (y - m.minY) / 10;

function pointInPoly(px: number, py: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function buildInside(apt: Apartment) {
  const xs = apt.outline.map((p) => p[0]), ys = apt.outline.map((p) => p[1]);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const W = (Math.max(...xs) - minX) / 10, H = (Math.max(...ys) - minY) / 10;
  const inside = new Uint8Array(W * H);
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++)
    inside[x * H + y] = pointInPoly(minX + x * 10 + 5, minY + y * 10 + 5, apt.outline) ? 1 : 0;
  return { minX, minY, W, H, inside };
}

export function rectOf(f: Furniture, p: Placement): [number, number, number, number] {
  const [w, d] = f.size;
  const rot = p.angle === 90 || p.angle === 270;
  const rw = rot ? d : w, rh = rot ? w : d;
  return [p.x, p.y, p.x + rw, p.y + rh];
}

export function buildModel(apt: Apartment, walls: WallSpec[]): Model {
  const { minX, minY, W, H, inside } = buildInside(apt);
  const v = new Uint8Array((W + 1) * H), h = new Uint8Array(W * (H + 1));
  const doors: DoorInfo[] = [];
  const isIn = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && inside[x * H + y] === 1;

  for (const w of walls) {
    const [x1, y1, x2, y2] = w.line;
    if (x1 === x2) {
      const X = (x1 - minX) / 10;
      for (let y = (y1 - minY) / 10; y < (y2 - minY) / 10; y++) if (X >= 0 && X <= W && y >= 0 && y < H) v[X * H + y] = 1;
      if (w.door) {
        const a = (w.door[1] - minY) / 10, b = (w.door[3] - minY) / 10;
        for (let y = a; y < b; y++) if (X >= 0 && X <= W && y >= 0 && y < H) v[X * H + y] = 2;
        doors.push({ wallId: w.id, vertical: true, g: X, a, b });
      }
    } else {
      const Y = (y1 - minY) / 10;
      for (let x = (x1 - minX) / 10; x < (x2 - minX) / 10; x++) if (Y >= 0 && Y <= H && x >= 0 && x < W) h[Y * W + x] = 1;
      if (w.door) {
        const a = (w.door[0] - minX) / 10, b = (w.door[2] - minX) / 10;
        for (let x = a; x < b; x++) if (Y >= 0 && Y <= H && x >= 0 && x < W) h[Y * W + x] = 2;
        doors.push({ wallId: w.id, vertical: false, g: Y, a, b });
      }
    }
  }

  // Комнаты: двери закрыты, ищем связные по сторонам клетки.
  const roomId = new Int16Array(W * H).fill(-1);
  const roomCells: number[] = [];
  let roomCount = 0;
  const stack: number[] = [];
  for (let s = 0; s < W * H; s++) {
    if (!inside[s] || roomId[s] !== -1) continue;
    const r = roomCount++; let cnt = 0;
    roomId[s] = r; stack.push(s);
    while (stack.length) {
      const c = stack.pop()!; cnt++;
      const x = Math.floor(c / H), y = c % H;
      const tryGo = (nx: number, ny: number, edge: number) => {
        if (edge !== 0 || !isIn(nx, ny)) return;
        const n = nx * H + ny; if (roomId[n] !== -1) return;
        roomId[n] = r; stack.push(n);
      };
      tryGo(x - 1, y, v[x * H + y]);
      tryGo(x + 1, y, v[(x + 1) * H + y]);
      tryGo(x, y - 1, h[y * W + x]);
      tryGo(x, y + 1, h[(y + 1) * W + x]);
    }
    roomCells.push(cnt);
  }

  // Запретные клетки вдоль проёмов (обе стороны) и вдоль входа (внутренняя сторона).
  const forbidden = new Uint8Array(W * H);
  const mark = (x: number, y: number) => { if (isIn(x, y)) forbidden[x * H + y] = 1; };
  for (const d of doors) for (let k = d.a; k < d.b; k++) {
    if (d.vertical) { mark(d.g - 1, k); mark(d.g, k); } else { mark(k, d.g - 1); mark(k, d.g); }
  }
  const [ex1, ey1, ex2, ey2] = apt.entry;
  const starts: number[] = [];
  const entryRooms = new Set<number>();
  const staticSq = new Uint8Array(W * H);
  const sqRoom = new Int16Array(W * H).fill(-1);

  // Допустимость позиции квадрата без мебели.
  for (let px = 0; px + SQ <= W; px++) for (let py = 0; py + SQ <= H; py++) {
    let ok = true; let room = -2;
    for (let i = 0; i < SQ && ok; i++) for (let j = 0; j < SQ; j++) {
      const c = (px + i) * H + py + j;
      if (!inside[c]) { ok = false; break; }
      if (room === -2) room = roomId[c]; else if (room !== roomId[c]) room = -1;
    }
    if (ok) for (let i = 1; i < SQ && ok; i++) for (let j = 0; j < SQ; j++) if (v[(px + i) * H + py + j] === 1) { ok = false; break; }
    if (ok) for (let j = 1; j < SQ && ok; j++) for (let i = 0; i < SQ; i++) if (h[(py + j) * W + px + i] === 1) { ok = false; break; }
    if (ok) { staticSq[px * H + py] = 1; sqRoom[px * H + py] = room; }
  }

  if (ey1 === ey2) {
    const Y = (ey1 - minY) / 10, a = (ex1 - minX) / 10, b = (ex2 - minX) / 10;
    const above = isIn(a, Y);
    for (let x = a; x < b; x++) { mark(x, above ? Y : Y - 1); const c = isIn(x, above ? Y : Y - 1) ? x * H + (above ? Y : Y - 1) : -1; if (c >= 0) entryRooms.add(roomId[c]); }
    const py = above ? Y : Y - SQ;
    for (let px = a; px + SQ <= b; px++) if (px >= 0 && py >= 0 && px + SQ <= W && py + SQ <= H) starts.push(px * H + py);
  } else {
    const X = (ex1 - minX) / 10, a = (ey1 - minY) / 10, b = (ey2 - minY) / 10;
    const right = isIn(X, a);
    for (let y = a; y < b; y++) { mark(right ? X : X - 1, y); const cx = right ? X : X - 1; if (isIn(cx, y)) entryRooms.add(roomId[cx * H + y]); }
    const px = right ? X : X - SQ;
    for (let py = a; py + SQ <= b; py++) if (px >= 0 && py >= 0 && px + SQ <= W && py + SQ <= H) starts.push(px * H + py);
  }

  const windowRooms = new Map<number, number>();
  for (const wseg of apt.windows) {
    const c = windowCell({ minX, minY, W, H, inside } as any, wseg);
    if (c >= 0) windowRooms.set(roomId[c], (windowRooms.get(roomId[c]) ?? 0) + 1);
  }

  return { apt, walls, minX, minY, W, H, inside, v, h, roomId, roomCount, roomCells, forbidden, staticSq, sqRoom, starts, doors, entryRooms, windowRooms };
}

// Клетка внутри квартиры, прилегающая к середине окна (или -1).
export function windowCell(m: { minX: number; minY: number; W: number; H: number; inside: Uint8Array }, w: Seg): number {
  const { minX, minY, W, H, inside } = m;
  const isIn = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && inside[x * H + y] === 1;
  if (w[1] === w[3]) {
    const Y = (w[1] - minY) / 10, x = Math.floor(((w[0] + w[2]) / 2 - minX) / 10);
    if (isIn(x, Y)) return x * H + Y; if (isIn(x, Y - 1)) return x * H + Y - 1;
  } else {
    const X = (w[0] - minX) / 10, y = Math.floor(((w[1] + w[3]) / 2 - minY) / 10);
    if (isIn(X, y)) return X * H + y; if (isIn(X - 1, y)) return (X - 1) * H + y;
  }
  return -1;
}
