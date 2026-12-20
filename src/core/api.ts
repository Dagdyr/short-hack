import type { Apartment, Batch, Id, Placement, Seg, AddedWall, SolveResult, Furniture, Wish, Angle, PlanCheck } from "./types";
import { validateBatch, verifyResults } from "./verify";
import { checkPlan, wallsOf } from "./validate";
import { exportResults as toResultsFile } from "./export";

export interface InputIssue { path: string; message: string; apartmentId: Id | null }
export type LoadBatchResult =
  | { ok: true; batch: Batch; invalidApartments: { id: Id; name: string; issues: InputIssue[] }[] }
  | { ok: false; errors: InputIssue[] };

/** Разбор и проверка batch.json (строка). Синхронно. */
export function loadBatch(raw: string): LoadBatchResult {
  let data: unknown;
  try { data = JSON.parse(raw); } catch (e) { return { ok: false, errors: [{ path: "", message: "Файл не является корректным JSON", apartmentId: null }] }; }
  const v = validateBatch(data);
  if (!v.batch) return { ok: false, errors: v.errors.map((m) => ({ path: "", message: m, apartmentId: null })) };
  const invalidApartments = [...v.badApartments.entries()].map(([id, msg]) => ({ id, name: v.batch!.apartments.find((a) => a.id === id)?.name ?? id, issues: [{ path: "apartments[" + id + "]", message: msg, apartmentId: id }] }));
  return { ok: true, batch: v.batch, invalidApartments };
}

/** Геометрия варианта: для base — null, для remodel — что убрали и что добавили. */
export interface WallChange { remove: Id[]; add: AddedWall[] }

/** Мгновенная проверка плана (вызывать после каждого перемещения). Синхронно, единицы — см. */
export function validate(apartment: Apartment, change: WallChange | null, items: Placement[]): PlanCheck {
  const { model, ...rest } = checkPlan(apartment, wallsOf(apartment, change?.remove ?? [], change?.add ?? []), items);
  return rest;
}

export type ApartmentEdit =
  | { op: "add_item"; item: Furniture }
  | { op: "remove_item"; id: Id }
  | { op: "resize"; id: Id; size: [number, number] }
  | { op: "rename"; id: Id; name: string }
  | { op: "set_required"; id: Id; value: boolean }
  | { op: "add_wish"; wish: Wish }
  | { op: "remove_wish"; id: Id };

/** Правки состава мебели и пожеланий. Возвращает НОВУЮ квартиру, исходная не меняется. */
export function applyEdits(apartment: Apartment, edits: ApartmentEdit[]): { ok: true; apartment: Apartment } | { ok: false; errors: string[] } {
  const a: Apartment = JSON.parse(JSON.stringify(apartment));
  const errors: string[] = [];
  for (const e of edits) {
    if (e.op === "add_item") {
      if (a.furniture.some((f) => f.id === e.item.id)) errors.push("Предмет с id " + e.item.id + " уже есть");
      else if (a.furniture.length >= 14) errors.push("Не больше 14 предметов");
      else if (!e.item.size.every((n) => Number.isInteger(n) && n > 0 && n % 10 === 0)) errors.push("Размеры должны быть кратны 10 см");
      else a.furniture.push({ ...e.item });
    } else if (e.op === "remove_item") {
      a.furniture = a.furniture.filter((f) => f.id !== e.id);
      a.wishes = a.wishes.filter((w) => !w.items.includes(e.id));
    } else if (e.op === "resize") {
      const f = a.furniture.find((x) => x.id === e.id);
      if (!f) errors.push("Нет предмета " + e.id); else if (!e.size.every((n) => Number.isInteger(n) && n > 0 && n % 10 === 0)) errors.push("Размеры должны быть кратны 10 см"); else f.size = [...e.size];
    } else if (e.op === "rename") {
      const f = a.furniture.find((x) => x.id === e.id); if (f) f.name = e.name;
    } else if (e.op === "set_required") {
      const f = a.furniture.find((x) => x.id === e.id); if (!f) errors.push("Нет предмета " + e.id); else f.required = e.value;
    } else if (e.op === "add_wish") {
      if (a.wishes.length >= 8) errors.push("Не больше 8 пожеланий");
      else if (e.wish.type !== "near_window" && e.wish.items[0] === e.wish.items[1]) errors.push("Нужны два разных предмета");
      else if (a.wishes.some((w) => w.type === e.wish.type && JSON.stringify([...w.items].sort()) === JSON.stringify([...e.wish.items].sort()))) { /* дубль — пропускаем */ }
      else a.wishes.push({ ...e.wish, items: [...e.wish.items] });
    } else if (e.op === "remove_wish") a.wishes = a.wishes.filter((w) => w.id !== e.id);
  }
  return errors.length ? { ok: false, errors } : { ok: true, apartment: a };
}

export const snapPoint = (p: { x: number; y: number }) => ({ x: Math.round(p.x / 10) * 10, y: Math.round(p.y / 10) * 10 });
/** Поворот на 90° по кругу: 0 → 90 → 180 → 270 → 0 (FORMAT.md допускает только эти углы). */
export const nextAngle = (a: Angle): Angle => (((a + 90) % 360) as Angle);
export const prevAngle = (a: Angle): Angle => (((a + 270) % 360) as Angle);

/** Новый уникальный id для предмета. */
export function newItemId(apartment: Apartment, prefix = "N"): Id { let i = 1; while (apartment.furniture.some((f) => f.id === prefix + i)) i++; return prefix + i; }
export function newWishId(apartment: Apartment): Id { let i = 1; while (apartment.wishes.some((w) => w.id === "u" + i)) i++; return "u" + i; }

export type ExportResult = { ok: true; json: string; filename: "results.json"; bytes: number } | { ok: false; errors: InputIssue[] };

/** results.json из ИСХОДНОГО авторасчёта с полной повторной проверкой. Синхронно. */
export function exportResults(batch: Batch, autoResults: SolveResult[]): ExportResult {
  const file = toResultsFile(batch.apartments.map((a) => autoResults.find((r) => r.id === a.id) ?? { id: a.id, base: { ok: false, kind: "base", reason: "Расчёт не выполнен" }, remodel: { ok: false, kind: "remodel", reason: "Расчёт не выполнен" }, ms: 0 }));
  const json = JSON.stringify(file, null, 2);
  const rep = verifyResults(batch, file, json.length);
  const errors: InputIssue[] = rep.fileErrors.map((m) => ({ path: "", message: m, apartmentId: null }));
  for (const e of rep.entries) for (const k of ["base", "remodel"] as const) {
    const r = e[k]; if (r.failure !== undefined ? r.errors.length > 0 : !r.ok) errors.push({ path: e.id + "." + k, message: r.errors.join("; "), apartmentId: e.id });
  }
  return errors.length ? { ok: false, errors } : { ok: true, json, filename: "results.json", bytes: json.length };
}
