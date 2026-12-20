import { readFileSync } from "node:fs";
import { loadBatch, localPlanner } from "../src/core";

const path = process.argv[2];
if (!path) { console.error("Использование: npx tsx cli/plan.ts <batch.json>"); process.exit(2); }
const input = loadBatch(readFileSync(path, "utf8"));
if (!input.ok) { console.error(input.errors.map(e => e.message).join("\n")); process.exit(1); }

for (const apt of input.batch.apartments) {
  console.log("\n" + apt.id + " · " + apt.name);
  const invalid = input.invalidApartments.find(a => a.id === apt.id);
  if (invalid) { console.error(invalid.issues.map(i => i.message).join("\n")); process.exitCode = 1; continue; }
  const { hints, roles, summary } = localPlanner(apt);
  for (const { room, role } of roles) {
    const items = apt.furniture.filter(f => hints.roomOfItem?.[f.id] === room);
    console.log(`  ${room} · ${role} — ${items.map(f => f.name + " (" + f.id + ")").join(", ") || "без мебели"}`);
  }
  console.log("  " + summary);
}
