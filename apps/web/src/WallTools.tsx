import { useState } from 'react'
import { ArrowRight, LockKeyhole, Plus, RotateCcw } from 'lucide-react'
import { lengthCm, offsetCm, withDoor } from '../../../web-temp/walls'
import { Dialog } from './common'
import { walls, type Apartment, type Layout, type Wall, type Selection } from './model'

type Props = {
  apt: Apartment
  layout: Layout
  close: () => void
  select: (s: Selection) => void
  change: (v: Layout, label: string) => void
  draw: () => void
  reset: () => void
  solve: () => void
}
export function WallTools({ apt, layout, close, select, change, draw, reset, solve }: Props) {
  const [error, setError] = useState('')
  const add = layout.add ?? [],
    remove = layout.remove ?? []
  const all = walls(apt, layout)
  function pick(w: Wall) {
    select({ kind: 'wall', id: w.id })
    close()
  }
  function toggle(w: Wall) {
    const removed = remove.includes(w.id)
    if (w.load_bearing) return
    if (w.id.startsWith('@new')) {
      change({ ...layout, add: add.filter((_, i) => i !== Number(w.id.slice(4))) }, 'Удаление перегородки')
    } else if (removed) {
      change(
        {
          ...layout,
          remove: remove.filter((id) => id !== w.id),
          add: add.filter((x) => String(x.line) !== String(w.line)),
        },
        'Восстановление стены',
      )
    } else change({ ...layout, remove: [...remove, w.id] }, 'Демонтаж перегородки')
    select(null)
  }
  function door(w: Wall, width: number, offset: number) {
    const i = w.id.startsWith('@new') ? Number(w.id.slice(4)) : add.length
    if (i >= 3) return setError('Можно добавить до трёх новых перегородок.')
    const next = [...add]
    next[i] = withDoor(w.line, offset, width)
    change({ ...layout, add: next, remove: i === add.length ? [...remove, w.id] : remove }, 'Изменение проёма')
    select({ kind: 'wall', id: '@new' + i })
  }
  return (
    <Dialog title="Стены и проёмы" close={close} wide>
      <p>Выберите перегородку и тяните за стрелки на плане. Проём перемещается вместе с ней.</p>
      {[...apt.walls, ...all.filter((w) => w.id.startsWith('@new'))].map((w, i) => {
        const removed = remove.includes(w.id),
          length = lengthCm(w.line)
        const width = w.door ? lengthCm(w.door) : 0,
          offset = w.door ? offsetCm(w.line, w.door) : 10
        return (
          <div key={w.id + String(w.line) + String(w.door)} className="wallRow">
            <button className="soft" disabled={removed} onClick={() => pick(w)}>
              {w.load_bearing ? <LockKeyhole /> : <ArrowRight />}
              {w.load_bearing ? 'Несущая' : 'Стена'} {i + 1} · {length} см
            </button>
            {!w.load_bearing && !removed && w.door && (
              <>
                <label>
                  Проём, см
                  <input
                    type="number"
                    step={10}
                    min={80}
                    max={Math.min(length - 20, 120)}
                    defaultValue={width}
                    onBlur={(e) => {
                      if (e.target.value && e.target.validity.valid && e.target.valueAsNumber !== width)
                        door(w, e.target.valueAsNumber, offset)
                      else e.target.value = String(width)
                    }}
                  />
                </label>
                <label>
                  Отступ, см
                  <input
                    type="number"
                    step={10}
                    min={10}
                    max={length - width - 10}
                    defaultValue={offset}
                    onBlur={(e) => {
                      if (e.target.value && e.target.validity.valid && e.target.valueAsNumber !== offset)
                        door(w, width, e.target.valueAsNumber)
                      else e.target.value = String(offset)
                    }}
                  />
                </label>
              </>
            )}
            {!w.load_bearing && !removed && !w.door && length >= 100 && (
              <button onClick={() => door(w, Math.min(90, length - 20), 10)}>Добавить проём</button>
            )}
            {!w.load_bearing && <button onClick={() => toggle(w)}>{removed ? 'Вернуть' : 'Убрать'}</button>}
          </div>
        )
      })}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="wallActions">
        <button className="soft" disabled={add.length >= 3} onClick={draw}>
          <Plus />
          Перегородка
        </button>
        <button onClick={reset}>
          <RotateCcw />
          Вернуть стены
        </button>
        <button className="primary" onClick={solve}>
          Расставить под мои стены
        </button>
      </div>
    </Dialog>
  )
}
