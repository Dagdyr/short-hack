import { createMetrazhClient, type AiLayoutResponse } from '@metrazh/client'
import {
  exportResultsWithDecor,
  localPlanner,
  type DecorPreview,
  newItemId,
  suggestDecor,
  type Apartment as Input,
  type Placement,
  type SolveOpts,
  type SolveResult,
  type WallChange,
} from '@metrazh/core'
import { compileIntent, applyChips } from '../../../src/core/intent'
import { checkDraft, withDoor } from '../../../web-temp/walls'
import {
  parseApartment,
  displayName,
  type Apartment,
  type Layout,
  type Mode,
  type Result,
  type Selection,
  type Snapshot,
  type Wish,
} from './model'
import { demoApi } from './demoApi'

export type Check = {
  errors: { text: string; ids: string[] }[]
  advice: string[]
  wishes: { id: string; met: boolean; reason?: string }[]
}
export type RequestContext = { apt: Apartment; mode: Mode; layout: Layout; selection: Selection }
export type Suggestion = {
  answer: string
  source?: 'codex' | 'local'
  wish?: Wish
  move?: { id: string; x: number; y: number; label: string }
  proposal?: { before: Apartment; apt: Apartment; options: SolveOpts; solved?: Solved }
}
export type Original = { apartment: Input; result: SolveResult }
export type Solved = Result & { original?: Original }
export interface KonturApi {
  demo: boolean
  solveApartment(apt: Apartment, signal?: AbortSignal, options?: SolveOpts): Promise<Solved>
  validate(apt: Apartment, layout: Layout, mode: Mode): Promise<Check>
  recognize(file: File, signal?: AbortSignal): Promise<Apartment>
  plan(context: RequestContext, signal?: AbortSignal): Promise<Suggestion>
  interpret(text: string, context: RequestContext, signal?: AbortSignal): Promise<Suggestion>
}

const client = createMetrazhClient()
export function toInput(a: Apartment): Input {
  const { id, name, outline, entry, windows } = a
  return {
    id,
    name,
    outline,
    entry,
    windows,
    walls: a.walls.map(({ id, line, door, load_bearing }) => ({ id, line, door: door ?? null, load_bearing })),
    furniture: a.furniture.map(({ id, name, size, required }) => ({ id, name, size, required })),
    wishes: a.wishes.map(({ id, type, items }) => ({ id, type, items })),
  }
}
export function geometry(layout: Layout): WallChange {
  return {
    remove: layout.remove ?? [],
    add: (layout.add ?? []).map(({ line, door }) => (door ? { line, door } : withDoor(line))),
  }
}
export function placements(layout: Layout): Placement[] {
  return layout.items.map(({ id, x, y, angle }) => {
    if (angle !== 0 && angle !== 90 && angle !== 180 && angle !== 270) throw Error('Недопустимый угол поворота')
    return { id, x, y, angle }
  })
}
export function asLayout(apartment: Input, result: SolveResult, decor?: DecorPreview['decor']): Result {
  const variant = (v: SolveResult['base']) => {
    if (!v.ok) return { reason: v.reason }
    const change = v.kind === 'base' ? null : { remove: v.remove, add: v.add }
    return { items: v.items, ...change, decor: decor?.[v.kind] ?? suggestDecor(apartment, change, v.items) }
  }
  return structuredClone({ id: result.id, base: variant(result.base), remodel: variant(result.remodel) })
}
export function downloadData(input: (Original | undefined)[], snapshots?: (Snapshot | undefined)[]) {
  const previews = new Map<string, DecorPreview>()
  for (const frame of snapshots ?? []) {
    if (!frame) continue
    const { base, remodel } = frame.result
    previews.set(frame.apt.id, {
      apartment: toInput(frame.apt),
      items: {
        base: 'items' in base ? placements(base) : null,
        remodel: 'items' in remodel ? placements(remodel) : null,
      },
      change: 'items' in remodel ? geometry(remodel) : undefined,
      decor: {
        base: 'items' in base ? (base.decor ?? []) : [],
        remodel: 'items' in remodel ? (remodel.decor ?? []) : [],
      },
    })
  }
  const originals = input.filter((o): o is Original => !!o)
  if (!originals.length || originals.length !== input.length) throw Error('Дождитесь расчёта всех квартир.')
  const out = exportResultsWithDecor(
    { version: 1, grid: 10, unit: 'cm', apartments: originals.map((x) => x.apartment) },
    originals.map((x) => x.result),
    previews,
  )
  if (!out.ok)
    throw Error('Проверка выгрузки не пройдена. ' + out.errors.map((e) => e.path + ' ' + e.message).join(' · '))
  return snapshots ? out.decor.json : out.results.json
}
async function photoData(file: File) {
  const image = await createImageBitmap(file).catch(() => {
    throw Error('Не удалось прочитать изображение. Выберите JPG, PNG или WebP.')
  })
  try {
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.92)
  } finally {
    image.close()
  }
}
export const api: KonturApi = {
  demo: false,
  async solveApartment(a, signal, options) {
    signal?.throwIfAborted()
    if (a.studio) return demoApi.solveApartment(a, signal)
    const apartment = structuredClone(toInput(a))
    const task = client.solveApartment(apartment, options)
    signal?.addEventListener('abort', task.cancel, { once: true })
    try {
      const result = await task.promise
      return { ...asLayout(apartment, result), original: { apartment, result } }
    } finally {
      signal?.removeEventListener('abort', task.cancel)
    }
  },
  async validate(a, v, mode) {
    if (a.studio) return demoApi.validate(a, v, mode)
    const check = checkDraft(toInput(a), mode === 'base' ? null : geometry(v), placements(v))
    const wallId = (id: string) => (/^new\d+$/.test(id) ? '@new' + (Number(id.slice(3)) - 1) : id)
    const errors = check.violations.map((e) => ({
      text: e.message,
      ids: [...(e.items ?? []), ...(e.walls ?? []).map(wallId)],
    }))
    const advice = Array.from(new Set(check.rules.results.filter((r) => !r.ok).map((r) => r.text)))
    return {
      errors,
      advice,
      wishes: check.wishes.map((w) => ({ id: w.id, met: w.satisfied, reason: w.reason })),
    }
  },
  async recognize(file, signal) {
    const data = await photoData(file)
    signal?.throwIfAborted()
    try {
      const { apartment, dropped } = await client.photoPlan(data, 'PHOTO1', signal)
      return { ...parseApartment(apartment), dropped }
    } catch (e) {
      if (signal?.aborted) throw e
      const msg = (e as Error).message
      if (msg.includes('не смог распознать'))
        throw Error('Не удалось распознать стены. Попробуйте более чёткое фото с размерами.')
      throw Error('Распознавание фото сейчас недоступно. Повторите попытку или загрузите JSON.')
    }
  },
  async plan(ctx, signal) {
    const a = ctx.apt
    if (a.studio) return demoApi.plan(ctx, signal)
    return automaticPlan(a, signal)
  },
  async interpret(text, ctx, signal) {
    const a = ctx.apt
    if (a.studio) return demoApi.interpret(text, ctx, signal)
    if (text === 'Какие размеры у предмета?') {
      const f = a.furniture.find((x) => ctx.selection?.kind === 'item' && ctx.selection.id === x.id)
      return {
        source: 'local',
        answer: f
          ? displayName(a, f.id) + ' — ' + [...f.size, f.height].filter(Boolean).join(' × ') + ' см.'
          : 'Сначала выберите предмет на плане.',
      }
    }
    const input = toInput(a)
    const { source, intent } = await client.interpret(text, input, signal)
    const c = compileIntent(input, intent)
    const changes = c.chips.filter((x) => x.edit && x.supported)
    const renovate = c.renovation.keep_walls || !c.renovation.allow_add || !c.renovation.allow_remove
    const lines = [
      c.summary,
      ...c.chips.filter((x) => x.kind !== 'renovation' || renovate).map((x) => x.text),
      ...c.questions.map((q) => q.question),
      ...c.unsupported,
    ].filter(Boolean)
    const answer = lines.join('\n') || 'Уточните, какую мебель вы хотите добавить или переместить.'
    if (!changes.length && !renovate) return { source, answer }
    const updated = applyChips(input, changes)
    const furniture = updated.furniture.map((f) => ({ ...a.furniture.find((x) => x.id === f.id), ...f }))
    return {
      source,
      answer,
      proposal: {
        before: a,
        apt: { ...a, furniture, wishes: updated.wishes },
        options: { renovation: c.renovation },
      },
    }
  },
}

export async function proposePlan(a: Apartment, signal?: AbortSignal, offline = false) {
  signal?.throwIfAborted()
  const userItems = a.furniture.filter((f) => !f.suggested)
  const source = {
    ...a,
    furniture: userItems,
    wishes: a.wishes.filter((w) => w.items.every((id) => userItems.some((f) => f.id === id))),
  }
  const input = toInput(source)
  const plan = offline ? { source: 'local' as const, ...localPlanner(input) } : await client.plan(input, signal)
  signal?.throwIfAborted()
  const apt = { ...source, furniture: [...userItems] }
  const roomOfItem = { ...plan.hints.roomOfItem }
  const names: string[] = []
  for (const f of plan.additions ?? []) {
    if (apt.furniture.length >= 14) break
    const id = newItemId(toInput(apt), 'AI')
    apt.furniture.push({ id, name: f.name, size: f.size, required: false, suggested: true })
    roomOfItem[id] = f.room
    names.push(f.name)
  }
  const answer = [
    plan.summary || 'Подобрал назначение комнат.',
    names.length ? 'Предлагаю добавить мебель — ' + names.join(', ') : '',
  ]
    .filter(Boolean)
    .join('\n')
  return { answer, source: plan.source, proposal: { before: a, apt, options: { hints: { roomOfItem } } } }
}

// The API assigns different IDs to the same chairs in the two variants (XB… and XR…).
// Match each chair once per plan, so the shared inventory does not double in size.
export function combineLayouts(a: Apartment, replies: AiLayoutResponse[], ms: number) {
  const input = toInput(a)
  const apt = { ...a, furniture: [...a.furniture] }
  const variants = replies.map((reply) => {
    const v = reply.variant
    if (!v.ok) return v
    const used = new Set<string>()
    const ids = new Map<string, string>()
    for (const f of reply.extra) {
      let chair = apt.furniture.find(
        (x) => x.suggested && !used.has(x.id) && x.name === f.name && String(x.size) === String(f.size),
      )
      if (!chair) {
        if (apt.furniture.length >= 14) throw Error('Слишком много дополнительных предметов')
        chair = {
          id: newItemId(toInput(apt), 'AI'),
          name: f.name,
          size: f.size,
          required: false,
          suggested: true,
        }
        apt.furniture.push(chair)
      }
      ids.set(f.id, chair.id)
      used.add(chair.id)
    }
    return { ...v, items: v.items.map((p) => ({ ...p, id: ids.get(p.id) ?? p.id })) }
  })
  const [base, remodel] = variants
  if (base.kind !== 'base' || remodel.kind !== 'remodel') throw Error('Неверные варианты ответа')
  const result = { id: a.id, base, remodel, ms }
  const layout = asLayout(toInput(apt), result, { base: replies[0].decor, remodel: replies[1].decor })
  return { apt, solved: { ...layout, original: { apartment: input, result } } }
}

export async function automaticPlan(a: Apartment, signal?: AbortSignal, offline = false): Promise<Suggestion> {
  signal?.throwIfAborted()
  if (offline) return proposePlan(a, signal, true)
  const furniture = a.furniture.filter((f) => !f.suggested)
  const source = {
    ...a,
    furniture,
    wishes: a.wishes.filter((w) => w.items.every((id) => furniture.some((f) => f.id === id))),
  }
  const input = toInput(source)
  const started = performance.now()
  const controller = new AbortController()
  const cancel = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal
  try {
    const responses = await Promise.all([
      client.aiLayout(input, 'base', cancel),
      client.aiLayout(input, 'remodel', cancel),
    ])
    signal?.throwIfAborted()
    const { apt, solved } = combineLayouts(source, responses, Math.round(performance.now() - started))
    const answer = responses
      .map(
        (r, i) =>
          (i ? 'С перепланировкой — ' : 'Без ремонта — ') +
          (r.variant.ok ? r.summary || 'вариант готов' : r.variant.reason),
      )
      .join('\n')
    return { answer, source: 'codex', proposal: { before: a, apt, options: {}, solved } }
  } catch {
    controller.abort()
    signal?.throwIfAborted()
    const fallback = await proposePlan(a, signal)
    return {
      ...fallback,
      source: 'local',
      answer: 'ИИ недоступен. Использую резервный расчёт.\n' + fallback.answer,
    }
  }
}
