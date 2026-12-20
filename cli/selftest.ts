import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { assignRooms, checkPlanAnswer, chairAdditions, compatible, describeRooms, localPlanner } from "../src/core/planner";
import { verifyVariant } from "../src/core/verify";
import type { Apartment, Batch, Placement, PlanCheck } from "../src/core/types";
import type { WallChange } from "../src/core/api";
import { gap, type CR } from "../src/core/rules";
import { checkPlan, computeAccess, itemAccessible, itemRects, rectStatic, wallsOf } from "../src/core/validate";
import { buildModel, rectOf, solveBase, solveRemodel, suggestDecor } from "../src/core/index";
import { exportResults } from "../src/core/export";

const batch: Batch = JSON.parse(readFileSync(new URL("../../Metrazh_Start_Data/batch.json", import.meta.url), "utf8"));
const A = (id: string) => batch.apartments.find((a) => a.id === id)!;
const base01 = [{ id: "B", x: 0, y: 0, angle: 0 }, { id: "D", x: 410, y: 390, angle: 0 }, { id: "W", x: 540, y: 20, angle: 90 }, { id: "A", x: 20, y: 330, angle: 0 }];
const mod = (id: string, patch: object) => base01.map((p) => (p.id === id ? { ...p, ...patch } : p));
let fails = 0;
function expect(name: string, aptId: string, v: unknown, kind: "base" | "remodel", ok: boolean, wishes?: string) {
  const r = verifyVariant(A(aptId), v, kind);
  const pass = r.ok === ok && (wishes === undefined || r.wishes === wishes);
  if (!pass) fails++;
  console.log(pass ? "PASS" : "FAIL", name, "→", r.ok ? "ok " + r.wishes : r.errors.slice(0, 2).join(" | "));
}
expect("эталон A01 base", "A01", { items: base01 }, "base", true, "1/2");
expect("шкаф на входе", "A01", { items: mod("W", { x: 250, y: 0, angle: 0 }) }, "base", false);
expect("клетка вдоль входа", "A01", { items: mod("W", { x: 340, y: 0, angle: 0 }) }, "base", true);
expect("клетка вдоль входа (на 10 см внутрь)", "A01", { items: mod("W", { x: 330, y: 0, angle: 0 }) }, "base", false);
expect("пересечение предметов", "A01", { items: mod("A", { x: 100, y: 150 }) }, "base", false);
expect("вне квартиры", "A01", { items: mod("A", { x: 550, y: 300 }) }, "base", false);
expect("не кратно 10", "A01", { items: mod("A", { x: 25 }) }, "base", false);
expect("угол 45", "A01", { items: mod("A", { angle: 45 }) }, "base", false);
expect("нет обязательного", "A01", { items: base01.filter((p) => p.id !== "W") }, "base", false);
expect("стол дальше 50 см от окна", "A01", { items: mod("D", { y: 330 }) }, "base", true, "0/2");
expect("стол ровно 50 см от окна", "A01", { items: mod("D", { y: 340 }) }, "base", true, "1/2");
expect("лишнее поле", "A01", { items: base01, extra: 1 }, "base", false);
expect("лишнее поле в предмете", "A01", { items: [{ ...base01[0], name: "x" }, ...base01.slice(1)] }, "base", false);
expect("reason пустой", "A01", { reason: "" }, "base", false);
expect("reason ок", "A01", { reason: "нет" }, "base", false);
// узкий проход: кровать и шкаф оставляют 50 см
expect("к шкафу не подойти (зазор 10 см и кресло)", "A01", { items: [{ id: "B", x: 0, y: 180, angle: 0 }, { id: "W", x: 0, y: 390, angle: 0 }, { id: "A", x: 150, y: 370, angle: 0 }, { id: "D", x: 410, y: 390, angle: 0 }] }, "base", false);const rem = (add: any[], remove: string[] = [], items = base01) => ({ items, remove, add });
expect("эталон A01 remodel", "A01", rem([{ line: [240, 0, 240, 450], door: [240, 110, 240, 200] }], [], [{ id: "B", x: 0, y: 250, angle: 0 }, { id: "D", x: 410, y: 390, angle: 0 }, { id: "W", x: 540, y: 20, angle: 90 }, { id: "A", x: 300, y: 300, angle: 0 }]), "remodel", true, "2/2");
expect("без изменений", "A01", rem([]), "remodel", false);
expect("стена касается окна", "A01", rem([{ line: [190, 0, 190, 450], door: [190, 110, 190, 200] }]), "remodel", false);
expect("стена касается входа", "A01", rem([{ line: [250, 0, 250, 450], door: [250, 110, 250, 200] }]), "remodel", false);
expect("свободный конец", "A01", rem([{ line: [240, 0, 240, 300], door: [240, 110, 240, 200] }]), "remodel", false);
expect("проём 70 см", "A01", rem([{ line: [240, 0, 240, 450], door: [240, 110, 240, 180] }]), "remodel", false);
expect("проём у края", "A01", rem([{ line: [240, 0, 240, 450], door: [240, 0, 240, 90] }]), "remodel", false);
expect("крест", "A01", rem([{ line: [240, 0, 240, 450], door: [240, 300, 240, 390] }, { line: [0, 200, 600, 200], door: [400, 200, 490, 200] }]), "remodel", false);
expect("линия влево", "A01", rem([{ line: [240, 450, 240, 0], door: [240, 110, 240, 200] }]), "remodel", false);
expect("4 перегородки", "A01", rem([1, 2, 3, 4].map((i) => ({ line: [100 * i, 0, 100 * i, 450], door: [100 * i, 200, 100 * i, 290] }))), "remodel", false);
expect("снос несущей A03", "A03", { items: [], remove: ["w1"], add: [] }, "remodel", false);
expect("неизвестная стена", "A04", { items: [], remove: ["w9"], add: [] }, "remodel", false);
expect("перенос двери w1 A04 без мебели", "A04", { items: [], remove: ["w1"], add: [{ line: [280, 0, 280, 300], door: [280, 120, 280, 210] }] }, "remodel", false);
// ручные решения ИИ для A02 и A06 (должны быть корректны)
expect("ИИ A02 base", "A02", { items: [{ id: "B", x: 0, y: 340, angle: 90 }, { id: "W", x: 0, y: 0, angle: 90 }, { id: "R", x: 250, y: 500, angle: 0 }, { id: "C", x: 560, y: 0, angle: 0 }, { id: "D1", x: 450, y: 480, angle: 0 }, { id: "D2", x: 570, y: 480, angle: 0 }] }, "base", true, "4/4");
expect("ИИ A06 base", "A06", { items: [{ id: "B", x: 490, y: 0, angle: 0 }, { id: "W", x: 500, y: 380, angle: 0 }, { id: "D", x: 590, y: 240, angle: 90 }, { id: "T", x: 0, y: 0, angle: 0 }, { id: "C", x: 0, y: 350, angle: 0 }, { id: "A", x: 200, y: 360, angle: 0 }] }, "base", true, "2/2");
// Базовые номера комнат и связи через горизонтальные и вертикальные проёмы.
assert.deepEqual(describeRooms(A("A05")).map(r => r.neighbors), [[1], [0, 3], [3], [1, 2]]);
assert.deepEqual(describeRooms(A("A02"))[1], {
  room: 1, widthCm: 420, heightCm: 540, areaM2: 22.68, windows: 1, hasEntry: false, neighbors: [0],
});
const plan = localPlanner(A("A02"));
const assignments = plan.hints.roomOfItem!;
assert.equal(plan.roles[1].role, "спальня");
assert.equal(assignments.B, 1);
assert.equal(assignments.D1, assignments.D2);
assert.notEqual(assignments.B, assignments.D1);
assert.deepEqual(Object.keys(assignments).sort(), A("A02").furniture.map(f => f.id).sort());
assert.match(localPlanner(A("A01")).summary, /не удалось/i);
const checked = checkPlanAnswer(A("A02"), {
  rooms: [{ room: 1, role: "спальня", why: "Тихо" }, { room: 0, role: "балкон" }, { room: 2, role: "кабинет" }],
  items: [{ id: "B", room: 1 }, { id: "D1", room: -1 }, { id: "D2", room: 0.5 }, { id: "?", room: 0 }, null],
  summary_ru: "План",
});
// недопустимые назначения ИИ заменяются локальным планировщиком; роли совпадают с ядром
assert.equal(checked.hints.roomOfItem!.B, 1);
assert.deepEqual(checked.roles.map(r => r.role), plan.roles.map(r => r.role));
assert.equal(checked.roles[1].why, "Тихо");
assert.equal(checked.summary, "План");
assert.deepEqual(Object.keys(checked.hints.roomOfItem!).sort(), Object.keys(assignments).sort());
const addApt = A("A02");
const addRoom = plan.hints.roomOfItem!.D1;
const withAdd = checkPlanAnswer(addApt, { add: [
  { name: "Стул", size: [40, 40], room: addRoom, reason: "ok" },
  { name: "Х".repeat(41), size: [40, 40], room: addRoom, reason: "длинное имя" },
  { name: "Комод", size: [45, 40], room: addRoom, reason: "не кратно 10" },
  { name: "Комод", size: [400, 40], room: addRoom, reason: "велик" },
  { name: "Комод", size: [40, 40], room: 99, reason: "нет комнаты" },
  { name: "Кровать", size: [90, 200], room: -1, reason: "?" }, null, 5,
] });
assert(!withAdd.additions!.some(ad => ad.reason === "ok"), "стул от ИИ должен быть заменён расчётом сервиса");
for (const ad of withAdd.additions!) assert(ad.size[0] % 10 === 0);
const many = checkPlanAnswer(addApt, { add: Array.from({ length: 20 }, () => ({ name: "Тумбочка", size: [40, 40], room: addRoom, reason: "x" })) });
assert(many.additions!.length <= 10 && addApt.furniture.length + many.additions!.length <= 14);
console.log("PASS комнаты, локальный план и проверка ответа ИИ");
// Стулья считает сервис: 2 + 1 + 1 спальных места (двуспальная считается за 2) и стол 140 см → 4 обеденных
// стула; письменный стол → 1 рабочий стул в его комнате. Стулья от ИИ не учитываются.
const chairApt: Apartment = {
  id: "chairs", name: "Стулья", outline: [[0, 0], [660, 0], [660, 450], [0, 450]],
  entry: [20, 0, 110, 0], windows: [[400, 450, 550, 450]], walls: [], wishes: [],
  furniture: [
    { id: "B", name: "Двуспальная кровать", size: [160, 200], required: true },
    { id: "S1", name: "Односпальная кровать", size: [90, 200], required: true },
    { id: "S2", name: "Односпальная кровать", size: [90, 200], required: true },
    { id: "T", name: "Обеденный стол", size: [140, 80], required: true },
    { id: "D", name: "Письменный стол", size: [120, 60], required: true },
  ],
};
for (const plan of [localPlanner(chairApt), checkPlanAnswer(chairApt, { add: [{ name: "Стул", size: [40, 40], room: 0, reason: "ИИ" }] })]) {
  const dining = plan.additions!.filter(a => a.name === "Стул"), work = plan.additions!.filter(a => a.name === "Рабочий стул");
  assert.equal(dining.length, 4, "обеденных стульев должно быть 4");
  assert.equal(work.length, 1, "рабочий стул один");
  assert.equal(dining[0].room, plan.hints.roomOfItem!.T);
  assert.equal(work[0].room, plan.hints.roomOfItem!.D);
  assert(!plan.additions!.some(a => a.reason === "ИИ"));
}
// Стол до 120 см даёт не больше 2 стульев; при нехватке места рабочие стулья режутся первыми.
const shortTable = { ...chairApt, furniture: chairApt.furniture.map(f => f.id === "T" ? { ...f, size: [100, 60] as [number, number] } : f) };
assert.equal(localPlanner(shortTable).additions!.filter(a => a.name === "Стул").length, 2);
const model = buildModel(chairApt, chairApt.walls), tableRoom = localPlanner(chairApt).hints.roomOfItem!;
const assigned = new Map(Object.entries(tableRoom));
assert.equal(chairAdditions(model, assigned, 3).filter(a => a.name === "Рабочий стул").length, 0);
assert.equal(chairAdditions(model, assigned, 3).filter(a => a.name === "Стул").length, 3);
assert.equal(chairAdditions(model, assigned, 0).length, 0);
// Без обеденного стола обеденных стульев нет.
const noTable = { ...chairApt, furniture: chairApt.furniture.filter(f => f.id !== "T") };
assert(!localPlanner(noTable).additions!.some(a => a.name === "Стул"));
console.log("PASS стулья: обеденные по спальным местам и столу, рабочие у письменного стола");
const studio: Apartment = {
  id: "bed-test", name: "Вход у левого края", outline: [[0, 0], [660, 0], [660, 450], [0, 450]],
  entry: [20, 0, 110, 0], windows: [[400, 450, 550, 450]], walls: [], wishes: [],
  furniture: [{ id: "B", name: "Двуспальная кровать", size: [160, 200], required: true }],
};
const base = solveBase(studio);
assert(base.ok);
const [x0, , x1] = rectOf(studio.furniture[0], base.items[0]);
assert((x0 + x1) / 2 > 330, "Кровать должна быть в дальней половине комнаты");
for (const code of ["bed_distance", "bed_wall", "head_window", "main_path", "bedroom_light"])
  assert(base.check.rules.results.some(r => r.code === code && r.ok), code);
const tooClose = checkPlan(studio, [], [{ id: "B", x: 120, y: 0, angle: 180 }]);
assert(tooClose.ok && tooClose.rules.results.some(r => r.code === "bed_distance" && !r.ok));
assert(tooClose.rules.results.some(r => r.code === "entry_zone" && !r.ok));
assert.equal(assignRooms(A("A05"))[3].role, "кабинет");
const piano: Apartment = { ...studio, furniture: [{ id: "P", name: "Пианино", size: [150, 70], required: true }] };
const byEntry = checkPlan(piano, [], [{ id: "P", x: 120, y: 0, angle: 180 }]);
assert(byEntry.ok && byEntry.rules.results.some(r => !r.ok && r.text === "Пианино стоит у входной двери — так не делают"));
const movedPiano = solveBase(piano);
assert(movedPiano.ok && movedPiano.check.rules.results.some(r => r.code === "entry_zone" && r.ok));
const wardrobe = solveBase({ ...studio, furniture: [{ id: "W", name: "Шкаф", size: [150, 60], required: true }] });
assert(wardrobe.ok && wardrobe.check.rules.results.some(r => r.code === "entry_storage" && r.ok));
console.log("PASS кровать далеко от входа, у глухой стены, вне прохода к окну");

// Без пожелания separate: зонирование должно само разнести сон и обед.
const diningStudio: Apartment = {
  ...studio, id: "dining-studio",
  furniture: [...studio.furniture, { id: "T", name: "Обеденный стол", size: [140, 80], required: true }],
};
const twoRooms: Apartment = {
  ...diningStudio, id: "two-rooms", entry: [550, 0, 640, 0], windows: [[110, 450, 250, 450]],
  walls: [{ id: "w", line: [360, 0, 360, 450], door: [360, 10, 360, 100], load_bearing: true }],
};
const byDoor = checkPlan({ ...piano, walls: twoRooms.walls, windows: twoRooms.windows }, twoRooms.walls,
  [{ id: "P", x: 430, y: 0, angle: 180 }]);
assert(byDoor.ok && byDoor.rules.results.some(r => r.code === "door_zone" && !r.ok));
assert(!byDoor.rules.results.some(r => r.code === "entry_zone"));
function checkDiningAndSleep(c: PlanCheck) {
  const { B, T } = c.itemRoom;
  assert.notEqual(B, T);
  assert.equal(c.rules.rooms?.[B].role, "спальня");
  assert.equal(c.rules.rooms?.[T].role, "кухня-столовая");
  assert(c.rooms[B].windows && !c.rooms[B].hasEntry && c.rooms[T].hasEntry);
  assert(c.rules.results.some(r => r.item === "B" && r.code === "bedroom_private" && r.ok));
  assert.equal(c.rules.results.filter(r => r.code === "room_role" && r.ok).length, 2);
}
const zoned = solveBase(twoRooms);
assert(zoned.ok);
checkDiningAndSleep(zoned.check);
assert.deepEqual(zoned.check.rules.rooms, assignRooms(twoRooms, wallsOf(twoRooms)));
const swapped = checkPlan(twoRooms, wallsOf(twoRooms), [
  { id: "B", x: 460, y: 240, angle: 0 }, { id: "T", x: 90, y: 200, angle: 0 },
]);
assert(swapped.ok);
assert.deepEqual(swapped.rules.rooms, zoned.check.rules.rooms);
assert.equal(swapped.rules.results.filter(r => r.code === "room_role" && !r.ok).length, 2);
const hinted = solveBase(twoRooms, { hints: { roomOfItem: { T: 0 } } });
// подсказка ИИ «стол в спальню» нарушает правила — солвер её игнорирует
assert(hinted.ok);
checkDiningAndSleep(hinted.check);
const open = solveBase(diningStudio);
assert(open.ok && open.check.rules.results.some(r => r.item === "B" && r.code === "room_role" && r.ok));
const divided = solveRemodel(diningStudio, open);
assert(divided.ok && divided.kind === "remodel" && divided.add.length >= 1 && divided.add.length <= 3);
checkDiningAndSleep(divided.check);
assert.deepEqual(divided.check.rules.rooms, assignRooms(diningStudio, wallsOf(diningStudio, divided.remove, divided.add)));
assert(verifyVariant(diningStudio, { remove: divided.remove, add: divided.add, items: divided.items }, "remodel").ok);
const publicRooms = [{ room: 0, role: "гостиная" as const }, { room: 1, role: "кухня-столовая" as const }];
assert(!compatible("chair", "гостиная", publicRooms) && compatible("chair", "гостиная", publicRooms.slice(0, 1)));
assert(!compatible("sofa", "кухня-столовая", publicRooms) && compatible("sofa", "кухня-столовая", publicRooms.slice(1)));
assert(!compatible("desk", "кухня-столовая", publicRooms) && !compatible("piano", "спальня", zoned.check.rules.rooms!));
assert.equal(localPlanner(A("A04")).hints.roomOfItem?.L, undefined);
console.log("PASS кухня у входа, непроходная спальня, выделение спальни в студии и подсказки ИИ");

const fixedChange: WallChange = { remove: [], add: [{ line: [260, 0, 260, 450], door: [260, 10, 260, 100] }] };
const fixed = solveRemodel(studio, base, { fixedChange });
assert(fixed.ok && fixed.kind === "remodel");
assert.deepEqual({ add: fixed.add, remove: fixed.remove }, fixedChange);
assert(verifyVariant(studio, { ...fixedChange, items: fixed.items }, "remodel").ok);
assert(fixed.items[0].x >= 260);
for (const [apt, change, reason] of [
  [studio, { remove: [], add: [] }, /не изменена/],
  [studio, { remove: [], add: [{ line: [260, 0, 260, 450], door: [260, 10, 260, 80] }] }, /80–120/],
  [A("A03"), { remove: ["w1"], add: [] }, /несущая/],
  [A("A04"), { remove: ["w1"], add: [{ line: A("A04").walls[0].line, door: A("A04").walls[0].door! }] }, /не изменена/],
] as [Apartment, WallChange, RegExp][]) {
  const result = solveRemodel(apt, base, { fixedChange: change });
  assert(!result.ok && reason.test(result.reason));
}
console.log("PASS fixedChange сохраняет заданную геометрию и объясняет ошибки");

function checkDecor(apt: Apartment, change: WallChange | null, items: Placement[]) {
  const before = JSON.stringify({ apt, change, items });
  const decor = suggestDecor(apt, change, items);
  assert.equal(JSON.stringify({ apt, change, items }), before);
  const m = buildModel(apt, wallsOf(apt, change?.remove, change?.add));
  const rects = itemRects(m, apt, items, []), occ = new Uint8Array(m.W * m.H);
  const occupied = new Set<number>();
  const byRoom = m.roomCells.map(() => [] as typeof decor);
  const solids: CR[] = [...rects], rugs: CR[] = [];
  const roomOf = (r: CR) => m.roomId[r.x0 * m.H + r.y0];
  const furn = new Set<number>();
  let isDecor = false;
  function mark(r: CR, solid: boolean) {
    assert.equal(rectStatic(m, r), null);
    for (let x = r.x0; x < r.x1; x++) for (let y = r.y0; y < r.y1; y++) {
      const k = x * m.H + y;
      assert(!(solid ? occupied : furn).has(k), "Наложение декора");
      if (solid) { occupied.add(k); if (!isDecor) furn.add(k); } // ковёр лежит под столиком
      if (solid) occ[k] = 1;
    }
  }
  for (const r of rects) mark(r, true);
  isDecor = true;
  for (const d of decor) {
    assert.equal(d.walkable, d.kind === "rug");
    const x0 = (d.x - m.minX) / 10, y0 = (d.y - m.minY) / 10;
    const r = { x0, y0, x1: x0 + d.w / 10, y1: y0 + d.h / 10 };
    mark(r, !d.walkable);
    byRoom[roomOf(r)].push(d);
    (d.walkable ? rugs : solids).push(r);
  }
  byRoom.forEach((ds, room) => {
    const area = m.roomCells[room] / 100;
    assert(ds.filter(d => d.kind === "plant").length <= 1);
    assert(ds.filter(d => d.kind === "rug").length <= 1, "Не больше одного ковра на комнату");
    assert(ds.length <= (area < 8 ? 2 : 5));
  });
  assert(decor.filter(d => d.kind === "plant").length <= 2, "Не больше 2 растений на квартиру");
  const access = computeAccess(m, occ, rects);
  assert(access.roomOk.every(Boolean) && access.doorOk.every(Boolean) && rects.every(r => access.itemOk.get(r.id)));
  assert(solids.every(r => itemAccessible(m, access.reachable, r)), "Нет подхода полной стороной 60 см");
  return decor;
}
for (const decor of [checkDecor(studio, null, base.items), checkDecor(studio, fixedChange, fixed.items)]) {
  assert.equal(decor.filter(d => d.kind === "nightstand").length, 2);
  assert(!decor.some(d => d.kind === "rug"), "В спальне ковёр не нужен");
  assert(decor.filter(d => d.kind === "plant").length <= 1);
}
const lounge: Apartment = { ...studio, windows: [[0, 300, 0, 440]],
  furniture: [{ id: "C", name: "Диван", size: [200, 90], required: true }] };
const extras = checkDecor(lounge, null, [{ id: "C", x: 240, y: 360, angle: 0 }]);
for (const kind of ["coffee_table", "floor_lamp", "plant", "tv_stand"]) assert(extras.some(d => d.kind === kind), kind);
const coffee = extras.find(d => d.kind === "coffee_table")!;
assert(coffee.y + coffee.h <= 320);
const seats: Apartment = { ...studio, furniture: ["A", "B"].map(id => ({ id, name: "Кресло", size: [80, 80], required: true })) };
const lamps = checkDecor(seats, null, [{ id: "A", x: 160, y: 370, angle: 0 }, { id: "B", x: 340, y: 370, angle: 0 }]);
assert.equal(lamps.filter(d => d.kind === "floor_lamp").length, 1);
for (const [w, h] of [[250, 300], [320, 250], [400, 300], [400, 350], [400, 360]]) {
  const bedroom: Apartment = { ...studio, outline: [[0, 0], [w, 0], [w, h], [0, h]], windows: [[0, h - 120, 0, h - 10]],
    furniture: [{ id: "B", name: "Кровать", size: [100, 200], required: true }] };
  const ds = checkDecor(bedroom, null, [{ id: "B", x: w - 100, y: h - 200, angle: 0 }]);
  assert(ds.filter(d => d.kind === "nightstand").length >= 1 && ds.filter(d => d.kind === "plant").length <= 1 && ds.length <= 3);
}
const nook: Apartment = { ...lounge, furniture: [{ id: "W", name: "Шкаф", size: [150, 60], required: true }] };
const greenery = checkDecor(nook, null, [{ id: "W", x: 60, y: 300, angle: 90 }]).find(d => d.kind === "plant");
assert(greenery && !(greenery.x === 0 && greenery.y >= 300), "Растение за шкафом");
// Столик геометрически помещается перед диваном, но перекрыл бы единственный путь во вторую комнату.
const narrow: Apartment = { ...lounge, outline: [[0, 0], [600, 0], [600, 190], [0, 190]],
  entry: [0, 10, 0, 100], windows: [], walls: [{ id: "wall", line: [460, 0, 460, 190],
    door: [460, 10, 460, 100], load_bearing: true }] };
assert.equal(assignRooms(narrow)[1].role, "гардеробная");
const sofa: Placement[] = [{ id: "C", x: 130, y: 100, angle: 0 }];
assert(checkPlan(narrow, wallsOf(narrow), sofa).ok);
assert(!checkDecor(narrow, null, sofa).some(d => d.kind === "coffee_table"));
const file = exportResults([{ id: studio.id, base, remodel: fixed, ms: 0 }]);
assert(!JSON.stringify(file).includes("decor-"));
console.log("PASS декор сохраняет проходы и отделён от экспорта");
console.log(fails ? fails + " FAIL" : "ВСЕ ТЕСТЫ ПРОЙДЕНЫ");
process.exit(fails ? 1 : 0);
