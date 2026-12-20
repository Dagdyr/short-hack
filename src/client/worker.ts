import { solveApartment, type SolveOpts } from "../core/solver";
import type { Apartment, SolveResult } from "../core/types";

export type WorkerRequest =
  | { type: "SOLVE"; requestId: string; apartments: Apartment[]; options?: SolveOpts }
  | { type: "CANCEL"; requestId: string };
export type WorkerResponse =
  | { type: "PROGRESS"; requestId: string; apartmentId: string; phase: "solving" }
  | { type: "APARTMENT_DONE"; requestId: string; result: SolveResult }
  | { type: "ALL_DONE"; requestId: string }
  | { type: "CANCELLED"; requestId: string };

const cancelled = new Set<string>();
const post = (m: WorkerResponse) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === "CANCEL") { cancelled.add(msg.requestId); return; }
  for (const apt of msg.apartments) {
    await new Promise((r) => setTimeout(r, 0)); // даём обработать CANCEL
    if (cancelled.has(msg.requestId)) { post({ type: "CANCELLED", requestId: msg.requestId }); return; }
    post({ type: "PROGRESS", requestId: msg.requestId, apartmentId: apt.id, phase: "solving" });
    let result: SolveResult;
    try { result = solveApartment(apt, msg.options); }
    catch (e) { const reason = "Внутренняя ошибка расчёта: " + String((e as Error).message).slice(0, 200); result = { id: apt.id, base: { ok: false, kind: "base", reason }, remodel: { ok: false, kind: "remodel", reason }, ms: 0 }; }
    post({ type: "APARTMENT_DONE", requestId: msg.requestId, result });
  }
  post({ type: "ALL_DONE", requestId: msg.requestId });
};
