import type { Apartment, SolveResult } from "../core/types";
import type { SolveOpts } from "../core/solver";
import type { WorkerRequest, WorkerResponse } from "./worker";
import type { AiLayoutRequest, AiLayoutResponse } from "../core/ailayout.types";
import { makeInterpretContext, parseLocal, checkIntent, type InterpretResponse } from "../core/intent";
import { checkPlanAnswer, localPlanner, type PlanResponse } from "../core/planner";

export interface Task<T> { requestId: string; promise: Promise<T>; cancel(): void }
export interface SolveHandlers { onStart?: (apartmentId: string) => void; onApartment?: (r: SolveResult) => void }

export interface MetrazhClient {
  /** Расчёт набора квартир в Worker; результаты приходят по одной через onApartment. */
  solveAll(apartments: Apartment[], handlers?: SolveHandlers, options?: SolveOpts): Task<SolveResult[]>;
  /** Пересчёт одной (изменённой пользователем) квартиры — отдельный Worker, не мешает пакетному расчёту. */
  solveApartment(apartment: Apartment, options?: SolveOpts): Task<SolveResult>;
  /** Полная расстановка квартиры силами ИИ (POST /api/layout, до 4 минут). variant: "base" — без ремонта, "remodel" — с перепланировкой. */
  aiLayout(apartment: Apartment, variant: "base" | "remodel", signal?: AbortSignal): Promise<AiLayoutResponse>;
  /** Разбор текста: сервер /api/interpret (ИИ), при ошибке — локальный разбор. */
  interpret(text: string, apartment: Apartment, signal?: AbortSignal): Promise<InterpretResponse>;
  /** Назначение комнат без координат. При недоступности Codex используем локальные правила. */
  plan(apartment: Apartment, signal?: AbortSignal): Promise<PlanResponse>;
  /** Фото планировки → квартира в формате batch.json (распознаёт ИИ на локальном сервере). */
  photoPlan(imageDataUrl: string, id: string, signal?: AbortSignal): Promise<{ apartment: Apartment; dropped: string[] }>;
  dispose(): void;
}

export type { AiLayoutRequest, AiLayoutResponse };

async function postJson(path: string, data: unknown, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(30000);
  const res = await fetch(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

let seq = 0;
function runInWorker(apartments: Apartment[], handlers: SolveHandlers, options?: SolveOpts): Task<SolveResult[]> {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  const requestId = "r" + ++seq;
  const results: SolveResult[] = [];
  let reject!: (e: unknown) => void;
  const promise = new Promise<SolveResult[]>((resolve, rej) => {
    reject = rej;
    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const m = ev.data; if (m.requestId !== requestId) return;
      if (m.type === "PROGRESS") handlers.onStart?.(m.apartmentId);
      if (m.type === "APARTMENT_DONE") { results.push(m.result); handlers.onApartment?.(m.result); }
      if (m.type === "ALL_DONE") { worker.terminate(); resolve(results); }
    };
    worker.onerror = (e) => { worker.terminate(); rej(e); };
  });
  worker.postMessage({ type: "SOLVE", requestId, apartments, options } satisfies WorkerRequest);
  return { requestId, promise, cancel: () => { worker.terminate(); reject(new DOMException("Отменено", "AbortError")); } };
}

export function createMetrazhClient(): MetrazhClient {
  const tasks = new Set<Task<unknown>>();
  const track = <T,>(t: Task<T>) => { tasks.add(t as Task<unknown>); t.promise.finally(() => tasks.delete(t as Task<unknown>)).catch(() => {}); return t; };
  return {
    solveAll: (apartments, handlers = {}, options) => track(runInWorker(apartments, handlers, options)),
    solveApartment: (apartment, options) => {
      const t = runInWorker([apartment], {}, options);
      return track({ requestId: t.requestId, cancel: t.cancel, promise: t.promise.then((r) => r[0]) });
    },
    interpret: async (text, apartment, signal) => {
      const context = makeInterpretContext(apartment);
      try {
        const body = await postJson("/api/interpret", { text, context }, signal);
        return { source: "codex", intent: checkIntent(body.intent, apartment), ms: body.ms ?? 0 };
      } catch (e) {
        if (signal?.aborted) throw e;
        return { source: "local", intent: parseLocal(text, apartment), ms: 0, fallbackReason: String((e as Error).message) };
      }
    },
    aiLayout: async (apartment, variant, signal) => {
      const timeout = AbortSignal.timeout(300000);
      const res = await fetch("/api/layout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apartment, variant } satisfies AiLayoutRequest),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Сервер ИИ недоступен (HTTP " + res.status + ")");
      if (!body.variant || !body.apartment) throw new Error("Сервер ИИ вернул неполный ответ");
      return body as AiLayoutResponse;
    },
    photoPlan: async (image, id, signal) => {
      const timeout = AbortSignal.timeout(330000);
      const res = await fetch("/api/photo-plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image, id }), signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.apartment) throw new Error(body.error ?? "Сервер ИИ недоступен (HTTP " + res.status + ")");
      return { apartment: body.apartment as Apartment, dropped: Array.isArray(body.dropped) ? body.dropped : [] };
    },
    plan: async (apartment, signal) => {
      try {
        signal?.throwIfAborted();
        const body = await postJson("/api/plan", { apartment }, signal);
        signal?.throwIfAborted();
        const plan = checkPlanAnswer(apartment, body.answer);
        if (!plan.roles.length || (apartment.furniture.length && !Object.keys(plan.hints.roomOfItem ?? {}).length)) {
          throw new Error("В ответе ИИ нет назначений для этой квартиры");
        }
        return { source: "codex", ...plan };
      } catch (e) {
        if (signal?.aborted) throw e;
        return { source: "local", ...localPlanner(apartment), fallbackReason: e instanceof Error ? e.message : String(e) };
      }
    },
    dispose: () => { for (const t of tasks) t.cancel(); },
  };
}
