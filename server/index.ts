// Локальный сервер интерпретатора и планировщика.
// Слушает только 127.0.0.1. INTERPRETER=codex|local (по умолчанию codex).
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INTENT_JSON_SCHEMA, INTERPRET_SYSTEM_PROMPT } from "../src/core/intent";
import { makePlanContext, PLAN_JSON_SCHEMA, PLAN_SYSTEM_PROMPT } from "../src/core/planner";
import { validateBatch } from "../src/core/verify";
import { AI_LAYOUT_SCHEMA, aiLayoutPrompt, checkAiLayout, layoutScore, type AiLayoutCheck } from "../src/core/ailayout";
import { PHOTO_GEOMETRY_PROMPT, parsePhotoGeometry, photoFurniturePrompt, parsePhotoFurniture, fitPhotoFurniture } from "../src/core/photo";

const PORT = Number(process.env.PORT ?? 8787);
const MODE = process.env.INTERPRETER ?? "codex";
const MODEL = process.env.CODEX_MODEL ?? "gpt-6.3-astra";
const TIMEOUT = Number(process.env.CODEX_TIMEOUT_MS ?? 25000);

async function runCodex(prompt: string, schema: object | null, image?: Buffer, timeout = TIMEOUT, effort = "low"): Promise<unknown> {
  const dir = await mkdtemp(join(tmpdir(), "metrazh-"));
  try {
    const schemaPath = join(dir, "output.schema.json");
    if (schema) await writeFile(schemaPath, JSON.stringify(schema));
    const work = join(dir, "empty"); await mkdir(work);
    const imagePath = join(dir, "plan.png");
    if (image) await writeFile(imagePath, image);
    const args = ["exec", "-m", MODEL, "-c", "model_reasoning_effort=" + effort, "-s", "read-only", "--ephemeral", "--skip-git-repo-check", "-C", work,
      ...(schema ? ["--output-schema", schemaPath] : []), ...(image ? ["-i", imagePath] : []), "-o", join(dir, "out.json"), "-"];
    await new Promise<void>((ok, fail) => {
      const p = spawn("codex", args, { stdio: ["pipe", "ignore", "pipe"] });
      let err = ""; p.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
      p.stdin.on("error", fail);
      const t = setTimeout(() => { p.kill("SIGKILL"); fail(new Error("ИИ не ответил за " + timeout / 1000 + " с")); }, timeout);
      p.on("error", (e) => { clearTimeout(t); fail(new Error("Codex CLI не найден: " + e.message)); });
      p.on("exit", (c) => { clearTimeout(t); c === 0 ? ok() : fail(new Error("codex завершился с кодом " + c + ": " + err.slice(-300))); });
      p.stdin.end(prompt);
    });
    const out = await readFile(join(dir, "out.json"), "utf8");
    return schema ? JSON.parse(out) : out;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

createServer(async (req, res) => {
  const send = (code: number, body: unknown) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(body)); };
  if (req.method === "GET" && req.url === "/api/health") return send(200, { ok: true, mode: MODE, model: MODEL });
  if (req.method === "POST" && req.url === "/api/layout") {
    // Полная расстановка силами ИИ: ИИ предлагает, ядро только проверяет и возвращает ошибки на исправление.
    req.setEncoding("utf8");
    let raw = ""; for await (const ch of req) { raw += ch; if (raw.length > 200_000) return send(413, { error: "too large" }); }
    let body: { apartment?: unknown; variant?: unknown };
    try { body = JSON.parse(raw); } catch { return send(400, { error: "bad json" }); }
    const variant = body.variant === "remodel" ? "remodel" : "base";
    const input = validateBatch({ version: 1, unit: "cm", grid: 10, apartments: [body.apartment] });
    const apt = input.batch?.apartments[0];
    if (!apt || input.badApartments.size) return send(400, { error: "Некорректные данные квартиры" });
    if (MODE !== "codex") return send(503, { error: "ИИ отключён" });
    const t0 = Date.now(), BUDGET = Number(process.env.LAYOUT_BUDGET_MS ?? 270000);
    let best: AiLayoutCheck | null = null, prev: { answer: unknown; errors: string[] } | undefined, attempts = 0;
    try {
      while (attempts < 5 && Date.now() - t0 < BUDGET - 30000 && !(best?.ok && (!best.soft.length || attempts >= 3))) {
        attempts++;
        const left = BUDGET - (Date.now() - t0);
        let answer: unknown;
        try { answer = await runCodex(aiLayoutPrompt(apt, variant, prev), AI_LAYOUT_SCHEMA, undefined, Math.min(150000, left), attempts === 1 ? "medium" : "low"); }
        catch (e) { if (!best) throw e; break; }
        const c = checkAiLayout(apt, variant, answer);
        if (!best || layoutScore(c) > layoutScore(best)) best = c;
        prev = { answer, errors: [...c.errors, ...c.soft] };
        console.log("/api/layout", apt.id, variant, "попытка", attempts, c.ok ? "OK" : c.errors.length + " ошибок");
      }
      if (!best) return send(502, { error: "ИИ не ответил" });
      return send(200, { ok: best.ok, variant: best.variant, apartment: best.apartment, extra: best.extra, decor: best.decor, summary: best.summary, attempts, errors: best.errors, source: "codex" });
    } catch (e) { console.error(req.url, (e as Error).message); return send(502, { error: (e as Error).message }); }
  }
  if (req.method === "POST" && req.url === "/api/photo-plan") {
    // Фото плана → квартира в формате batch.json. Картинка приходит как data URL (до 8 МБ).
    req.setEncoding("utf8");
    let raw = ""; for await (const ch of req) { raw += ch; if (raw.length > 12_000_000) return send(413, { error: "Фото слишком большое" }); }
    let body: { image?: unknown; id?: unknown };
    try { body = JSON.parse(raw); } catch { return send(400, { error: "bad json" }); }
    const m = typeof body.image === "string" ? /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/.exec(body.image) : null;
    if (!m) return send(400, { error: "Нужно изображение PNG, JPEG или WebP" });
    if (MODE !== "codex") return send(503, { error: "ИИ отключён" });
    const id = typeof body.id === "string" && /^[A-Za-z0-9_-]{1,20}$/.test(body.id) ? body.id : "PHOTO";
    const image = Buffer.from(m[2], "base64"), t0 = Date.now();
    let prompt = PHOTO_GEOMETRY_PROMPT, last: string[] = [];
    try {
      // Шаг 1: только геометрия (контур, вход, окна, стены). Две попытки с подсказкой об ошибках.
      let apt: import("../src/core/types").Apartment | undefined;
      for (let attempt = 0; attempt < 2 && !apt; attempt++) {
        const text = String(await runCodex(prompt, null, image, 150000, "medium"));
        const r = parsePhotoGeometry(text, id);
        if (r.apartment) apt = r.apartment;
        else {
          last = r.errors;
          prompt = PHOTO_GEOMETRY_PROMPT + "\n\nПредыдущий ответ не прошёл проверку формата:\n- " + r.errors.slice(0, 10).join("\n- ") + "\nПредыдущий ответ:\n" + text.slice(0, 6000) + "\nИсправь и верни квартиру заново.";
        }
      }
      if (!apt) return send(422, { error: "ИИ не смог распознать стены и размеры квартиры: " + last.slice(0, 5).join("; ") });
      // Шаг 2: список мебели под известную геометрию. Ошибки в предметах не ломают план — такие предметы пропускаем.
      let skipped: string[] = [], withFurniture = apt;
      try {
        const parsed = parsePhotoFurniture(String(await runCodex(photoFurniturePrompt(apt), null, image, 120000, "low")), apt);
        if (parsed) { withFurniture = parsed.apartment; skipped = parsed.skipped; }
      } catch (e) { console.error("photo furniture", (e as Error).message); }
      // Шаг 3: пробная расстановка — что не поместилось, убираем.
      const fit = fitPhotoFurniture(withFurniture);
      return send(200, { apartment: fit.apartment, dropped: [...skipped, ...fit.dropped], ms: Date.now() - t0, source: "codex" });
    } catch (e) { console.error(req.url, (e as Error).message); return send(502, { error: (e as Error).message }); }
  }
  const planning = req.url === "/api/plan";
  if (req.method !== "POST" || (!planning && req.url !== "/api/interpret")) return send(404, { error: "not found" });
  req.setEncoding("utf8");
  let raw = ""; for await (const ch of req) { raw += ch; if (raw.length > 100_000) return send(413, { error: "too large" }); }
  let body: { text?: unknown; context?: unknown; apartment?: unknown };
  try { body = JSON.parse(raw); } catch { return send(400, { error: "bad json" }); }
  if (!body || typeof body !== "object") return send(400, { error: "bad body" });
  let prompt: string;
  const contextLabel = "\n\nКонтекст квартиры (JSON):\n";
  if (planning) {
    const input = validateBatch({ version: 1, unit: "cm", grid: 10, apartments: [body.apartment] });
    const apt = input.batch?.apartments[0];
    if (!apt || input.badApartments.size || apt.furniture.some(f => typeof f.name !== "string")) {
      return send(400, { error: "Некорректные данные квартиры" });
    }
    // Ограничиваем размер сетки и длину отрезков до построения модели.
    const segments = [apt.entry, ...apt.walls.flatMap(w => w.door ? [w.line, w.door] : [w.line])];
    if ([...apt.outline, ...segments].some(points => points.some(n => n < 0 || n > 1000))) {
      return send(400, { error: "Координаты вне габаритов 1000 × 1000 см" });
    }
    prompt = PLAN_SYSTEM_PROMPT + contextLabel + JSON.stringify(makePlanContext(apt));
  } else {
    if (typeof body.text !== "string" || !body.text.trim() || body.text.length > 1000) return send(400, { error: "text: 1..1000 символов" });
    prompt = INTERPRET_SYSTEM_PROMPT + contextLabel + JSON.stringify(body.context) + "\n\nЗапрос пользователя:\n" + body.text;
  }
  if (MODE !== "codex") return send(503, { error: "interpreter disabled" });
  const t0 = Date.now();
  try {
    const output = await runCodex(prompt, planning ? PLAN_JSON_SCHEMA : INTENT_JSON_SCHEMA);
    send(200, { [planning ? "answer" : "intent"]: output, ms: Date.now() - t0, source: "codex" });
  } catch (e) { console.error(req.url, (e as Error).message); send(502, { error: (e as Error).message }); }
}).listen(PORT, "127.0.0.1", () => console.log("Интерпретатор: http://127.0.0.1:" + PORT + " (режим " + MODE + ", модель " + MODEL + ")"));
