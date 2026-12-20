import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowUp,
  ArrowUpLeft,
  Check,
  ChevronRight,
  Ellipsis,
  Expand,
  List,
  Minus,
  Plus,
  Redo2,
  RotateCw,
  Sofa,
  Sparkles,
  Trash2,
  Undo2,
  LockKeyhole,
  BrickWall,
  Pencil,
  Lightbulb,
  TriangleAlert,
} from 'lucide-react'
import { api, type Suggestion } from './api'
import { counts, type Project, type Message } from './project'
import { area, displayName, modes, walls, type Mode, type Snapshot, type Selection, type Layout } from './model'
import { Plan, Thumb } from './Plan'
import { Disclaimer, type Panel } from './common'
export type WorkspaceProps = {
  project: Project
  frame: Snapshot
  mode: Mode
  selected: Selection
  select: (s: Selection) => void
  open: (p: Panel) => void
  enter: (m: Mode, wall?: boolean) => void
  edit: (id: string) => void
  change: (v: Layout, label: string) => void
  undo: (by: number) => void
  action: (a: 'rotate' | 'remove') => void
  showList: () => void
  append: (m: Message) => void
  apply: (s: Suggestion) => void
  labels: boolean
  planRequest: number
  consumePlan: () => void
  drawing: boolean
  setDrawing: (v: boolean) => void
}
export function Compare({ frame: { apt: a, result }, project, open, enter }: WorkspaceProps) {
  return (
    <main className={'compare ' + (a.studio ? 'studio' : '')}>
      <div className="compareTitle row">
        <div>
          <h1>{a.name}</h1>
          {!a.studio && (
            <span>
              {a.id}　/　{area(a)} м²{project.planning === 'local' ? '　·　Локальный расчёт' : ''}
            </span>
          )}
          {a.studio && <p>В варианте справа перегородка сдвинута ближе к кухне.</p>}
        </div>
        {!a.studio && (
          <button className="dark" onClick={() => open('wishes')}>
            Мебель и пожелания
          </button>
        )}
      </div>
      <div className="plans">
        {modes.map((mode, i) => {
          const v = result[mode],
            check = project.checks[mode]
          const done = check?.wishes.filter((w) => w.met).length ?? 0

          return (
            <section key={mode}>
              <div className="row compareLabel">
                <h2>{i ? 'С перепланировкой' : 'Без ремонта'}</h2>
                {!!a.wishes.length && check && (
                  <button onClick={() => open('wishes')} className={done === a.wishes.length ? 'good' : ''}>
                    {done} из {a.wishes.length} пожеланий
                  </button>
                )}
              </div>
              {'items' in v ? (
                <button
                  className="planCard"
                  onClick={() => enter(mode)}
                  aria-label={'Изменить план ' + (i ? 'с перепланировкой' : 'без ремонта')}
                >
                  <Plan apt={a} layout={v} check={check} />
                </button>
              ) : (
                <div className="noPlan">
                  <TriangleAlert />
                  <h3>Вариант не найден</h3>
                  <p>{v.reason}</p>
                </div>
              )}
              <button className="summary" onClick={() => open('rules')}>
                {check?.errors.length ? (
                  <span className="error">{check.errors[0].text}</span>
                ) : a.studio ? (
                  i ? (
                    'Перегородку можно передвинуть на плане'
                  ) : (
                    'Стены остались на месте'
                  )
                ) : 'items' in v ? (
                  'Мебель ' +
                  v.items.length +
                  ' из ' +
                  a.furniture.length +
                  ' · ' +
                  (mode === 'base'
                    ? 'Стены сохранены'
                    : 'Стены −' + (v.remove?.length ?? 0) + ' / +' + (v.add?.length ?? 0))
                ) : (
                  'Проверки недоступны'
                )}
              </button>
              <button className={i ? 'primary' : 'dark'} onClick={() => enter(mode, !!i && a.studio)}>
                {'reason' in v
                  ? 'Расставить вручную'
                  : i && a.studio
                    ? 'Изменить перегородку'
                    : 'Открыть редактор'}
              </button>
            </section>
          )
        })}
      </div>
      <Disclaimer />
    </main>
  )
}
export function ApartmentList({
  projects,
  index,
  choose,
  close,
}: {
  projects: Project[]
  index: number
  choose: (i: number) => void
  close: () => void
}) {
  const done = projects.filter((p) => !['В очереди', 'Считается…'].includes(p.status)).length
  return (
    <aside className="apartments">
      <div className="sideHead">
        <List />
        <h2>
          Квартиры · {done}/{projects.length}
        </h2>
      </div>
      <div className="scroll">
        {projects.map((p, i) => (
          <button className={'aptRow ' + (i === index ? 'current' : '')} key={i} onClick={() => choose(i)}>
            <strong>
              <b>{p.id}</b>
              {p.name}
            </strong>
            <span className={p.status === 'Готово' ? 'good' : p.status === 'Ошибка данных' ? 'error' : 'warn'}>
              {p.status}
            </span>
            {p.history && (
              <small>
                Без ремонта {counts(p, 'base')} · с ремонтом {counts(p, 'remodel')}
              </small>
            )}
          </button>
        ))}
      </div>
      <button className="soft full" onClick={close}>
        {projects[index]?.history ? (
          <>
            <Sparkles />
            ИИ-помощник
          </>
        ) : (
          'Закрыть список'
        )}
      </button>
    </aside>
  )
}
function Assistant({
  project,
  frame: { apt: a, result },
  mode,
  selected: s,
  open,
  enter,
  showList,
  append,
  apply,
  undo,
  select,
  planRequest,
  consumePlan,
}: WorkspaceProps) {
  const [text, setText] = useState(''),
    [pending, setPending] = useState<AbortController>()
  const log = useRef<HTMLDivElement>(null)
  const f = a.furniture.find((x) => s?.kind === 'item' && x.id === s.id)
  const wall = s?.kind === 'wall'
  const variant = result[mode]
  const last = project.history?.frames[project.history.index]
  const shifted = last?.label === 'Диван у окна'
  const studio = a.studio
  const demoHint = studio && f?.id === 'sofa'
  const closet = studio && f?.id === 'closet'
  const example: Message = wall
    ? {
        question: 'Как изменить положение стены?',
        reply: {
          answer:
            mode === 'base'
              ? 'Откройте вариант с перепланировкой, чтобы изменить стены.'
              : 'Тяните за стрелки поперёк перегородки. Несущие стены зафиксированы.',
        },
      }
    : closet
      ? {
          question: 'Можно оставить шкаф у окна?',
          reply: {
            answer: 'Шкаф высотой 2 м заслонит окно. Лучше поставить его вдоль стены напротив кровати.',
          },
        }
      : demoHint
        ? {
            question: 'Как освободить место для торшера у окна?',
            reply: shifted
              ? { answer: 'Диван сдвинут влево. Справа теперь поместится торшер.' }
              : {
                  answer: 'Сдвиньте диван влево. Справа от него освободится место для торшера.',
                  move: { id: 'sofa', x: 75, y: 390, label: 'Сдвинуть диван' },
                },
          }
        : {
            question: f ? 'Что можно изменить?' : 'Как изменить расстановку?',
            reply: {
              answer: f
                ? displayName(a, f.id) +
                  ' · ' +
                  f.size.join(' × ') +
                  ' см. Перетащите предмет, поверните его или измените размеры.'
                : 'Выберите предмет на плане, чтобы узнать его размеры и изменить положение.',
            },
          }
  async function ask(question: string, plan = false) {
    if (!question.trim() || pending || !('items' in variant)) return
    const c = new AbortController()
    setPending(c)
    setText('')
    try {
      const ctx = { apt: a, mode, layout: variant, selection: s }
      const reply = await (plan ? api.plan(ctx, c.signal) : api.interpret(question, ctx, c.signal))
      if (!c.signal.aborted) append({ question, reply })
    } catch (e) {
      if (!c.signal.aborted) append({ question, reply: { answer: (e as Error).message } })
    } finally {
      setPending(undefined)
    }
  }
  useEffect(() => {
    if (planRequest) {
      consumePlan()
      void ask('Перепланировать с ИИ', true)
    }
  }, [planRequest])
  useEffect(() => () => pending?.abort(), [pending])
  useEffect(() => {
    if (project.chat.length) log.current?.scrollTo(0, log.current.scrollHeight)
  }, [project.chat.length, pending])
  const content = project.chat.length ? project.chat : [example]
  return (
    <aside className="assistant">
      <div className="sideHead">
        <Sparkles />
        <h2>ИИ-помощник</h2>
        <button className="icon" aria-label="Все квартиры" title="Все квартиры" onClick={showList}>
          <List />
        </button>
      </div>
      <div className="scroll chat" ref={log}>
        {content.map(({ question, reply }, i) => (
          <div className="message" key={i}>
            <div className="bubble">{question}</div>
            <strong className={shifted && !project.chat.length ? 'good' : 'blue'}>
              {shifted && !project.chat.length ? (
                <>
                  <Check />
                  Готово
                </>
              ) : (
                <>
                  <Sparkles />
                  {studio
                    ? 'Совет · демо'
                    : reply.source === 'codex'
                      ? 'Совет ИИ'
                      : reply.source === 'local'
                        ? 'Локальный помощник'
                        : 'Подсказка'}
                </>
              )}
            </strong>
            <p>{reply.answer}</p>
            {i === content.length - 1 &&
              (shifted && !project.chat.length ? (
                <button className="primary full" onClick={() => undo(-1)}>
                  <Undo2 />
                  Вернуть как было
                </button>
              ) : reply.proposal && reply.proposal.before === a ? (
                <button className="primary full" onClick={() => apply(reply)}>
                  {reply.proposal.solved ? 'Применить расстановку' : 'Применить и пересчитать'}
                </button>
              ) : reply.move || reply.wish ? (
                <button className="primary full" onClick={() => apply(reply)}>
                  {reply.move?.label ?? 'Добавить пожелание'}
                </button>
              ) : closet && !project.chat.length ? (
                <button
                  className="primary full"
                  onClick={() => apply({ answer: '', move: { id: 'closet', x: 98, y: 475, label: 'У окна' } })}
                >
                  Показать у окна
                </button>
              ) : wall &&
                !project.chat.length &&
                mode === 'remodel' &&
                'items' in variant &&
                walls(a, variant).some((w) => !w.load_bearing) ? (
                <button
                  className="soft full"
                  onClick={() => {
                    const w = 'items' in variant && walls(a, variant).find((w) => !w.load_bearing)
                    if (w) select({ kind: 'wall', id: w.id })
                  }}
                >
                  Показать перегородку
                </button>
              ) : null)}
          </div>
        ))}
        {pending && (
          <button className="soft full" onClick={() => pending.abort()}>
            Обработка… Отменить
          </button>
        )}
        <div className="prompts">
          <small>Ещё о квартире</small>
          {wall ? (
            <button onClick={() => (mode === 'remodel' ? open('walls') : enter('remodel', true))}>
              Стены и проёмы
              <ArrowRight />
            </button>
          ) : (
            <button onClick={() => void ask('Какие размеры у предмета?')}>
              Размеры предмета
              <ArrowRight />
            </button>
          )}
          {studio ? (
            <button onClick={() => select({ kind: 'item', id: 'closet' })}>
              Не закроет ли шкаф окно?
              <ArrowRight />
            </button>
          ) : (
            <button onClick={() => open('wishes')}>
              Какие пожелания выполнены?
              <ArrowRight />
            </button>
          )}
        </div>
      </div>
      <form
        className="prompt"
        onSubmit={(e) => {
          e.preventDefault()
          void ask(text)
        }}
      >
        {f ? (
          <span>
            <Thumb f={f} />
            {displayName(a, f.id)}
          </span>
        ) : wall ? (
          <span>
            <BrickWall />
            Стена
          </span>
        ) : null}
        <input
          aria-label="Вопрос помощнику"
          placeholder={f ? 'Спросить о предмете…' : 'Напишите, что хотите…'}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="row">
          <button type="button" className="icon" aria-label="Добавить мебель" onClick={() => open('new')}>
            <Plus />
          </button>
          <button className="icon dark" aria-label="Отправить вопрос" disabled={!text.trim() || !!pending}>
            <ArrowUp />
          </button>
        </div>
      </form>
    </aside>
  )
}
export function Editor(props: WorkspaceProps & { list: boolean; listPanel: React.ReactNode }) {
  const {
    project,
    frame: { apt: a, result },
    mode,
    selected,
    select,
    open,
    edit,
    change,
    undo,
    action,
    labels,
  } = props
  const [zoom, setZoom] = useState(100)
  const v = result[mode],
    check = project.checks[mode]
  const h = project.history!
  const viewport = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = viewport.current
    if (el) {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
      el.scrollTop = (el.scrollHeight - el.clientHeight) / 2
    }
  }, [zoom])
  if (!('items' in v)) return null
  const f = selected?.kind === 'item' ? a.furniture.find((f) => f.id === selected.id) : undefined
  const part = walls(a, v)
  const wall = selected?.kind === 'wall' ? part.find((w) => w.id === selected.id) : undefined
  const decoration = selected?.kind === 'decor' ? v.decor?.find((d) => d.id === selected.id) : undefined
  const wardrobe = a.studio && v.items.find((p) => p.id === 'closet' && p.y > 420)
  const chooseWall = () => {
    if (!part.length) {
      open('walls')
      return
    }
    const next = part[(part.findIndex((w) => w.id === wall?.id) + 1) % part.length]
    select({ kind: 'wall', id: next.id })
  }
  return (
    <main className="editor">
      {props.list ? props.listPanel : null}
      <div className="assistantWrap" hidden={props.list}>
        <Assistant {...props} />
      </div>
      <section className="work">
        <nav className="toolbox float">
          <button
            className={!wall ? 'dark' : ''}
            onClick={() => {
              props.setDrawing(false)
              select(null)
            }}
          >
            <ArrowUpLeft />
            Выбор
          </button>
          <button onClick={() => open('furniture')}>
            <Sofa />
            Мебель
          </button>
          <button
            className={wall ? 'dark' : ''}
            onClick={() => (mode === 'base' ? props.enter('remodel', true) : open('walls'))}
          >
            <BrickWall />
            {mode === 'base' ? 'К перепланировке' : 'Стены'}
          </button>
          <button onClick={() => open('menu')}>
            <Ellipsis />
            Ещё
          </button>
        </nav>
        <div className="viewport" ref={viewport}>
          <div className="canvas" style={{ width: zoom + '%', height: zoom + '%' }}>
            <Plan
              apt={a}
              layout={v}
              selected={selected}
              check={check}
              labels={labels}
              editableWalls={mode === 'remodel'}
              drawing={props.drawing}
              finishDraw={() => props.setDrawing(false)}
              editor
              select={select}
              commit={change}
              edit={edit}
            />
          </div>
        </div>
        <div className="bottomBar">
          <div className="float">
            <button className="icon" aria-label="Отменить" disabled={!h.index} onClick={() => undo(-1)}>
              <Undo2 />
            </button>
            <button
              className="icon"
              aria-label="Повторить"
              disabled={h.index === h.frames.length - 1}
              onClick={() => undo(1)}
            >
              <Redo2 />
            </button>
          </div>
          {props.drawing ? (
            <button className="float" onClick={() => props.setDrawing(false)}>
              Две точки от 120 см · Отменить
            </button>
          ) : decoration ? (
            <div className="float selectedTools">
              <button onClick={() => open('decor')}>{decoration.name}</button>
              <button className="icon" aria-label="Повернуть декор" onClick={() => action('rotate')}>
                <RotateCw />
              </button>
              <button className="icon" aria-label="Убрать декор" onClick={() => action('remove')}>
                <Trash2 />
              </button>
            </div>
          ) : f ? (
            <div className="float selectedTools">
              <button onClick={() => edit(f.id)} title="Изменить размеры">
                <Pencil />
                <span>{displayName(a, f.id)}</span>
              </button>
              <button
                className="icon"
                aria-label="Повернуть (R)"
                title="Повернуть (R)"
                onClick={() => action('rotate')}
              >
                <RotateCw />
              </button>
              <button
                className="icon"
                title="Убрать с плана (Del)"
                aria-label="Убрать с плана (Del)"
                onClick={() => action('remove')}
              >
                <Trash2 />
              </button>
            </div>
          ) : wall ? (
            <button className="float wallNote" onClick={chooseWall}>
              {wall.load_bearing ? (
                <>
                  <LockKeyhole />
                  Несущая стена зафиксирована
                </>
              ) : mode === 'base' ? (
                <>В этом варианте стены зафиксированы</>
              ) : (
                <>
                  <BrickWall />
                  Потяните за стрелки · шаг 10 см
                </>
              )}
              <ChevronRight />
            </button>
          ) : (
            <button className="float" onClick={() => open('rules')}>
              <Lightbulb />
              Проверки плана
            </button>
          )}
          <div className="float">
            <button className="icon" aria-label="Уменьшить" onClick={() => setZoom(Math.max(50, zoom - 10))}>
              <Minus />
            </button>
            <button onClick={() => setZoom(100)}>{zoom}%</button>
            <button className="icon" aria-label="Увеличить" onClick={() => setZoom(Math.min(250, zoom + 10))}>
              <Plus />
            </button>
            <button className="icon" aria-label="Вписать в окно" onClick={() => setZoom(100)}>
              <Expand />
            </button>
          </div>
        </div>
        {check?.errors.length ? (
          <button className="notice error" onClick={() => open('rules')}>
            <TriangleAlert />
            {check.errors[0].text}
          </button>
        ) : wardrobe ? (
          <button
            className="notice warn"
            onClick={() =>
              props.apply({ answer: '', move: { id: 'closet', x: 607, y: 202, label: 'Перенести в спальню' } })
            }
          >
            Шкаф закрывает окно · Перенести в спальню <ArrowRight />
          </button>
        ) : null}
        <Disclaimer />
      </section>
    </main>
  )
}
