import type { Apartment, Id, Placement, PlanResponse, SolveResult, VariantResult, WallChange } from "@metrazh/core";

export type Variant = "base" | "remodel";
export type Selection = { variant: Variant; id: Id } | null;
interface Snapshot {
  items: Placement[] | null;
  change: WallChange;
  gesture?: symbol;
}
export interface Scenario {
  apartment: Apartment;
  result: SolveResult;
  removedFurniture: Apartment["furniture"];
  drafts: { base: Placement[] | null; remodel: Placement[] | null; remodelChange: WallChange };
  history: Record<Variant, Snapshot[]>;
  solving: boolean;
  fitting?: boolean;
  reason?: string;
  note?: string;
  plan?: PlanResponse;
}

export function autoChange(v: VariantResult): WallChange {
  return v.ok && v.kind === "remodel" ? { remove: v.remove, add: v.add } : { remove: [], add: [] };
}

export function scenario(apartment: Apartment, result: SolveResult): Scenario {
  return {
    apartment, result, solving: false, removedFurniture: [],
    drafts: { base: null, remodel: null, remodelChange: autoChange(result.remodel) },
    history: { base: [], remodel: [] },
  };
}

export function draftItems(s: Scenario, k: Variant) {
  const v = s.result[k];
  const items = s.drafts[k] ?? (v.ok ? v.items : null);
  return items?.filter(p => s.apartment.furniture.some(f => f.id === p.id)) ?? null;
}

export function record(s: Scenario, k: Variant, patch: Partial<Scenario["drafts"]>, gesture?: symbol): Scenario {
  const stack = s.history[k];
  const previous = { items: s.drafts[k], change: s.drafts.remodelChange, gesture };
  const sameDrag = gesture && stack.at(-1)?.gesture === gesture;
  return {
    ...s, reason: k === "remodel" ? undefined : s.reason,
    drafts: { ...s.drafts, ...patch },
    history: { ...s.history, [k]: sameDrag ? stack : [...stack.slice(-19), previous] },
  };
}

export function undo(s: Scenario, k: Variant): Scenario {
  const last = s.history[k].at(-1);
  if (!last) return s;
  const drafts = { ...s.drafts, [k]: last.items };
  if (k === "remodel") drafts.remodelChange = last.change;
  return {
    ...s, drafts, reason: k === "remodel" ? undefined : s.reason,
    history: { ...s.history, [k]: s.history[k].slice(0, -1) },
  };
}

export function editPlacement(s: Scenario, { variant, id }: NonNullable<Selection>,
  transform: (p: Placement) => Placement | null, gesture?: symbol) {
  const items = draftItems(s, variant);
  const current = items?.find(p => p.id === id);
  if (!items || !current || s.solving) return s;
  const next = transform(current);
  if (next && next.x === current.x && next.y === current.y && next.angle === current.angle) return s;
  const updated = next ? items.map(p => p === current ? next : p) : items.filter(p => p !== current);
  return record(s, variant, { [variant]: updated }, gesture);
}
