export * from "./types";
export { buildModel, buildInside, rectOf, SQ } from "./model";
export { checkPlan, wallsOf, checkWallGeometry } from "./validate";
export { solveApartment, solveBase, solveRemodel, solvePlacement, type RenovationPolicy, type SolveOpts } from "./solver";
export { validateBatch, verifyResults, verifyVariant } from "./verify";
export * from "./api";
export { kindOf, evaluateRules, SPEC, FRONT, type FurnitureKind, type RuleReport, type RuleResult, type RuleCode } from "./rules";
export type { PlanHints } from "./solver";
export * from "./planner";

export { suggestDecor, type DecorItem } from "./decor";
