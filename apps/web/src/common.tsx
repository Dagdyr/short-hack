import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowRight, Image, Upload, X } from 'lucide-react'

export function Dialog({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
      aria-label={title}
    >
      <div className="dialogBody">
        <div className="row title">
          <h2>{title}</h2>
          <button className="icon" aria-label="Закрыть" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Disclaimer() {
  return <footer>Учебная модель. Предложенные варианты не заменяют проект перепланировки.</footer>
}
export type Panel =
  | 'json'
  | 'photo'
  | 'help'
  | 'furniture'
  | 'detail'
  | 'new'
  | 'wishes'
  | 'wish'
  | 'versions'
  | 'export'
  | 'menu'
  | 'rules'
  | 'walls'
  | 'decor'
  | 'calculating'
  | null
export function Start({ open, resume }: { open: (p: Panel) => void; resume?: () => void }) {
  return (
    <main className="start">
      <div className="landingHead row">
        <div className="row">
          <img src="/mark.svg" width="36" alt="" />
          Планировщик квартир
        </div>
        <button onClick={() => open('help')}>
          Как это работает <ArrowRight />
        </button>
      </div>
      <div className="landingContent">
        <svg className="hero" viewBox="0 0 1440 530" role="img" aria-label="Контур">
          <text
            x="706"
            y="302"
            fontSize="336"
            letterSpacing="-9"
            fontWeight="590"
            textAnchor="middle"
            fill="#181917"
          >
            контур
          </text>
          <image href="/lounge.png" x="125" y="106" width="1190" height="397" />
        </svg>
        <h1>Сравните расстановку мебели с перепланировкой и без неё.</h1>
        <div className="actions">
          <button className="primary" onClick={() => open('json')}>
            <Upload />
            Загрузить JSON
          </button>
          <button className="white" onClick={() => open('photo')}>
            <Image />
            Фото планировки
          </button>
        </div>
        {resume && (
          <button className="resume" onClick={resume}>
            Вернуться в проект <ArrowRight size={17} />
          </button>
        )}
      </div>
      <Disclaimer />
    </main>
  )
}
export function Help({ close }: { close: () => void }) {
  return (
    <Dialog title="Как это работает" close={close}>
      {[
        ['Загрузите план', 'Подойдёт фото квартиры или файл batch.json.'],
        ['Сравните варианты', 'Слева исходные стены, справа перепланировка.'],
        ['Измените расстановку', 'Выберите предмет или задайте вопрос помощнику.'],
      ].map(([label, info], i) => (
        <div className="step" key={i}>
          <b>{i + 1}</b>
          <div>
            <strong>{label}</strong>
            <p>{info}</p>
          </div>
        </div>
      ))}
      <button className="primary full" onClick={close}>
        Понятно
      </button>
    </Dialog>
  )
}
export function Import({
  photo,
  close,
  load,
  error,
  busy,
}: {
  photo: boolean
  close: () => void
  load: (file: File) => void
  error: string
  busy: boolean
}) {
  return (
    <Dialog title={photo ? 'Фото планировки' : 'Загрузить JSON'} close={close}>
      <label
        className="drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          if (!busy && e.dataTransfer.files[0]) load(e.dataTransfer.files[0])
        }}
      >
        {photo ? <Image size={34} /> : <Upload size={34} />}
        <strong>
          {busy
            ? photo
              ? 'Распознаём планировку…'
              : 'Открываем план…'
            : 'Выберите файл или перетащите его сюда'}
        </strong>
        <span>{photo ? 'JPG, PNG или WebP · до 20 МБ' : 'batch.json · до 10 квартир'}</span>
        <input
          type="file"
          aria-label="Выбрать файл"
          disabled={busy}
          accept={photo ? 'image/png,image/jpeg,image/webp' : '.json,application/json'}
          onChange={(e) => {
            if (e.target.files?.[0]) load(e.target.files[0])
            e.target.value = ''
          }}
        />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!photo && (
        <p className="muted">
          ИИ рассчитает два варианта. Это может занять несколько минут. Если ИИ недоступен, сработает локальный
          планировщик.
        </p>
      )}
      {photo && (
        <p className="muted">
          Снимок отправится на распознавание в ИИ. По готовому плану рассчитаем два варианта расстановки.
        </p>
      )}
      {busy && (
        <button className="soft full" onClick={close}>
          Отменить загрузку
        </button>
      )}
    </Dialog>
  )
}
