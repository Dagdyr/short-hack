import { api, automaticPlan, toInput, type Check, type Original, type Suggestion } from './api'
import {
  parseApartment,
  modes,
  type Apartment,
  type History,
  type Mode,
  type Result,
  type Snapshot,
} from './model'
export type Message = { question: string; reply: Suggestion }
export type Project = {
  id: string
  name: string
  planning?: 'codex' | 'local'
  status: string
  history?: History
  original?: Original
  checks: Partial<Record<Mode, Check>>
  chat: Message[]
  error?: string
}
export function identify(value: unknown, index: number): Project {
  const a = value as Partial<Apartment>
  return {
    id: typeof a?.id === 'string' ? a.id : '#' + (index + 1),
    name: typeof a?.name === 'string' ? a.name : 'Квартира ' + (index + 1),
    status: 'В очереди',
    checks: {},
    chat: [],
  }
}
export async function inspect({ apt, result }: Snapshot) {
  const checks: Project['checks'] = {}
  await Promise.all(
    modes.map(async (mode) => {
      const v = result[mode]
      if ('items' in v) checks[mode] = await api.validate(apt, v, mode)
    }),
  )
  return checks
}
export async function prepare(
  value: unknown,
  index: number,
  scene = false,
  signal?: AbortSignal,
  offline = false,
): Promise<Project> {
  const project = identify(value, index)
  let apt: Apartment
  try {
    apt = scene ? (value as Apartment) : parseApartment(value)
  } catch (e) {
    const reason = (e as Error).message
    const original: Original = {
      apartment: value as Original['apartment'],
      result: {
        id: project.id,
        ms: 0,
        base: { ok: false, kind: 'base', reason },
        remodel: { ok: false, kind: 'remodel', reason },
      },
    }
    return {
      ...project,
      status: 'Ошибка данных',
      error: reason,
      original: (value as Apartment)?.id === project.id ? original : undefined,
    }
  }
  let result: Result
  try {
    const input = toInput(apt)
    const suggestion = apt.studio ? undefined : await automaticPlan(apt, signal, offline)
    project.planning = suggestion?.source
    if (suggestion?.proposal) apt = suggestion.proposal.apt
    const { original, ...layout } =
      suggestion?.proposal?.solved ?? (await api.solveApartment(apt, signal, suggestion?.proposal?.options))
    result = layout
    if (original) project.original = { apartment: input, result: original.result }
    const count = modes.filter((m) => 'items' in result[m]).length
    project.status = ['Нет решения', 'Частично', 'Готово'][count]
  } catch (e) {
    project.status = 'Нет расчёта'
    project.error = (e as Error).message
    result = { id: apt.id, base: { reason: project.error }, remodel: { reason: project.error } }
  }
  const first: Snapshot = { apt, result, mode: 'base', label: 'Исходная расстановка' }
  project.history = { frames: [first], index: 0 }
  try {
    project.checks = await inspect(first)
  } catch {
    project.error = 'Проверка плана недоступна.'
  }
  return project
}
export function counts(p: Project, m: Mode) {
  const checks = p.checks[m]?.wishes
  return checks ? checks.filter((w) => w.met).length + '/' + checks.length : '—'
}
