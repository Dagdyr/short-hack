import { suggestDecor, type Apartment, type DecorItem, type Id, type Placement, type PlanResponse, type SolveResult, type VariantResult, type WallChange } from "@metrazh/core";

export type Variant = "base" | "remodel";
export type Selection = { variant: Variant; id: Id } | null;
interface Snapshot {
  items: Placement[] | null;
  decor: DecorItem[];
  change: WallChange;
  gesture?: symbol;
}
export interface Scenario {
  apartment: Apartment;
  result: SolveResult;
  removedFurniture: Apartment["furniture"];
  drafts: { base: Placement[] | null; remodel: Placement[] | null; remodelChange: WallChange; decor: Record<Variant, DecorItem[]> };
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
  const remodelChange = autoChange(result.remodel);
  return {
    apartment, result, solving: false, removedFurniture: [],
    drafts: { base: null, remodel: null, remodelChange, decor: {
      base: result.base.ok ? suggestDecor(apartment, null, result.base.items) : [],
      remodel: result.remodel.ok ? suggestDecor(apartment, remodelChange, result.remodel.items) : [],
    } },
    history: { base: [], remodel: [] },
  };
}

export function draftItems(s: Scenario, k: Variant) {
  const v = s.result[k];
  const items = s.drafts[k] ?? (v.ok ? v.items : null);
  return items?.filter(p => s.apartment.furniture.some(f => f.id === p.id)) ?? null;
}

type DraftPatch = Partial<Omit<Scenario["drafts"], "decor">> & { decor?: DecorItem[] };

export function record(s: Scenario, k: Variant, { decor, ...patch }: DraftPatch, gesture?: symbol): Scenario {
  const stack = s.history[k];
  const previous = { items: s.drafts[k], decor: s.drafts.decor[k], change: s.drafts.remodelChange, gesture };
  const sameDrag = gesture && stack.at(-1)?.gesture === gesture;
  return {
    ...s, reason: k === "remodel" ? undefined : s.reason,
    drafts: { ...s.drafts, ...patch, decor: decor ? { ...s.drafts.decor, [k]: decor } : s.drafts.decor },
    history: { ...s.history, [k]: sameDrag ? stack : [...stack.slice(-19), previous] },
  };
}

export function undo(s: Scenario, k: Variant): Scenario {
  const last = s.history[k].at(-1);
  if (!last) return s;
  const drafts = { ...s.drafts, [k]: last.items, decor: { ...s.drafts.decor, [k]: last.decor } };
  if (k === "remodel") drafts.remodelChange = last.change;
  return {
    ...s, drafts, reason: k === "remodel" ? undefined : s.reason,
    history: { ...s.history, [k]: s.history[k].slice(0, -1) },
  };
}

export function editPlacement(s: Scenario, { variant, id }: NonNullable<Selection>,
  transform: (p: Placement) => Placement | null, gesture?: symbol) {
  if (s.solving) return s;
  const decor = s.drafts.decor[variant];
  const item = decor.find(d => d.id === id);
  if (item) {
    const next = transform(item);
    if (next && next.x === item.x && next.y === item.y && next.angle === item.angle) return s;
    // У декора w и h уже учитывают поворот.
    const swap = next && next.angle % 180 !== item.angle % 180;
    const updated = next ? decor.map(d => d === item ? {
      ...d, ...next, w: swap ? d.h : d.w, h: swap ? d.w : d.h,
    } : d) : decor.filter(d => d !== item);
    return record(s, variant, { decor: updated }, gesture);
  }
  const items = draftItems(s, variant);
  const current = items?.find(p => p.id === id);
  if (!items || !current) return s;
  const next = transform(current);
  if (next && next.x === current.x && next.y === current.y && next.angle === current.angle) return s;
  const updated = next ? items.map(p => p === current ? next : p) : items.filter(p => p !== current);
  return record(s, variant, { [variant]: updated }, gesture);
}
