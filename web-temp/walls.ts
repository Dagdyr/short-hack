import { validate, wallsOf, type AddedWall, type Apartment, type Placement, type Seg, type Violation, type WallChange, type WallSpec } from "@metrazh/core";

export type Point = { x: number; y: number };
export const vertical = (s: Seg) => s[0] === s[2];
export const lengthCm = (s: Seg) => s[2] - s[0] + s[3] - s[1];
export const offsetCm = (line: Seg, door: Seg) => door[0] - line[0] + door[1] - line[1];
export const newWallId = (i: number) => "new" + (i + 1); // как в wallsOf
export const isWallIssue = (v: Violation) => v.code.startsWith("WALL_") || v.code.startsWith("REMODEL_");

export function checkDraft(a: Apartment, change: WallChange | null, items: Placement[]) {
  const check = validate(a, change, items);
  if (!change) return check;
  // validate проверяет конечный план. Для remodel нужно также сравнить его с исходным.
  const geometry = (walls: WallSpec[]) => walls.map(w => JSON.stringify([w.line, w.door])).sort().join("|");
  const walls = wallsOf(a, change.remove, change.add);
  if (geometry(walls) === geometry(a.walls)) {
    check.violations.push({ code: "REMODEL_NO_CHANGE", message: "Для перепланировки измените хотя бы одну стену или проём.",
      walls: walls.filter(w => w.added).map(w => w.id) });
    check.ok = false;
  }
  return check;
}

export function axisLine(a: Point, b: Point): Seg {
  return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)
    ? [Math.min(a.x, b.x), a.y, Math.max(a.x, b.x), a.y]
    : [a.x, Math.min(a.y, b.y), a.x, Math.max(a.y, b.y)];
}

export function withDoor(line: Seg, offset = 20, width = 90): AddedWall {
  const start = Math.max(10, Math.min(offset, lengthCm(line) - width - 10));
  const [x, y] = line;
  const door: Seg = vertical(line)
    ? [x, y + start, x, y + start + width]
    : [x + start, y, x + start + width, y];
  return { line, door };
}

export function shiftWall(w: AddedWall, delta: number): AddedWall {
  const shift = ([x, y, x2, y2]: Seg): Seg => vertical(w.line)
    ? [x + delta, y, x2 + delta, y2] : [x, y + delta, x2, y2 + delta];
  return { line: shift(w.line), door: shift(w.door) };
}

// Изменение исходного проёма заменяет стену, дальнейшие правки меняют ту же копию.
export function replaceWall(change: WallChange, wall: WallSpec, replacement: AddedWall) {
  if (wall.load_bearing || (!wall.added && change.add.length >= 3)) return null;
  if (wall.added) {
    const add = change.add.map((w, i) => newWallId(i) === wall.id ? replacement : w);
    return { change: { ...change, add }, id: wall.id };
  }
  return {
    change: { remove: [...change.remove, wall.id], add: [...change.add, replacement] },
    id: newWallId(change.add.length),
  };
}
