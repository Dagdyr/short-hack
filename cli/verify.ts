import { readFileSync, statSync } from "node:fs";
import { validateBatch, verifyResults } from "../src/core/verify";

const [batchPath, resultsPath] = process.argv.slice(2);
if (!batchPath || !resultsPath) { console.error("Использование: npm run verify -- <batch.json> <results.json>"); process.exit(2); }
const vb = validateBatch(JSON.parse(readFileSync(batchPath, "utf8")));
if (!vb.batch) { console.error("Ошибка входа:", vb.errors.join("; ")); process.exit(1); }
const rep = verifyResults(vb.batch, JSON.parse(readFileSync(resultsPath, "utf8")), statSync(resultsPath).size);
let bad = rep.fileErrors.length;
for (const e of rep.fileErrors) console.log("ФАЙЛ:", e);
for (const e of rep.entries) for (const k of ["base", "remodel"] as const) {
  const r = e[k];
  if (r.failure !== undefined) console.log(e.id, k.padEnd(7), r.errors.length ? "ОШИБКА reason: " + r.errors.join("; ") : "нет варианта: " + r.failure);
  else if (r.ok) console.log(e.id, k.padEnd(7), "OK   предметов", r.placed, "обязательных", r.required, "пожеланий", r.wishes);
  else { bad++; console.log(e.id, k.padEnd(7), "НАРУШЕНИЯ:", r.errors.join(" | ")); }
  if (r.failure !== undefined && r.errors.length) bad++;
}
process.exit(bad ? 1 : 0);
