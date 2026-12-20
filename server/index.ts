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

const PORT = Number(process.env.PORT ?? 8787);
const MODE = process.env.INTERPRETER ?? "codex";
const MODEL = process.env.CODEX_MODEL ?? "gpt-6.3-astra";
const TIMEOUT = Number(process.env.CODEX_TIMEOUT_MS ?? 25000);

async function runCodex(prompt: string, schema: object): Promise<unknown> {
  const dir = await mkdtemp(join(tmpdir(), "metrazh-"));
  try {
    const schemaPath = join(dir, "output.schema.json");
    await writeFile(schemaPath, JSON.stringify(schema));
    const work = join(dir, "empty"); await mkdir(work);
    const args = ["exec", "-m", MODEL, "-c", "model_reasoning_effort=low", "-s", "read-only", "--ephemeral", "--skip-git-repo-check", "-C", work, "--output-schema", schemaPath, "-o", join(dir, "out.json"), "-"];
    await new Promise<void>((ok, fail) => {
      const p = spawn("codex", args, { stdio: ["pipe", "ignore", "pipe"] });
      let err = ""; p.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
      p.stdin.on("error", fail);
      const t = setTimeout(() => { p.kill("SIGKILL"); fail(new Error("Codex не ответил за " + TIMEOUT / 1000 + " с")); }, TIMEOUT);
      p.on("error", (e) => { clearTimeout(t); fail(new Error("Codex CLI не найден: " + e.message)); });
      p.on("exit", (c) => { clearTimeout(t); c === 0 ? ok() : fail(new Error("codex завершился с кодом " + c + ": " + err.slice(-300))); });
      p.stdin.end(prompt);
    });
    return JSON.parse(await readFile(join(dir, "out.json"), "utf8"));
  } finally { await rm(dir, { recursive: true, force: true }); }
}

createServer(async (req, res) => {
  const send = (code: number, body: unknown) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(body)); };
  if (req.method === "GET" && req.url === "/api/health") return send(200, { ok: true, mode: MODE, model: MODEL });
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
