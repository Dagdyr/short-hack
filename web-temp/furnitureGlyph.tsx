import type React from "react";
import { kindOf, type FurnitureKind, type Furniture, type Placement, type Apartment } from "@metrazh/core";

const SHORT: Record<FurnitureKind, string> = { double_bed: "Кровать", bed: "Кровать", sofa: "Диван", armchair: "Кресло", chair: "Стул", wardrobe: "Шкаф", shelf: "Стеллаж", piano: "Пианино", dresser: "Комод", dining_table: "Обед. стол", desk: "Стол", other: "" };

/** Короткая понятная подпись; одинаковые предметы нумеруются (Стол 1, Стол 2). */
export function shortLabel(apt: Apartment, f: Furniture): string {
  const k = kindOf(f.name);
  let base = SHORT[k] || f.name;
  if (/длинн/i.test(f.name) && k === "desk") base = "Длинный стол";
  if (/рабоч/i.test(f.name) && k === "desk" && !/длинн/i.test(f.name)) base = "Раб. стол";
  const same = apt.furniture.filter((x) => (SHORT[kindOf(x.name)] || x.name) === (SHORT[k] || f.name));
  if (same.length > 1) base += " " + (same.indexOf(f) + 1);
  return base;
}

/** Значок предмета в его собственной системе координат (ширина u, глубина v, «спинка» у v = depth), переведённый в план. */
export function Glyph({ f, p, Y }: { f: Furniture; p: Placement; Y: (y: number) => number }) {
  const [w, d] = f.size;
  const toW = (u: number, v: number): [number, number] => {
    switch (p.angle) {
      case 90: return [p.x + (d - v), p.y + u];
      case 180: return [p.x + w - u, p.y + d - v];
      case 270: return [p.x + v, p.y + w - u];
      default: return [p.x + u, p.y + v];
    }
  };
  const R = (u0: number, v0: number, u1: number, v1: number, extra: object = {}, key?: string | number) => {
    const [ax, ay] = toW(u0, v0), [bx, by] = toW(u1, v1);
    return <rect key={key} x={Math.min(ax, bx)} y={Y(Math.max(ay, by))} width={Math.abs(bx - ax)} height={Math.abs(by - ay)} {...extra} />;
  };
  const L = (u0: number, v0: number, u1: number, v1: number, key?: string | number) => {
    const [ax, ay] = toW(u0, v0), [bx, by] = toW(u1, v1);
    return <line key={key} x1={ax} y1={Y(ay)} x2={bx} y2={Y(by)} />;
  };
  const k = kindOf(f.name);
  const s: React.ReactElement[] = [];
  if (k === "double_bed" || k === "bed") {
    const pw = k === "double_bed" ? w * 0.38 : w * 0.7, ph = Math.min(30, d * 0.15);
    if (k === "double_bed") { s.push(R(w * 0.08, d - 8 - ph, w * 0.08 + pw, d - 8, { rx: 5 }, 1)); s.push(R(w * 0.54, d - 8 - ph, w * 0.54 + pw, d - 8, { rx: 5 }, 2)); }
    else s.push(R((w - pw) / 2, d - 8 - ph, (w + pw) / 2, d - 8, { rx: 5 }, 1));
    s.push(L(0, d * 0.62, w, d * 0.62, 3)); s.push(L(0, d * 0.62 - 6, w, d * 0.62 - 6, 4));
  } else if (k === "sofa" || k === "armchair" || k === "chair") {
    const back = d * (k === "chair" ? 0.2 : 0.28), arm = k === "chair" ? 0 : Math.min(w * 0.14, 18);
    s.push(R(0, d - back, w, d, { rx: 4 }, 1));
    if (arm) { s.push(R(0, 0, arm, d - back, { rx: 4 }, 2)); s.push(R(w - arm, 0, w, d - back, { rx: 4 }, 3)); }
    if (k === "sofa") s.push(L(w / 2, 0, w / 2, d - back, 4));
  } else if (k === "wardrobe") {
    s.push(L(w / 2, 4, w / 2, d - 4, 1)); s.push(L(w / 2 - 8, d * 0.25, w / 2 - 8, d * 0.45, 2)); s.push(L(w / 2 + 8, d * 0.25, w / 2 + 8, d * 0.45, 3));
  } else if (k === "shelf") {
    for (let i = 1; i < 4; i++) s.push(L((w * i) / 4, 3, (w * i) / 4, d - 3, i));
  } else if (k === "piano") {
    s.push(R(4, 4, w - 4, d * 0.32, {}, 0));
    for (let u = 14; u < w - 6; u += 10) s.push(L(u, 4, u, d * 0.32, u));
  } else if (k === "dresser") {
    s.push(L(w / 3, 3, w / 3, d - 3, 1)); s.push(L((2 * w) / 3, 3, (2 * w) / 3, d - 3, 2));
  } else if (k === "dining_table") {
    s.push(R(8, 8, w - 8, d - 8, { rx: Math.min(w, d) / 2 - 8 }, 1));
  } else if (k === "desk") {
    s.push(R(6, 6, w - 6, d - 6, { rx: 2 }, 1));
  }
  return <g className="glyph">{s}</g>;
}
