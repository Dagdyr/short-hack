import { readFileSync } from "node:fs";
import { loadBatch, validate } from "../src/core/api";
const res = loadBatch(readFileSync(process.argv[2], "utf8"));
if (!res.ok) { console.log("ФАЙЛ:", JSON.stringify(res.errors)); process.exit(1); }
for (const x of res.invalidApartments) console.log("КВАРТИРА", x.id, JSON.stringify(x.issues));
for (const a of res.batch.apartments) { const c = validate(a, null, []); const v = c.violations.filter((x) => !x.code.startsWith("missing") && !/обязательн/i.test(x.message));
  console.log(a.id, "комнат", c.rooms.length, v.length ? "НАРУШЕНИЯ: " + v.map((x) => x.code + " " + x.message).join(" | ") : "геометрия OK"); }
