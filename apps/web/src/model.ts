import { loadBatch, type DecorItem } from '@metrazh/core'
import { withDoor, lengthCm, offsetCm, vertical } from '../../../web-temp/walls'
export type Point = [number, number]
export type Line = [number, number, number, number]
export type Partition = { line: Line; door?: Line }
export type Wall = Partition & { id: string; load_bearing: boolean }
export type Furniture = {
  id: string
  name: string
  size: Point
  required: boolean
  suggested?: boolean
  height?: number
  photo?: string
}
export type Wish = { id: string; type: 'same_room' | 'separate' | 'near_window'; items: string[] }
export type Apartment = {
  id: string
  name: string
  outline: Point[]
  entry: Line
  windows: Line[]
  walls: Wall[]
  furniture: Furniture[]
  wishes: Wish[]
  studio?: boolean
  dropped?: string[]
}
export type Placement = { id: string; x: number; y: number; angle: number }
export type Layout = {
  decor?: DecorItem[]
  hideDecor?: boolean
  items: Placement[]
  remove?: string[]
  add?: Partition[]
}
export type Variant = Layout | { reason: string }
export type Result = { id: string; base: Variant; remodel: Variant }
export type Mode = 'base' | 'remodel'
export type Snapshot = { apt: Apartment; result: Result; label: string; mode: Mode }
export type History = { frames: Snapshot[]; index: number }
export type Selection = { kind: 'item' | 'wall' | 'decor'; id: string } | null
export const modes: Mode[] = ['base', 'remodel']
export const snap = (n: number) => Math.round(n / 10) * 10
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max))
export const size = (a: Apartment): Point => [
  Math.max(...a.outline.map((p) => p[0])),
  Math.max(...a.outline.map((p) => p[1])),
]
export function area(a: Apartment) {
  return Math.round(
    Math.abs(
      a.outline.reduce((sum, [x, y], i) => {
        const [u, v] = a.outline[(i + 1) % a.outline.length]
        return sum + x * v - y * u
      }, 0),
    ) / 20000,
  )
}
export const footprint = (f: Furniture, angle: number): Point => (angle % 180 ? [f.size[1], f.size[0]] : f.size)
export function walls(a: Apartment, v: Layout): Wall[] {
  return [
    ...a.walls.filter((w) => w.load_bearing || !v.remove?.includes(w.id)),
    ...(v.add ?? []).map((w, i) => ({ ...w, id: '@new' + i, load_bearing: false })),
  ]
}
export function moveWall(w: Wall, dx: number, dy: number): Wall {
  if (w.load_bearing) return w
  const vertical = w.line[0] === w.line[2]
  const x = vertical ? snap(dx) : 0,
    y = vertical ? 0 : snap(dy)
  const shift = ([a, b, c, d]: Line): Line => [a + x, b + y, c + x, d + y]
  return { ...w, line: shift(w.line), door: w.door && shift(w.door) }
}
export function record(h: History, frame: Snapshot): History {
  const frames = [...h.frames.slice(0, h.index + 1), frame]
  return { frames, index: frames.length - 1 }
}
export const seek = (h: History, index: number) => ({ ...h, index: clamp(index, 0, h.frames.length - 1) })
export function readBatch(raw: string): unknown[] {
  let data
  try {
    data = JSON.parse(raw.replace(/^\uFEFF/, ''))
  } catch {
    throw Error('Не удалось прочитать JSON. Проверьте файл и попробуйте ещё раз.')
  }
  if (data && typeof data === 'object' && 'results' in data)
    throw Error('Это results.json. Загрузите batch.json с квартирами')
  if (data?.version !== 1 || data.unit !== 'cm' || data.grid !== 10 || !Array.isArray(data.apartments))
    throw Error('Нужен batch.json версии 1 с размерами в сантиметрах и сеткой 10 см.')
  if (!data.apartments.length || data.apartments.length > 10)
    throw Error('В файле должно быть от 1 до 10 квартир.')
  const ids = data.apartments.map((a: Apartment) => a?.id).filter(Boolean)
  if (new Set(ids).size !== ids.length) throw Error('В файле повторяются номера квартир.')
  const parsed = loadBatch(raw.replace(/^\uFEFF/, ''))
  if (!parsed.ok) throw Error(parsed.errors.map((e) => e.message).join(' · '))
  return parsed.batch.apartments
}
const named = (x: { id: string; name: string }) =>
  typeof x?.id === 'string' && x.id.trim() && typeof x.name === 'string' && x.name.trim()
const coords = (p: number[], n: number) =>
  Array.isArray(p) &&
  p.length === n &&
  p.every((v) => Number.isInteger(v) && v >= 0 && v <= 1000 && v % 10 === 0)
const line = (p: Line) => coords(p, 4) && ((p[0] === p[2] && p[1] < p[3]) || (p[1] === p[3] && p[0] < p[2]))
const collection = (list: { id: string }[], limit: number) =>
  Array.isArray(list) &&
  list.length <= limit &&
  list.every((v) => typeof v?.id === 'string' && v.id.trim()) &&
  new Set(list.map((v) => v.id)).size === list.length
export function parseApartment(input: unknown): Apartment {
  const a = input as Apartment
  if (
    !named(a) ||
    !Array.isArray(a.outline) ||
    a.outline.length < 4 ||
    !a.outline.every((p) => coords(p, 2)) ||
    !area(a) ||
    !line(a.entry) ||
    !Array.isArray(a.windows) ||
    !a.windows.every(line) ||
    !collection(a.walls, 3) ||
    !a.walls.every(
      (w) =>
        line(w.line) && (w.door === null || (!!w.door && line(w.door))) && typeof w.load_bearing === 'boolean',
    ) ||
    !collection(a.furniture, 14) ||
    !a.furniture.every(
      (f) => named(f) && coords(f.size, 2) && Math.min(...f.size) > 0 && typeof f.required === 'boolean',
    ) ||
    !collection(a.wishes, 8) ||
    !a.wishes.every(
      (w) =>
        ['near_window', 'same_room', 'separate'].includes(w.type) &&
        Array.isArray(w.items) &&
        w.items.length === (w.type === 'near_window' ? 1 : 2) &&
        w.items.every((id) => a.furniture.some((f) => f.id === id)),
    )
  )
    throw Error('Проверьте контур, стены, размеры мебели и пожелания в этой квартире.')
  return {
    id: a.id,
    name: a.name,
    outline: a.outline,
    entry: a.entry,
    windows: a.windows,
    walls: a.walls.map(({ id, line, door, load_bearing }) => ({
      id,
      line,
      door: door ?? undefined,
      load_bearing,
    })),
    furniture: a.furniture.map(({ name, id, size, required }) => ({ name, id, size, required })),
    wishes: a.wishes,
  }
}
export function displayName(a: Apartment, id: string) {
  const f = a.furniture.find((x) => x.id === id)
  if (!f) return id
  const same = a.furniture.filter((x) => x.name === f.name)
  return same.length > 1 ? f.name + ' ' + (same.indexOf(f) + 1) : f.name
}
export function wishText(a: Apartment, w: Wish) {
  const [first, second] = w.items.map((id) => displayName(a, id))
  return w.type === 'near_window'
    ? first + ' у окна'
    : first + ' и ' + second.toLowerCase() + (w.type === 'separate' ? ' в разных комнатах' : ' в одной комнате')
}
export function translateWall(a: Apartment, v: Layout, id: string, dx: number, dy: number) {
  const w = walls(a, v).find((w) => w.id === id)
  if (!w || w.load_bearing) return v
  const moved = moveWall(w, dx, dy)
  const [width, height] = size(a)
  if (
    moved.line.some((n, i) => n < 0 || n > (i % 2 ? height : width)) ||
    moved.line.every((n, i) => n === w.line[i])
  )
    return v
  const { line, door } = moved
  const add = [...(v.add ?? [])]
  const index = id.startsWith('@new') ? Number(id.slice(4)) : add.length
  if (index >= 3 || (!a.studio && !door && lengthCm(line) < 100)) return v
  add[index] = door || a.studio ? { line, door } : withDoor(line, 10, Math.min(90, lengthCm(line) - 20))
  return { ...v, add, remove: id.startsWith('@new') ? v.remove : [...(v.remove ?? []), id] }
}

export function moveOpening(a: Apartment, v: Layout, id: string, dx: number, dy: number): Layout {
  const w = walls(a, v).find((w) => w.id === id)
  if (!w?.door || w.load_bearing) return v
  const add = [...(v.add ?? [])]
  const isNew = id.startsWith('@new')
  const index = isNew ? Number(id.slice(4)) : add.length
  if (index >= 3) return v
  const offset = offsetCm(w.line, w.door)
  const width = lengthCm(w.door)
  const delta = snap(vertical(w.line) ? dy : dx)
  const next = clamp(offset + delta, 10, lengthCm(w.line) - width - 10)
  if (next === offset) return v
  add[index] = withDoor(w.line, next, width)
  return { ...v, add, remove: isNew ? v.remove : [...(v.remove ?? []), id] }
}
