// Стресс-тест: отражения и транспонирование открытых квартир -> solve -> verify.
import { readFileSync, writeFileSync } from "node:fs";
import type { Apartment, Batch, Seg } from "../src/core/types";
import { solveApartment } from "../src/core/solver";
import { exportResults } from "../src/core/export";
import { verifyResults } from "../src/core/verify";

const src: Batch = JSON.parse(readFileSync(process.argv[2] ?? "../Metrazh_Start_Data/batch.json", "utf8"));
type T = (x: number, y: number, W: number, H: number) => [number, number];
const tf: Record<string, T> = { mx: (x, y, W) => [W - x, y], my: (x, y, _W, H) => [x, H - y], tr: (x, y) => [y, x] };
const seg = (s: Seg, t: T, W: number, H: number): Seg => { const [a, b] = t(s[0], s[1], W, H), [c, d] = t(s[2], s[3], W, H); return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)]; };
const out: Apartment[] = [];
for (const a of src.apartments) {
  const W = Math.max(...a.outline.map((p) => p[0])), H = Math.max(...a.outline.map((p) => p[1]));
  for (const [k, t] of Object.entries(tf)) out.push({ ...a, id: a.id + k, name: a.name + " (" + k + ")",
    outline: a.outline.map(([x, y]) => t(x, y, W, H)).reverse() as any, entry: seg(a.entry, t, W, H), windows: a.windows.map((w) => seg(w, t, W, H)),
    walls: a.walls.map((w) => ({ ...w, line: seg(w.line, t, W, H), door: w.door ? seg(w.door, t, W, H) : null })) });
}
const batch: Batch = { version: 1, unit: "cm", grid: 10, apartments: out };
const res = out.map((a) => { const r = solveApartment(a); const w = (v: any) => (v.ok ? v.check.wishes.filter((x: any) => x.satisfied).length + "/" + a.wishes.length : "нет"); console.log(a.id.padEnd(6), (r.ms + "ms").padStart(7), "base", w(r.base).padEnd(4), "remodel", w(r.remodel)); return r; });
const file = exportResults(res);
writeFileSync("/tmp/metrazh-stress-batch.json", JSON.stringify(batch));
const rep = verifyResults(batch, JSON.parse(JSON.stringify(file)));
let bad = rep.fileErrors.length;
for (const e of rep.entries) for (const k of ["base", "remodel"] as const) { const r = e[k]; if (r.failure === undefined && !r.ok) { bad++; console.log("НАРУШЕНИЕ", e.id, k, r.errors.join(" | ")); } }
console.log(bad ? "ОШИБОК: " + bad : "Все варианты прошли независимую проверку");
