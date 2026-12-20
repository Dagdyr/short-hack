import type { DecorItem } from "@metrazh/core";

type Kind = DecorItem["kind"];
const forms: Record<Kind, [string, string, string]> = {
  nightstand: ["тумбочка", "тумбочки", "тумбочек"],
  plant: ["растение", "растения", "растений"],
  rug: ["ковёр", "ковра", "ковров"],
  floor_lamp: ["торшер", "торшера", "торшеров"],
  tv_stand: ["ТВ-тумба", "ТВ-тумбы", "ТВ-тумб"],
  coffee_table: ["журнальный столик", "журнальных столика", "журнальных столиков"],
  picture: ["картина", "картины", "картин"],
};
const plural = new Intl.PluralRules("ru");

export function decorSummary(decor: DecorItem[]) {
  const counts = new Map<Kind, number>();
  for (const { kind } of decor) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return Array.from(counts, ([kind, count]) => {
    const [one, few, many] = forms[kind];
    const form = plural.select(count);
    return count === 1 ? one : `${count} ${form === "one" ? one : form === "few" ? few : many}`;
  }).join(", ");
}

function shape(kind: Kind, w: number, h: number) {
  const radius = Math.min(w, h) / 2 - 2;
  switch (kind) {
    case "rug": {
      const step = Math.min(36, h * 0.55);
      const count = Math.max(1, Math.floor((w - 16) / step));
      return <g stroke="#C9AA88" strokeWidth={1.5} fill="none" opacity={0.75}>
        <rect x={1} y={1} width={w - 2} height={h - 2} rx={10} fill="#EAD9C6" />
        <rect x={7} y={7} width={w - 14} height={h - 14} rx={6} />
        {Array.from({ length: count }, (_, i) =>
          <path key={i} transform={`translate(${w / 2 + (i - (count - 1) / 2) * step} ${h / 2})`}
            d={`M0 ${-step / 2} L${step * 0.38} 0 L0 ${step / 2} L${-step * 0.38} 0 Z`} />)}
      </g>;
    }
    case "plant":
      return <g transform={`translate(${w / 2} ${h / 2})`}>
        <circle r={radius} fill="#4C9A5B" />
        {[0, 72, 144, 216, 288].map(angle =>
          <ellipse key={angle} transform={`rotate(${angle})`} cy={-radius * 0.5}
            rx={radius * 0.23} ry={radius * 0.43} fill="#8BC79A" />)}
      </g>;
    case "nightstand":
      return <>
        <rect x={2} y={2} width={w - 4} height={h - 4} rx={4} fill="#E7D3B8" stroke="#B89B78" strokeWidth={2} />
        <line x1={w * 0.35} x2={w * 0.65} y1={h - 8} y2={h - 8} stroke="#896B4A" strokeWidth={3} strokeLinecap="round" />
      </>;
    case "floor_lamp":
      return <g transform={`translate(${w / 2} ${h / 2})`}>
        <circle r={radius} fill="#FFF4CC" stroke="#BA9144" strokeWidth={3} />
        <circle r={radius * 0.35} fill="#E8B95E" />
      </g>;
    case "tv_stand":
      return <>
        <rect x={2} y={2} width={w - 4} height={h - 4} rx={4} fill="#E7D3B8" stroke="#B89B78" strokeWidth={2} />
        <rect x={w * 0.1} y={h * 0.35} width={w * 0.8} height={6} rx={2} fill="#485466" />
      </>;
    case "coffee_table":
      return <rect x={2} y={2} width={w - 4} height={h - 4} rx={14} fill="#F3E5D3" stroke="#B89B78" strokeWidth={2} />;
    case "picture":
      return <line x1={w > h ? 0 : w / 2} x2={w > h ? w : w / 2} y1={w > h ? h / 2 : 0} y2={w > h ? h / 2 : h}
        stroke="#AD7654" strokeWidth={7} strokeLinecap="round" />;
  }
}

export function DecorGlyph({ item, Y }: { item: DecorItem; Y: (y: number) => number }) {
  // Ядро возвращает габариты уже повёрнутого предмета в координатах плана.
  const { x, y, angle } = item;
  const [w, h] = angle % 180 ? [item.h, item.w] : [item.w, item.h];
  return <g transform={`translate(${x + item.w / 2} ${Y(y + item.h / 2)}) rotate(${-angle}) translate(${-w / 2} ${-h / 2})`}>
    <title>{item.name}</title>
    {shape(item.kind, w, h)}
  </g>;
}
