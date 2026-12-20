import type { Batch, Apartment, Id, WishResult } from "./types";
import { checkPlan, wallsOf } from "./validate";

// Независимая строгая проверка входа и выхода по FORMAT.md.
export interface VariantReport { ok: boolean; failure?: string; errors: string[]; placed: number; required: string; wishes: string; wishList: WishResult[] }
export interface EntryReport { id: Id; base: VariantReport; remodel: VariantReport }
export interface VerifyReport { fileErrors: string[]; entries: EntryReport[] }

const isObj = (o: unknown): o is Record<string, unknown> => !!o && typeof o === "object" && !Array.isArray(o);
const exactKeys = (o: Record<string, unknown>, keys: string[]) => {
  const k = Object.keys(o).sort(); const e = [...keys].sort();
  return k.length === e.length && k.every((x, i) => x === e[i]);
};
const isInt = (n: unknown) => typeof n === "number" && Number.isInteger(n);
const isSeg = (s: unknown) => Array.isArray(s) && s.length === 4 && s.every(isInt);

export function validateBatch(raw: unknown): { batch?: Batch; errors: string[]; badApartments: Map<string, string> } {
  const errors: string[] = []; const badApartments = new Map<string, string>();
  if (!isObj(raw)) return { errors: ["Корень файла должен быть объектом"], badApartments };
  if (raw.version !== 1) errors.push("version должен быть 1");
  if (raw.unit !== "cm") errors.push('unit должен быть "cm"');
  if (raw.grid !== 10) errors.push("grid должен быть 10");
  if (!Array.isArray(raw.apartments) || raw.apartments.length < 1 || raw.apartments.length > 10) { errors.push("apartments: от 1 до 10 квартир"); return { errors, badApartments }; }
  const ids = new Set<string>();
  for (const a of raw.apartments as any[]) {
    const id = String(a?.id ?? "?");
    if (ids.has(id)) errors.push("Повторный id квартиры " + id); ids.add(id);
    const p: string[] = [];
    if (typeof a?.id !== "string") p.push("нет id");
    if (!Array.isArray(a?.outline) || a.outline.length < 4 || !a.outline.every((v: any) => Array.isArray(v) && v.length === 2 && v.every(isInt) && v.every((n: number) => n % 10 === 0))) p.push("outline некорректен");
    if (!isSeg(a?.entry)) p.push("entry некорректен");
    if (!Array.isArray(a?.windows) || !a.windows.every(isSeg)) p.push("windows некорректны");
    if (!Array.isArray(a?.walls) || a.walls.length > 3 || !a.walls.every((w: any) => typeof w?.id === "string" && isSeg(w.line) && (w.door === null || isSeg(w.door)) && typeof w.load_bearing === "boolean")) p.push("walls некорректны (до 3 стен с id, line, door, load_bearing)");
    if (!Array.isArray(a?.furniture) || a.furniture.length > 14 || !a.furniture.every((f: any) => typeof f?.id === "string" && Array.isArray(f.size) && f.size.length === 2 && f.size.every((n: any) => isInt(n) && n > 0) && typeof f.required === "boolean")) p.push("furniture некорректна (до 14 предметов)");
    if (!Array.isArray(a?.wishes) || a.wishes.length > 8 || !a.wishes.every((w: any) => typeof w?.id === "string" && ["same_room", "separate", "near_window"].includes(w.type) && Array.isArray(w.items) && w.items.length === (w.type === "near_window" ? 1 : 2))) p.push("wishes некорректны (до 8, типы same_room/separate/near_window)");
    if (p.length) badApartments.set(id, p.join("; "));
  }
  return { batch: errors.length ? undefined : (raw as unknown as Batch), errors, badApartments };
}

function checkItemsShape(items: unknown, errs: string[]) {
  if (!Array.isArray(items)) { errs.push("items должен быть массивом"); return false; }
  for (const it of items) {
    if (!isObj(it) || !exactKeys(it, ["id", "x", "y", "angle"])) { errs.push("элемент items должен содержать ровно id, x, y, angle"); return false; }
    if (typeof it.id !== "string" || !isInt(it.x) || !isInt(it.y) || ![0, 90, 180, 270].includes(it.angle as number)) { errs.push("items: id строка, x/y целые, angle 0/90/180/270"); return false; }
  }
  return true;
}

function sameGeometry(apt: Apartment, remove: Id[], add: { line: number[]; door: number[] }[]) {
  const norm = (ws: { line: number[]; door: number[] | null }[]) => ws.map((w) => JSON.stringify([w.line, w.door])).sort().join("|");
  const before = norm(apt.walls);
  const after = norm([...apt.walls.filter((w) => !remove.includes(w.id)), ...add]);
  return before === after;
}

export function verifyVariant(apt: Apartment, v: unknown, kind: "base" | "remodel"): VariantReport {
  const errs: string[] = [];
  const empty = { placed: 0, required: "", wishes: "", wishList: [] as WishResult[] };
  if (!isObj(v)) return { ok: false, errors: ["вариант отсутствует или не объект"], ...empty };
  if ("reason" in v) {
    if (!exactKeys(v, ["reason"])) errs.push("объект с reason не должен содержать других полей");
    if (typeof v.reason !== "string" || !v.reason.trim() || v.reason.length > 500) errs.push("reason: непустая строка до 500 символов");
    return { ok: false, failure: String(v.reason), errors: errs, ...empty };
  }
  const keys = kind === "base" ? ["items"] : ["items", "remove", "add"];
  if (!exactKeys(v, keys)) { errs.push(kind + " должен содержать ровно поля: " + keys.join(", ")); return { ok: false, errors: errs, ...empty }; }
  if (!checkItemsShape(v.items, errs)) return { ok: false, errors: errs, ...empty };
  let remove: Id[] = [], add: { line: any; door: any }[] = [];
  if (kind === "remodel") {
    if (!Array.isArray(v.remove) || !v.remove.every((x) => typeof x === "string")) errs.push("remove: массив id");
    else remove = v.remove as Id[];
    if (!Array.isArray(v.add) || !v.add.every((a) => isObj(a) && exactKeys(a, ["line", "door"]) && isSeg(a.line) && isSeg(a.door))) errs.push("add: массив объектов ровно с line и door");
    else add = v.add as any;
    if (add.length > 3) errs.push("add: не больше трёх новых перегородок");
    if (new Set(remove).size !== remove.length) errs.push("remove: повторяющиеся id");
    for (const id of remove) {
      const w = apt.walls.find((x) => x.id === id);
      if (!w) errs.push("remove: неизвестная стена " + id); else if (w.load_bearing) errs.push("remove: стена " + id + " несущая");
    }
    if (!errs.length && sameGeometry(apt, remove, add)) errs.push("remodel: не изменена ни одна стена или положение проёма");
    if (errs.length) return { ok: false, errors: errs, ...empty };
  }
  const items = v.items as any[];
  const chk = checkPlan(apt, wallsOf(apt, remove, add), items);
  for (const x of chk.violations) errs.push(x.message);
  const req = apt.furniture.filter((f) => f.required);
  const reqPlaced = req.filter((f) => items.some((p) => p.id === f.id)).length;
  const ws = chk.wishes.filter((w) => w.satisfied).length;
  return { ok: errs.length === 0, errors: errs, placed: items.length, required: reqPlaced + "/" + req.length, wishes: ws + "/" + apt.wishes.length, wishList: chk.wishes };
}

export function verifyResults(batch: Batch, raw: unknown, fileBytes?: number): VerifyReport {
  const fileErrors: string[] = [];
  if (fileBytes !== undefined && fileBytes > 4 * 1024 * 1024) fileErrors.push("Файл больше 4 МБ");
  if (!isObj(raw) || !exactKeys(raw, ["results"]) || !Array.isArray(raw.results)) return { fileErrors: [...fileErrors, "Корень должен содержать единственное поле results (массив)"], entries: [] };
  const seen = new Set<string>(); const entries: EntryReport[] = [];
  for (const e of raw.results as any[]) {
    if (!isObj(e) || !exactKeys(e, ["id", "base", "remodel"])) { fileErrors.push("Запись должна содержать ровно id, base, remodel"); continue; }
    const apt = batch.apartments.find((a) => a.id === e.id);
    if (!apt) { fileErrors.push("Неизвестный id квартиры " + e.id); continue; }
    if (seen.has(apt.id)) { fileErrors.push("Повторный id квартиры " + apt.id); continue; }
    seen.add(apt.id);
    entries.push({ id: apt.id, base: verifyVariant(apt, e.base, "base"), remodel: verifyVariant(apt, e.remodel, "remodel") });
  }
  for (const a of batch.apartments) if (!seen.has(a.id)) entries.push({ id: a.id, base: verifyVariant(a, undefined, "base"), remodel: verifyVariant(a, undefined, "remodel") });
  return { fileErrors, entries };
}
