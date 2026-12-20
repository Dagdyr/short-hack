import { useEffect, useMemo, useRef, useState } from "react";
import type { Apartment, Batch, SolveResult, VariantResult, Id, Wish, PlanResponse, PlanAddition, RenovationPolicy } from "@metrazh/core";
import { loadBatch, applyEdits, exportResultsWithDecor, type DecorPreview, nextAngle, prevAngle, newItemId, newWishId, suggestDecor, type DecorItem } from "@metrazh/core";
import { createMetrazhClient } from "@metrazh/client";
import { compileIntent, applyChips, CATALOG, type CompiledIntent, type CatalogKey } from "../src/core/intent";
import { Plan, type PlanProps } from "./Plan";
import { CustomFurniture } from "./CustomFurniture";
import { DECOR_CATALOG, decorGeometry } from "./decor";
import { WallEditor } from "./WallEditor";
import { checkDraft, isWallIssue } from "./walls";
import { aiScenario, autoChange, draftItems, editPlacement, record, scenario, undo, type Scenario, type Selection } from "./drafts";

type Status = "queued" | "solving" | "done" | "partial" | "failed" | "invalid";
interface RecalcOptions { renovation?: RenovationPolicy; note?: string; plan?: PlanResponse }

const client = createMetrazhClient();
const statusOf = (r?: SolveResult): Status => (!r ? "solving" : r.base.ok && r.remodel.ok ? "done" : r.base.ok || r.remodel.ok ? "partial" : "failed");
const STATUS_TEXT: Record<Status, string> = { queued: "в очереди", solving: "ИИ думает…", done: "готово", partial: "частично", failed: "нет решения", invalid: "ошибка данных" };
const WISH_TEXT = { same_room: "в одной комнате", separate: "в разных комнатах", near_window: "у окна" };
// Квартира с предметами, которые ИИ предложил добавить (AI1, AI2…), и подсказки комнат. Общий путь для пакета и кнопки.
function withoutAiItems(a: Apartment): Apartment {
  const ai = new Set(a.furniture.filter(f => /^AI\d+$/.test(f.id)).map(f => f.id));
  if (!ai.size) return a;
  return { ...a, furniture: a.furniture.filter(f => !ai.has(f.id)), wishes: a.wishes.filter(w => !w.items.some(i => ai.has(i))) };
}
async function withAiPlan(source: Apartment, reserved: Id[] = [], signal?: AbortSignal) {
  const a = withoutAiItems(source);
  const plan = await client.plan(a, signal);
  // Предложенные ИИ предметы добавляем только в копию квартиры; экспорт идёт по исходному авторасчёту.
  const taken = new Set([...a.furniture.map(f => f.id), ...reserved]);
  const roomOfItem = { ...plan.hints.roomOfItem };
  const added: Apartment["furniture"] = [];
  for (const ad of plan.additions ?? []) {
    if (a.furniture.length + added.length >= 14) break;
    let n = added.length + 1; while (taken.has("AI" + n)) n++;
    const id = "AI" + n; taken.add(id);
    added.push({ id, name: ad.name, size: ad.size, required: false });
    roomOfItem[id] = ad.room;
  }
  return { apartment: { ...a, furniture: [...a.furniture, ...added] }, plan: { ...plan, hints: { ...plan.hints, roomOfItem } } };
}
/** Оба варианта одной квартиры через ИИ, параллельно. */
async function aiPair(a: Apartment, signal?: AbortSignal): Promise<Scenario> {
  const t0 = performance.now();
  const src = withoutAiItems(a);
  const [base, remodel] = await Promise.all([client.aiLayout(src, "base", signal), client.aiLayout(src, "remodel", signal)]);
  return aiScenario(base, remodel, Math.round(performance.now() - t0));
}
/** Расстановка через ИИ; если сервер ИИ недоступен — резервный локальный расчёт. */
async function aiScenarioFor(a: Apartment, signal?: AbortSignal): Promise<Scenario> {
  try { return await aiPair(a, signal); }
  catch (e) {
    if (signal?.aborted) throw e;
    return { ...(await localScenario(a)), note: "ИИ недоступен — резервный расчёт" };
  }
}
/** Резервный локальный расчёт: план комнат → квартира с добавленными предметами → расчёт. */
async function localScenario(a: Apartment): Promise<Scenario> {
  const { apartment, plan } = await withAiPlan(a);
  const result = await client.solveApartment(apartment, { hints: plan.hints }).promise;
  return { ...scenario(apartment, result), plan };
}
function failedScenario(a: Apartment, reason: string): Scenario {
  return scenario(a, { id: a.id, base: { ok: false, kind: "base", reason }, remodel: { ok: false, kind: "remodel", reason }, ms: 0 });
}
const HINTS = ["Хочу свой кабинет для работы", "Детская для двоих: кровати вместе, стол у окна", "Отдельная спальня", "Уберите кресло, добавьте второй шкаф, стены не сносить", "Стены не трогать"];

export function App() {
  const [batch, setBatch] = useState<Batch | null>(null);
  const [invalid, setInvalid] = useState<Map<Id, string>>(new Map());
  const [fileError, setFileError] = useState<string>("");
  const [auto, setAuto] = useState<Map<Id, Scenario>>(new Map());
  const [statuses, setStatuses] = useState<Map<Id, Status>>(new Map());
  const [sel, setSel] = useState<Id | null>(null);
  const [scen, setScen] = useState<Map<Id, Scenario>>(new Map());
  const [selItem, setSelItem] = useState<Selection>(null);
  const runRef = useRef(0); // номер последнего загруженного файла: устаревшие расчёты не пишут результаты

  async function onFile(f: File) {
    client.dispose(); const run = ++runRef.current; setFileError(""); setAuto(new Map()); setScen(new Map()); setSel(null); setSelItem(null);
    const res = loadBatch(await f.text());
    if (!res.ok) { setBatch(null); setFileError(res.errors.map((e) => e.message).join("; ")); return; }
    const inv = new Map(res.invalidApartments.map((x) => [x.id, x.issues.map((i) => i.message).join("; ")]));
    setBatch(res.batch); setInvalid(inv);
    setStatuses(new Map(res.batch.apartments.map((a) => [a.id, inv.has(a.id) ? "invalid" : "queued"] as [Id, Status])));
    const good = res.batch.apartments.filter((a) => !inv.has(a.id));
    setSel(good[0]?.id ?? res.batch.apartments[0]?.id ?? null);
    void solveBatch(good, run);
  }

  // Все корректные квартиры считает только ИИ-путь, не больше трёх одновременно.
  async function solveBatch(apartments: Apartment[], run: number) {
    let next = 0;
    const lane = async () => {
      while (next < apartments.length && runRef.current === run) {
        const a = apartments[next++];
        setStatuses(m => new Map(m).set(a.id, "solving"));
        let sc: Scenario;
        try { sc = await aiScenarioFor(a); }
        catch (e) { sc = failedScenario(a, "Не удалось рассчитать квартиру: " + (e instanceof Error ? e.message : String(e))); }
        if (runRef.current !== run) return;
        setAuto(m => new Map(m).set(a.id, sc));
        setStatuses(m => new Map(m).set(a.id, statusOf(sc.result)));
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, apartments.length) }, lane));
  }
  // Фото планировки: ИИ распознаёт план и собирает квартиру по FORMAT.md, дальше — обычный расчёт.
  const [photo, setPhoto] = useState<{ busy: boolean; error: string; dropped?: string[] }>({ busy: false, error: "" });
  async function shrink(f: File): Promise<string> {
    const img = await createImageBitmap(f); const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.9);
  }
  async function onPhoto(f: File) {
    setPhoto({ busy: true, error: "" });
    try {
      const taken = new Set(batch?.apartments.map(a => a.id) ?? []);
      let n = 1; while (taken.has("PHOTO" + n)) n++;
      const { apartment: apt, dropped } = await client.photoPlan(await shrink(f), "PHOTO" + n);
      const base = batch ? batch.apartments.slice(-9) : [];
      const next = { version: 1, unit: "cm", grid: 10, apartments: [...base, apt] };
      await onFile(new File([JSON.stringify(next)], "batch.json"));
      setSel(apt.id);
      setPhoto({ busy: false, error: "", dropped });
    } catch (e) { setPhoto({ busy: false, error: (e as Error).message }); }
  }
  async function loadDemo() { const r = await fetch("/batch.json"); onFile(new File([await r.text()], "batch.json")); }
  useEffect(() => { if (new URLSearchParams(location.search).has("demo")) loadDemo(); }, []);

  function exportFiles() {
    if (!batch) return null;
    const results: SolveResult[] = batch.apartments.map((a) => auto.get(a.id)?.result ?? { id: a.id, base: { ok: false, kind: "base", reason: "Ошибка данных квартиры: " + (invalid.get(a.id) ?? "не рассчитана") }, remodel: { ok: false, kind: "remodel", reason: "Ошибка данных квартиры: " + (invalid.get(a.id) ?? "не рассчитана") }, ms: 0 });
    // Декор и ИИ-предметы — только для results_decor.json; декор берём из текущего сценария (с ручными правками).
    const previews = new Map<Id, DecorPreview>();
    for (const a of batch.apartments) {
      const au = auto.get(a.id);
      const cur = scen.get(a.id) ?? au;
      if (au && cur) previews.set(a.id, { apartment: cur.apartment, decor: cur.drafts.decor, items: { base: cur.drafts.base, remodel: cur.drafts.remodel }, change: cur.drafts.remodelChange });
    }
    return exportResultsWithDecor(batch, results, previews);
  }
  function download(kind: "results" | "decor") {
    const out = exportFiles();
    if (!out) return;
    if (!out.ok) { alert("Выгрузка не прошла самопроверку:\n" + out.errors.map((e) => e.path + ": " + e.message).join("\n")); return; }
    const file = kind === "results" ? out.results : out.decor;
    const url = URL.createObjectURL(new Blob([file.json], { type: "application/json;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = file.filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const apt = batch?.apartments.find((a) => a.id === sel) ?? null;
  const allDone = !!batch && batch.apartments.every((a) => invalid.has(a.id) || auto.has(a.id));
  const s = apt ? scen.get(apt.id) ?? auto.get(apt.id) : null;
  const setS = (fn: (x: Scenario) => Scenario) => {
    if (!apt || !s) return;
    setScen(m => {
      const current = m.get(apt.id) ?? s;
      if (current.solving) return m;
      const next = fn(current);
      return next === current ? m : new Map(m).set(apt.id, next);
    });
  };

  // горячие клавиши: R — поворот, Delete — убрать с плана
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!selItem || !s || (e.target as HTMLElement)?.matches("input,textarea,select")) return;
      if (e.ctrlKey || e.metaKey || e.altKey || s.solving) return;
      if (["r", "R", "к", "К"].includes(e.key)) setS(x => editPlacement(x, selItem, p => ({ ...p, angle: e.shiftKey ? prevAngle(p.angle) : nextAngle(p.angle) })));
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        setS(x => editPlacement(x, selItem, () => null));
        setSelItem(null);
      }
    };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  });

  async function recalc(apartment: Apartment, { renovation, note, plan }: RecalcOptions = {}) {
    if (!apt || !s || s.solving) return;
    const pending = { ...s, solving: true };
    setSelItem(null);
    setScen(m => new Map(m).set(apt.id, pending));
    const finish = (next: Scenario) => setScen(m =>
      m.get(apt.id) === pending ? new Map(m).set(apt.id, next) : m);
    try {
      const result = await client.solveApartment(apartment, { renovation, hints: plan?.hints }).promise;
      finish({ ...scenario(apartment, result), note, plan });
    } catch { finish({ ...s, note: "Не удалось пересчитать квартиру." }); }
  }

  // ИИ-расстановка обоих вариантов (кнопка «Перепланировать с ИИ»); при ошибке сервера — резервный расчёт.
  async function aiRecalc(source: Apartment, signal?: AbortSignal) {
    if (!apt || !s || s.solving) return;
    const id = apt.id;
    const pending = { ...s, solving: true };
    setSelItem(null);
    setScen(m => new Map(m).set(id, pending));
    const finish = (next: Scenario) => setScen(m => m.get(id) === pending ? new Map(m).set(id, next) : m);
    try { finish(await aiScenarioFor(source, signal)); }
    catch { finish(signal?.aborted ? s : { ...s, note: "Не удалось расставить мебель с ИИ." }); }
  }

  async function fitWalls() {
    if (!apt || !s || s.solving) return;
    const pending = { ...s, solving: true, fitting: true, reason: undefined };
    setScen(m => new Map(m).set(apt.id, pending));
    const finish = (next: Scenario) => setScen(m =>
      m.get(apt.id) === pending ? new Map(m).set(apt.id, next) : m);
    try {
      const change = s.drafts.remodelChange;
      const { remodel } = await client.solveApartment(s.apartment, { fixedChange: change }).promise;
      if (!remodel.ok) finish({ ...s, reason: remodel.reason });
      else finish(record(s, "remodel", { remodel: remodel.items, decor: suggestDecor(s.apartment, change, remodel.items) }));
    } catch { finish({ ...s, reason: "Не удалось расставить мебель. Попробуйте ещё раз." }); }
  }

  return (
    <div className="app">
      <header>
        <div className="brand">Метраж <span>два плана в одном масштабе</span></div>
        <label className={"btn" + (photo.busy ? " disabled" : "")} title="Фото или скан плана с размерами и мебелью — ИИ составит квартиру, затем сервис расставит мебель">{photo.busy ? "Распознаю фото…" : "Фото планировки"}<input type="file" accept="image/png,image/jpeg,image/webp" hidden disabled={photo.busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPhoto(f); }} /></label>
        <label className="btn">Загрузить batch.json<input type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} /></label>
        <button className="btn ghost" onClick={loadDemo}>Открытый набор (6 квартир)</button>
        <button className="btn primary" disabled={!allDone} onClick={() => download("results")} title={allDone ? "Исходный автоматический расчёт" : "Дождитесь окончания расчёта"}>Скачать results.json</button>
        <button className="btn" disabled={!allDone} onClick={() => download("decor")} title={allDone ? "Тот же авторасчёт, плюс ИИ-предметы и декор" : "Дождитесь окончания расчёта"}>Скачать с декором</button>
      </header>
      {batch && <div className="small" style={{ padding: "8px 20px 0" }}>results.json — строго по формату кейса; файл с декором — для просмотра дизайна</div>}
      {fileError && <div className="error">Ошибка файла: {fileError}</div>}
      {photo.busy && <div className="empty">ИИ распознаёт план с фото: сначала размеры, стены и окна, затем мебель; что не помещается — уберём. Обычно это 30–90 секунд…</div>}
      {photo.error && <div className="error">Не удалось распознать фото: {photo.error}</div>}
      {!!photo.dropped?.length && <div className="empty">С фото не поместились или распознаны неверно и убраны: {photo.dropped.join(", ")}</div>}
      {!batch && !fileError && <div className="empty">Загрузите batch.json с квартирами — ИИ расставит мебель и декор без ремонта и с перепланировкой.</div>}
      {batch && <div className="layout">
        <aside>
          <h3>Квартиры · {[...statuses.values()].filter((x) => x !== "queued" && x !== "solving").length}/{batch.apartments.length}</h3>
          {batch.apartments.map((a) => { const st = statuses.get(a.id) ?? "queued"; const r = auto.get(a.id)?.result;
            const w = (v?: VariantResult) => (v && v.ok ? v.check.wishes.filter((x) => x.satisfied).length + "/" + a.wishes.length : "—");
            return <div key={a.id} className={"apt " + (sel === a.id ? "sel" : "")} onClick={() => { setSel(a.id); setSelItem(null); }}>
              <div><b>{a.id}</b> {a.name}</div>
              <div className={"st " + st}>{STATUS_TEXT[st]}{r ? " · без ремонта " + w(r.base) + " · с ремонтом " + w(r.remodel) : ""}</div>
              {invalid.get(a.id) && <div className="small err">{invalid.get(a.id)}</div>}
            </div>; })}
          <p className="small">В results.json попадёт только исходный авторасчёт. Ручные правки останутся здесь.</p>
          <p className="disclaimer">Учебная модель. Предложенные варианты не заменяют проект перепланировки.</p>
        </aside>
        <main>
          {apt && !s && <div className="empty">{invalid.has(apt.id) ? "Ошибка данных: " + invalid.get(apt.id) : "ИИ расставляет мебель…"}</div>}
          {apt && s && <ApartmentView key={apt.id} s={s} setS={setS} selItem={selItem} setSelItem={setSelItem} recalc={recalc} aiRecalc={aiRecalc} fitWalls={fitWalls}
            reset={() => { setScen((m) => { const n = new Map(m); n.delete(apt.id); return n; }); setSelItem(null); }} isEdited={scen.has(apt.id)} />}
        </main>
      </div>}
    </div>
  );
}

function ApartmentView({ s, setS, selItem, setSelItem, recalc, aiRecalc, fitWalls, reset, isEdited }: {
  s: Scenario; setS: (fn: (x: Scenario) => Scenario) => void; selItem: Selection;
  setSelItem: (x: Selection) => void; recalc: (a: Apartment, options?: RecalcOptions) => void; aiRecalc: (a: Apartment, signal?: AbortSignal) => Promise<void>; fitWalls: () => void; reset: () => void; isEdited: boolean;
}) {
  const a = s.apartment; const r = s.result;
  const [editing, setEditing] = useState(false);
  const [editorVersion, setEditorVersion] = useState(0);
  useEffect(() => { setEditing(false); }, [r]);
  const xs = a.outline.map((p) => p[0]), ys = a.outline.map((p) => p[1]);
  const bbox = { w: Math.max(...xs), h: Math.max(...ys) };
  const scale = Math.min(0.62, 560 / (bbox.w + 80), 520 / (bbox.h + 80));
  const [showDecor, setShowDecor] = useState({ base: true, remodel: true });
  const views = useMemo(() => (["base", "remodel"] as const).map((k) => {
    const v = r[k];
    const change = k === "remodel" ? s.drafts.remodelChange : null;
    const manual = !!change && (change.remove.length > 0 || change.add.length > 0);
    const items = draftItems(s, k) ?? (change && (editing || manual) ? [] : null);
    const check = items && checkDraft(a, change, items);
    return { k, v, items, change, check, wallMode: k === "remodel" && editing };
  }), [a, r, s.drafts.base, s.drafts.remodel, s.drafts.remodelChange, editing]);
  const [text, setText] = useState(""); const [busy, setBusy] = useState(false);
  const [compiled, setCompiled] = useState<(CompiledIntent & { source: string; off: Set<string> }) | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const planCtrl = useRef<AbortController | null>(null);
  const [planning, setPlanning] = useState(false);
  useEffect(() => () => planCtrl.current?.abort(), [a]);
  async function planRooms() {
    const controller = new AbortController();
    planCtrl.current = controller;
    setPlanning(true);
    try { await aiRecalc(a, controller.signal); }
    finally { setPlanning(false); }
  }
  async function interpret(t: string) {
    if (!t.trim()) return; setText(t); setBusy(true); setCompiled(null);
    ctrl.current = new AbortController();
    try { const res = await client.interpret(t, a, ctrl.current.signal); setCompiled({ ...compileIntent(a, res.intent), source: res.source === "codex" ? "ИИ" : "локальный разбор" + (res.fallbackReason ? " (ИИ недоступен)" : ""), off: new Set() }); }
    catch { /* отмена */ } finally { setBusy(false); }
  }
  function applyIntent() {
    if (!compiled) return;
    const chips = compiled.chips.filter((c) => !compiled.off.has(c.id));
    recalc(applyChips(a, chips), { renovation: compiled.renovation, note: "Запрос: «" + text + "»" });
    setCompiled(null);
  }
  const edit = (edits: Parameters<typeof applyEdits>[1]) => {
    const res = applyEdits(a, edits);
    if (!res.ok) { alert(res.errors.join("\n")); return false; }
    const removed = a.furniture.filter(f => !res.apartment.furniture.some(item => item.id === f.id));
    setS(x => ({ ...x, apartment: res.apartment, plan: undefined, reason: undefined,
      removedFurniture: removed.length ? [...x.removedFurniture, ...removed] : x.removedFurniture }));
    return true;
  };
  // Не переиспользуем id удалённого предмета из авторасстановки или истории.
  const nextId = () => newItemId({ ...a, furniture: [...a.furniture, ...s.removedFurniture] });
  const [newCat, setNewCat] = useState<CatalogKey>("desk");
  const [wType, setWType] = useState<Wish["type"]>("near_window"); const [w1, setW1] = useState(""); const [w2, setW2] = useState("");

  return <div className="aptview">
    <div className="titlebar">
      <h2>{a.id} · {a.name}</h2>
      <div className="actions">
        {planning
          ? <button className="btn" onClick={() => planCtrl.current?.abort()}>Отменить планирование</button>
          : <button className="btn primary" disabled={s.solving} onClick={planRooms}>Перепланировать с ИИ</button>}
        <button className="btn" disabled={planning || s.solving} onClick={() => recalc(a)}>{s.solving && !s.fitting ? "Пересчёт…" : "Пересчитать квартиру"}</button>
        <button className="btn ghost" disabled={!isEdited || planning || s.solving} onClick={() => { setEditing(false); reset(); }}>Сбросить к авторасчёту</button>
      </div>
    </div>
    {s.note && <div className="note">{s.note}</div>}
    {planning ? <div className="note" role="status">ИИ расставляет мебель…</div> : s.ai ?
      <section className="note" aria-live="polite">
        <strong>Расстановка · ИИ</strong>
        <div><b>Без ремонта:</b> {s.ai.summary.base || "—"}</div>
        <div><b>С перепланировкой:</b> {s.ai.summary.remodel || "—"}</div>
      </section> : s.plan &&
      <section className="note" aria-live="polite">
        <strong>План без ремонта · {s.plan.source === "codex" ? "ИИ" : "локальные правила"}</strong>
        <div>{s.plan.summary}</div>
        {!!s.plan.additions?.length && <div>ИИ добавил: {Object.values(s.plan.additions.reduce((g, ad) => {
          const k = ad.name + "|" + ad.reason; (g[k] ??= { ...ad, n: 0 }).n++; return g;
        }, {} as Record<string, PlanAddition & { n: number }>)).map(g => g.name + (g.n > 1 ? " ×" + g.n : "") + " — " + g.reason).join(", ")}</div>}
      </section>}

    <section className="nl">
      <div className="row">
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Напишите, что хотите: «Хочу свой кабинет для работы», «кровать отдельно от стола», «стены не сносить»…" rows={2}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); interpret(text); } }} />
        {busy ? <button className="btn" onClick={() => ctrl.current?.abort()}>Отменить</button> : <button className="btn primary" onClick={() => interpret(text)}>Разобрать</button>}
      </div>
      <div className="hints">{HINTS.map((h) => <button key={h} className="chip hint" onClick={() => interpret(h)}>{h}</button>)}</div>
      {busy && <div className="small">Разбираю запрос… (ИИ отвечает примерно 8 секунд)</div>}
      {compiled && <div className="confirm">
        <div className="small">Я понял так ({compiled.source}): {compiled.summary}</div>
        <div className="chips">{compiled.chips.map((c) => <label key={c.id} className={"chip " + c.kind + (c.supported ? "" : " unsup") + (compiled.off.has(c.id) ? " off" : "")}>
          {c.edit && <input type="checkbox" checked={!compiled.off.has(c.id)} onChange={() => { const off = new Set(compiled.off); off.has(c.id) ? off.delete(c.id) : off.add(c.id); setCompiled({ ...compiled, off }); }} />}
          {c.text}{c.suggested ? " · предложено" : ""}</label>)}</div>
        <div className="row">Ремонт: <select value={compiled.renovation.keep_walls ? "keep" : !compiled.renovation.allow_remove ? "add" : "all"} onChange={(e) => setCompiled({ ...compiled, renovation: e.target.value === "keep" ? { keep_walls: true, allow_remove: false, allow_add: false } : e.target.value === "add" ? { keep_walls: false, allow_remove: false, allow_add: true } : { keep_walls: false, allow_remove: true, allow_add: true } })}>
          <option value="all">можно менять ненесущие стены</option><option value="add">только новые перегородки</option><option value="keep">стены не трогать</option></select></div>
        {compiled.questions.map((q, i) => <div key={i} className="warn">Уточните: {q.question} {q.options.join(" / ")}</div>)}
        {compiled.unsupported.map((u, i) => <div key={i} className="small">Не учитываю: {u}</div>)}
        <div className="row"><button className="btn primary" disabled={planning || s.solving} onClick={applyIntent}>Рассчитать два варианта</button><button className="btn ghost" onClick={() => setCompiled(null)}>Отмена</button></div>
      </div>}
    </section>

    <div className="plans">
      {views.map(({ k, v, items, change, check, wallMode }) => {
        const decor = s.drafts.decor[k];
        const selectedDecor = showDecor[k] && selItem?.variant === k ? decor.find(d => d.id === selItem.id) : undefined;
        const selection = selItem?.variant === k && (selectedDecor || items?.some(p => p.id === selItem.id)) ? selItem : null;
        const plan: PlanProps = {
          apartment: a, change, items: items ?? [], check, rules: check?.rules, scale, bbox,
          roomRoles: k === "base" ? s.plan?.roles : undefined, decor, showDecor: showDecor[k],
          selected: selection?.id ?? null,
          onSelect: id => setSelItem(id ? { variant: k, id } : null),
          onMove: s.solving ? undefined : (id, x, y, gesture) =>
            setS(st => editPlacement(st, { variant: k, id }, p => ({ ...p, x, y }), gesture)),
        };
        const violations = check?.violations.filter(x => !wallMode || !isWallIssue(x)) ?? [];
        return <div key={k} className="card">
        <div className="cardhead">
          <h3>{k === "base" ? "Без ремонта" : "С перепланировкой"}</h3>
          <label className="decor-switch"><input type="checkbox" checked={showDecor[k]} disabled={!items}
            onChange={e => {
              setShowDecor({ ...showDecor, [k]: e.target.checked });
              if (selectedDecor) setSelItem(null);
            }} /> Декор</label>
          <button className="btn tiny undo" disabled={s.solving || !s.history[k].length} onClick={() => {
            setS(st => undo(st, k)); setSelItem(null);
            if (k === "remodel") setEditorVersion(n => n + 1);
          }}>Отменить</button>
          {k === "remodel" && <label className="wall-switch"><input type="checkbox" checked={editing} disabled={s.solving}
            onChange={e => { setEditing(e.target.checked); setSelItem(null); }} /> Редактировать стены</label>}
          {items && check && <div className="stats">Мебель {items.length}/{a.furniture.length} · обязательные {a.furniture.filter((f) => f.required && items.some((p) => p.id === f.id)).length}/{a.furniture.filter((f) => f.required).length} · пожелания {check.wishes.filter((w) => w.satisfied).length}/{a.wishes.length} · <span>правила обустройства {check.rules.ok}/{check.rules.total}</span>{change ? " · −" + change.remove.length + " / +" + change.add.length + " стен" : ""}</div>}
        </div>
        {items ? <>
          {wallMode && change ? <WallEditor key={editorVersion} plan={{ ...plan, change }}
            onChange={(remodelChange, gesture) => setS(st => record(st, "remodel", { remodelChange }, gesture))}
            onReset={() => setS(st => record(st, "remodel", { remodelChange: autoChange(r.remodel) }))}
            busy={s.solving || planning} onSolve={fitWalls} reason={s.reason} />
            : <Plan {...plan} />}
          {!wallMode && k === "remodel" && s.reason && <div className="violations" role="alert">{s.reason}</div>}
          {!wallMode && showDecor[k] && <DecorCatalog disabled={s.solving}
            add={kind => {
              const item = decorGeometry(a, change, items).create(kind, decor);
              setS(st => record(st, k, { decor: [...st.drafts.decor[k], item] }));
              setSelItem({ variant: k, id: item.id });
            }}
            refresh={() => {
              const suggested = suggestDecor(a, change, items);
              setS(st => record(st, k, { decor: suggested }));
              if (selectedDecor) setSelItem(null);
            }} />}
          {!wallMode && selection && <div className="row small">Выбран: {selectedDecor?.name ?? a.furniture.find(f => f.id === selection.id)?.name ?? selection.id} ·
            <button className="btn tiny" disabled={s.solving} onClick={() => setS(st => editPlacement(st, selection, p => ({ ...p, angle: nextAngle(p.angle) })))}>Повернуть на 90° (R, Shift+R — обратно)</button>
            <button className="btn tiny" disabled={s.solving} onClick={() => {
              setS(st => editPlacement(st, selection, () => null)); setSelItem(null);
            }}>Убрать с плана (Del)</button></div>}
          {s.drafts[k] && <div className="row small">План изменён вручную · <button className="btn tiny" disabled={s.solving} onClick={() => setS(st => record(st, k, { [k]: null }))}>вернуть авторасстановку</button></div>}
          <div className={"violations " + (check?.ok ? "ok" : "")}>{check?.ok ? "✓ Нарушений нет: проходы 60 см, двери и подходы ко всей мебели свободны" : [...new Set(violations.map(x => x.message))].map(message => <div key={message}>✗ {message}</div>)}</div>
          {check && <section className="rules">
            <h4>Правила обустройства</h4>
            {check.rules.ok < check.rules.total && <ul className="recommendations">
              {check.rules.results.filter((rule) => !rule.ok).map((rule) =>
                <li key={rule.item + ":" + rule.code}><strong>!</strong> {rule.text}</li>)}
            </ul>}
            <details>
              <summary>Выполнено: {check.rules.ok}</summary>
              <ul>{check.rules.results.filter((rule) => rule.ok).map((rule) =>
                <li key={rule.item + ":" + rule.code}>✓ {rule.text}</li>)}</ul>
            </details>
          </section>}
          {a.furniture.filter((f) => !items.some((p) => p.id === f.id)).length > 0 && <div className="small">Не размещены: {a.furniture.filter((f) => !items.some((p) => p.id === f.id)).map((f) => f.name + (f.required ? " (обязательный!)" : "")).join(", ")}</div>}
        </> : <div className="failure"><b>Вариант не найден</b><div>{s.ai && !v.ok ? "ИИ не смог найти корректную расстановку" + (s.ai.errors[k]?.length ? ": " + s.ai.errors[k].slice(0, 3).join("; ") : "") : !v.ok && v.reason}</div></div>}
      </div>; })}
    </div>

    <fieldset className="card" disabled={s.solving}>
      <h3>Пожелания</h3>
      <table className="wishes"><thead><tr><th>Пожелание</th><th>Без ремонта</th><th>С перепланировкой</th><th></th></tr></thead><tbody>
        {a.wishes.map((w) => { const res = views.map((vw) => vw.check?.wishes.find((x) => x.id === w.id));
          return <tr key={w.id}><td>{w.items.map((i) => a.furniture.find((f) => f.id === i)?.name ?? i).join(" и ")} — {WISH_TEXT[w.type]}</td>
            {res.map((x, i) => <td key={i} className={x?.satisfied ? "yes" : "no"}>{x ? (x.satisfied ? "✓ " : "✗ ") + x.reason : "— нет варианта"}</td>)}
            <td><button className="btn tiny ghost" onClick={() => edit([{ op: "remove_wish", id: w.id }])}>×</button></td></tr>; })}
      </tbody></table>
      <div className="row small">Добавить: <select value={wType} onChange={(e) => setWType(e.target.value as Wish["type"])}><option value="near_window">у окна</option><option value="same_room">в одной комнате</option><option value="separate">в разных комнатах</option></select>
        <select value={w1} onChange={(e) => setW1(e.target.value)}><option value="">предмет</option>{a.furniture.map((f) => <option key={f.id} value={f.id}>{f.name} ({f.id})</option>)}</select>
        {wType !== "near_window" && <select value={w2} onChange={(e) => setW2(e.target.value)}><option value="">второй предмет</option>{a.furniture.map((f) => <option key={f.id} value={f.id}>{f.name} ({f.id})</option>)}</select>}
        <button className="btn tiny" onClick={() => { if (!w1 || (wType !== "near_window" && !w2)) return; edit([{ op: "add_wish", wish: { id: newWishId(a), type: wType, items: wType === "near_window" ? [w1] : [w1, w2] } }]); }}>Добавить</button>
        <span className="hint-text">после правок нажмите «Пересчитать квартиру»</span></div>
    </fieldset>

    <fieldset className="card inventory" disabled={s.solving}>
      <h3>Мебель</h3>
      <table className="furn"><thead><tr><th>ID</th><th>Название</th><th>Ширина</th><th>Глубина</th><th>Обязательный</th><th></th></tr></thead><tbody>
        {a.furniture.map((f) => <tr key={f.id}><td>{f.id}</td><td><input key={f.name} aria-label={"Название " + f.id} defaultValue={f.name}
            onBlur={e => {
              const name = e.currentTarget.value.trim();
              e.currentTarget.value = name || f.name;
              if (name && name !== f.name) edit([{ op: "rename", id: f.id, name }]);
            }}
            onKeyDown={e => {
              if (e.key === "Escape") e.currentTarget.value = f.name;
              if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
            }} /></td>
          {[0, 1].map((i) => <td key={i}><input type="number" step={10} min={10} max={1000} value={f.size[i]} onChange={(e) => { const n = Math.round(+e.target.value / 10) * 10; if (n > 0 && n <= 1000) edit([{ op: "resize", id: f.id, size: i === 0 ? [n, f.size[1]] : [f.size[0], n] }]); }} /></td>)}
          <td><input type="checkbox" checked={f.required} onChange={(e) => edit([{ op: "set_required", id: f.id, value: e.target.checked }])} /></td>
          <td><button className="btn tiny ghost" onClick={() => edit([{ op: "remove_item", id: f.id }])}>Удалить</button></td></tr>)}
      </tbody></table>
      <div className="row small">Добавить из каталога: <select value={newCat} onChange={(e) => setNewCat(e.target.value as CatalogKey)}>{(Object.keys(CATALOG) as CatalogKey[]).map((k) => <option key={k} value={k}>{CATALOG[k].name} {CATALOG[k].size.join("×")}</option>)}</select>
        <button className="btn tiny" disabled={a.furniture.length >= 14} onClick={() => { const c = CATALOG[newCat]; edit([{ op: "add_item", item: { id: nextId(), name: c.name, size: [...c.size] as [number, number], required: false } }]); }}>Добавить</button></div>
      <CustomFurniture full={a.furniture.length >= 14} add={item => edit([{ op: "add_item", item: { ...item, id: nextId() } }])} />
    </fieldset>
    <div className="legend"><span className="lg lb" />несущая стена <span className="lg wall" />перегородка <span className="lg add" />новая перегородка <span className="lg rem" />убрать <span className="lg win" />окно <span className="lg ent" />вход <span className="lg req" />обязательная мебель <span className="lg opt" />необязательная
      <span className="decor-key"><span className="lg decor" />декор</span>
    </div>
  </div>;
}

function DecorCatalog({ disabled, add, refresh }: {
  disabled: boolean; add: (kind: DecorItem["kind"]) => void; refresh: () => void;
}) {
  const [kind, setKind] = useState<DecorItem["kind"]>("plant");
  return <fieldset className="row small decor-catalog" disabled={disabled}>
    <label>Декор <select value={kind} onChange={e => setKind(e.target.value as DecorItem["kind"])}>
      {DECOR_CATALOG.map(d => <option key={d.kind} value={d.kind}>{d.name} {d.w}×{d.h} см</option>)}
    </select></label>
    <button className="btn tiny" onClick={() => add(kind)}>Добавить</button>
    <button className="btn tiny" onClick={refresh}>Подобрать декор заново</button>
  </fieldset>;
}
