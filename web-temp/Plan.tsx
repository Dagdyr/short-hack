import { useMemo, useRef, useState } from "react";
import type { Apartment, DecorItem, Placement, PlanCheck, RuleReport, WallChange, Id } from "@metrazh/core";
import { buildModel, rectOf, snapPoint, wallsOf } from "@metrazh/core";
import { decorGeometry, segMinus } from "./decor";
import { DecorGlyph, decorSummary } from "./decorGlyph";
import { Glyph, shortLabel } from "./furnitureGlyph";

export interface PlanProps {
  apartment: Apartment; change: WallChange | null; items: Placement[]; check: PlanCheck | null; rules?: RuleReport;
  scale: number; selected: Id | null; onSelect?: (id: Id | null) => void; onMove?: (id: Id, x: number, y: number, gesture: symbol) => void;
  wallLayer?: (toCm: (e: React.PointerEvent) => { x: number; y: number }, Y: (y: number) => number) => React.ReactNode;
  bbox: { w: number; h: number };
  roomRoles?: { room: number; role: string }[];
  showDecor?: boolean;
  decor?: DecorItem[];
}
const M = 40; // поля в см

function roomLabels(a: Apartment, roles: PlanProps["roomRoles"], change: WallChange | null, items: Placement[]) {
  if (!roles?.length) return [];
  const m = buildModel(a, wallsOf(a, change?.remove, change?.add));
  const centers = m.roomCells.map(() => ({ x: 0, y: 0 }));
  m.roomId.forEach((room, i) => {
    if (room < 0) return;
    centers[room].x += Math.floor(i / m.H) + 0.5;
    centers[room].y += i % m.H + 0.5;
  });
  // Ищем ближайшее к центру место, где подпись не уйдёт под мебель или за стену.
  const free = m.roomId.slice();
  for (const p of items) {
    const f = a.furniture.find(f => f.id === p.id);
    if (!f) continue;
    const [x0, y0, x1, y1] = rectOf(f, p);
    for (let x = Math.max(0, (x0 - m.minX) / 10); x < Math.min(m.W, (x1 - m.minX) / 10); x++) {
      for (let y = Math.max(0, (y0 - m.minY) / 10); y < Math.min(m.H, (y1 - m.minY) / 10); y++)
        free[x * m.H + y] = -1;
    }
  }
  return roles.filter(({ room, role }) => centers[room] && role).map(({ room, role }) => {
    const cx = centers[room].x / m.roomCells[room], cy = centers[room].y / m.roomCells[room];
    let x = cx, y = cy, fontSize = 34, best = Infinity;
    // Полоса высотой 40 см вмещает надпись высотой до 34 см.
    for (let row = 2; row <= m.H - 2; row++) {
      let left = 0;
      for (let col = 0; col <= m.W; col++) {
        const i = col * m.H + row;
        if (free[i - 2] === room && free[i - 1] === room && free[i] === room && free[i + 1] === room) continue;
        if (col > left) {
          const size = Math.min(34, (col - left) * 14 / role.length);
          const half = size * role.length * 0.032;
          const px = Math.max(left + half, Math.min(col - half, cx));
          const py = Math.max(row - 2 + size / 20, Math.min(row + 2 - size / 20, cy));
          const score = Math.hypot(px - cx, py - cy) + (34 - size);
          if (score < best) { best = score; x = px; y = py; fontSize = size; }
        }
        left = col + 1;
      }
    }
    return { room, role, x: m.minX + x * 10, y: m.minY + y * 10, fontSize };
  });
}

export function Plan({ apartment: a, change, roomRoles, showDecor = true, decor = [], items, check, rules, scale, selected, onSelect, onMove, bbox, wallLayer }: PlanProps) {
  const svg = useRef<SVGSVGElement>(null);
  const geometry = useMemo(() => decorGeometry(a, change, items), [a, change, items]);
  const visibleDecor = showDecor ? [...decor.filter(d => d.kind === "rug"), ...decor.filter(d => d.kind !== "rug")]
    .map(item => ({ item, warning: geometry.warning(item) })) : [];
  const rooms: PlanProps["roomRoles"] = check ? (check.rules as any).rooms : undefined;
  const labels = useMemo(() => {
    const roles = new Map(rooms?.map(r => [r.room, r]));
    if (!change) roomRoles?.forEach(r => roles.set(r.room, r));
    return roomLabels(a, [...roles.values()], change, items);
  }, [a, change, rooms, roomRoles, items]);
  const [drag, setDrag] = useState<{ id: Id; dx: number; dy: number; gesture: symbol } | null>(null);
  const H = bbox.h, Wd = bbox.w;
  const Y = (y: number) => H - y; // Y вверх -> вниз в SVG
  const toCm = (e: React.PointerEvent) => {
    const pt = svg.current!.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return { x: p.x, y: H - p.y };
  };
  function startDrag(e: React.PointerEvent, p: Placement) {
    e.stopPropagation();
    onSelect?.(p.id);
    if (!onMove) return;
    svg.current!.setPointerCapture(e.pointerId);
    const c = toCm(e);
    setDrag({ id: p.id, gesture: Symbol(), dx: c.x - p.x, dy: c.y - p.y });
  }
  const bad = new Set((check?.violations ?? []).flatMap((v) => v.items ?? []));
  const badWalls = new Set((check?.violations ?? []).flatMap((v) => v.walls ?? []));
  const removed = new Set(change?.remove ?? []);
  const outlinePts = a.outline.map(([x, y]) => x + "," + Y(y)).join(" ");
  const dims = a.outline.map(([x1, y1], i) => { const [x2, y2] = a.outline[(i + 1) % a.outline.length]; return { x1, y1, x2, y2, len: Math.abs(x2 - x1) + Math.abs(y2 - y1) }; });
  const cx = a.outline.reduce((s, p) => s + p[0], 0) / a.outline.length, cy = a.outline.reduce((s, p) => s + p[1], 0) / a.outline.length;

  return <>
    <svg ref={svg} width={(Wd + 2 * M) * scale} height={(H + 2 * M) * scale} viewBox={(-M) + " " + (-M) + " " + (Wd + 2 * M) + " " + (H + 2 * M)} className="plan"
      onPointerMove={(e) => { if (!drag || !onMove) return; const p = toCm(e); const s = snapPoint({ x: p.x - drag.dx, y: p.y - drag.dy }); onMove(drag.id, s.x, s.y, drag.gesture); }}
      onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)} onLostPointerCapture={() => setDrag(null)} onPointerDown={(e) => { if (e.target === svg.current) onSelect?.(null); }}>
      <defs><pattern id="grid" width="50" height="50" patternUnits="userSpaceOnUse"><path d="M50 0H0V50" fill="none" stroke="#E8EDF3" strokeWidth="1" /></pattern></defs>
      <polygon points={outlinePts} fill="url(#grid)" stroke="none" onPointerDown={() => onSelect?.(null)} />
      {showDecor && <g className="decor-layer" pointerEvents={wallLayer ? "none" : undefined} opacity={wallLayer ? 0.35 : 1}>
        {visibleDecor.map(({ item, warning }) => <g key={item.id} className={onMove ? "item movable" : "item"}
          onPointerDown={e => startDrag(e, item)}>
          <title>{warning ? item.name + " · " + warning : item.name}</title>
          <rect x={item.x} y={Y(item.y + item.h)} width={item.w} height={item.h} fill="transparent" />
          <DecorGlyph item={item} Y={Y} />
        </g>)}
      </g>}
      {labels.map(({ room, role, x, y, fontSize }) =>
        <text key={room} x={x} y={Y(y)} fontSize={fontSize} fontWeight={600} fill="#BBC7D8"
          textAnchor="middle" dominantBaseline="middle" pointerEvents="none">{role}</text>)}
      {/* размеры */}
      {dims.map((d, i) => { const mx = (d.x1 + d.x2) / 2, my = (d.y1 + d.y2) / 2; const horiz = d.y1 === d.y2; const ox = horiz ? 0 : (d.x1 < cx ? -22 : 22), oy = horiz ? (d.y1 < cy ? -22 : 22) : 0;
        return <text key={i} x={mx + ox} y={Y(my + oy)} className="dim" textAnchor="middle" dominantBaseline="middle" transform={horiz ? undefined : "rotate(-90 " + (mx + ox) + " " + Y(my + oy) + ")"}>{d.len}</text>; })}
      <polygon points={outlinePts} fill="none" stroke="#172033" strokeWidth={5} strokeLinejoin="miter" />
      {/* окна и вход */}
      {a.windows.map((w, i) => <g key={i}><line x1={w[0]} y1={Y(w[1])} x2={w[2]} y2={Y(w[3])} stroke="#fff" strokeWidth={7} /><line x1={w[0]} y1={Y(w[1])} x2={w[2]} y2={Y(w[3])} stroke="#0284C7" strokeWidth={6} strokeDasharray="none" opacity={0.35} /><line x1={w[0]} y1={Y(w[1])} x2={w[2]} y2={Y(w[3])} stroke="#0284C7" strokeWidth={1.5} /></g>)}
      <line x1={a.entry[0]} y1={Y(a.entry[1])} x2={a.entry[2]} y2={Y(a.entry[3])} stroke="#fff" strokeWidth={7} />
      <line x1={a.entry[0]} y1={Y(a.entry[1])} x2={a.entry[2]} y2={Y(a.entry[3])} stroke="#0F766E" strokeWidth={3} strokeDasharray="6 4" />
      {(() => { const ex = (a.entry[0] + a.entry[2]) / 2, ey = (a.entry[1] + a.entry[3]) / 2; const dx = Math.sign(cx - ex) * (a.entry[0] === a.entry[2] ? 24 : 0), dy = Math.sign(cy - ey) * (a.entry[1] === a.entry[3] ? 18 : 0);
        return <text x={ex + dx} y={Y(ey + dy)} className="lbl entry" textAnchor="middle" dominantBaseline="middle">вход</text>; })()}
      {/* стены */}
      {a.walls.map((w) => removed.has(w.id)
        ? change?.add.some(x => x.line.every((n, i) => n === w.line[i])) ? null : <line key={w.id} x1={w.line[0]} y1={Y(w.line[1])} x2={w.line[2]} y2={Y(w.line[3])} stroke="#DC2626" strokeWidth={3} strokeDasharray="10 6" />
        : <g key={w.id}>{segMinus(w.line, w.door).map((s, i) => <line key={i} x1={s[0]} y1={Y(s[1])} x2={s[2]} y2={Y(s[3])} stroke={badWalls.has(w.id) ? "#B91C1C" : w.load_bearing ? "#172033" : "#64748B"} strokeWidth={w.load_bearing ? 8 : 4} strokeLinecap="square" />)}
          {w.load_bearing && segMinus(w.line, w.door).map((s, i) => <line key={"h" + i} x1={s[0]} y1={Y(s[1])} x2={s[2]} y2={Y(s[3])} stroke="#fff" strokeWidth={2} strokeDasharray="3 5" />)}</g>)}
      {(change?.add ?? []).map((w, k) => <g key={"add" + k}>{segMinus(w.line, w.door).map((s, i) => <line key={i} x1={s[0]} y1={Y(s[1])} x2={s[2]} y2={Y(s[3])} stroke={badWalls.has("new" + (k + 1)) ? "#B91C1C" : "#15803D"} strokeWidth={5} strokeLinecap="square" />)}</g>)}
      {/* свободные зоны выбранного предмета */}
      {selected !== null && rules?.results.filter((rule) => rule.item === selected).map((rule) =>
        rule.zones.map(([x0, y0, x1, y1], i) =>
          <rect key={rule.code + ":" + i} x={x0} y={Y(y1)} width={x1 - x0} height={y1 - y0}
            fill={rule.ok ? "rgba(21,128,61,0.10)" : "rgba(180,83,9,0.12)"}
            stroke={rule.ok ? "#15803D" : "#B45309"} strokeWidth={2} strokeDasharray="8 5" pointerEvents="none" />))}
      {/* мебель */}
      <g opacity={wallLayer ? 0.35 : 1}>
      {items.map((p) => {
        const f = a.furniture.find((ff) => ff.id === p.id); if (!f) return null;
        const [x0, y0, x1, y1] = rectOf(f, p); const w = x1 - x0, h = y1 - y0;
        const isBad = bad.has(p.id), isSel = selected === p.id;
        return <g key={p.id} className={"item" + (onMove ? " movable" : "")}
          onPointerDown={e => startDrag(e, p)}>
          <rect x={x0} y={Y(y1)} width={w} height={h} rx={3}
            fill={isBad ? "#FEE2E2" : f.required ? "#DBEAFE" : "#F1F5F9"}
            stroke={isSel ? "#7C3AED" : isBad ? "#B91C1C" : f.required ? "#2563EB" : "#64748B"} strokeWidth={isSel ? 4 : 2} strokeDasharray={f.required ? undefined : "6 4"} />
          <Glyph f={f} p={p} Y={Y} />
          {(() => {
            const label = shortLabel(a, f); const sizeTxt = f.size[0] + "×" + f.size[1];
            const vertical = h > w * 1.4 && w < 70; // узкий высокий предмет — подпись вдоль
            const len = vertical ? h : w, thick = vertical ? w : h;
            const fs = Math.max(9, Math.min(17, (len - 8) / (label.length * 0.6), thick * 0.42));
            const two = thick >= fs * 2.6 && len >= sizeTxt.length * fs * 0.5;
            const cxl = x0 + w / 2, cyl = Y(y0 + h / 2);
            return <g transform={vertical ? "rotate(-90 " + cxl + " " + cyl + ")" : undefined}>
              <text x={cxl} y={two ? cyl - fs * 0.45 : cyl} className="lbl" textAnchor="middle" dominantBaseline="middle" fontSize={fs}>{label}</text>
              {two && <text x={cxl} y={cyl + fs * 0.75} className="lbl size" textAnchor="middle" dominantBaseline="middle" fontSize={fs * 0.72}>{sizeTxt}</text>}
            </g>;
          })()}
          <title>{`${f.name} ${f.size.join("×")} см${f.required ? " (обязательный)" : ""}`}</title>
        </g>;
      })}
      </g>
      {/* За рамку можно вытянуть даже полностью закрытый мебелью предмет. */}
      {visibleDecor.map(({ item, warning }) => {
        const active = item.id === selected;
        if (!warning && !active) return null;
        const pad = warning ? 5 : 0;
        return <g key={item.id} className={onMove ? "item movable" : "item"} fill="none"
          pointerEvents={wallLayer ? "none" : "stroke"} onPointerDown={e => startDrag(e, item)}>
          <title>{warning ? item.name + " · " + warning : item.name}</title>
          {warning && <rect x={item.x} y={Y(item.y + item.h)} width={item.w} height={item.h} stroke="#B91C1C" strokeWidth={4} />}
          {active && <rect x={item.x - pad} y={Y(item.y + item.h) - pad} width={item.w + 2 * pad} height={item.h + 2 * pad} stroke="#7C3AED" strokeWidth={4} />}
        </g>;
      })}
      {wallLayer?.(toCm, Y)}
    </svg>
    {showDecor && <div className="small decor-summary">Декор: {decorSummary(decor) || "нет предметов"}</div>}
  </>;
}
