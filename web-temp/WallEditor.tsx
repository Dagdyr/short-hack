import { useRef, useState } from "react";
import { snapPoint, wallsOf, type AddedWall, type Seg, type WallChange, type WallSpec } from "@metrazh/core";
import { Plan, type PlanProps } from "./Plan";
import { axisLine, isWallIssue, lengthCm, newWallId, offsetCm, replaceWall, shiftWall, vertical, withDoor, type Point } from "./walls";

interface EditorProps {
  plan: PlanProps & { change: WallChange };
  onChange: (change: WallChange, gesture?: symbol) => void;
  onReset: () => void;
  onSolve: () => void;
  busy: boolean;
  reason?: string;
}

function DoorField({ label, value, min, max, commit }: {
  label: string; value: number; min: number; max: number; commit: (n: number, gesture: symbol) => void;
}) {
  const gesture = useRef(Symbol());
  const [input, setInput] = useState<string | null>(null);
  return <label>{label}
    <input type="number" min={min} max={max} step={10} required value={input ?? value}
      onFocus={() => { gesture.current = Symbol(); }}
      onChange={e => {
        const field = e.currentTarget;
        setInput(field.value);
        if (field.validity.valid && field.valueAsNumber !== value) commit(field.valueAsNumber, gesture.current);
      }}
      onBlur={() => setInput(null)}
      onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />
  </label>;
}

export function WallEditor({ plan, onChange, onReset, onSolve, busy, reason }: EditorProps) {
  const { apartment: a, change, check } = plan;
  const [selected, select] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [start, setStart] = useState<Point | null>(null);
  const [error, setError] = useState("");
  const walls = wallsOf(a, change.remove, change.add);
  const active = walls.find(w => w.id === selected);
  const full = change.add.length >= 3;
  const issues = check?.violations.filter(isWallIssue) ?? [];
  const bad = new Set(issues.flatMap(v => v.walls ?? []));
  const choose = (id: string | null) => {
    select(id); setDrawing(false); setStart(null); setError("");
  };
  function draw(p: Point) {
    if (full) return;
    if (!start) { setStart(p); return; }
    const line = axisLine(start, p);
    if (lengthCm(line) < 120) {
      setError("Для проёма 90 см с отступами 20 и 10 см нужна длина от 120 см. Укажите конец дальше.");
      return;
    }
    onChange({ ...change, add: [...change.add, withDoor(line)] });
    choose(newWallId(change.add.length));
  }
  function update(base: WallChange, w: WallSpec, replacement: AddedWall, gesture?: symbol) {
    if (!w.added && w.door && w.door.every((n, i) => replacement.door[i] === n)) {
      if (base !== change) { onChange(base, gesture); select(w.id); }
      return;
    }
    const next = replaceWall(base, w, replacement);
    if (next) { onChange(next.change, gesture); select(next.id); }
  }
  function doorControls(w: WallSpec) {
    const length = lengthCm(w.line);
    const max = Math.min(120, length - 20);
    if (!w.added && full) return <div className="warn">Для замены проёма освободите место в списке новых перегородок.</div>;
    if (max < 80) return <div className="warn">Стена слишком короткая для проёма с отступами.</div>;
    if (!w.door) return <button className="btn tiny" onClick={() => update(change, w, withDoor(w.line, 20, Math.min(90, max)))}>Добавить проём</button>;
    const width = lengthCm(w.door), offset = offsetCm(w.line, w.door);
    return <div className="door-fields">
      <DoorField label="Ширина проёма, см" value={width} min={80} max={max}
        commit={(n, gesture) => update(change, w, withDoor(w.line, offset, n), gesture)} />
      <DoorField label={vertical(w.line) ? "Отступ снизу, см" : "Отступ слева, см"} value={offset} min={10} max={length - width - 10}
        commit={(n, gesture) => update(change, w, withDoor(w.line, n, width), gesture)} />
    </div>;
  }
  return <>
    <div className="row small wall-tools">
      <button className="btn tiny" aria-pressed={drawing} disabled={full || busy} onClick={() => {
        choose(null); setDrawing(!drawing);
      }}>{drawing ? "Отменить рисование" : "+ Перегородка"}</button>
      <span>Новых стен {change.add.length} из 3</span>
    </div>
    <div className="small wall-hint">{drawing
      ? (start ? "Укажите конец перегородки. Минимальная длина 120 см." : "Укажите начало перегородки на плане. Шаг сетки 10 см.")
      : "Тяните синий проём вдоль стены, новую перегородку — поперёк."}</div>
    {error && <div className="small err" role="alert">{error}</div>}
    <Plan {...plan} selected={null} onMove={undefined} onSelect={undefined}
      wallLayer={(toCm, Y) => <WallLayer bbox={plan.bbox} {...{ walls, change, selected, drawing, start, busy, choose, update, draw, toCm, Y }} />} />
    <fieldset className="wall-panel" disabled={busy}>
      {a.walls.map(w => {
        const removed = change.remove.includes(w.id);
        return <div className="wall-row" key={w.id}>
          <button className="wall-name" disabled={removed || w.load_bearing} aria-pressed={selected === w.id}
            onClick={() => choose(w.id)}>
            <span className={removed ? "removed" : bad.has(w.id) ? "err" : ""}>Стена {w.id}</span> · {lengthCm(w.line)} см
          </button>
          {w.load_bearing ? <b>Несущая</b> : <button className="btn tiny" onClick={() => {
            // При возврате исходного проёма убираем его замену на той же линии.
            onChange(removed ? {
              remove: change.remove.filter(id => id !== w.id),
              add: change.add.filter(x => x.line.some((n, i) => n !== w.line[i])),
            } : { ...change, remove: [...change.remove, w.id] });
            choose(removed ? w.id : null);
          }}>{removed ? "Вернуть" : "Убрать"}</button>}
        </div>;
      })}
      {change.add.map((w, i) => {
        const id = newWallId(i);
        return <div className="wall-row" key={id}>
          <button className="wall-name" aria-pressed={selected === id} onClick={() => choose(id)}>
            <span className={bad.has(id) ? "err" : ""}>Перегородка {i + 1}</span> · {lengthCm(w.line)} см
          </button>
          <button className="btn tiny" onClick={() => {
            onChange({ ...change, add: change.add.filter((_, j) => i !== j) }); choose(null);
          }}>Удалить</button>
        </div>;
      })}
      {active && !active.load_bearing && !drawing && <>
        {doorControls(active)}
        {!active.added && !full && <div className="small">Изменение проёма заменит стену новой перегородкой.</div>}
      </>}
      <div className="violations" aria-live="polite">
        {[...new Set(issues.map(v => v.message))].map(message => <div key={message}>✗ {message}</div>)}
        {reason && <div role="alert">{reason}</div>}
      </div>
      <div className="row">
        <button className="btn primary" disabled={!!issues.length || drawing} onClick={onSolve}>
          {busy ? "Расставляем мебель…" : "Расставить мебель под мои стены"}
        </button>
        <button className="btn tiny" onClick={() => { choose(null); onReset(); }}>Вернуть стены авторасчёта</button>
      </div>
    </fieldset>
  </>;
}

interface LayerProps {
  bbox: PlanProps["bbox"];
  walls: WallSpec[]; change: WallChange; selected: string | null;
  drawing: boolean; start: Point | null; busy: boolean;
  choose: (id: string | null) => void;
  update: (base: WallChange, w: WallSpec, replacement: AddedWall, gesture: symbol) => void;
  draw: (point: Point) => void;
  toCm: (e: React.PointerEvent) => Point;
  Y: (y: number) => number;
}

function WallLayer({ bbox, walls, change, selected, drawing, start, busy, choose, update, draw, toCm, Y }: LayerProps) {
  const [cursor, setCursor] = useState<Point | null>(null);
  const layer = useRef<SVGGElement>(null);
  const drag = useRef<{
    wall: WallSpec; change: WallChange; door: boolean; origin: Point; delta: number; gesture: symbol;
  } | null>(null);
  function begin(e: React.PointerEvent, w: WallSpec, door: boolean) {
    if (busy || !e.isPrimary || e.button !== 0) return;
    choose(w.id);
    if (!w.door || (!w.added && (!door || change.add.length >= 3))) return;
    // Захват на группе сохраняется при превращении исходной стены в новую.
    layer.current!.setPointerCapture(e.pointerId);
    drag.current = { wall: w, change, door, origin: toCm(e), delta: 0, gesture: Symbol() };
  }
  function move(e: React.PointerEvent) {
    if (busy || !e.isPrimary) return;
    const p = toCm(e);
    if (drawing) { setCursor(snapPoint(p)); return; }
    const d = drag.current;
    if (!d || !d.wall.door) return;
    const { line, door } = d.wall;
    const diff = snapPoint({ x: p.x - d.origin.x, y: p.y - d.origin.y });
    const vert = vertical(line);
    let delta = vert === d.door ? diff.y : diff.x;
    // При захвате указатель может уйти за границы SVG. Оставляем стену доступной.
    const position = vert ? line[0] : line[1];
    const offset = offsetCm(line, door);
    const min = d.door ? 10 - offset : -position;
    const max = d.door ? lengthCm(line) - lengthCm(door) - 10 - offset : (vert ? bbox.w : bbox.h) - position;
    delta = Math.max(min, Math.min(max, delta));
    if (delta === d.delta) return;
    d.delta = delta;
    const next = d.door ? withDoor(line, offset + delta, lengthCm(door))
      : shiftWall({ line, door }, delta);
    update(d.change, d.wall, next, d.gesture);
  }
  const coords = (s: Seg) => ({ x1: s[0], y1: Y(s[1]), x2: s[2], y2: Y(s[3]) });
  return <g ref={layer} className="wall-layer" onPointerMove={move}
    onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
    onLostPointerCapture={() => { drag.current = null; }}>
    <rect x={-40} y={-40} width={bbox.w + 80} height={bbox.h + 80} fill="transparent" cursor={drawing ? "crosshair" : "default"}
      onPointerDown={e => {
        if (busy || !e.isPrimary || e.button !== 0) return;
        if (drawing) { const p = snapPoint(toCm(e)); setCursor(p); draw(p); }
        else choose(null);
      }} />
    {drawing ? <g pointerEvents="none" stroke="#2457D6">
      {start && cursor && <line {...coords(axisLine(start, cursor))} strokeWidth={5} strokeDasharray="10 5" />}
      {start && <circle cx={start.x} cy={Y(start.y)} r={7} fill="#2457D6" />}
      {cursor && <circle cx={cursor.x} cy={Y(cursor.y)} r={6} fill="white" strokeWidth={3} />}
    </g> : walls.filter(w => !w.load_bearing).map(w => {
      const vert = vertical(w.line);
      const movableDoor = w.added || change.add.length < 3;
      return <g key={w.id}>
        <line {...coords(w.line)} stroke={selected === w.id ? "#2457D632" : "transparent"} strokeWidth={22}
          cursor={w.added ? (vert ? "ew-resize" : "ns-resize") : "pointer"} onPointerDown={e => begin(e, w, false)} />
        {w.door && <>
          <line {...coords(w.door)} stroke="#2457D6" strokeWidth={5} strokeDasharray="7 4" pointerEvents="none" />
          <circle cx={(w.door[0] + w.door[2]) / 2} cy={Y((w.door[1] + w.door[3]) / 2)} r={8}
            fill="#2457D6" stroke="white" strokeWidth={2} pointerEvents="none" />
          <line {...coords(w.door)} stroke="transparent" strokeWidth={30}
            cursor={movableDoor ? (vert ? "ns-resize" : "ew-resize") : "pointer"} onPointerDown={e => begin(e, w, true)} />
        </>}
      </g>;
    })}
  </g>;
}
