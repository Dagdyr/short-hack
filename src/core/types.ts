// Публичный контракт v1. Единицы: сантиметры, Y вверх, начало — левый нижний угол габарита.
export type Id = string;
export type Seg = [number, number, number, number];
export type Pt = [number, number];
export type Angle = 0 | 90 | 180 | 270;

// ---- Вход (строго по FORMAT.md) ----
export interface Wall { id: Id; line: Seg; door: Seg | null; load_bearing: boolean }
export interface Furniture { id: Id; name: string; size: [number, number]; required: boolean }
export type WishType = "same_room" | "separate" | "near_window";
export interface Wish { id: Id; type: WishType; items: Id[] }
export interface Apartment {
  id: Id; name: string; outline: Pt[]; entry: Seg; windows: Seg[];
  walls: Wall[]; furniture: Furniture[]; wishes: Wish[];
}
export interface Batch { version: 1; unit: "cm"; grid: 10; apartments: Apartment[] }

// ---- Выход (строго по FORMAT.md) ----
export interface Placement { id: Id; x: number; y: number; angle: Angle }
export interface AddedWall { line: Seg; door: Seg }
export interface BaseOut { items: Placement[] }
export interface RemodelOut { items: Placement[]; remove: Id[]; add: AddedWall[] }
export interface Failure { reason: string }
export interface ResultEntry { id: Id; base: BaseOut | Failure; remodel: RemodelOut | Failure }
export interface ResultsFile { results: ResultEntry[] }

// ---- Внутренние типы приложения (в results.json не попадают) ----
export interface WallSpec { id: Id; line: Seg; door: Seg | null; load_bearing: boolean; added?: boolean }

export type ViolationCode =
  | "ITEM_UNKNOWN" | "ITEM_DUPLICATE" | "ITEM_BAD_ANGLE" | "ITEM_OFF_GRID" | "ITEM_OUTSIDE"
  | "ITEM_CROSSES_WALL" | "ITEM_BLOCKS_DOOR" | "ITEM_OVERLAP" | "ITEM_NO_ACCESS"
  | "REQUIRED_MISSING" | "ROOM_UNREACHABLE" | "DOOR_NO_PASSAGE" | "NO_ENTRY_START"
  | "WALL_BAD_GEOMETRY" | "WALL_OUTSIDE" | "WALL_OVERLAP" | "WALL_CROSS" | "WALL_TOUCHES_OPENING"
  | "WALL_SAME_ROOM" | "WALL_LOAD_BEARING" | "WALL_DOOR_BAD" | "REMODEL_NO_CHANGE" | "REMODEL_TOO_MANY";

export interface Violation { code: ViolationCode; message: string; items?: Id[]; walls?: Id[] }

export interface WishResult { id: Id; type: WishType; items: Id[]; satisfied: boolean; reason: string }

export interface RoomInfo { id: number; areaM2: number; hasEntry: boolean; windows: number }

export interface PlanCheck {
  ok: boolean;                 // нет нарушений
  violations: Violation[];
  wishes: WishResult[];
  rooms: RoomInfo[];
  itemRoom: Record<Id, number>; // комната каждого размещённого предмета
  rules: import("./rules").RuleReport; // правила обустройства (не влияют на корректность по FORMAT.md)
}

export type VariantResult =
  | { ok: true; kind: "base"; items: Placement[]; check: PlanCheck; summary: string }
  | { ok: true; kind: "remodel"; items: Placement[]; remove: Id[]; add: AddedWall[]; check: PlanCheck; summary: string }
  | { ok: false; kind: "base" | "remodel"; reason: string };

export interface SolveResult {
  id: Id;
  base: VariantResult;
  remodel: VariantResult;
  ms: number;
}
