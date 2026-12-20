import { studioResult } from './studio'
import { displayName, footprint, size, walls, type Apartment, type Layout, type Line } from './model'
import type { Check, KonturApi } from './api'

type Box = { x: number; y: number; r: number; t: number }
const overlap = (a: Box, b: Box) => a.x < b.r && a.r > b.x && a.y < b.t && a.t > b.y
function distance(b: Box, [x, y, u, v]: Line) {
  if (x === u)
    return Math.min(v, b.t) - Math.max(y, b.y) >= 60 ? Math.min(Math.abs(b.x - x), Math.abs(b.r - x)) : Infinity
  return Math.min(u, b.r) - Math.max(x, b.x) >= 60 ? Math.min(Math.abs(b.y - y), Math.abs(b.t - y)) : Infinity
}
function segments({ line, door }: { line: Line; door?: Line }): Line[] {
  if (!door) return [line]
  return [
    [line[0], line[1], door[0], door[1]],
    [door[2], door[3], line[2], line[3]],
  ]
}
// Only the local examples are illustrated here. The authoritative validator lives in the core.
export function previewCheck(a: Apartment, v: Layout): Check {
  const [width, height] = size(a),
    partitions = walls(a, v)
  const errors: Check['errors'] = [],
    advice: string[] = []
  const boxes = v.items.flatMap((p) => {
    const f = a.furniture.find((x) => x.id === p.id)
    if (!f) return []
    const [w, h] = footprint(f, p.angle)
    return [{ ...p, r: p.x + w, t: p.y + h, name: displayName(a, p.id) }]
  })
  const atWindow = (b: Box) => a.windows.some((l) => distance(b, l) <= 50)
  for (const [i, b] of boxes.entries()) {
    if (b.x < 0 || b.y < 0 || b.r > width || b.t > height)
      errors.push({ text: b.name + ' выходит за контур', ids: [b.id] })
    for (const c of boxes.slice(0, i))
      if (overlap(b, c))
        errors.push({ text: b.name + ' и ' + c.name.toLowerCase() + ' пересекаются', ids: [b.id, c.id] })
    if (partitions.some((w) => segments(w).some(([x, y, r, t]) => overlap(b, { x, y, r, t }))))
      errors.push({ text: b.name + ' пересекает стену', ids: [b.id] })
    for (const [x, y, r, t] of [a.entry, ...partitions.flatMap((w) => (w.door ? [w.door] : []))]) {
      const cross = x === r
      const space = cross ? { x: x - 60, y, r: r + 60, t } : { x, y: y - 60, r, t: t + 60 }
      const blocked = cross ? Math.max(b.y - y, t - b.t) < 60 : Math.max(b.x - x, r - b.r) < 60
      if (overlap(b, space) && blocked) errors.push({ text: b.name + ' перекрывает проход 60 см', ids: [b.id] })
    }
    if (/шкаф|стеллаж/i.test(b.name) && atWindow(b))
      advice.push(b.name + ' закрывает окно. В комнате будет темнее.')
  }
  for (const f of a.furniture)
    if (f.required && !boxes.some((b) => b.id === f.id))
      errors.push({ text: 'Не размещён обязательный предмет «' + f.name + '»', ids: [f.id] })
  const wishes = a.wishes.map((w) => {
    const [b, c] = w.items.map((id) => boxes.find((x) => x.id === id))
    if (!b || (!c && w.type !== 'near_window')) return { id: w.id, met: false, reason: 'Предмет не размещён' }
    if (w.type === 'near_window') return { id: w.id, met: atWindow(b), reason: 'Предмет далеко от окна' }
    const split = partitions.some(({ line: [x, y, r] }) =>
      x === r
        ? (b.r <= x && c!.x >= x) || (c!.r <= x && b.x >= x)
        : (b.t <= y && c!.y >= y) || (c!.t <= y && b.y >= y),
    )
    return {
      id: w.id,
      met: split === (w.type === 'separate'),
      reason: split ? 'Предметы разделены стеной' : 'Оба предмета в одной комнате',
    }
  })
  return { errors, advice, wishes }
}
export const demoApi: KonturApi = {
  demo: true,
  async solveApartment(a) {
    if (a.studio) return structuredClone(studioResult)
    throw Error('Для этой квартиры нужен расчёт ядра. В деморежиме доступен ручной редактор.')
  },
  async validate(a, v) {
    return previewCheck(a, v)
  },
  async recognize() {
    throw Error('Для распознавания нужен сервер ИИ.')
  },
  async plan() {
    throw Error('Планировка с ИИ пока не подключена. В деморежиме доступны ручные правки.')
  },
  async interpret(text, { apt: a, selection: s, layout: v }) {
    const selected = a.furniture.find((f) => f.id === s?.id)
    const f = a.furniture.find((f) => text.toLowerCase().includes(f.name.toLowerCase())) ?? selected
    const p = v.items.find((p) => p.id === f?.id)
    if (/стен|перегород/i.test(text) || s?.kind === 'wall')
      return { answer: 'Выберите перегородку и тяните за стрелки поперёк стены. Несущие стены зафиксированы.' }
    if (a.studio && p?.id === 'closet' && p.y > 420)
      return {
        answer: 'Шкаф закрывает окно. Перенесите его к стене напротив кровати.',
        move: { id: 'closet', x: 607, y: 202, label: 'Перенести в спальню' },
      }
    if (a.studio && p?.id === 'sofa' && /торшер|освобод|сдвин/i.test(text))
      return {
        answer: 'Сдвиньте диван влево. Справа от него освободится место для торшера.',
        move: { id: 'sofa', x: 75, y: 390, label: 'Сдвинуть диван' },
      }
    if (f && /окн/i.test(text))
      return {
        answer: 'Добавить пожелание «' + f.name + ' у окна»?',
        wish: { id: crypto.randomUUID(), type: 'near_window', items: [f.id] },
      }
    if (f && /размер|ширин|длин|высот/i.test(text))
      return {
        answer:
          f.name +
          ' — ' +
          [...f.size, f.height].filter(Boolean).join(' × ') +
          ' см. Размеры можно изменить в разделе «Мебель».',
      }
    return {
      answer:
        'Свободный диалог с ИИ пока недоступен. Выберите предмет и спросите о его размерах или попросите поставить его у окна.',
    }
  },
}
