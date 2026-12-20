import { useState, type FormEvent } from 'react'
import { Check, Image, Plus, Search, Trash2, X } from 'lucide-react'
import { Dialog, type Panel } from './common'
import { Thumb } from './Plan'
import { displayName, modes, wishText, type Apartment, type Furniture, type Layout, type Wish } from './model'
import type { Project } from './project'
type Base = { a: Apartment; close: () => void }
type Update = (next: Apartment, label: string, addId?: string) => void
type Props = Base & { update: Update; open: (p: Panel) => void }
const labels = ['Ширина', 'Длина', 'Высота']
function dimension(f: Furniture, i: number, value: number): Furniture {
  if (i === 2) return { ...f, height: value || undefined }
  return { ...f, size: i === 0 ? [value, f.size[1]] : [f.size[0], value] }
}
function Dimensions({ f, change, scene }: { f: Furniture; change: (f: Furniture) => void; scene?: boolean }) {
  return (
    <>
      {labels.map((label, i) => (
        <label className="dimension" key={label}>
          <span>{label}</span>
          <input
            type="number"
            aria-label={label + ' · ' + f.name}
            min={i === 2 ? 1 : 10}
            max={1000}
            step={i === 2 || scene ? 1 : 10}
            required={i !== 2}
            value={(i === 2 ? f.height : f.size[i]) || ''}
            placeholder="—"
            onChange={(e) => change(dimension(f, i, Number(e.target.value)))}
          />
        </label>
      ))}
    </>
  )
}
function withFurniture(a: Apartment, items: Furniture[]) {
  return {
    ...a,
    furniture: items,
    wishes: a.wishes.filter((w) => w.items.every((id) => items.some((f) => f.id === id))),
  }
}
export function Catalog({
  a,
  layout,
  close,
  update,
  open,
  edit,
}: Props & { layout?: Layout; edit: (id: string) => void }) {
  const [query, search] = useState(''),
    [items, set] = useState(a.furniture)
  const filtered = items.filter((f) => (f.name + ' ' + f.id).toLowerCase().includes(query.trim().toLowerCase()))
  function save(add?: string) {
    update(withFurniture(a, items), 'Изменение мебели', add)
  }
  function change(f: Furniture) {
    set(items.map((i) => (i.id === f.id ? f : i)))
  }
  const changed = items !== a.furniture
  const valid = items.every(
    (f) =>
      f.size.every((n) => n >= 10 && n <= 1000 && Number.isInteger(n) && (a.studio || n % 10 === 0)) &&
      (!f.height || (f.height <= 1000 && f.height >= 1)),
  )
  return (
    <Dialog wide close={close} title="Моя мебель">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <div className="row searchbar">
          <label className="search">
            <Search />
            <input
              placeholder="Найти предмет"
              aria-label="Найти предмет"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <button
            className="primary"
            type="button"
            disabled={items.length >= 14 || !valid}
            onClick={() => {
              if (changed) save()
              open('new')
            }}
          >
            <Plus />
            Добавить мебель
          </button>
        </div>
        <div className="catalog">
          <div className="frow legendRow">
            <span>Предмет</span>
            <span>Ширина</span>
            <span>Длина</span>
            <span>Высота</span>
            <span>Обяз.</span>
          </div>
          {filtered.map((f) => (
            <div className="frow" key={f.id}>
              <div className="itemName">
                <button
                  type="button"
                  title="Открыть карточку"
                  disabled={!valid}
                  onClick={() => {
                    if (changed) save()
                    edit(f.id)
                  }}
                >
                  <Thumb f={f} />
                  <span>
                    {displayName(a, f.id)}
                    {f.suggested && <small className="suggested">Подобрано</small>}
                  </span>
                </button>
                {!layout?.items.some((p) => p.id === f.id) && (
                  <button type="button" className="place" disabled={!valid} onClick={() => save(f.id)}>
                    На план +
                  </button>
                )}
              </div>
              <Dimensions f={f} change={change} scene={a.studio} />
              <input
                type="checkbox"
                aria-label={'Обязательный · ' + f.name}
                checked={f.required}
                onChange={(e) => change({ ...f, required: e.target.checked })}
              />
              <button
                type="button"
                className="icon remove"
                aria-label={'Удалить · ' + f.name}
                onClick={() => set(items.filter((i) => i !== f))}
              >
                <Trash2 />
              </button>
            </div>
          ))}
          {!filtered.length && (
            <p>{query ? 'Ничего не найдено. Измените запрос.' : 'Добавьте первый предмет.'}</p>
          )}
        </div>
        <div className="row formFooter">
          <small>
            {valid ? 'Размеры в см · ' + items.length + ' из 14' : 'Проверьте размеры и шаг ввода.'}
          </small>
          <div className="actions">
            <button type="button" className="soft" onClick={close}>
              Отмена
            </button>
            <button className="primary" disabled={!valid}>
              Сохранить
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  )
}
const catalog = [
  ['Диван', 220, 90, 84],
  ['Шкаф', 210, 60, 200],
  ['Обеденный стол', 110, 110, 75],
  ['Кровать', 180, 220, 95],
  ['Письменный стол', 120, 60, 75],
  ['Кресло', 80, 80, 85],
] as const
export function Details({ a, id, close, update }: Base & { id?: string; update: Update }) {
  const current = a.furniture.find((f) => f.id === id)
  const [f, set] = useState<Furniture>(
    () => current ?? { id: crypto.randomUUID(), name: '', size: [50, 50], height: 45, required: false },
  )
  const [error, setError] = useState('')
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!f.name.trim()) return setError('Введите название предмета.')
    const value = { ...f, name: f.name.trim() }
    update(
      { ...a, furniture: id ? a.furniture.map((x) => (x.id === id ? value : x)) : [...a.furniture, value] },
      id ? 'Размеры · ' + value.name : 'Добавлен предмет · ' + value.name,
      id ? undefined : f.id,
    )
  }
  async function photo(file?: File) {
    if (!file) return
    if (file.size > 5 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
      return setError('Выберите JPG, PNG или WebP до 5 МБ.')
    try {
      const img = await createImageBitmap(file)
      img.close()
    } catch {
      return setError('Не удалось открыть снимок.')
    }
    const reader = new FileReader()
    reader.onload = () => {
      set((prev) => ({ ...prev, photo: String(reader.result) }))
      setError('')
    }
    reader.readAsDataURL(file)
  }
  return (
    <Dialog title={current?.name ?? 'Новый предмет'} close={close}>
      <form className="detail" onSubmit={submit}>
        {(id || f.photo) && (
          <div className="preview">
            <small>
              {f.size[0]} × {f.size[1]} см
            </small>
            {f.size.every(Boolean) && <Thumb f={f} />}
          </div>
        )}
        <input
          placeholder="Название предмета"
          required
          aria-label="Название предмета"
          maxLength={70}
          value={f.name}
          onChange={(e) => set({ ...f, name: e.target.value })}
        />
        {!id && (
          <select
            aria-label="Добавить из каталога"
            defaultValue=""
            onChange={(e) => {
              const [name, w, h, height] = catalog[Number(e.target.value)]
              set({ ...f, name, size: [w, h], height })
            }}
          >
            <option value="" disabled>
              Добавить из каталога
            </option>
            {catalog.map(([n], i) => (
              <option value={i} key={n}>
                {n}
              </option>
            ))}
          </select>
        )}
        <label className="fileButton">
          <Image />
          {f.photo ? 'Заменить фото' : 'Загрузить фото'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void photo(e.target.files?.[0])}
          />
        </label>
        <div className="sizes">
          <Dimensions f={f} change={set} scene={a.studio} />
        </div>
        <small>Размеры на плане указаны в сантиметрах.</small>
        <label className="required">
          <input
            type="checkbox"
            checked={f.required}
            onChange={(e) => set({ ...f, required: e.target.checked })}
          />
          Обязательный предмет
        </label>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button className="soft" type="button" onClick={close}>
            Отмена
          </button>
          <button className="primary" disabled={!id && a.furniture.length >= 14}>
            {id ? 'Сохранить размеры' : 'Добавить на план'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
export function Wishes({
  a,
  project,
  open,
  close,
  update,
  recalc,
}: Props & { project: Project; recalc: () => void }) {
  return (
    <Dialog title="Мебель и пожелания" close={close} wide>
      <div className="wishRow muted">
        <span>Пожелание</span>
        <span>Без ремонта</span>
        <span>С ремонтом</span>
      </div>
      {a.wishes.map((w) => (
        <div key={w.id} className="wishRow">
          <strong>{wishText(a, w)}</strong>
          {modes.map((m) => {
            const check = project.checks[m]?.wishes.find((x) => x.id === w.id)
            return (
              <span key={m}>
                {!check ? (
                  '—'
                ) : check.met ? (
                  <Check className="good" />
                ) : (
                  <>
                    <X className="warn" />
                    <small>{check.reason}</small>
                  </>
                )}
              </span>
            )
          })}
          <button
            className="icon"
            aria-label="Удалить пожелание"
            onClick={() => {
              update({ ...a, wishes: a.wishes.filter((x) => x.id !== w.id) }, 'Удалено пожелание')
              open('wishes')
            }}
          >
            <Trash2 />
          </button>
        </div>
      ))}
      {!a.wishes.length && <p>Пожеланий пока нет.</p>}
      <button
        className="pale"
        disabled={a.wishes.length >= 8 || !a.furniture.length}
        onClick={() => open('wish')}
      >
        <Plus />
        Добавить пожелание
      </button>
      <p>
        Предметов в квартире — {a.furniture.length}, из них обязательных —{' '}
        {a.furniture.filter((f) => f.required).length}.
      </p>
      <div className="actions">
        <button className="soft" onClick={() => open('furniture')}>
          Моя мебель
        </button>
        <button className="primary" onClick={recalc}>
          Пересчитать квартиру
        </button>
      </div>
    </Dialog>
  )
}
export function NewWish({ a, close, add }: Base & { add: (w: Wish) => void }) {
  const [type, set] = useState<Wish['type']>(a.furniture.length > 1 ? 'same_room' : 'near_window'),
    [first, setFirst] = useState(a.furniture[0].id),
    [second, setSecond] = useState(a.furniture[1]?.id)
  const options = a.furniture.map((f) => (
    <option key={f.id} value={f.id}>
      {displayName(a, f.id)}
    </option>
  ))
  return (
    <Dialog title="Новое пожелание" close={close}>
      <form
        className="detail wishForm"
        onSubmit={(e) => {
          e.preventDefault()
          add({ id: crypto.randomUUID(), type, items: type === 'near_window' ? [first] : [first, second] })
        }}
      >
        <label>
          Условие
          <select value={type} onChange={(e) => set(e.target.value as Wish['type'])}>
            <option value="same_room">В одной комнате</option>
            <option value="separate">В разных комнатах</option>
            <option value="near_window">У окна</option>
          </select>
        </label>
        <label>
          Первый предмет
          <select value={first} onChange={(e) => setFirst(e.target.value)}>
            {options}
          </select>
        </label>
        {type !== 'near_window' && (
          <label>
            Второй предмет
            <select value={second} onChange={(e) => setSecond(e.target.value)}>
              {options}
            </select>
          </label>
        )}
        {type !== 'near_window' && (!second || first === second) && (
          <small>Выберите два разных предмета.</small>
        )}
        <div className="actions">
          <button className="soft" type="button" onClick={close}>
            Отмена
          </button>
          <button className="primary" disabled={type !== 'near_window' && (!second || first === second)}>
            Добавить пожелание
          </button>
        </div>
      </form>
    </Dialog>
  )
}
