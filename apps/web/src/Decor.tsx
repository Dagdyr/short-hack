import { useState } from 'react'
import { suggestDecor, type DecorItem } from '@metrazh/core'
import { DECOR_CATALOG, decorGeometry } from '../../../web-temp/decor'
import { geometry, placements, toInput } from './api'
import { Dialog } from './common'
import type { Apartment, Layout, Mode, Selection } from './model'
export function Decor({
  apt,
  layout,
  mode,
  change,
  select,
  close,
}: {
  apt: Apartment
  layout: Layout
  mode: Mode
  change: (l: Layout, label: string) => void
  select: (s: Selection) => void
  close: () => void
}) {
  const [kind, set] = useState<DecorItem['kind']>('plant')
  const a = toInput(apt),
    walls = mode === 'remodel' ? geometry(layout) : null,
    items = placements(layout)
  function save(decor: DecorItem[], id?: string) {
    change({ ...layout, decor, hideDecor: false }, id ? 'Добавление декора' : 'Подбор декора')
    select(id ? { kind: 'decor', id } : null)
    close()
  }
  return (
    <Dialog title="Декор" close={close}>
      <p>Декор можно двигать, поворачивать и убирать. Он не влияет на проверку плана и выгрузку.</p>
      <div className="row decorPick">
        <select value={kind} aria-label="Вид декора" onChange={(e) => set(e.target.value as DecorItem['kind'])}>
          {DECOR_CATALOG.map((d) => (
            <option key={d.kind} value={d.kind}>
              {d.name}
            </option>
          ))}
        </select>
        <button
          className="primary"
          onClick={() => {
            const current = layout.decor ?? []
            const item = decorGeometry(a, walls, items).create(kind, current)
            save([...current, item], item.id)
          }}
        >
          Добавить
        </button>
      </div>
      <div className="menu">
        <button onClick={() => save(suggestDecor(a, walls, items))}>Подобрать декор заново</button>
        <button
          onClick={() => {
            change({ ...layout, hideDecor: !layout.hideDecor }, 'Видимость декора')
            select(null)
            close()
          }}
        >
          {layout.hideDecor ? 'Показать' : 'Скрыть'} декор
        </button>
      </div>
    </Dialog>
  )
}
