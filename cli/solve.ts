import { readFileSync, writeFileSync } from "node:fs";
import { validateBatch } from "../src/core/verify";
import { solveApartment } from "../src/core/solver";
import { exportResults } from "../src/core/export";
import type { SolveResult } from "../src/core/types";

const [inPath, outPath = "results.json"] = process.argv.slice(2);
if (!inPath) { console.error("Использование: npm run solve -- <batch.json> [results.json]"); process.exit(2); }
const vb = validateBatch(JSON.parse(readFileSync(inPath, "utf8")));
if (!vb.batch) { console.error("Ошибка файла:", vb.errors.join("; ")); process.exit(1); }
const res: SolveResult[] = [];
for (const apt of vb.batch.apartments) {
  const bad = vb.badApartments.get(apt.id);
  if (bad) { res.push({ id: apt.id, base: { ok: false, kind: "base", reason: "Ошибка данных квартиры: " + bad }, remodel: { ok: false, kind: "remodel", reason: "Ошибка данных квартиры: " + bad }, ms: 0 }); continue; }
  const r = solveApartment(apt);
  res.push(r);
  const s = (v: any) => v.ok ? "ok  пожеланий " + v.check.wishes.filter((w: any) => w.satisfied).length + "/" + apt.wishes.length + " предметов " + v.items.length + "/" + apt.furniture.length : "нет: " + v.reason;
  console.log(apt.id, (r.ms + "ms").padStart(7), "| base:", s(r.base), "| remodel:", s(r.remodel), r.remodel.ok && "remove" in r.remodel ? JSON.stringify({ remove: r.remodel.remove, add: r.remodel.add }) : "");
}
writeFileSync(outPath, JSON.stringify(exportResults(res), null, 2));
console.log("Записано:", outPath);
