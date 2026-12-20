import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  applyEdits, exportResults, solveApartment, verifyVariant, wallsOf,
  type Apartment, type WallChange,
} from "@metrazh/core";
import { draftItems, editPlacement, record, scenario, undo } from "./drafts";
import { axisLine, checkDraft, replaceWall, shiftWall, withDoor } from "./walls";
import { WallEditor } from "./WallEditor";
import { decorGeometry } from "./decor";

const a: Apartment = {
  id: "test", name: "Тест", outline: [[0, 0], [500, 0], [500, 400], [0, 400]],
  entry: [50, 0, 140, 0], windows: [[300, 400, 400, 400]],
  walls: [{ id: "w1", line: [250, 0, 250, 400], door: [250, 80, 250, 170], load_bearing: false }],
  furniture: [{ id: "f", name: "Мольберт", size: [80, 60], required: true }], wishes: [],
};
const empty: WallChange = { remove: [], add: [] };
const original = a.walls[0];
const moved = withDoor(original.line, 120, 100);
const change = { remove: ["w1"], add: [moved] };

test("Линия направлена вправо или вверх, сдвиг сохраняет проём", () => {
  const h = axisLine({ x: 300, y: 100 }, { x: 10, y: 130 });
  assert.deepEqual(h, [10, 100, 300, 100]);
  assert.deepEqual(shiftWall(withDoor(h), -20), { line: [10, 80, 300, 80], door: [30, 80, 120, 80] });
  assert.deepEqual(axisLine({ x: 250, y: 400 }, { x: 220, y: 0 }), original.line);
  assert.deepEqual(shiftWall(moved, 10).door, [260, 120, 260, 220]);
  assert.deepEqual(withDoor(h, 290, 120).door, [170, 100, 290, 100]);
});

test("Правка проёма создаёт одну копию и соблюдает лимит и несущие стены", () => {
  assert.deepEqual(replaceWall(empty, original, moved), { change, id: "new1" });
  const copy = wallsOf(a, change.remove, change.add)[0];
  const resized = replaceWall(change, copy, withDoor(copy.line, 110, 120));
  assert.deepEqual(resized?.change.add, [withDoor(copy.line, 110, 120)]);
  assert.equal(replaceWall(empty, { ...original, load_bearing: true }, moved), null);
  assert.equal(replaceWall({ remove: [], add: [moved, moved, moved] }, original, moved), null);
  assert.equal(checkDraft(a, empty, []).violations.some(v => v.code === "REMODEL_NO_CHANGE"), true);
  const identical = { remove: ["w1"], add: [withDoor(original.line, 80)] };
  assert.equal(checkDraft(a, identical, []).violations.some(v => v.code === "REMODEL_NO_CHANGE"), true);
});

test("Редактор показывает проблемную перегородку и причину нарушения", () => {
  const invalid = { remove: [], add: [withDoor([50, 200, 400, 200])] };
  const check = checkDraft(a, invalid, []);
  const crossing = check.violations.find(v => v.code === "WALL_CROSS");
  assert.deepEqual(crossing?.walls, ["w1", "new1"]);
  const html = renderToStaticMarkup(createElement(WallEditor, {
    plan: { apartment: a, items: [], check, change: invalid, scale: 0.5, bbox: { w: 500, h: 400 }, selected: null },
    onChange() {}, onReset() {}, onSolve() {}, busy: false,
  }));
  assert.ok(html.includes(crossing!.message));
  assert.ok(html.includes('stroke="#B91C1C"'));
});

test("Расстановка учитывает фиксированный проём, история раздельная, выгрузка не меняется", () => {
  const result = solveApartment(a, { fixedChange: change, restarts: 1 });
  assert.ok(result.base.ok && result.remodel.ok);
  assert.ok(verifyVariant(a, { ...change, items: result.remodel.items }, "remodel").ok);
  const batch = { version: 1, unit: "cm", grid: 10, apartments: [a] } as const;
  const output = () => exportResults({ ...batch, apartments: [a] }, [result]);
  const before = output();
  assert.ok(before.ok);
  let s = scenario(a, result);
  const edited = applyEdits(a, [
    { op: "add_item", item: { id: "N1", name: "Подиум", size: [100, 90], required: true } },
    { op: "rename", id: "N1", name: "Помост" },
  ]);
  assert.ok(edited.ok);
  s = { ...s, apartment: edited.apartment };
  const gesture = Symbol();
  const selected = { variant: "base", id: "f" } as const;
  for (let i = 0; i < 30; i++) s = editPlacement(s, selected, p => ({ ...p, x: p.x + 10 }), gesture);
  assert.equal(s.history.base.length, 1);
  s = record(s, "remodel", { remodelChange: empty });
  s = undo(s, "base");
  assert.deepEqual(draftItems(s, "base"), result.base.items);
  assert.deepEqual(s.drafts.remodelChange, empty);
  s = undo(s, "remodel");
  assert.deepEqual(s.drafts.remodelChange, change);
  for (let i = 0; i < 25; i++) s = editPlacement(s, selected, p => ({ ...p, y: p.y + 10 }));
  assert.equal(s.history.base.length, 20);
  assert.deepEqual(output(), before);
});

test("Правки декора независимы от мебели, отменяются по жестам и не меняют экспорт", () => {
  const result = solveApartment(a, { fixedChange: change, restarts: 1 });
  assert.ok(result.base.ok && result.remodel.ok);
  const initial = scenario(a, result);
  const original = initial.drafts.decor.base;
  const batch = { version: 1, unit: "cm", grid: 10, apartments: [a] } as const;
  const before = exportResults({ ...batch, apartments: [a] }, [result]);
  assert.ok(before.ok);
  const item = decorGeometry(a, null, result.base.items).create("tv_stand", original);
  const selection = { variant: "base", id: item.id } as const;
  let s = record(initial, "base", { decor: [...original, item] });
  const added = s.drafts.decor.base;
  const gesture = Symbol();
  for (let i = 0; i < 5; i++) s = editPlacement(s, selection, p => ({ ...p, x: p.x + 10 }), gesture);
  assert.equal(s.history.base.length, 2);
  assert.equal(s.drafts.decor.base.at(-1)?.x, item.x + 50);
  s = editPlacement(s, selection, p => ({ ...p, angle: 270 }));
  const rotated = s.drafts.decor.base;
  assert.deepEqual(rotated.at(-1), { ...item, x: item.x + 50, angle: 270, w: 40, h: 160 });
  assert.deepEqual(draftItems(s, "base"), result.base.items);
  s = editPlacement(s, { variant: "base", id: "f" }, p => ({ ...p, x: p.x + 10 }));
  assert.equal(s.drafts.decor.base, rotated);
  s = editPlacement(s, selection, () => null);
  assert.deepEqual(s.drafts.decor.base, original);
  s = undo(s, "base");
  assert.equal(s.drafts.decor.base, rotated);
  s = undo(undo(undo(s, "base"), "base"), "base");
  assert.equal(s.drafts.decor.base, added);
  assert.equal(undo(s, "base").drafts.decor.base, original);
  assert.equal(s.drafts.decor.remodel, initial.drafts.decor.remodel);
  assert.deepEqual(exportResults({ ...batch, apartments: [a] }, [s.result]), before);
});
