# Метраж: реальное API ядра для фронтенда

Этот файл описывает API, которое **уже реализовано** в репозитории. Если он расходится с FRONTEND_REQUIREMENTS.md, верен этот файл. Экраны, внешний вид и поведение по-прежнему берите из FRONTEND_REQUIREMENTS.md (разделы 5–15).

Точка подключения: ваш интерфейс кладётся в `apps/web` (или вместо `web-temp/`) и импортирует только `@metrazh/core` и `@metrazh/client` (алиасы настроены в `vite.config.ts` и `tsconfig.json`). Пример использования всего API — `web-temp/App.tsx` и `web-temp/Plan.tsx`.

## Единицы и координаты
Сантиметры, сетка 10 см, начало — левый нижний угол габарита, **Y вверх** (в SVG переворачивайте: `yEkran = H - y`). Позиция предмета — левый нижний угол **после поворота**; угол 0/90/180/270, при 90/270 ширина и глубина меняются местами (`rectOf(furniture, placement)` возвращает `[x0, y0, x1, y1]`).

## Типы (src/core/types.ts)
```ts
Apartment { id, name, outline: [x,y][], entry: Seg, windows: Seg[], walls: Wall[], furniture: Furniture[], wishes: Wish[] }
Wall { id, line: Seg, door: Seg | null, load_bearing: boolean }        // Seg = [x1,y1,x2,y2], вправо или вверх
Furniture { id, name, size: [ширина, глубина], required: boolean }
Wish { id, type: "same_room" | "separate" | "near_window", items: Id[] }
Placement { id, x, y, angle }
AddedWall { line: Seg, door: Seg }
WallChange { remove: Id[], add: AddedWall[] }                          // геометрия варианта «С перепланировкой»

VariantResult =
  | { ok: true, kind: "base", items, check: PlanCheck, summary }
  | { ok: true, kind: "remodel", items, remove, add, check: PlanCheck, summary }
  | { ok: false, kind, reason }                                          // показывать карточку «Вариант не найден» + reason
SolveResult { id, base: VariantResult, remodel: VariantResult, ms }

PlanCheck { ok, violations: Violation[], wishes: WishResult[], rooms: RoomInfo[], itemRoom: Record<Id, number> }
Violation { code, message, items?: Id[], walls?: Id[] }                // items/walls — что подсветить красным
WishResult { id, type, items, satisfied, reason }                       // reason — готовый текст на русском
```

## Синхронные функции (@metrazh/core)
| Функция | Что делает |
|---|---|
| `loadBatch(text)` | Разбор и проверка batch.json → `{ ok: true, batch, invalidApartments }` или `{ ok: false, errors }` |
| `validate(apartment, change \| null, items)` | Мгновенная проверка плана → `PlanCheck`. Вызывать после каждого перемещения или поворота (единицы — мс на квартиру) |
| `applyEdits(apartment, edits)` | Правки мебели и пожеланий → новая `Apartment`. Операции: `add_item, remove_item, resize, rename, set_required, add_wish, remove_wish` |
| `snapPoint({x,y})`, `nextAngle(angle)` | Привязка к сетке 10 см, следующий угол |
| `newItemId(apartment)`, `newWishId(apartment)` | Свободные id |
| `rectOf(furniture, placement)` | Прямоугольник предмета после поворота |
| `exportResults(batch, autoResults)` | results.json из **исходного** авторасчёта с полной самопроверкой → `{ ok, json, filename, bytes }` или `{ ok: false, errors }` |

Разбор запросов (`src/core/intent.ts`): `compileIntent(apartment, intent)` → `{ chips, renovation, questions, unsupported, summary }`; `applyChips(apartment, выбранныеЧипсы)` → новая `Apartment`; `CATALOG` — каталог мебели.

## Асинхронные функции (@metrazh/client)
```ts
const client = createMetrazhClient();
const task = client.solveAll(apartments, { onStart: (id) => …, onApartment: (result) => … });   // пакетный расчёт без ИИ (веб-интерфейс его не использует)
await task.promise;  task.cancel();
const t = client.solveApartment(editedApartment, { renovation: { keep_walls, allow_remove, allow_add } });  // пересчёт одной квартиры
// Веб-интерфейс: каждую корректную квартиру расставляет ИИ целиком — два запроса параллельно (не больше трёх квартир одновременно):
const [base, remodel] = await Promise.all([
  client.aiLayout(apartment, "base"),      // AiLayoutResponse: { ok, variant, apartment, extra, decor, summary, attempts, errors, source }
  client.aiLayout(apartment, "remodel"),
]);
// variant — VariantResult (ok:false → карточка «Вариант не найден», errors — причины).
// apartment — исходная квартира + предметы, которые ИИ добавил (id AI1, AI2…, required:false). Объединяйте furniture по id.
// decor — декор варианта из ответа ИИ; suggestDecor для этого пути не вызывается.
// Сервер отвечает до 4 минут; при недоступности сервера (ошибка aiLayout) веб-интерфейс считает резервно:
// client.plan(a) → квартира + additions → client.solveApartment(…, {hints}) и пишет «ИИ недоступен — резервный расчёт».
// Пересчёт после ручных правок — client.solveApartment(…) (локально, без ИИ).
// results.json экспортируется только по исходному авторасчёту (предметы AI* отфильтровываются).
const r = await client.interpret(text, apartment, abortSignal);  // { source: "codex" | "local", intent, ms, fallbackReason? }
```
`interpret` сам переключается на офлайн-разбор, если сервер `/api/interpret` недоступен. Ответ ИИ занимает около 8 секунд: показывайте индикатор и кнопку «Отменить».

## Состояния, которые обязан различать интерфейс
`queued` → `solving` → `done` (оба варианта) / `partial` (один из вариантов с reason) / `failed` (оба с reason) / `invalid` (ошибка данных квартиры). Экспорт доступен только после окончания расчёта всех квартир.

## Свои предметы и названия

«Свой предмет» в блоке «Мебель» принимает непустое название, ширину и глубину от 10 до 1000 см с шагом 10 см и признак обязательности. В квартире может быть до 14 предметов с учётом каталога. Название можно изменить в таблице. Enter или уход из поля сохраняет правку, Escape отменяет ввод. Незнакомые предметы отображаются прямоугольником с подписью.

```ts
const id = newItemId(apartment);
const added = applyEdits(apartment, [
  { op: "add_item", item: { id, name: "Мольберт", size: [80, 60], required: true } },
]);
if (added.ok) {
  const renamed = applyEdits(added.apartment, [{ op: "rename", id, name: "Большой мольберт" }]);
}
```

Правки состава общие для обоих вариантов. Сохраняйте возвращённую квартиру в сценарии. До пересчёта новый предмет виден в списке неразмещённых. Для новой расстановки в обоих вариантах нажмите «Пересчитать квартиру». Если важно сохранить свой черновик стен, запустите расстановку из редактора.

## Стены и проёмы

В карточке «С перепланировкой» переключатель «Редактировать стены» меняет режим работы с планом. В `drafts.remodelChange: WallChange` изначально лежат `remove` и `add` последнего автоматического расчёта квартиры. Если он не нашёл вариант, редактор открывается с исходными стенами и пустыми массивами. Для «Без ремонта» всегда передавайте `null` вместо изменений стен.

- «Убрать» и «Вернуть» меняют список `remove`. Несущие стены и их проёмы защищены. «Удалить» убирает новую перегородку из `add`.
- «+ Перегородка» принимает две точки на плане. После преобразования через обратную матрицу SVG и разворота оси Y координаты округляются функцией `snapPoint`. Выбирается ось с большим смещением, линия направляется вправо или вверх. Проём шириной 90 см начинается в 20 см от левого или нижнего конца. Для оставшегося отступа нужно ещё 10 см, поэтому при длине меньше 120 см редактор просит выбрать конец заново.
- Выберите стену на плане или в списке. Синий маркер перемещает проём вдоль стены, сплошная часть новой перегородки перемещает её поперёк вместе с проёмом. Ширина проёма составляет 80–120 см, отступы с обеих сторон составляют минимум 10 см. Поля ширины и отступа используют шаг 10 см.
- При первой правке исходного проёма добавьте ID ненесущей стены в `remove` и копию `{ line, door }` в `add`. Последующие правки меняют эту копию. Замены входят в лимит трёх новых перегородок. При возврате исходной стены уберите копию на той же линии.
- После каждой правки вызывайте `validate(apartment, change, items)`. В редакторе показывайте ошибки `WALL_*` и `REMODEL_*`, подсвечивайте стены из `violation.walls`. Идентификаторы новых стен в `wallsOf` идут от `new1` до `new3`. В интерфейсе `checkDraft` дополнительно сравнивает наборы линий и проёмов до и после правок, чтобы обнаружить `REMODEL_NO_CHANGE` даже при замене стены идентичной копией.

«Расставить мебель под мои стены» использует текущий состав мебели и фиксирует геометрию. Проверка стен выполняется до запуска. Конфликты со старой расстановкой мебели запуску не мешают.

```ts
const change = drafts.remodelChange;
const { remodel } = await client.solveApartment(apartment, { fixedChange: change }).promise;
if (remodel.ok) {
  drafts.remodel = remodel.items;
} else {
  // Покажите remodel.reason и сохраните предыдущую расстановку.
}
```

«Вернуть стены авторасчёта» восстанавливает только геометрию. «Отменить» хранит до 20 действий отдельно для каждой карточки. Перетаскивание считается одним действием. Для перепланировки в историю входят и стены, и позиции мебели, включая расстановку под заданные стены. Полный пересчёт квартиры создаёт новые черновики и очищает историю.

**Декор** — самостоятельные предметы сценария: `scenario(...)` один раз вызывает `suggestDecor` для каждого варианта и кладёт результат в `drafts.decor[variant]`. Он обновляется только после авторасчёта, «Пересчитать», «Расставить под мои стены», «Перепланировать с ИИ» и «Подобрать декор заново», но не при движении мебели. Декор можно выбирать, перетаскивать (шаг 10 см), поворачивать (R, Shift+R), удалять (Delete) и добавлять из мини-каталога; «Отменить» работает и для декора. Декор не передаётся в `validate` и правила; непроходимый декор (кроме ковра и картины), пересекающий мебель или стену, получает красную обводку с подсказкой, но в нарушения плана не попадает. Ковёр рисуется под всем, остальной декор — над ковром и под мебелью, выбранный — в фиолетовой рамке.

**Выгрузка** использует только исходные `batch` и авторасчёт (ИИ-путь при загрузке файла). `exportResultsWithDecor(batch, autoResults, previews)` возвращает два файла:
- `results` — results.json строго по формату: предметы из входной квартиры (ИИ-предметы AI* отфильтровываются), самопроверка `exportResults`;
- `decor` — results_decor.json для просмотра: та же структура, плюс в каждом варианте `extra_furniture` ([{id,name,size,x,y,angle}] — ИИ-предметы автарасчёта) и `decor` ([{id,kind,name,x,y,w,h,angle}] — текущий декор сценария, включая ручные правки). Файл не проходит проверку формата и предназначен для просмотра.

Свои предметы, переименования, ручные расстановки и изменения стен в results.json не попадают.
