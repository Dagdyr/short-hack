import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import {
  LoaderCircle,
  ChevronDown,
  Columns2,
  History as Clock,
  Menu,
  MousePointer2,
  Download,
  Upload,
  Image,
  BrickWall,
  List,
  Sofa,
  RefreshCw,
  Sparkles,
  RotateCcw,
  ListChecks,
  Check,
  Plus,
  ChevronRight,
} from 'lucide-react'
import '@fontsource-variable/manrope'
import './styles.css'
import './integration.css'
import { WallTools } from './WallTools'
import { Decor } from './Decor'
import { checkDraft, isWallIssue } from '../../../web-temp/walls'
import { toInput, api, downloadData, geometry, type Suggestion } from './api'
import { Dialog, Help, Import, Start, type Panel } from './common'
import { ApartmentList, Compare, Editor, type WorkspaceProps } from './Workspace'
import { Catalog, Details, Wishes, NewWish } from './Forms'
import { prepare, identify, inspect, type Project } from './project'
import {
  area,
  clamp,
  footprint,
  modes,
  readBatch,
  record,
  seek,
  size,
  walls,
  type Apartment,
  type Layout,
  type Mode,
  type Selection,
  type Snapshot,
  type Wish,
} from './model'
import { studio } from './studio'
import type { SolveOpts } from '@metrazh/core'

function App() {
  const [projects, setProjects] = useState<Project[]>([]),
    [index, setIndex] = useState(0)
  const [screen, setScreen] = useState<'start' | 'compare' | 'editor'>('start')
  const [panel, open] = useState<Panel>(null),
    [list, setList] = useState(false)
  const [mode, setMode] = useState<Mode>('base'),
    [selected, select] = useState<Selection>(null)
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [toast, setToast] = useState('')
  const [detail, setDetail] = useState(''),
    [labels, setLabels] = useState(false),
    [planRequest, setPlanRequest] = useState(0)
  const [drawing, setDrawing] = useState(false)
  const task = useRef<AbortController | null>(null)
  const batch = useRef<AbortController | null>(null)
  const photos = useRef(new Set<AbortController>())
  const project = projects[index],
    history = project?.history,
    frame = history?.frames[history.index]
  const a = frame?.apt,
    v = frame?.result[mode]
  const editor = screen === 'editor',
    start = screen === 'start'
  const close = () => {
    open(null)
    setError('')
    if (busy) {
      task.current?.abort()
      setBusy(false)
    }
  }
  function patch(i: number, op: (p: Project) => Project) {
    setProjects((all) => all.map((p, j) => (j === i ? op(p) : p)))
  }
  function notify(message: string) {
    setToast(message)
  }
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 4500)
    return () => clearTimeout(t)
  }, [toast])
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (params.get('demo') === '1') void load()
    if (params.get('studio') === '1') void load(undefined, true)
    return () => {
      task.current?.abort()
      batch.current?.abort()
      photos.current.forEach((c) => c.abort())
    }
  }, [])
  async function load(file?: File, scene = false) {
    const photo = panel === 'photo',
      c = new AbortController()
    task.current?.abort()
    task.current = c
    setError('')
    setBusy(true)
    try {
      if (file && file.size > (photo ? 20 : 4) * 1024 * 1024)
        throw Error(photo ? 'Выберите изображение до 20 МБ.' : 'Выберите файл до 4 МБ.')
      if (photo && file) {
        const append = !start && !a?.studio
        if (append && projects.length >= 10)
          throw Error('В этом наборе уже 10 квартир. Откройте стартовый экран, чтобы начать новый проект.')
        const apt = await api.recognize(file, c.signal)
        if (c.signal.aborted) return
        const slot = append ? projects.length : 0
        if (!append) {
          batch.current?.abort()
          photos.current.forEach((x) => x.abort())
        }
        let n = 1
        while (projects.some((p) => p.id === 'PHOTO' + n)) n++
        apt.id = 'PHOTO' + n
        if (apt.dropped?.length) notify('Не удалось разместить: ' + apt.dropped.join(', '))
        const item = { ...identify(apt, slot), status: 'Считается…' }
        photos.current.add(c)
        task.current = null
        setBusy(false)
        setProjects((all) => (append ? [...all, item] : [item]))
        setDrawing(false)
        setScreen('compare')
        setIndex(slot)
        setMode('base')
        setList(false)
        select(null)
        open(null)
        setPlanRequest(0)
        try {
          const p = await prepare(apt, slot, true, c.signal)
          if (!c.signal.aborted) patch(slot, () => p)
        } finally {
          photos.current.delete(c)
        }
        return
      }
      const values = scene
        ? [studio]
        : readBatch(file ? await file.text() : await (await fetch('/batch.json', { signal: c.signal })).text())
      if (c.signal.aborted) return
      photos.current.forEach((x) => x.abort())
      batch.current?.abort()
      batch.current = c
      task.current = null
      setBusy(false)
      setDrawing(false)
      setProjects(values.map(identify))
      setScreen('compare')
      setIndex(0)
      setMode('base')
      setList(false)
      select(null)
      open(null)
      setPlanRequest(0)
      let next = 0
      const lane = async () => {
        while (next < values.length && !c.signal.aborted) {
          const i = next++
          patch(i, (p) => ({ ...p, status: 'Считается…' }))
          const p = await prepare(values[i], i, scene, c.signal, !file)
          if (c.signal.aborted) return
          patch(i, () => p)
          if (i === 0 && !p.history) setList(true)
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, values.length) }, lane))
    } catch (e) {
      if (!c.signal.aborted) {
        setError((e as Error).message)
        if (!file) notify((e as Error).message)
      }
    } finally {
      if (task.current === c) setBusy(false)
    }
  }
  async function refresh(next: Snapshot) {
    try {
      const checks = await inspect(next)
      patch(index, (p) => (p.history?.frames[p.history.index] === next ? { ...p, checks } : p))
    } catch {
      notify('Не удалось проверить план. Попробуйте ещё раз.')
    }
  }
  function save(next: Snapshot) {
    if (!history) return
    patch(index, (p) => ({ ...p, history: record(history, next), checks: {} }))
    void refresh(next)
  }
  function change(layout: Layout, label: string) {
    if (mode === 'base' && (layout.add?.length || layout.remove?.length)) return
    if (frame) save({ ...frame, mode, result: { ...frame.result, [mode]: layout }, label })
  }
  function jump(i: number) {
    if (!history) return
    const h = seek(history, i),
      next = h.frames[h.index]
    patch(index, (p) => ({ ...p, history: h, checks: {} }))
    if ('items' in next.result[mode]) setMode(mode)
    else if ('items' in next.result[next.mode]) setMode(next.mode)
    else setScreen('compare')
    select(null)
    open(null)
    void refresh(next)
  }
  function enter(m: Mode, wall = false) {
    if (!a || !frame) return
    setDrawing(false)
    let layout = frame.result[m]
    if ('reason' in layout) {
      layout = m === 'base' ? { items: [] } : { items: [], remove: [], add: [] }
      save({ ...frame, mode: m, result: { ...frame.result, [m]: layout }, label: 'Ручная расстановка' })
    }
    const w = wall && walls(a, layout).find((w) => !w.load_bearing)
    const first = layout.items[0]
    select(w ? { kind: 'wall', id: w.id } : first ? { kind: 'item', id: first.id } : null)
    setScreen('editor')
    setMode(m)
    setList(false)
    open(null)
  }
  function action(kind: 'rotate' | 'remove', reverse = false) {
    if (!v || !a || !('items' in v)) return
    if (selected?.kind === 'decor') {
      const decor = (v.decor ?? []).flatMap((d) =>
        d.id !== selected.id
          ? [d]
          : kind === 'remove'
            ? []
            : [{ ...d, w: d.h, h: d.w, angle: ((d.angle + (reverse ? 270 : 90)) % 360) as typeof d.angle }],
      )
      change({ ...v, decor }, kind === 'remove' ? 'Удаление декора' : 'Поворот декора')
      if (kind === 'remove') select(null)
      return
    }
    if (selected?.kind !== 'item') return
    const f = a.furniture.find((x) => x.id === selected.id)
    if (!f) return
    const [W, H] = size(a)
    const items =
      kind === 'remove'
        ? v.items.filter((p) => p.id !== f.id)
        : v.items.map((p) => {
            if (p.id !== f.id) return p
            const angle = (p.angle + (reverse ? 270 : 90)) % 360,
              [w, h] = footprint(f, angle)
            return { ...p, angle, x: clamp(p.x, 0, W - w), y: clamp(p.y, 0, H - h) }
          })
    change({ ...v, items }, (kind === 'rotate' ? 'Поворот · ' : 'С плана убран предмет · ') + f.name)
    if (kind === 'remove') select(null)
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (!editor || panel || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
        return
      if (e.code === 'Escape') {
        setDrawing(false)
        setList(false)
        select(null)
      }
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') {
        e.preventDefault()
        jump((history?.index ?? 0) + (e.shiftKey ? 1 : -1))
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      if (e.code === 'KeyR') {
        e.preventDefault()
        action('rotate', e.shiftKey)
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        action('remove')
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function update(next: Apartment, label: string, addId?: string) {
    if (!frame) return
    const result = { ...frame.result }
    for (const m of modes) {
      const old = result[m]
      if ('reason' in old && (!addId || m !== mode)) continue
      const l: Layout = 'items' in old ? old : { items: [] }
      const items = l.items.filter((p) => next.furniture.some((f) => f.id === p.id))
      if (addId && m === mode && !items.some((p) => p.id === addId)) {
        const [W, H] = size(next),
          f = next.furniture.find((f) => f.id === addId)!
        items.push({
          id: addId,
          angle: 0,
          x: Math.max(0, Math.round((W - f.size[0]) / 20) * 10),
          y: Math.max(0, Math.round((H - f.size[1]) / 20) * 10),
        })
      }
      result[m] = { ...l, items }
    }
    save({ apt: next, result, mode, label })
    if (addId) {
      select({ kind: 'item', id: addId })
      setScreen('editor')
      setList(false)
    } else if (selected?.kind === 'item' && !next.furniture.some((f) => f.id === selected.id)) select(null)
    open(null)
  }
  function addWish(w: Wish) {
    if (!a) return
    if (
      a.wishes.length >= 8 ||
      a.wishes.some((x) => x.type === w.type && [...x.items].sort().join() === [...w.items].sort().join())
    ) {
      notify('Такое пожелание уже есть или достигнут лимит в 8 пожеланий.')
      return
    }
    update({ ...a, wishes: [...a.wishes, w] }, 'Новое пожелание')
    open('wishes')
  }
  function apply(s: Suggestion) {
    if (s.proposal) {
      if (a !== s.proposal.before) {
        notify('Квартира изменилась. Запросите рекомендацию ещё раз.')
        return
      }
      if (s.proposal.solved) {
        const { id, base, remodel } = s.proposal.solved
        save({ apt: s.proposal.apt, result: { id, base, remodel }, mode, label: 'Перепланировка с ИИ' })
        setScreen('compare')
        setList(false)
        select(null)
        return
      }
      void recalc(s.proposal.apt, s.proposal.options)
      return
    }
    if (s.wish) addWish(s.wish)
    if (!s.move || !v || !('items' in v)) return
    const { id, x, y, label } = s.move
    change(
      { ...v, items: v.items.map((p) => (p.id === id ? { ...p, x, y } : p)) },
      id === 'sofa' ? 'Диван у окна' : label,
    )
    select({ kind: 'item', id })
  }
  async function recalc(apt = a, options?: SolveOpts) {
    if (!apt || !frame || busy) return
    if (apt.studio) {
      notify('Для пересчёта загрузите JSON или фото планировки.')
      return
    }
    const c = new AbortController()
    task.current = c
    setBusy(true)
    open('calculating')
    try {
      const { original, ...result } = await api.solveApartment(apt, c.signal, options)
      if (c.signal.aborted) return
      if (options?.fixedChange) {
        if ('reason' in result.remodel) throw Error(result.remodel.reason)
        change(result.remodel, 'Расстановка под мои стены')
      } else {
        save({ apt, result, mode, label: options ? 'Расстановка по рекомендации' : 'Пересчёт квартиры' })
        setScreen('compare')
        setList(false)
      }
      select(null)
      setPlanRequest(0)
    } catch (e) {
      if (!c.signal.aborted) notify((e as Error).message)
    } finally {
      if (task.current === c && !c.signal.aborted) {
        setBusy(false)
        open(null)
      }
    }
  }
  function download(decor = false) {
    let data: string
    try {
      data = downloadData(
        projects.map((p) => p.original),
        decor ? projects.map((p) => p.history?.frames[p.history.index]) : undefined,
      )
    } catch (e) {
      setError((e as Error).message)
      return
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
    link.download = decor ? 'results_decor.json' : 'results.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    close()
  }
  function choose(i: number) {
    setDrawing(false)
    setIndex(i)
    setScreen('compare')
    setList(false)
    setMode('base')
    select(null)
    setPlanRequest(0)
    open(null)
  }
  function edit(id: string) {
    setDetail(id)
    open('detail')
  }
  const showList = () => {
    open(null)
    setList(true)
  }
  const listPanel = (
    <ApartmentList
      projects={projects}
      index={index}
      choose={choose}
      close={() => {
        if (!editor && frame) {
          const first = modes.find((m) => 'items' in frame.result[m])
          if (first) enter(first)
          else setList(false)
        } else setList(false)
      }}
    />
  )
  const props: WorkspaceProps | undefined = frame && {
    project,
    frame,
    mode,
    selected,
    select,
    open,
    enter,
    edit,
    change,
    undo: (by) => jump(history!.index + by),
    action,
    showList,
    drawing,
    setDrawing,
    consumePlan: () => setPlanRequest(0),
    append: (m) => patch(index, (p) => ({ ...p, chat: [...p.chat, m] })),
    apply,
    labels,
    planRequest,
  }
  const exportReady = projects.length > 0 && projects.every((p) => p.original)
  return (
    <>
      {start ? (
        <Start open={open} resume={project ? () => setScreen('compare') : undefined} />
      ) : (
        <>
          <header>
            <button className="brand" onClick={() => setScreen('start')}>
              <img src="/mark.svg" alt="" />
              контур
            </button>
            <button className="projectName" onClick={() => setList(!list)}>
              <span>{project.name}</span>
              <ChevronDown />
            </button>
            {a && <span className="tag">{a.studio ? 'Аренда' : area(a) + ' м²'}</span>}
            {a?.studio && <span className="demo">Деморежим</span>}
            <div className="spacer" />
            <button disabled={!history} onClick={() => open('versions')}>
              <Clock />
              Версии
            </button>
            <button
              className="primary"
              onClick={() =>
                editor ? (setScreen('compare'), setList(false)) : a?.studio ? enter(mode) : showList()
              }
            >
              {editor ? (
                <>
                  <Columns2 />
                  Сравнить планы
                </>
              ) : a?.studio ? (
                <>
                  <MousePointer2 />В редактор
                </>
              ) : (
                <>
                  <List />
                  Все квартиры
                </>
              )}
            </button>
            <button className="icon" aria-label="Меню проекта" onClick={() => open('menu')}>
              <Menu />
            </button>
          </header>
          {props ? (
            editor ? (
              <Editor key={index} {...props} list={list} listPanel={listPanel} />
            ) : (
              <Compare {...props} />
            )
          ) : (
            <div className="empty">
              {project.error ? (
                <>
                  <h2>{project.status}</h2>
                  <p className="error">{project.error}</p>
                </>
              ) : (
                <>
                  <LoaderCircle className="progressIcon" />
                  <h2 aria-live="polite">
                    {project.status === 'В очереди' ? 'Квартира в очереди' : 'Рассчитываем два варианта'}
                  </h2>
                  <p className="muted">
                    {projects.length > 1
                      ? 'Готово квартир — ' +
                        projects.filter((p) => p.history || p.error).length +
                        ' из ' +
                        projects.length
                      : 'Подбираем расстановку и проверяем проходы.'}
                  </p>
                </>
              )}
              <button className="soft" onClick={() => open('json')}>
                Загрузить другой файл
              </button>
            </div>
          )}
          {list && !editor && (
            <div
              className="listOverlay"
              onClick={(e) => {
                if (e.target === e.currentTarget) setList(false)
              }}
            >
              {listPanel}
            </div>
          )}
        </>
      )}
      {panel === 'calculating' && (
        <Dialog title="Пересчитываем расстановку…" close={close}>
          <button className="soft full" onClick={close}>
            Отменить
          </button>
        </Dialog>
      )}
      {panel === 'help' && <Help close={close} />}
      {(panel === 'photo' || panel === 'json') && (
        <Import photo={panel === 'photo'} load={load} busy={busy} error={error} close={close} />
      )}
      {panel === 'menu' && (
        <Dialog title="Проект" close={close}>
          <div className="menu">
            <button onClick={showList}>
              <List />
              Квартиры
              <ChevronRight />
            </button>
            <button disabled={!a} onClick={() => open('wishes')}>
              <Sofa />
              Пожелания и мебель
              <ChevronRight />
            </button>
            <button
              disabled={!a}
              onClick={() => {
                enter('remodel', true)
                open('walls')
              }}
            >
              <BrickWall />
              Редактировать стены
              <ChevronRight />
            </button>
            <button
              disabled={!a || a.studio || !v || !('items' in v)}
              onClick={() => {
                enter(mode)
                open('decor')
              }}
            >
              <Plus />
              Декор
              <ChevronRight />
            </button>
            <button disabled={!a} onClick={() => open('rules')}>
              <ListChecks />
              Проверки и обозначения
              <ChevronRight />
            </button>
            <button
              disabled={!a}
              onClick={() => {
                enter(mode)
                setPlanRequest((p) => p + 1)
              }}
            >
              <Sparkles />
              Перепланировать с ИИ
              <ChevronRight />
            </button>
            <button disabled={!a || busy} onClick={() => void recalc()}>
              <RefreshCw />
              {busy ? 'Считается…' : 'Пересчитать квартиру'}
              <ChevronRight />
            </button>
            <button disabled={!history?.index} onClick={() => jump(0)}>
              <RotateCcw />
              Сбросить к авторасчёту
              <ChevronRight />
            </button>
            <button onClick={() => open('json')}>
              <Upload />
              Импорт JSON
              <ChevronRight />
            </button>
            <button onClick={() => open('photo')}>
              <Image />
              Загрузить фото
              <ChevronRight />
            </button>
            <button onClick={() => open('export')}>
              <Download />
              Экспорт JSON
              <ChevronRight />
            </button>
          </div>
        </Dialog>
      )}
      {panel === 'versions' && history && (
        <Dialog title="Версии" close={close}>
          <div className="menu">
            {history.frames.map((f, i) => (
              <button key={i} onClick={() => jump(i)}>
                <Clock />
                {f.label}
                {history.index === i ? <Check className="blue" /> : <ChevronRight />}
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {panel === 'export' && (
        <Dialog title="Экспорт JSON" close={close}>
          <p>
            В results.json войдут исходные автоматические расстановки по всем квартирам. Ручные правки и
            дополнительные предметы в него не попадут.
          </p>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {!exportReady && (
            <p className="warn">
              {a?.studio
                ? 'Для учебной сцены 47 м² нет исходного расчёта. Загрузите JSON.'
                : 'Для экспорта нужен исходный расчёт всех квартир.'}
            </p>
          )}
          <div className="actions">
            <button className="soft" onClick={close}>
              Отмена
            </button>
            <button className="primary" disabled={!exportReady} onClick={() => download()}>
              <Download />
              Скачать results.json
            </button>
          </div>
          <p className="muted">
            Для просмотра текущих планов с правками, декором и дополнительной мебелью сохраните отдельную копию.
          </p>
          <button className="soft full" disabled={!exportReady} onClick={() => download(true)}>
            <Download />
            Скачать results_decor.json
          </button>
        </Dialog>
      )}
      {a && frame && (
        <>
          {panel === 'decor' && v && 'items' in v && (
            <Decor apt={a} mode={mode} layout={v} select={select} change={change} close={close} />
          )}
          {panel === 'walls' && v && 'items' in v && mode === 'remodel' && (
            <WallTools
              apt={a}
              layout={v}
              select={select}
              change={change}
              close={close}
              draw={() => {
                select(null)
                setDrawing(true)
                close()
              }}
              reset={() => {
                const source = history!.frames[0].result.remodel
                const base = 'items' in source ? source : { add: [], remove: [] }
                change({ ...v, remove: base.remove, add: base.add }, 'Восстановление стен')
                select(null)
                close()
              }}
              solve={() => {
                if (a.studio) {
                  close()
                  notify('Авторасстановка доступна для загруженных квартир.')
                  return
                }
                const fixedChange = geometry(v)
                const issue = checkDraft(toInput(a), fixedChange, []).violations.find(isWallIssue)
                if (issue) {
                  close()
                  notify(issue.message)
                  return
                }
                void recalc(a, { fixedChange })
              }}
            />
          )}
          {panel === 'furniture' && (
            <Catalog
              a={a}
              layout={v && 'items' in v ? v : undefined}
              close={close}
              update={update}
              open={open}
              edit={edit}
            />
          )}
          {(panel === 'new' || panel === 'detail') && (
            <Details
              a={a}
              id={panel === 'detail' ? detail : undefined}
              close={() => open('furniture')}
              update={update}
            />
          )}
          {panel === 'wishes' && (
            <Wishes
              a={a}
              project={project}
              close={close}
              update={update}
              open={open}
              recalc={() => void recalc()}
            />
          )}
          {panel === 'wish' && <NewWish a={a} close={() => open('wishes')} add={addWish} />}
          {panel === 'rules' && (
            <Dialog title="Проверки плана" close={close}>
              {a?.studio && (
                <p className="muted">
                  Деморежим проверяет пересечения предметов, стены и место у проёмов. Полная проверка геометрии
                  и правил обустройства требует подключения ядра.
                </p>
              )}
              {modes.map((m) => {
                const check = project.checks[m],
                  l = frame.result[m]
                return (
                  <div key={m} className="rule">
                    <h3>{m === 'base' ? 'Без ремонта' : 'С перепланировкой'}</h3>
                    {'items' in l && (
                      <p>
                        Мебель {l.items.length}/{a.furniture.length} · обязательные{' '}
                        {a.furniture.filter((f) => f.required && l.items.some((p) => p.id === f.id)).length}/
                        {a.furniture.filter((f) => f.required).length} · стены −{l.remove?.length ?? 0} / +
                        {l.add?.length ?? 0}
                      </p>
                    )}
                    {check ? (
                      <>
                        {!check.errors.length && (
                          <p className="good">
                            ✓ {a.studio ? 'В доступных проверках нарушений нет' : 'Нарушений нет'}
                          </p>
                        )}
                        {check.errors.map((e, i) => (
                          <p key={i} className="error">
                            {e.text}
                          </p>
                        ))}
                        {check.advice.map((s, i) => (
                          <p className="warn" key={i}>
                            {s}
                          </p>
                        ))}
                      </>
                    ) : (
                      <p>Проверка недоступна</p>
                    )}
                  </div>
                )
              })}
              <p className="legend">
                Толстая стена — несущая, серая — перегородка. Зелёная линия обозначает новую стену, красный
                пунктир — удалённую. Голубым обозначены окна, бирюзовым — вход.
              </p>
              <button
                className="soft full"
                onClick={() => {
                  setLabels(!labels)
                  if (!editor) enter(mode)
                  close()
                }}
              >
                {labels ? 'Скрыть' : 'Показать'} подписи и сетку 50 см
              </button>
            </Dialog>
          )}
        </>
      )}
      {toast &&
        createPortal(
          <div role="status" className="toast" onClick={() => setToast('')}>
            {toast}
          </div>,
          document.querySelector('dialog[open]') ?? document.body,
        )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
