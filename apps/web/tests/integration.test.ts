import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { solveApartment, verifyResults } from '@metrazh/core'
import { api, asLayout, downloadData, toInput } from '../src/api'
import {
  readBatch,
  parseApartment,
  translateWall,
  moveOpening,
  walls,
  record,
  seek,
  type Layout,
  type Snapshot,
} from '../src/model'
import { prepare } from '../src/project'

const raw = readFileSync(new URL('../../../public/batch.json', import.meta.url), 'utf8')
const apartments = readBatch(raw).map(parseApartment)
const [studio, two, bearing] = apartments
test('оба пакета проходят загрузку, ошибочные оболочки отклоняются', () => {
  assert.equal(apartments.length, 6)
  assert.equal(
    readBatch(readFileSync(new URL('../../../public/batch_new.json', import.meta.url), 'utf8')).map(
      parseApartment,
    ).length,
    10,
  )
  assert.throws(() => readBatch('{"results":[]}'), /results/)
  assert.throws(() => readBatch('{'), /JSON/)
  assert.throws(
    () => readBatch(JSON.stringify({ ...JSON.parse(raw), apartments: [studio, studio] })),
    /повторяются/,
  )
})
test('некорректная запись с ID даёт две причины без запуска Worker', async () => {
  const invalid = await prepare({ ...studio, outline: [] }, 0)
  assert.equal(invalid.status, 'Ошибка данных')
  assert.ok(invalid.original)
  assert.match(downloadData([invalid.original]), /reason/)
  assert.throws(() => downloadData([invalid.original, undefined]))
})
test('перенос по нормали перемещает проём, повторное движение редактирует ту же копию', () => {
  const base: Layout = { items: [] }
  const moved = translateWall(two, base, 'w1', 24, 120)
  assert.deepEqual(moved.remove, ['w1'])
  assert.deepEqual(moved.add?.[0].door, [360, 180, 360, 270])
  assert.equal(moved.add?.[0].line[0], 360)
  const again = translateWall(two, moved, '@new0', -30, -150)
  assert.equal(again.add?.length, 1)
  assert.deepEqual(again.add?.[0].door, [330, 180, 330, 270])
  assert.deepEqual(base, { items: [] })
  assert.equal(translateWall(bearing, base, 'w1', 60, 60), base)
  assert.equal(translateWall(two, base, 'w1', -900, 0), base)
  assert.equal(translateWall(two, base, 'w1', 0, 40), base)
  assert.equal(walls(two, again).length, 1)
})
test('история после отмены и нового действия больше не содержит отброшенное действие', () => {
  const frame: Snapshot = {
    apt: studio,
    result: { id: 'A01', base: { items: [] }, remodel: { items: [] } },
    mode: 'base',
    label: 'Старт',
  }
  const h = record({ frames: [frame], index: 0 }, { ...frame, label: 'Было' })
  assert.deepEqual(
    record(seek(h, 0), { ...frame, label: 'Стало' }).frames.map((f) => f.label),
    ['Старт', 'Стало'],
  )
})
test('расчёт проходит самопроверку, правки и данные карточек не попадают в экспорт', () => {
  const apartment = toInput({
    ...studio,
    furniture: studio.furniture.map((f) => ({ ...f, photo: 'secret', height: 80 })),
  })
  assert.ok(!JSON.stringify(apartment).includes('secret'))
  const result = solveApartment(apartment)
  const draft = asLayout(apartment, result)
  const json = downloadData([{ apartment, result }])
  assert.ok('items' in draft.base)
  draft.base.items[0].x = -10
  assert.equal(downloadData([{ apartment, result }]), json)
  assert.ok(!json.includes('decor'))
  const report = verifyResults({ version: 1, grid: 10, unit: 'cm', apartments: [apartment] }, JSON.parse(json))
  assert.deepEqual(report.fileErrors, [])
  assert.equal(report.entries[0].base.ok, true)
  assert.equal(report.entries[0].remodel.ok, true)
})
test('проверка ядра сообщает о неизменённых стенах и пропущенной мебели', async () => {
  const check = await api.validate(two, { items: [] }, 'remodel')
  assert.ok(check.errors.some((e) => e.text.includes('измените хотя бы одну стену')))
  assert.ok(check.errors.some((e) => e.ids.includes(two.furniture.find((f) => f.required)!.id)))
  assert.equal(check.wishes.length, two.wishes.length)
})
test('отмена до расчёта не запускает worker', async () => {
  await assert.rejects(api.solveApartment(studio, AbortSignal.abort()), { name: 'AbortError' })
})
test('локальные рекомендации требуют подтверждения, изменения не мутируют исходную квартиру', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }))
  const ctx = { apt: studio, mode: 'base' as const, layout: { items: [] }, selection: null }
  const before = JSON.stringify(studio)
  const reply = await api.interpret('Хочу кабинет для работы', ctx)
  assert.equal(reply.source, 'local')
  assert.ok(reply.proposal)
  const plan = await api.plan(ctx)
  assert.equal(plan.source, 'local')
  assert.ok(plan.proposal?.options.hints)
  assert.equal(JSON.stringify(studio), before)
})

test('проём движется вдоль перегородки с отступом от торца, несущая защищена', () => {
  const base: Layout = { items: [] }
  const moved = moveOpening(two, base, 'w1', 150, 27)
  assert.deepEqual(moved.add?.[0].door, [340, 210, 340, 300])
  assert.deepEqual(moved.add?.[0].line, two.walls[0].line)
  const shifted = moveOpening(two, moved, '@new0', 0, -900)
  assert.deepEqual(shifted.add?.[0].door, [340, 10, 340, 100])
  assert.equal(moveOpening(bearing, base, 'w1', 30, 70), base)
})

test('исходные предметы отделены от предложенных, в копии видны текущие позиции и декор', async () => {
  const { proposePlan } = await import('../src/api')
  const plan = await proposePlan(studio, undefined, true)
  const apt = plan.proposal.apt
  const chair = apt.furniture.find((f) => f.suggested)
  assert.ok(chair)
  const second = await proposePlan(apt, undefined, true)
  assert.equal(second.proposal.apt.furniture.length, apt.furniture.length)
  const input = toInput(apt)
  const result = solveApartment(input, plan.proposal.options)
  const draft = asLayout(input, result)
  const original = { apartment: toInput(studio), result }
  assert.ok('items' in draft.base)
  assert.ok(draft.base.items.some((p) => p.id === chair.id))
  const strict = downloadData([original])
  assert.ok(!strict.includes(chair.id))
  const x = (draft.base.items[0].x += 10)
  const preview = JSON.parse(
    downloadData([original], [{ apt, result: draft, mode: 'base', label: 'Изменено' }]),
  )
  assert.ok(preview.results[0].base.extra_furniture.some((f: { id: string }) => f.id === chair.id))
  assert.equal(preview.results[0].base.items[0].x, x)
  assert.ok(Array.isArray(preview.results[0].base.decor))
  assert.equal(downloadData([original]), strict)
})

test('новый API запрашивает два варианта, объединяет стулья и сохраняет декор ответа', async (t) => {
  const { automaticPlan } = await import('../src/api')
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (path: string, options: RequestInit) => {
    assert.equal(path, '/api/layout')
    const { variant: kind, apartment } = JSON.parse(String(options.body))
    calls.push(kind)
    const id = kind === 'base' ? 'XB1' : 'XR1'
    const extra = [{ id, name: 'Стул', size: [60, 60] }]
    const variant = { kind, ok: true, items: [{ id, x: 60, y: 120, angle: 0 }], remove: [], add: [] }
    return Response.json({
      apartment,
      extra,
      variant,
      ok: true,
      summary: 'Готово',
      decor: [{ id: 'plant-' + kind }],
    })
  })
  const plan = await automaticPlan(studio)
  assert.deepEqual(calls, ['base', 'remodel'])
  assert.equal(plan.proposal?.apt.furniture.length, studio.furniture.length + 1)
  const layouts = plan.proposal!.solved!
  assert.ok('items' in layouts.base && 'items' in layouts.remodel)
  assert.equal(layouts.base.items[0].id, layouts.remodel.items[0].id)
  assert.equal(layouts.remodel.decor?.[0].id, 'plant-remodel')
  assert.equal(layouts.original?.apartment.furniture.length, studio.furniture.length)
})
test('SVG мебели не растягивает фото при изменении пропорций', async () => {
  const { Art, symbolFor } = await import('../src/FurnitureArt')
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const names = [
    'Диван',
    'Шкаф',
    'Кровать',
    'Стул',
    'Кресло',
    'Комод',
    'Стеллаж',
    'Обеденный стол',
    'Письменный стол',
    'Пианино',
  ]
  assert.equal(new Set(names.map(symbolFor)).size, names.length)
  for (const name of names)
    for (const [w, h] of [
      [10, 10],
      [40, 200],
      [400, 30],
      [160, 200],
    ]) {
      const svg = renderToStaticMarkup(createElement(Art, { f: { name }, w, h }))
      assert.match(svg, /<rect/)
      assert.doesNotMatch(svg, /<image|NaN|Infinity|(?:width|height)="-/)
    }
})
