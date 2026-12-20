// Отчёт по правилам обустройства для batch + results.
import { readFileSync } from "node:fs";
import { validate } from "../src/core/api";
const batch = JSON.parse(readFileSync(process.argv[2], "utf8")); const res = JSON.parse(readFileSync(process.argv[3], "utf8"));
let ok = 0, tot = 0; const verbose = process.argv.includes("-v");
for (const a of batch.apartments) { const e = res.results.find((x: any) => x.id === a.id); const line: string[] = [a.id];
  for (const k of ["base", "remodel"]) { const v = e[k]; if (v.reason) { line.push(k + " —"); continue; }
    const c = validate(a, k === "remodel" ? { remove: v.remove, add: v.add } : null, v.items); ok += c.rules.ok; tot += c.rules.total;
    line.push(k + " " + c.rules.ok + "/" + c.rules.total); if (verbose) for (const r of c.rules.results) if (!r.ok) line.push("\n   ✗ " + k + ": " + r.text); }
  console.log(line.join("  ")); }
console.log("ИТОГО правил выполнено:", ok + "/" + tot, Math.round((100 * ok) / tot) + "%");
