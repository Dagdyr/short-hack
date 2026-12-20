import type { Furniture } from './model'

// Geometry is in local centimetres. Insets and corner radii follow the shorter side.
export function symbolFor(name: string) {
  const n = name.toLowerCase()
  if (/кроват|двуспальн/.test(n)) return 'bed'
  if (/диван/.test(n)) return 'sofa'
  if (/кресл/.test(n)) return 'armchair'
  if (/стул|табурет/.test(n)) return 'chair'
  if (/шкаф|гардероб/.test(n)) return 'wardrobe'
  if (/стеллаж|полк/.test(n)) return 'shelf'
  if (/комод|тумб/.test(n)) return 'dresser'
  if (/пианино|фортепиано|рояль/.test(n)) return 'piano'
  if (/бильярд/.test(n)) return 'pool'
  if (/столик|журнальн/.test(n)) return 'coffee'
  if (/обеденн|кухонн|^стол$/.test(n)) return 'dining'
  if (/стол|парт[аы]/.test(n)) return 'desk'
  return 'other'
}
export function Art({ f, w, h }: { f: Pick<Furniture, 'name'>; w: number; h: number }) {
  if (!(w > 0 && h > 0)) return null
  const k = symbolFor(f.name),
    u = Math.min(w, h),
    p = Math.min(u * 0.07, 6),
    lw = Math.min(1.7, u * 0.035)
  const frame = (fill: string, stroke: string, r = p) => (
    <rect x={lw / 2} y={lw / 2} width={w - lw} height={h - lw} rx={r} fill={fill} stroke={stroke} />
  )
  const fields = (n: number, fn: (i: number) => React.ReactNode) =>
    Array.from({ length: n }, (_, i) => <g key={i}>{fn(i)}</g>)
  function draw() {
    switch (k) {
      case 'bed': {
        const n = w >= 135 || /двуспальн/i.test(f.name) ? 2 : 1,
          ph = Math.min(h * 0.195, (w / n) * 0.54, 43),
          pw = Math.min((w / n) * 0.81, ph * 1.72)
        const y = ph + 3 * p
        return (
          <>
            {frame('#fffdf7', '#706f63')}
            <rect x={p} y={p * 0.65} width={w - 2 * p} height={p} rx={p * 0.4} fill="#a29882" />
            {fields(n, (i) => (
              <rect
                x={((i + 0.5) * w) / n - pw / 2}
                y={2 * p}
                width={pw}
                height={ph}
                rx={p * 1.3}
                fill="#fcfcfa"
                stroke="#ada99a"
              />
            ))}
            <rect
              x={p * 0.6}
              y={y}
              width={w - 1.2 * p}
              height={h - y - p * 0.6}
              rx={p}
              fill="#c6d1bc"
              stroke="#84977c"
            />
            <path d={`M${p * 1.4} ${y + 2 * p}H${w - 1.4 * p}`} stroke="#84977c" />
            <rect x={p * 0.6} y={h - 4 * p} width={w - 1.2 * p} height={2.2 * p} fill="#8ca184" />
          </>
        )
      }
      case 'wardrobe':
      case 'shelf':
      case 'dresser': {
        const n = Math.max(k === 'wardrobe' ? 2 : 1, Math.min(12, Math.round(w / (k === 'shelf' ? 38 : 60)))),
          d = (w - 2 * p) / n
        return (
          <>
            {frame('#ead2af', '#896845', p * 0.45)}
            {fields(n, (i) => (
              <g transform={`translate(${p + i * d} ${p})`}>
                <rect width={d} height={h - 2 * p} fill={i % 2 ? '#f1dfc4' : '#f6e8d1'} stroke="#ac8b65" />
                {k === 'wardrobe' ? (
                  <>
                    <path
                      d={`M0 0L${d} ${h - 2 * p} M${d} 0L0 ${h - 2 * p}`}
                      stroke="#c6ab86"
                      strokeWidth={lw * 0.72}
                    />
                    <path
                      d={`M${d * 0.35} ${h - 3.1 * p}h${d * 0.3}`}
                      stroke="#705336"
                      strokeWidth={lw * 1.6}
                    />
                  </>
                ) : k === 'dresser' ? (
                  <path
                    d={`M0 ${h / 2 - p}h${d} M${d * 0.32} ${h * 0.32}h${d * 0.36} M${d * 0.32} ${h * 0.72}h${d * 0.36}`}
                    stroke="#97734c"
                  />
                ) : (
                  <path d={`M0 ${h * 0.33 - p}h${d} M0 ${h * 0.66 - p}h${d}`} stroke="#ac8b65" />
                )}
              </g>
            ))}
          </>
        )
      }
      case 'chair':
      case 'armchair':
      case 'sofa': {
        const sofa = k === 'sofa',
          chair = k === 'chair',
          ink = sofa ? '#556849' : '#49657d',
          body = sofa ? '#97ab83' : chair ? '#abc6dc' : '#809eb8'
        const arm = chair ? p : Math.min(u * 0.16, 15),
          back = Math.min(h * 0.25, 21)
        const n = sofa ? Math.max(2, Math.min(8, Math.round(w / 80))) : 1
        return (
          <>
            {frame(body, ink, chair ? 1.8 * p : 1.35 * p)}
            <rect x={p} y={p * 0.6} width={w - 2 * p} height={back - p * 0.4} rx={p} fill={ink} />
            {fields(n, (i) => (
              <rect
                x={arm + ((w - arm * 2) * i) / n}
                y={back + p}
                width={(w - 2 * arm) / n}
                height={h - back - 2 * p}
                rx={p}
                stroke={ink}
                fill={sofa ? '#d5e0c6' : chair ? '#e1ebf3' : '#c3d6e5'}
              />
            ))}
          </>
        )
      }
      case 'desk': {
        const s = Math.min(w * 0.53, h * 0.83, 62)
        return (
          <>
            {frame('#e4ded2', '#746e65')}
            <g transform={`translate(${(w - s) / 2} ${(h - s * 0.77) / 2})`}>
              <rect width={s} height={s * 0.46} rx={p * 0.6} fill="#4a595f" />
              <rect
                x={s * 0.055}
                y={s * 0.055}
                width={s * 0.89}
                height={s * 0.35}
                rx={p * 0.25}
                fill="#b9ced1"
              />
              <rect
                x={s * 0.05}
                y={s * 0.54}
                width={s * 0.9}
                height={s * 0.23}
                rx={p * 0.45}
                fill="#fffdf7"
                stroke="#938e82"
              />
              <circle cx={s * 1.12} cy={s * 0.65} r={s * 0.085} fill="#faf8ef" stroke="#938e82" />
            </g>
          </>
        )
      }
      case 'dining':
      case 'coffee': {
        const r = Math.min(u * 0.135, 14)
        return (
          <>
            {frame('#e5b994', '#996f4d', 1.25 * p)}
            <rect x={p} y={p} width={w - 2 * p} height={h - 2 * p} rx={p} stroke="#b48b69" fill="#f3d9bb" />
            {k === 'dining' ? (
              fields(2, (i) => (
                <g transform={`translate(${w / 2} ${i ? h - p - r * 1.35 : p + r * 1.35})`}>
                  <circle r={r} fill="#fffdf6" stroke="#b58a65" />
                  <circle r={0.62 * r} fill="none" stroke="#d8b697" />
                  <path
                    d={`M${-1.45 * r} ${-r * 0.7}v${1.4 * r} M${1.45 * r} ${-r * 0.7}v${1.4 * r}`}
                    stroke="#9e7756"
                  />
                </g>
              ))
            ) : (
              <rect
                x={w * 0.32}
                y={h * 0.25}
                width={w * 0.36}
                height={h * 0.5}
                fill="#fffaf1"
                stroke="#a27e61"
              />
            )}
          </>
        )
      }
      case 'piano':
        return (
          <>
            {frame('#485052', '#303739')}
            <rect x={p} y={h * 0.43} width={w - 2 * p} height={h * 0.49} fill="#fffdf6" />
            {fields(14, (i) => (
              <rect
                x={p + ((i + 1) * (w - 2 * p)) / 15}
                y={h * 0.43}
                width={(w - 2 * p) / 30}
                height={h * ([2, 6, 9, 13].includes(i) ? 0.49 : 0.28)}
                fill="#454b4d"
              />
            ))}
          </>
        )
      case 'pool':
        return (
          <>
            {frame('#739d91', '#665344')}
            {fields(6, (i) => (
              <circle cx={p + ((i % 3) * (w - 2 * p)) / 2} cy={i < 3 ? p : h - p} r={p * 0.8} fill="#33433d" />
            ))}
          </>
        )
      default:
        return (
          <>
            {frame('#e6e4da', '#78796f')}
            <text
              x={w / 2}
              y={h / 2}
              textAnchor="middle"
              dominantBaseline="middle"
              fontSize={Math.min(15, (1.42 * w) / Math.max(1, f.name.length), h * 0.45)}
              fill="#43463f"
            >
              {f.name}
            </text>
          </>
        )
    }
  }
  return (
    <g data-symbol={k} strokeWidth={lw} strokeLinecap="round" strokeLinejoin="round">
      {draw()}
    </g>
  )
}
