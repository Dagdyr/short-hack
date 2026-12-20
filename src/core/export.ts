import type { ResultsFile, SolveResult, ResultEntry, VariantResult } from "./types";

// Сериализация строго по FORMAT.md: только разрешённые поля.
function variantOut(v: VariantResult, kind: "base" | "remodel") {
  if (!v.ok) return { reason: (v.reason || "Вариант не найден").slice(0, 500) };
  const items = v.items.map((p) => ({ id: p.id, x: p.x, y: p.y, angle: p.angle }));
  if (kind === "base") return { items };
  const r = v as Extract<VariantResult, { kind: "remodel"; ok: true }>;
  return { items, remove: [...r.remove], add: r.add.map((a) => ({ line: [...a.line], door: [...a.door] })) };
}

export function exportResults(results: SolveResult[]): ResultsFile {
  return { results: results.map((r): ResultEntry => ({ id: r.id, base: variantOut(r.base, "base") as any, remodel: variantOut(r.remodel, "remodel") as any })) };
}
