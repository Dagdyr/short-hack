// Распознавание плана квартиры по фото: промпт для ИИ и нормализация ответа в формат batch.json.
import type { Apartment } from "./types";
import { validateBatch } from "./verify";
import { describeRooms } from "./planner";
import { solveBase } from "./solver";

const FORMAT_INPUT = "## Входной файл\n\nJSON в UTF-8. Корневой объект содержит `version: 1`, `unit: \"cm\"`, `grid: 10` и массив `apartments`. От 1 до 10 квартир. Габариты до 1000 × 1000 см, до 3 исходных внутренних стен, до 14 предметов, до 8 пожеланий на квартиру. Для одной квартиры оставьте её единственным элементом массива. Ответ привязывается к ID, индекс в массиве не нужен.\n\n| Поле квартиры | Значение |\n|---|---|\n| id, name | Уникальная строка в наборе и название для интерфейса |\n| outline | Массив вершин [x,y] по контуру против часовой стрелки. Соедините последнюю с первой. Контур простой, без отверстий, возможны ниши |\n| entry | Один вход на наружной стене |\n| windows | Массив отрезков на наружных стенах |\n| walls | Внутренние стены. У каждой есть id, line, door и логический признак load_bearing |\n| furniture | Предметы с полями id, name, size и required. Два одинаковых стола имеют разные ID |\n| wishes | Пожелания с полями id, type, items. Все они необязательны |\n\nКоординаты целые, в сантиметрах, кратны 10. Начало координат в левом нижнем углу габаритного прямоугольника. X растёт вправо, Y вверх. Все отрезки имеют вид [x1,y1,x2,y2] и направлены вправо или вверх. У стены line задаёт всю линию, door — проём внутри неё. Линии имеют нулевую толщину. Стены контура не дублируются в walls и всегда остаются на месте.\n\nУ каждого предмета size = [ширина, глубина]. Все предметы с required = true обязательны. Для сравнения результатов учитываются также размещённые необязательные предметы и выполненные пожелания.\n\n| type | items | Условие |\n|---|---|---|\n| same_room | Два ID | Предметы стоят в одной комнате |\n| separate | Два ID | Предметы стоят в разных комнатах |\n| near_window | Один ID | Предмет у окна |\n\nКомнаты определяются по плану после изменений. Для определения комнат условно закрываем все двери и ищем связанные по сторонам клетки. Для проходов двери открываем. Для near_window проекция предмета на отрезок окна должна перекрывать хотя бы 60 см. Расстояние по перпендикуляру до окна не более 50 см. На всей ширине перекрытия между предметом и окном нет других предметов, сплошных стен или участков вне квартиры. Если указанный предмет отсутствует, пожелание не выполнено.\n\n";
const GEOMETRY = "1. Стены не могут выходить за контур, накладываться или пересекаться крест-накрест. Углы и Т-образные соединения разрешены. Стена не может касаться входа, окна или проёма другой стены, включая концы. Обе стороны каждого участка внутренней стены должны принадлежать разным комнатам. После удаления опорной перегородки проверьте, не остался ли свободный конец другой стены.\n2. Мебель целиком внутри квартиры. Предметы могут соприкасаться краями и стоять вплотную к стене. Нельзя накладывать их друг на друга, пересекать стены и занимать клетки непосредственно вдоль входа или дверного проёма с любой стороны. К окну мебель ставить можно.";
const SAMPLE = "{\"id\":\"A02\",\"name\":\"Два рабочих места\",\"outline\":[[0,0],[760,0],[760,540],[0,540]],\"entry\":[130,0,220,0],\"windows\":[[40,540,180,540],[500,540,640,540]],\"walls\":[{\"id\":\"w1\",\"load_bearing\":false,\"line\":[340,0,340,540],\"door\":[340,180,340,270]}],\"furniture\":[{\"id\":\"B\",\"name\":\"Двуспальная кровать\",\"size\":[160,200],\"required\":true},{\"id\":\"D1\",\"name\":\"Письменный стол\",\"size\":[120,60],\"required\":true},{\"id\":\"D2\",\"name\":\"Письменный стол\",\"size\":[120,60],\"required\":true},{\"id\":\"W\",\"name\":\"Шкаф\",\"size\":[150,60],\"required\":true},{\"id\":\"C\",\"name\":\"Диван\",\"size\":[200,90],\"required\":true},{\"id\":\"R\",\"name\":\"Стеллаж\",\"size\":[90,40],\"required\":false}],\"wishes\":[{\"id\":\"p1\",\"type\":\"near_window\",\"items\":[\"D1\"]},{\"id\":\"p2\",\"type\":\"near_window\",\"items\":[\"D2\"]},{\"id\":\"p3\",\"type\":\"same_room\",\"items\":[\"D1\",\"D2\"]},{\"id\":\"p4\",\"type\":\"separate\",\"items\":[\"B\",\"D1\"]}]}";

export const PHOTO_GEOMETRY_PROMPT = [
  "Ты — помощник сервиса расстановки мебели. На приложенном изображении — план квартиры (фото, скан или рисунок от руки) с размерами.",
  "ШАГ 1 из 2: распознай ТОЛЬКО геометрию квартиры. Мебель на этом шаге не нужна: furniture и wishes — пустые массивы.",
  "Ответь только JSON-объектом квартиры (не всего batch), без пояснений и без markdown.",
  "Правила перевода:",
  "- Все размеры — в сантиметрах, кратны 10 (метры ×100, миллиметры ÷10, округляй до 10). Начало координат — левый нижний угол, X вправо, Y вверх (верх картинки — большие Y).",
  "- Сначала найди общие габариты квартиры по подписанным размерам (сумма размеров по каждой стороне должна сходиться), потом контур. outline — внешний контур против часовой стрелки. Если размеры не подписаны — оцени по пропорциям и типичным размерам (дверь 80–90 см).",
  "- entry — входная дверь квартиры на наружной стене (отрезок 80–100 см). windows — окна на наружных стенах.",
  "- walls — внутренние стены с id w1, w2…; door — проём (дверь) внутри стены; load_bearing: true только если стена явно толстая/несущая, иначе false. Не больше 3 стен: если их больше, оставь самые важные.",
  "- id квартиры — \"PHOTO\", name — короткое описание.",
  "Формат (выдержка из спецификации):", FORMAT_INPUT, GEOMETRY,
  "Пример квартиры в этом формате (у тебя furniture и wishes пустые):", SAMPLE,
].join("\n");

/** Шаг 2: список мебели для уже распознанной квартиры. */
export function photoFurniturePrompt(apt: Apartment): string {
  const xs = apt.outline.map(p => p[0]), ys = apt.outline.map(p => p[1]);
  return [
    "Ты — помощник сервиса расстановки мебели. На изображении — план квартиры. Геометрию мы уже распознали (ниже).",
    "ШАГ 2 из 2: перечисли мебель, которая нарисована или подписана на плане. Координаты НЕ нужны — расставит сервис.",
    "Ответь только JSON: {\"furniture\":[{\"id\":\"B\",\"name\":\"Двуспальная кровать\",\"size\":[160,200]}],\"wishes\":[]}. Без markdown.",
    "- name — по-русски, понятное название (Двуспальная кровать, Односпальная кровать, Шкаф, Комод, Письменный стол, Обеденный стол, Диван, Кресло, Стеллаж, Пианино…).",
    "- size = [ширина, глубина] в см, кратно 10. Если размер не подписан — типичный: двуспальная кровать 160×200, односпальная 90×200, шкаф 150×60, диван 200×90, кресло 80×80, письменный стол 120×60, обеденный стол 140×80, комод 100×50.",
    "- Сантехнику, плиту, раковину, двери, окна, растения и декор НЕ включай. Не больше 14 предметов. id короткие и уникальные (B, W1, D…).",
    "- Если мебели на плане нет — предложи типичный набор под эти комнаты (не больше 6 предметов).",
    "- wishes (необязательно): near_window для письменного стола; same_room/separate по смыслу. Формат пожеланий: {id, type, items}.",
    "Габариты квартиры: " + (Math.max(...xs) - Math.min(...xs)) + " × " + (Math.max(...ys) - Math.min(...ys)) + " см.",
    "Комнаты: " + JSON.stringify(describeRooms(apt)),
    "Квартира: " + JSON.stringify({ outline: apt.outline, entry: apt.entry, windows: apt.windows, walls: apt.walls }),
  ].join("\n");
}

const snap = (n: unknown) => Math.round(Number(n) / 10) * 10;
const seg = (s: unknown): number[] => {
  if (!Array.isArray(s) || s.length !== 4) return s as number[];
  let [x1, y1, x2, y2] = s.map(snap);
  if (x1 > x2 || (x1 === x2 && y1 > y2)) [x1, y1, x2, y2] = [x2, y2, x1, y1];
  return [x1, y1, x2, y2];
};
const polygonArea = (p: number[][]) => p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x * y2 - x2 * y; }, 0) / 2;

/** Выделяет JSON из ответа ИИ, приводит координаты к сетке 10 см и проверяет по FORMAT.md. */
export function parsePhotoGeometry(text: string, id = "PHOTO"): { apartment?: Apartment; errors: string[] } {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < a) return { errors: ["В ответе ИИ нет JSON"] };
  let raw: any;
  try { raw = JSON.parse(text.slice(a, b + 1)); } catch { return { errors: ["ИИ вернул некорректный JSON"] }; }
  if (raw && Array.isArray(raw.apartments)) raw = raw.apartments[0];
  if (!raw || typeof raw !== "object") return { errors: ["ИИ не вернул квартиру"] };
  raw.id = id; raw.name = typeof raw.name === "string" && raw.name.trim() ? raw.name.slice(0, 80) : "План с фото";
  if (Array.isArray(raw.outline)) {
    let pts = raw.outline.map((p: unknown[]) => [snap(p[0]), snap(p[1])]);
    pts = pts.filter((p: number[], i: number) => { const q = pts[(i + 1) % pts.length]; return p[0] !== q[0] || p[1] !== q[1]; });
    const minX = Math.min(...pts.map((p: number[]) => p[0])), minY = Math.min(...pts.map((p: number[]) => p[1]));
    const shift = (s: number[]) => Array.isArray(s) ? s.map((v, i) => v - (i % 2 ? minY : minX)) : s;
    pts = pts.map((p: number[]) => [p[0] - minX, p[1] - minY]);
    if (polygonArea(pts) < 0) pts.reverse();
    raw.outline = pts;
    raw.entry = shift(seg(raw.entry));
    raw.windows = (raw.windows ?? []).map((w: unknown) => shift(seg(w)));
    raw.walls = (raw.walls ?? []).slice(0, 3).map((w: any, i: number) => ({ id: String(w.id ?? "w" + (i + 1)), line: shift(seg(w.line)), door: w.door == null ? null : shift(seg(w.door)), load_bearing: !!w.load_bearing }));
  }
  raw.furniture = []; raw.wishes = [];
  for (const k of Object.keys(raw)) if (!["id", "name", "outline", "entry", "windows", "walls", "furniture", "wishes"].includes(k)) delete raw[k];
  const v = validateBatch({ version: 1, unit: "cm", grid: 10, apartments: [raw] });
  const errs = [...v.errors, ...v.badApartments.values()];
  if (errs.length || !v.batch) return { errors: errs.length ? errs : ["Квартира не прошла проверку"] };
  return { apartment: v.batch.apartments[0], errors: [] };
}

const jsonOf = (text: string): any => { const a = text.indexOf("{"), b = text.lastIndexOf("}"); if (a < 0 || b < a) return null; try { return JSON.parse(text.slice(a, b + 1)); } catch { return null; } };

/** Разбирает список мебели: всё сомнительное отбрасывается, а не ломает квартиру. */
export function parsePhotoFurniture(text: string, apt: Apartment): { apartment: Apartment; skipped: string[] } | null {
  const raw = jsonOf(text);
  if (!raw || !Array.isArray(raw.furniture)) return null;
  const xs = apt.outline.map(p => p[0]), ys = apt.outline.map(p => p[1]);
  const W = Math.max(...xs) - Math.min(...xs), H = Math.max(...ys) - Math.min(...ys);
  const skipped: string[] = [], ids = new Set<string>(), furniture: Apartment["furniture"] = [];
  for (const f of raw.furniture) {
    const name = typeof f?.name === "string" ? f.name.trim().slice(0, 60) : "";
    const size = Array.isArray(f?.size) && f.size.length === 2 ? f.size.map((v: unknown) => snap(v)) as [number, number] : null;
    if (!name) continue;
    if (!size || size.some(v => !Number.isFinite(v) || v < 10 || v > 1000) || !((size[0] <= W && size[1] <= H) || (size[1] <= W && size[0] <= H))) { skipped.push(name); continue; }
    if (furniture.length >= 14) { skipped.push(name); continue; }
    let id = typeof f.id === "string" && /^[A-Za-z0-9_-]{1,12}$/.test(f.id) ? f.id : "F1";
    for (let i = 1; ids.has(id); i++) id = (typeof f.id === "string" ? f.id.slice(0, 8) : "F") + i;
    ids.add(id); furniture.push({ id, name, size, required: false });
  }
  const wishes = (Array.isArray(raw.wishes) ? raw.wishes : []).filter((w: any) => ["same_room", "separate", "near_window"].includes(w?.type) && Array.isArray(w.items) && w.items.length === (w.type === "near_window" ? 1 : 2) && w.items.every((x: unknown) => ids.has(x as string)))
    .slice(0, 8).map((w: any, i: number) => ({ id: "q" + (i + 1), type: w.type, items: w.items }));
  return { apartment: { ...apt, furniture, wishes } as Apartment, skipped };
}

/** Пробная расстановка: что не поместилось — убираем, остальное делаем обязательным. */
export function fitPhotoFurniture(apt: Apartment): { apartment: Apartment; dropped: string[] } {
  const loose = { ...apt, furniture: apt.furniture.map(f => ({ ...f, required: false })) };
  const r = solveBase(loose, { budgetMs: 4000 });
  const placed = new Set(r.ok ? r.items.map(p => p.id) : []);
  const furniture = apt.furniture.filter(f => placed.has(f.id)).map(f => ({ ...f, required: true }));
  const dropped = apt.furniture.filter(f => !placed.has(f.id)).map(f => f.name);
  const wishes = apt.wishes.filter(w => w.items.every(id => placed.has(id)));
  return { apartment: { ...apt, furniture, wishes }, dropped };
}
