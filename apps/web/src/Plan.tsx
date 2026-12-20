import { axisLine, lengthCm, withDoor, type Point } from '../../../web-temp/walls'
import { decorGeometry } from '../../../web-temp/decor'
import { geometry, placements, toInput } from './api'
import { useEffect, useId, useRef, useState, type PointerEvent } from 'react'
import { Fixtures } from './Fixtures'
import {
  clamp,
  displayName,
  footprint,
  size,
  snap,
  translateWall,
  moveOpening,
  walls,
  type Apartment,
  type Furniture,
  type Layout,
  type Line,
  type Selection,
  type Wall,
} from './model'
import type { Check } from './api'

import { Art } from './FurnitureArt'
export function Thumb({ f }: { f: Furniture }) {
  const [w, h] = f.size
  return (
    <svg className="thumb" viewBox={'0 0 ' + w + ' ' + h}>
      {f.photo ? (
        <image href={f.photo} width={w} height={h} preserveAspectRatio="xMidYMid meet" />
      ) : (
        <Art f={f} w={w} h={h} />
      )}
    </svg>
  )
}
type Props = {
  apt: Apartment
  layout: Layout
  editor?: boolean
  editableWalls?: boolean
  drawing?: boolean
  finishDraw?: () => void
  selected?: Selection
  check?: Check
  labels?: boolean
  select?: (s: Selection) => void
  commit?: (v: Layout, label: string) => void
  edit?: (id: string) => void
}
type Drag = {
  opening: boolean
  target: NonNullable<Selection>
  origin: DOMPoint
  initial: Layout
  preview: Layout
}
function d([x, y, u, v]: Line, H: number) {
  return 'M' + x + ' ' + (H - y) + 'L' + u + ' ' + (H - v)
}
function wallPath(w: Wall, H: number) {
  const [x, y, u, v] = w.line,
    b = w.door
  return b ? d([x, y, b[0], b[1]], H) + d([b[2], b[3], u, v], H) : d(w.line, H)
}
export function Plan({
  apt: a,
  layout,
  editor,
  editableWalls,
  drawing,
  finishDraw,
  selected,
  select,
  commit,
  edit,
  check,
  labels,
}: Props) {
  const [W, H] = size(a),
    studio = a.studio,
    id = useId().replace(/:/g, '')
  const ref = useRef<SVGSVGElement>(null),
    drag = useRef<Drag | null>(null)
  const [start, setStart] = useState<Point>()
  const [end, setEnd] = useState<Point>()
  const [preview, setPreview] = useState<Layout>()
  useEffect(() => {
    if (!drawing) {
      setStart(undefined)
      setEnd(undefined)
    }
  }, [drawing])
  const v = preview ?? layout
  const point = (e: PointerEvent) =>
    new DOMPoint(e.clientX, e.clientY).matrixTransform(ref.current!.getScreenCTM()!.inverse())
  function begin(e: PointerEvent, target: NonNullable<Selection>, opening = false) {
    if (!editor || e.button !== 0) return
    e.stopPropagation()
    select?.(target)
    if (target.kind === 'wall' && !editableWalls) return
    if (target.kind === 'wall') ref.current!.setPointerCapture(e.pointerId)
    else e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { opening, target, origin: point(e), initial: layout, preview: layout }
  }
  function move(e: PointerEvent) {
    const g = drag.current
    if (!g) return
    const p = point(e),
      dx = snap(p.x - g.origin.x),
      dy = snap(g.origin.y - p.y)
    if (g.target.kind === 'wall')
      g.preview = (g.opening ? moveOpening : translateWall)(a, g.initial, g.target.id, dx, dy)
    else if (g.target.kind === 'decor') {
      const decor = g.initial.decor?.map((d) =>
        d.id === g.target.id ? { ...d, x: clamp(d.x + dx, 0, W - d.w), y: clamp(d.y + dy, 0, H - d.h) } : d,
      )
      g.preview = dx || dy ? { ...g.initial, decor } : g.initial
    } else {
      const items = g.initial.items.map((i) => {
        if (i.id !== g.target.id) return i
        const [w, h] = footprint(a.furniture.find((f) => f.id === i.id)!, i.angle)
        return { ...i, x: clamp(i.x + dx, 0, W - w), y: clamp(i.y + dy, 0, H - h) }
      })
      g.preview = dx || dy ? { ...g.initial, items } : g.initial
    }
    setPreview(g.preview)
  }
  function finish(cancel = false) {
    const g = drag.current
    drag.current = null
    setPreview(undefined)
    if (cancel || !g || g.initial === g.preview) return
    commit?.(
      g.preview,
      g.target.kind === 'item'
        ? 'Перемещение · ' + displayName(a, g.target.id)
        : g.target.kind === 'decor'
          ? 'Перемещение декора'
          : g.opening
            ? 'Перенос проёма'
            : 'Сдвиг перегородки',
    )
    if (g.target.kind === 'wall' && !g.target.id.startsWith('@new'))
      select?.({ kind: 'wall', id: '@new' + ((g.preview.add?.length ?? 1) - 1) })
  }
  const points = a.outline.map(([x, y]) => x + ',' + (H - y)).join(' ')
  const pad = studio && !editor ? 10 : editor ? 48 : 30
  const fs = Math.max(W, H) / 40
  const dim = (n: number) => (studio ? (n * 10).toLocaleString('ru') + ' мм' : n + ' см')
  const chosen = (kind: string, key: string) => selected?.kind === kind && selected.id === key
  const part = walls(a, v)
  const selectedWall =
    part.find((w) => chosen('wall', w.id)) ?? (drag.current?.target.kind === 'wall' ? part.at(-1) : undefined)
  const decor =
    !v.hideDecor && v.decor?.length
      ? decorGeometry(toInput(a), v.add || v.remove ? geometry(v) : null, placements(v))
      : undefined
  const gridPoint = (e: PointerEvent) => {
    const p = point(e)
    return { x: clamp(snap(p.x), 0, W), y: clamp(snap(H - p.y), 0, H) }
  }
  const draft = start && end ? axisLine(start, end) : undefined
  return (
    <svg
      className="plan"
      ref={ref}
      viewBox={[-pad, -pad, W + 2 * pad, H + pad + (editor ? 12 : pad)].join(' ')}
      aria-label={'План · ' + a.name}
      onPointerDown={() => select?.(null)}
      onPointerMove={move}
      onPointerUp={() => finish()}
      onPointerCancel={() => finish(true)}
    >
      <defs>
        <clipPath id={id + 'floor'}>
          <polygon points={points} />
        </clipPath>
        <pattern id={id + 'grid'} width="50" height="50" patternUnits="userSpaceOnUse">
          <path d="M50 0H0V50" stroke="#574833" opacity=".22" fill="none" />
        </pattern>
      </defs>
      {studio ? (
        <Fixtures />
      ) : (
        <g clipPath={'url(#' + id + 'floor)'}>
          <rect width={W} height={H} fill="#fff9ef" />
          <svg
            width={W}
            height={H}
            viewBox="0 0 1220 690"
            preserveAspectRatio="none"
            overflow="hidden"
            opacity=".48"
          >
            <image href="/material.png" width="1536" height="1024" />
          </svg>
        </g>
      )}
      {labels && <polygon points={points} fill={'url(#' + id + 'grid)'} />}
      {(!studio || editor) && (
        <g className="dimensions" fill="#5d625f" textAnchor="middle" fontSize={editor ? Math.min(16, fs) : fs}>
          {editor && (
            <path
              d={`M0 -22v-14m0 7H${W / 2 - 60}m120 0H${W}m0 -7v14 M-22 0h-14m7 0V${H / 2 - 56}m0 112V${H}m-7 0h14`}
              stroke="#a5a59c"
              fill="none"
            />
          )}
          <text x={W / 2} y={editor ? -23 : -13}>
            {dim(W)}
          </text>
          <text transform={`translate(${editor ? -24 : -13} ${H / 2}) rotate(-90)`}>{dim(H)}</text>
        </g>
      )}
      <polygon points={points} stroke="#323531" fill="none" strokeWidth={studio ? 13 : 9} />
      <path d={d(a.entry, H)} stroke="#f8f6ee" strokeWidth="15" />
      {!studio && (
        <>
          <path d={d(a.entry, H)} stroke="#017974" strokeDasharray="7 4" strokeWidth="5" />
          <text
            x={(a.entry[0] + a.entry[2]) / 2}
            y={clamp(H - (a.entry[1] + a.entry[3]) / 2 + 22, 16, editor ? H - 12 : H + 22)}
            textAnchor="middle"
            fontSize={fs}
            stroke="#fff9ef"
            strokeWidth="3"
            paintOrder="stroke"
            fill="#226346"
            fontWeight="700"
          >
            вход
          </text>
        </>
      )}
      {a.windows.map((l, i) => (
        <g key={i}>
          <path d={d(l, H)} stroke="#6b93a5" strokeWidth="14" />
          <path d={d(l, H)} stroke="#d3effc" strokeWidth="11" />
          <path d={d(l, H)} stroke="#668596" strokeWidth="1.6" />
          {l[1] === l[3] && (
            <path d={`M${(l[0] + l[2]) / 2} ${H - l[1] - 6}v12`} stroke="#668596" strokeWidth="2" />
          )}
        </g>
      ))}
      {a.walls
        .filter((w) => v.remove?.includes(w.id))
        .map((w) => (
          <path key={w.id} d={wallPath(w, H)} stroke="#b53e2d" strokeDasharray="9 6" strokeWidth="4" />
        ))}
      {part.map((w, i) => {
        const active = selectedWall === w,
          key = w.id
        const color = check?.errors.some((e) => e.ids.includes(key))
          ? '#b91c1c'
          : active
            ? w.load_bearing
              ? '#ae522c'
              : '#2844dc'
            : w.load_bearing
              ? '#323531'
              : key.startsWith('@new')
                ? '#187548'
                : '#86857d'
        const name = w.load_bearing ? 'Несущая стена' : 'Перегородка'
        return (
          <g
            key={i}
            role={editor ? 'button' : undefined}
            tabIndex={editor ? 0 : undefined}
            className="wallTarget"
            aria-label={name + ' ' + (i + 1)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') select?.({ kind: 'wall', id: key })
            }}
            onPointerDown={(e) => begin(e, { kind: 'wall', id: key })}
            style={{
              cursor: editor
                ? !editableWalls || w.load_bearing
                  ? 'not-allowed'
                  : w.line[0] === w.line[2]
                    ? 'ew-resize'
                    : 'ns-resize'
                : undefined,
            }}
          >
            <title>{name}</title>
            <path d={wallPath(w, H)} stroke={color} strokeWidth={w.load_bearing ? 13 : 9} />
            <path d={wallPath(w, H)} stroke="transparent" strokeWidth="25" />
          </g>
        )
      })}
      {decor &&
        [...(v.decor ?? [])]
          .sort((a, b) => Number(b.kind === 'rug') - Number(a.kind === 'rug'))
          .map((item) => {
            const { id, x, y, w, h, kind } = item
            const warning = decor.warning(item),
              active = chosen('decor', id)
            return (
              <g
                key={'decor-' + id}
                transform={`translate(${x} ${H - y - h})`}
                onPointerDown={(e) => begin(e, { kind: 'decor', id })}
                role={editor ? 'button' : undefined}
                aria-label={item.name}
                className={editor ? 'movable' : ''}
              >
                <title>
                  {item.name}
                  {warning ? ' · ' + warning : ''}
                </title>
                {kind === 'plant' ? (
                  <g transform={`translate(${w / 2} ${h / 2})`}>
                    {[0, 60, 120, 180, 240, 300].map((i) => (
                      <ellipse
                        key={i}
                        transform={'rotate(' + i + ')'}
                        cy={h / 4}
                        rx={w / 6}
                        ry={h / 4}
                        fill={i % 120 ? '#70805a' : '#536b4c'}
                      />
                    ))}
                  </g>
                ) : kind === 'floor_lamp' ? (
                  <circle
                    cx={w / 2}
                    cy={h / 2}
                    r={Math.min(w, h) / 2 - 1}
                    fill="#fff5ce"
                    stroke="#998453"
                    strokeWidth="2"
                  />
                ) : (
                  <rect
                    width={w}
                    height={h}
                    fill={kind === 'rug' ? '#ccc5b4' : kind === 'tv_stand' ? '#665446' : '#be9876'}
                    rx="5"
                    stroke={kind === 'rug' ? '#e1d8c8' : '#937854'}
                    strokeWidth="3"
                    strokeDasharray={kind === 'rug' ? '4 3' : undefined}
                  />
                )}
                <rect
                  width={w}
                  height={h}
                  rx="4"
                  fill="transparent"
                  stroke={warning ? '#b91c1c' : active ? '#8855cb' : 'none'}
                  strokeWidth="3"
                />
              </g>
            )
          })}
      {v.items.map((item) => {
        const f = a.furniture.find((x) => x.id === item.id)
        if (!f) return null
        const [w, h] = footprint(f, item.angle),
          [fw, fh] = f.size
        const x = item.x,
          y = H - item.y - h,
          active = chosen('item', item.id)
        const invalid = check?.errors.some((e) => e.ids.includes(item.id))
        const name = displayName(a, item.id)
        return (
          <g
            key={item.id}
            transform={`translate(${x} ${y})`}
            onPointerDown={(e) => begin(e, { kind: 'item', id: item.id })}
            onDoubleClick={() => edit?.(item.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') select?.({ kind: 'item', id: item.id })
            }}
            className={editor ? 'movable' : ''}
          >
            <title>
              {name} · {fw} × {fh} см
            </title>
            <g
              transform={`translate(${w / 2} ${h / 2}) rotate(${-item.angle}) translate(${-fw / 2} ${-fh / 2})`}
              className="symbol"
            >
              <Art f={f} w={fw} h={fh} />
            </g>
            <rect
              role={editor ? 'button' : undefined}
              tabIndex={editor ? 0 : undefined}
              aria-label={name}
              x="-3"
              y="-3"
              width={w + 6}
              height={h + 6}
              rx="8"
              fill="transparent"
              stroke={invalid ? '#b91c1c' : active ? '#2844dc' : labels ? '#53594e' : 'none'}
              strokeWidth={active || invalid ? 2.5 : 1}
              strokeDasharray={!active && !f.required ? '5 4' : undefined}
            />
            {active &&
              [-3, w + 3].map((cx) =>
                [-3, h + 3].map((cy) => (
                  <circle
                    key={cx + ':' + cy}
                    cx={cx}
                    cy={cy}
                    r="4"
                    fill="white"
                    stroke="#2844dc"
                    strokeWidth="1.8"
                  />
                )),
              )}
            {labels && (
              <g
                transform={`translate(${w / 2} ${h / 2}) rotate(${h > w ? -90 : 0})`}
                textAnchor="middle"
                fontWeight="750"
                fontSize={Math.min(15, (Math.max(w, h) * 1.6) / name.length, Math.min(w, h) * 0.38)}
                stroke="white"
                strokeWidth="4"
                paintOrder="stroke"
              >
                <text y="-2">{name}</text>
                <text y="14">
                  {fw} × {fh}
                </text>
              </g>
            )}
          </g>
        )
      })}
      {editor &&
        editableWalls &&
        selectedWall &&
        !selectedWall.load_bearing &&
        (() => {
          const [x, y, r, t] = selectedWall.line
          const direction = x === r ? 90 : 0
          return (
            <g
              className="arrows"
              transform={`translate(${(x + r) / 2} ${H - (y + t) / 2}) rotate(${direction})`}
              onPointerDown={(e) => begin(e, { kind: 'wall', id: selectedWall.id })}
              style={{ cursor: direction ? 'ew-resize' : 'ns-resize' }}
            >
              <rect x="-18" y="-41" width="36" height="82" fill="transparent" />
              {[0, 180].map((k) => (
                <g key={k} transform={`rotate(${k})`}>
                  <path d="M0 -10V-34M-8 -26L0 -34L8 -26" fill="none" stroke="white" strokeWidth="6" />
                  <path
                    d="M0 -10V-34M-8 -26L0 -34L8 -26"
                    fill="none"
                    stroke="#2844dc"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  />
                </g>
              ))}
            </g>
          )
        })()}
      {editor && editableWalls && selectedWall?.door && !selectedWall.load_bearing && (
        <g
          className="doorHandle"
          onPointerDown={(e) => begin(e, { kind: 'wall', id: selectedWall.id }, true)}
          style={{ cursor: selectedWall.line[0] === selectedWall.line[2] ? 'ns-resize' : 'ew-resize' }}
        >
          <title>Перетащите проём вдоль стены</title>
          <path d={d(selectedWall.door, H)} stroke="#2844dc" strokeWidth="2" strokeDasharray="4 4" />
          <circle
            cx={(selectedWall.door[0] + selectedWall.door[2]) / 2}
            cy={H - (selectedWall.door[1] + selectedWall.door[3]) / 2}
            r="7"
            stroke="white"
            fill="#2844dc"
            strokeWidth="2"
          />
        </g>
      )}
      {drawing && (
        <g
          style={{ cursor: 'crosshair' }}
          onPointerMove={(e) => setEnd(gridPoint(e))}
          onPointerDown={(e) => {
            e.stopPropagation()
            const p = gridPoint(e)
            if (!start) {
              setStart(p)
              setEnd(p)
              return
            }
            const line = axisLine(start, p)
            if (lengthCm(line) < 120 || layout.add?.length === 3) return
            const add = [...(layout.add ?? []), withDoor(line)]
            commit?.({ ...layout, add }, 'Новая перегородка')
            select?.({ kind: 'wall', id: '@new' + (add.length - 1) })
            setStart(undefined)
            setEnd(undefined)
            finishDraw?.()
          }}
        >
          <rect width={W} height={H} fill="transparent" />
          {draft && (
            <path
              d={d(draft, H)}
              stroke={lengthCm(draft) < 120 ? '#b91c1c' : '#2844dc'}
              strokeWidth="6"
              strokeDasharray="9 3"
            />
          )}
          {start && <circle cx={start.x} cy={H - start.y} r="7" fill="#2844dc" />}
        </g>
      )}
    </svg>
  )
}
