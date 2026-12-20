// Полная расстановка силами ИИ: промпт, схема ответа и проверка. Ядро здесь только проверяет и сообщает ошибки.
import type { Angle, Apartment, Placement, Seg, VariantResult } from "./types";
import type { DecorItem } from "./decor";
import type { AiExtra } from "./ailayout.types";
import { checkPlan, wallsOf } from "./validate";
import { verifyVariant } from "./verify";
import { describeRooms } from "./planner";
import { kindOf } from "./rules";

const FORMAT_RULES = "## Входной файл\n\nJSON в UTF-8. Корневой объект содержит `version: 1`, `unit: \"cm\"`, `grid: 10` и массив `apartments`. От 1 до 10 квартир. Габариты до 1000 × 1000 см, до 3 исходных внутренних стен, до 14 предметов, до 8 пожеланий на квартиру. Для одной квартиры оставьте её единственным элементом массива. Ответ привязывается к ID, индекс в массиве не нужен.\n\n| Поле квартиры | Значение |\n|---|---|\n| id, name | Уникальная строка в наборе и название для интерфейса |\n| outline | Массив вершин [x,y] по контуру против часовой стрелки. Соедините последнюю с первой. Контур простой, без отверстий, возможны ниши |\n| entry | Один вход на наружной стене |\n| windows | Массив отрезков на наружных стенах |\n| walls | Внутренние стены. У каждой есть id, line, door и логический признак load_bearing |\n| furniture | Предметы с полями id, name, size и required. Два одинаковых стола имеют разные ID |\n| wishes | Пожелания с полями id, type, items. Все они необязательны |\n\nКоординаты целые, в сантиметрах, кратны 10. Начало координат в левом нижнем углу габаритного прямоугольника. X растёт вправо, Y вверх. Все отрезки имеют вид [x1,y1,x2,y2] и направлены вправо или вверх. У стены line задаёт всю линию, door — проём внутри неё. Линии имеют нулевую толщину. Стены контура не дублируются в walls и всегда остаются на месте.\n\nУ каждого предмета size = [ширина, глубина]. Все предметы с required = true обязательны. Для сравнения результатов учитываются также размещённые необязательные предметы и выполненные пожелания.\n\n| type | items | Условие |\n|---|---|---|\n| same_room | Два ID | Предметы стоят в одной комнате |\n| separate | Два ID | Предметы стоят в разных комнатах |\n| near_window | Один ID | Предмет у окна |\n\nКомнаты определяются по плану после изменений. Для определения комнат условно закрываем все двери и ищем связанные по сторонам клетки. Для проходов двери открываем. Для near_window проекция предмета на отрезок окна должна перекрывать хотя бы 60 см. Расстояние по перпендикуляру до окна не более 50 см. На всей ширине перекрытия между предметом и окном нет других предметов, сплошных стен или участков вне квартиры. Если указанный предмет отсутствует, пожелание не выполнено.\n\n## Выходной файл\n\nКорневой объект с единственным полем results. Для каждой квартиры верните одну запись с полями id, base и remodel. Ниже показана структура ответа для условной квартиры с одним предметом. Для запуска используйте готовый пример из стартового архива.\n\n```json\n{\n  \"results\": [{\n    \"id\": \"example\",\n    \"base\": {\n      \"items\": [{\"id\":\"D\",\"x\":100,\"y\":200,\"angle\":0}]\n    },\n    \"remodel\": {\n      \"remove\":[\"w1\"],\n      \"add\":[{\"line\":[300,0,300,450],\"door\":[300,100,300,190]}],\n      \"items\":[{\"id\":\"D\",\"x\":20,\"y\":100,\"angle\":90}]\n    }\n  }]\n}\n```\n\n- **base** сохраняет все стены. В нём только items.\n- **remodel** содержит items, remove и add. Даже пустые массивы передаются явно. Хотя бы одна стена или положение проёма должны измениться.\n- **items** содержит только размещённые предметы из входа. x и y обозначают левый нижний угол прямоугольника после поворота. Допустимые значения angle — целые 0, 90, 180 и 270. При 90 и 270 ширина и глубина меняются местами. Угол и координаты обязательны.\n- **remove** содержит ID удаляемых ненесущих стен. Исчезает вся стена вместе с её проёмом. Для переноса перегородки удалите старую и добавьте новую.\n- **add** содержит до трёх новых перегородок. У каждой есть только line и door. Один проём шириной 80–120 см строго внутри перегородки, отступ с каждой стороны хотя бы 10 см.\n- Если вариант не найден, замените именно этот вариант объектом `{\"reason\":\"Не удалось разместить шкаф, сохранив проход шириной 60 см\"}`. Нужна непустая причина до 500 символов. Второй вариант по-прежнему проверяется. Это сообщение само по себе не доказывает невозможность решения.\n\nФайл до 4 МБ. Используйте указанные поля без дополнительных ключей. ID в каждой коллекции уникальны в пределах соответствующей квартиры. Повторный или неизвестный id квартиры — ошибка файла. Отсутствие варианта — ошибка конкретного варианта.\n\n## Правила геометрии\n\n1. Стены не могут выходить за контур, накладываться или пересекаться крест-накрест. Углы и Т-образные соединения разрешены. Стена не может касаться входа, окна или проёма другой стены, включая концы. Обе стороны каждого участка внутренней стены должны принадлежать разным комнатам. После удаления опорной перегородки проверьте, не остался ли свободный конец другой стены.\n2. Мебель целиком внутри квартиры. Предметы могут соприкасаться краями и стоять вплотную к стене. Нельзя накладывать их друг на друга, пересекать стены и занимать клетки непосредственно вдоль входа или дверного проёма с любой стороны. К окну мебель ставить можно.\n3. Проверьте проход, перемещая квадрат 60 × 60 см по сетке с шагом 10 см вверх, вниз, влево и вправо. Его начальная сторона целиком лежит на входе, сам квадрат внутри. Нельзя выходить за контур, пересекать сплошные участки стен или мебель. Касание краёв допустимо.\n4. Из входа нужно попасть во все комнаты. Для каждого проёма должен существовать прямой проход через него с площадками 60 × 60 см по обе стороны. К каждому предмету должна подходить хотя бы одна доступная позиция квадрата, соприкасающаяся с ним полной стороной длиной 60 см без стены между ними.\n";

const DESIGN = [
  "ГЛАВНЫЙ КРИТЕРИЙ — насколько удобно человеку жить в этой квартире. Думай как профессиональный дизайнер интерьера.",
  "- Назначь комнатам функции, как в нормальной квартире: спальня (непроходная, с окном), детская, кабинет, гостиная, кухня-столовая, прихожая у входа. Кровать не в проходной комнате со входом и не в кухне; обеденный стол — в кухне-столовой/гостиной.",
  "- Кровать: изголовьем к сплошной стене, не напротив двери вплотную, ближе к окну, но не изголовьем под окном. Двуспальная — подход ≥ 60 см с двух сторон, односпальная — с одной.",
  "- Шкаф спинкой к стене, перед ним ≥ 70 см для дверец, не закрывает окно. У входа — только хранение (шкаф, комод, обувница).",
  "- Обеденный стол: вокруг ≥ 70 см под стулья и ещё ≥ 40–50 см на проход за ними. Письменный стол — у окна длинной стороной (свет), перед ним ≥ 70–90 см под стул.",
  "- Диван спинкой к стене, перед ним ≥ 90 см; напротив — ТВ-тумба (декор).",
  "- Проходы: минимум по формату 60 см, но стремись к 90 см на основных путях (вход → комнаты → окна), где возможно 120 см (разойтись двоим). Центр комнат свободный, мебель по периметру.",
  "- (устарело, см. ниже) Добавь недостающее для жизни в extra (до 6 предметов, всего мебели в квартире ≤ 14): стулья к обеденному столу (по числу спальных мест: двуспальная = 2, односпальная = 1; минимум 2; столу < 120 см — 2, 120–159 — 4, ≥ 160 — 6), по одному рабочему стулу к письменному столу, при необходимости тумбочку, обувницу. Стул — 60×60 (по формату к любому предмету должен подходить квадрат 60×60 полной стороной). Стул ставь вплотную к столу. Лучше не добавлять, чем загромоздить.",
  "- Декор в decor (необязательно, умеренно): тумбочки у кровати, ковёр, журнальный столик, ТВ-тумба, торшер, растение (≤ 2 на квартиру). kind ∈ nightstand|plant|rug|floor_lamp|tv_stand|coffee_table|picture. Декор не перекрывает мебель (кроме ковра) и зоны перед шкафами/столами/диваном.",
].join("\n");

export const AI_LAYOUT_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["summary", "items", "extra", "remove", "add", "decor"],
  properties: {
    summary: { type: "string" },
    items: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "x", "y", "angle"], properties: { id: { type: "string" }, x: { type: "integer" }, y: { type: "integer" }, angle: { type: "integer", enum: [0, 90, 180, 270] } } } },
    extra: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "name", "w", "d", "x", "y", "angle"], properties: { id: { type: "string" }, name: { type: "string" }, w: { type: "integer" }, d: { type: "integer" }, x: { type: "integer" }, y: { type: "integer" }, angle: { type: "integer", enum: [0, 90, 180, 270] } } } },
    remove: { type: "array", items: { type: "string" } },
    add: { type: "array", items: { type: "object", additionalProperties: false, required: ["line", "door"], properties: { line: { type: "array", items: { type: "integer" } }, door: { type: "array", items: { type: "integer" } } } } },
    decor: { type: "array", items: { type: "object", additionalProperties: false, required: ["kind", "x", "y", "w", "h", "angle"], properties: { kind: { type: "string", enum: ["nightstand", "plant", "rug", "floor_lamp", "tv_stand", "coffee_table", "picture"] }, x: { type: "integer" }, y: { type: "integer" }, w: { type: "integer" }, h: { type: "integer" }, angle: { type: "integer", enum: [0, 90, 180, 270] } } } },
  },
} as const;

/** Сколько стульев нужно: обеденные по спальным местам (двуспальная = 2, односпальная = 1, минимум 2, предел по длине стола), рабочие — по одному на письменный стол. */
export function chairPlan(apt: Apartment) {
  const kinds = apt.furniture.map(f => ({ f, k: kindOf(f.name) }));
  const tables = kinds.filter(x => x.k === "dining_table"), desks = kinds.filter(x => x.k === "desk");
  const hasChairs = kinds.some(x => x.k === "chair");
  const sleep = kinds.reduce((n, x) => n + (x.k === "double_bed" ? 2 : x.k === "bed" ? 1 : 0), 0);
  let dining = 0;
  if (tables.length && !hasChairs) { const len = Math.max(...tables[0].f.size); dining = Math.min(Math.max(2, sleep), len < 120 ? 2 : len < 160 ? 4 : 6); }
  let work = hasChairs ? 0 : desks.length;
  while (apt.furniture.length + dining + work > 14 && work > 0) work--;
  while (apt.furniture.length + dining + work > 14 && dining > 2) dining--;
  if (apt.furniture.length + dining + work > 14) dining = 0;
  return { dining, work, table: tables[0]?.f.id, desks: desks.map(x => x.f.id) };
}

export function aiLayoutPrompt(apt: Apartment, variant: "base" | "remodel", previous?: { answer: unknown; errors: string[] }): string {
  const cp = chairPlan(apt);
  return [
    "ДОБАВЛЕНИЯ (extra) — СТРОГО: можно добавлять ТОЛЬКО стулья. Ровно " + cp.dining + " шт. name=\"Стул\" (60×60) вплотную к обеденному столу " + (cp.table ?? "—") + " (касаются его стороной, вокруг стола) и ровно " + cp.work + " шт. name=\"Рабочий стул\" (60×60) вплотную к фронту каждого письменного стола (" + cp.desks.join(", ") + "). Количество одинаковое в обоих вариантах (base и remodel). НИЧЕГО больше не добавляй: никаких кухонь, гарнитуров, вторых столов, шкафов, обувниц. Стулья не перекрывают проходы и другие предметы.",
    "ЗОНИРОВАНИЕ — СТРОГО: обеденный стол и кровати — в РАЗНЫХ комнатах (если комната одна — студия — допускается, но поставь их в разных зонах подальше друг от друга). Кровать — не в комнате со входом, если есть другая комната.",
    "Ты — профессиональный дизайнер интерьера и инженер. Полностью спланируй квартиру и расставь мебель. Тебе дают квартиру в формате кейса; ответь JSON по схеме.",
    variant === "base"
      ? "ВАРИАНТ base: все стены остаются как есть, remove и add — пустые массивы."
      : "ВАРИАНТ remodel: можно убрать ненесущие стены (remove — их id, load_bearing=false) и/или добавить до 3 новых перегородок (add: line + door, проём 80–120 см строго внутри линии с отступом ≥ 10 см с каждой стороны) так, чтобы получилась удобная квартира с нормальными комнатами (не уже 1,8 м, не меньше ~6 м²). Хотя бы одна стена или проём ОБЯЗАТЕЛЬНО должны измениться. Новая перегородка не может касаться входа, окна или проёма другой стены, обе стороны должны принадлежать разным комнатам, нельзя пересекать стены крест-накрест.",
    "items: КАЖДЫЙ предмет из furniture квартиры (обязательные — обязательно; необязательные — если удобно помещаются, иначе пропусти). x,y — левый нижний угол прямоугольника ПОСЛЕ поворота, кратно 10; при angle 90/270 ширина и глубина меняются местами. angle 0: «лицо» (фронт) предмета смотрит вниз (−Y), 90 — вправо (+X), 180 — вверх (+Y), 270 — влево (−X); спинка — с противоположной стороны.",
    "extra: добавленные тобой предметы: id вида X1, X2…, name по-русски, w×d — ширина×глубина до поворота, кратно 10.",
    "Перед ответом мысленно проверь каждое правило формата: ничто не пересекается, всё внутри контура, нет мебели в клетках вдоль входа и проёмов (полоса 10 см по обе стороны), проход квадратом 60×60 от входа во все комнаты и к каждому предмету полной стороной, пожелания (wishes) по возможности выполнены.",
    DESIGN,
    "Правила формата:", FORMAT_RULES,
    "Комнаты (по исходным стенам): " + JSON.stringify(describeRooms(apt)),
    "Квартира: " + JSON.stringify(apt),
    previous ? "ТВОЙ ПРЕДЫДУЩИЙ ОТВЕТ НЕ ПРОШЁЛ ПРОВЕРКУ. Ошибки:\n- " + previous.errors.slice(0, 20).join("\n- ") + "\nПредыдущий ответ: " + JSON.stringify(previous.answer).slice(0, 8000) + "\nИсправь ошибки, сдвинув/повернув/убрав проблемные предметы, сохранив удачные решения. Верни полный ответ заново." : "",
  ].join("\n");
}

const snap = (n: unknown) => Math.round(Number(n) / 10) * 10;
const seg = (s: unknown): Seg => (Array.isArray(s) && s.length === 4 ? s.map(snap) : [0, 0, 0, 0]) as Seg;
const ANG = new Set([0, 90, 180, 270]);

export interface AiLayoutCheck { soft: string[]; ok: boolean; variant: VariantResult; apartment: Apartment; extra: AiExtra[]; decor: DecorItem[]; summary: string; errors: string[] }

/** Проверяет ответ ИИ: формат кейса (verifyVariant) + наложения/проходы/доступ с учётом добавленных ИИ предметов (checkPlan). */
export function checkAiLayout(apt: Apartment, variant: "base" | "remodel", answer: any): AiLayoutCheck {
  const errors: string[] = [];
  const summary = typeof answer?.summary === "string" ? answer.summary.slice(0, 1500) : "";
  const ids = new Set(apt.furniture.map(f => f.id));
  const extra: AiExtra[] = [];
  for (const e of Array.isArray(answer?.extra) ? answer.extra : []) {
    if (extra.length >= 6 || apt.furniture.length + extra.length >= 14) break;
    const w = snap(e?.w), d = snap(e?.d);
    if (typeof e?.name !== "string" || !e.name.trim() || !(w >= 10 && d >= 10 && w <= 400 && d <= 400) || !ANG.has(e?.angle)) continue;
    if (kindOf(e.name) !== "chair") continue; // добавлять можно только стулья
    let id = (variant === "base" ? "XB" : "XR") + (extra.length + 1); while (ids.has(id)) id += "_";
    ids.add(id);
    extra.push({ id, name: e.name.trim().slice(0, 40), size: [w, d], x: snap(e.x), y: snap(e.y), angle: e.angle as Angle });
  }
  const items0: Placement[] = (Array.isArray(answer?.items) ? answer.items : [])
    .filter((p: any) => apt.furniture.some(f => f.id === p?.id) && ANG.has(p?.angle))
    .map((p: any) => ({ id: p.id, x: snap(p.x), y: snap(p.y), angle: p.angle as Angle }));
  const rem0: string[] = variant === "remodel" && Array.isArray(answer?.remove) ? answer.remove.filter((x: unknown) => typeof x === "string") : [];
  const add0 = variant === "remodel" && Array.isArray(answer?.add) ? answer.add.slice(0, 3).map((w: any) => ({ line: seg(w?.line), door: seg(w?.door) })) : [];
  const rectOf = (p: { x: number; y: number; angle: number }, size: [number, number]) => { const [w, d] = p.angle % 180 ? [size[1], size[0]] : size; return { x0: p.x, y0: p.y, x1: p.x + w, y1: p.y + d }; };
  // Стул должен касаться стороной своего стола (обеденного или письменного).
  const tableRects = items0.filter(p => ["dining_table", "desk"].includes(kindOf(apt.furniture.find(f => f.id === p.id)!.name))).map(p => rectOf(p, apt.furniture.find(f => f.id === p.id)!.size));
  const touches = (a: { x0: number; y0: number; x1: number; y1: number }, b: typeof a) =>
    ((a.x1 === b.x0 || b.x1 === a.x0) && a.y0 < b.y1 && b.y0 < a.y1) || ((a.y1 === b.y0 || b.y1 === a.y0) && a.x0 < b.x1 && b.x0 < a.x1);
  const lost: string[] = [];
  for (let i = extra.length - 1; i >= 0; i--) if (!tableRects.some(t => touches(rectOf(extra[i], extra[i].size), t))) lost.push(extra.splice(i, 1)[0].name);
  // Добавленные стулья не должны ничего ломать: если из-за стула есть нарушение — убираем этот стул.
  for (let guard = 0; guard < 8; guard++) {
    const fx: Apartment = { ...apt, furniture: [...apt.furniture, ...extra.map(e => ({ id: e.id, name: e.name, size: e.size, required: false }))] };
    const { model: _m, ...c } = checkPlan(fx, wallsOf(fx, rem0, add0), [...items0, ...extra.map(e => ({ id: e.id, x: e.x, y: e.y, angle: e.angle }))], { requireAll: false });
    const bad = new Set(c.violations.flatMap(v => (v.items ?? []).filter(id => extra.some(e => e.id === id))));
    const blocking = c.violations.some(v => !v.items?.length) && extra.length;
    if (!bad.size && !blocking) break;
    const victim = bad.size ? extra.findIndex(e => bad.has(e.id)) : extra.length - 1;
    lost.push(extra.splice(victim, 1)[0].name);
  }
  const full: Apartment = { ...apt, furniture: [...apt.furniture, ...extra.map(e => ({ id: e.id, name: e.name, size: e.size, required: false }))] };
  const items: Placement[] = (Array.isArray(answer?.items) ? answer.items : [])
    .filter((p: any) => apt.furniture.some(f => f.id === p?.id) && ANG.has(p?.angle))
    .map((p: any) => ({ id: p.id, x: snap(p.x), y: snap(p.y), angle: p.angle as Angle }));
  const seen = new Set<string>(); const uniq = items.filter(p => !seen.has(p.id) && seen.add(p.id));
  const remove: string[] = variant === "remodel" && Array.isArray(answer?.remove) ? answer.remove.filter((x: unknown) => typeof x === "string") : [];
  const add = variant === "remodel" && Array.isArray(answer?.add) ? answer.add.slice(0, 3).map((w: any) => ({ line: seg(w?.line), door: seg(w?.door) })) : [];
  const out = variant === "base" ? { items: uniq } : { items: uniq, remove, add };
  const rep = verifyVariant(apt, out, variant);
  errors.push(...rep.errors);
  const extraPl = extra.map(e => ({ id: e.id, x: e.x, y: e.y, angle: e.angle }));
  const all = [...uniq, ...extraPl];
  const { model, ...check } = checkPlan(full, wallsOf(full, remove, add), all, { requireAll: false });
  for (const v of check.violations) { const m = v.message + (v.items?.length ? " [" + v.items.join(", ") + "]" : ""); if (!errors.includes(m)) errors.push(m); }
  const missing = apt.furniture.filter(f => f.required && !seen.has(f.id)).map(f => f.id);
  const soft: string[] = [];
  const cp = chairPlan(apt);
  const nd = extra.filter(e => kindOf(e.name) === "chair" && !/рабоч/i.test(e.name)).length, nw = extra.length - nd;
  if (nd < cp.dining) soft.push("Обеденных стульев вплотную к столу " + nd + " из " + cp.dining + (lost.length ? " (убраны мешающие/не у стола: " + lost.join(", ") + ")" : ""));
  if (nw < cp.work) soft.push("Рабочих стульев у письменных столов " + nw + " из " + cp.work);
  const roomOf = check.itemRoom;
  const tableIds = apt.furniture.filter(f => kindOf(f.name) === "dining_table").map(f => f.id);
  const bedIds = apt.furniture.filter(f => ["bed", "double_bed"].includes(kindOf(f.name))).map(f => f.id);
  if (check.rooms.length > 1 && tableIds.some(t => bedIds.some(b => roomOf[t] !== undefined && roomOf[t] === roomOf[b]))) soft.push("Обеденный стол стоит в одной комнате с кроватью — разведи по разным комнатам");
  if (missing.length) errors.push("Не размещены обязательные предметы: " + missing.join(", "));
  // Декор: оставляем только то, что внутри квартиры и не перекрывает мебель (ковёр и картина — можно).
  const rects = all.map(p => { const f = full.furniture.find(x => x.id === p.id)!; const [w, d] = p.angle % 180 ? [f.size[1], f.size[0]] : f.size; return { x0: p.x, y0: p.y, x1: p.x + w, y1: p.y + d }; });
  const xs = apt.outline.map(p => p[0]), ys = apt.outline.map(p => p[1]);
  const decor: DecorItem[] = [];
  (Array.isArray(answer?.decor) ? answer.decor : []).slice(0, 12).forEach((d: any, i: number) => {
    const r = { x0: snap(d?.x), y0: snap(d?.y), x1: snap(d?.x) + snap(d?.w), y1: snap(d?.y) + snap(d?.h) };
    if (!(r.x1 > r.x0 && r.y1 > r.y0) || r.x0 < Math.min(...xs) || r.y0 < Math.min(...ys) || r.x1 > Math.max(...xs) || r.y1 > Math.max(...ys)) return;
    const walkable = d.kind === "rug" || d.kind === "picture";
    const hit = (a: typeof r) => a.x0 < r.x1 && r.x0 < a.x1 && a.y0 < r.y1 && r.y0 < a.y1;
    if (!walkable && (rects.some(hit) || decor.some(o => !o.walkable && hit({ x0: o.x, y0: o.y, x1: o.x + o.w, y1: o.y + o.h })))) return;
    decor.push({ id: "decor-ai-" + (i + 1), kind: d.kind, name: ({ nightstand: "Прикроватная тумбочка", plant: "Растение", rug: "Ковёр", floor_lamp: "Торшер", tv_stand: "ТВ-тумба", coffee_table: "Журнальный столик", picture: "Картина" } as Record<string, string>)[d.kind] ?? "Декор",
      x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0, angle: (ANG.has(d.angle) ? d.angle : 0) as Angle, walkable });
  });
  const ok = errors.length === 0;
  const res: VariantResult = ok
    ? (variant === "base" ? { ok: true, kind: "base", items: all, check, summary } : { ok: true, kind: "remodel", items: all, remove, add, check, summary })
    : { ok: false, kind: variant, reason: "ИИ не нашёл корректную расстановку: " + errors.slice(0, 3).join("; ").slice(0, 400) };
  return { ok, variant: res, apartment: full, extra, decor, summary, errors, soft };
}

/** Насколько ответ близок к корректному (для выбора лучшей попытки): меньше ошибок — лучше. */
export const layoutScore = (c: AiLayoutCheck) => (c.ok ? 1e6 : 0) - c.errors.length * 10 - c.soft.length;
export { kindOf };
