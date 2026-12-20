// Контракт полной расстановки силами ИИ (сервер POST /api/layout ↔ клиент ↔ интерфейс).
import type { Angle, Apartment, VariantResult } from "./types";
import type { DecorItem } from "./decor";

/** Предмет, который ИИ добавил сам (стулья, тумбочки, обувница…). В results.json не попадает. */
export interface AiExtra { id: string; name: string; size: [number, number]; x: number; y: number; angle: Angle }

export interface AiLayoutRequest { apartment: Apartment; variant: "base" | "remodel" }

export interface AiLayoutResponse {
  /** true — расстановка ИИ прошла все проверки формата (наложения, проходы 60 см, доступ, стены). */
  ok: boolean;
  /** Проверенный вариант: при ok — { ok: true, items, (remove, add), check, summary }; иначе { ok: false, reason }. items включает и id добавленных ИИ предметов. */
  variant: VariantResult;
  /** Квартира, по которой проверялся вариант: исходная + добавленные ИИ предметы (required: false). */
  apartment: Apartment;
  extra: AiExtra[];
  decor: DecorItem[];
  /** Пояснение ИИ к планировке по-русски. */
  summary: string;
  attempts: number;
  /** Ошибки последней попытки, если ok = false. */
  errors: string[];
  source: "codex";
}
