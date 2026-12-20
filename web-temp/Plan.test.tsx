import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { suggestDecor, validate, type Apartment, type Placement, type WallChange } from "@metrazh/core";
import { decorGeometry } from "./decor";
import { Plan } from "./Plan";

const apartment: Apartment = {
  id: "a", name: "Тест", outline: [[0, 0], [600, 0], [600, 400], [0, 400]],
  walls: [], entry: [50, 0, 140, 0], windows: [[480, 400, 580, 400]],
  furniture: [{ id: "b", name: "Кровать", size: [160, 200], required: true }], wishes: [],
};
const items: Placement[] = [{ id: "b", x: 220, y: 200, angle: 0 }];
const plan = { apartment, items, change: null, check: validate(apartment, null, items),
  scale: 0.6, bbox: { w: 600, h: 400 }, selected: null };

test("Ковёр под остальным декором, декор под мебелью и скрывается вместе со сводкой", () => {
  const decor = suggestDecor(apartment, null, items);
  const html = renderToStaticMarkup(<Plan {...plan} decor={decor} onMove={() => {}} />);
  assert.match(html, /class="decor-layer"[^>]*><g class="item movable"/);
  assert.ok(html.indexOf("<title>Ковёр") >= 0 && html.indexOf("<title>Ковёр") < html.indexOf("<title>Растение"));
  assert.ok(html.indexOf("<title>Растение") < html.indexOf("<title>Кровать"));
  assert.match(html, /Декор: 2 тумбочки, растение, ковёр/);
  assert.doesNotMatch(html, /<text[^>]*>Ковёр/);
  const hidden = renderToStaticMarkup(<Plan {...plan} decor={decor} showDecor={false} />);
  assert.doesNotMatch(hidden, /decor-layer|Декор:|Ковёр/);
  assert.match(hidden, /<title>Кровать 160×200 см \(обязательный\)<\/title>/);
});

test("Красная обводка и подсказка независимы от выбора и проверки плана", () => {
  const { create, warning } = decorGeometry(apartment, null, items);
  const d = { ...create("plant", []), x: 220, y: 200 };
  const html = renderToStaticMarkup(<Plan {...plan} decor={[d]} selected={d.id} />);
  assert.match(html, /Растение · Пересекается с мебелью/);
  assert.match(html, /stroke="#B91C1C"/);
  assert.match(html, /stroke="#7C3AED"/);
  assert.equal(warning({ ...d, x: 180 }), "");
  assert.equal(warning({ ...d, kind: "rug" }), "");
  assert.equal(warning({ ...d, kind: "picture" }), "");
  assert.deepEqual(plan.check, validate(apartment, null, items));
});

test("Декор пересекает только сплошные участки действующих стен", () => {
  const change: WallChange = { remove: [], add: [{ line: [300, 0, 300, 400], door: [300, 60, 300, 150] }] };
  const { create, warning } = decorGeometry(apartment, change, []);
  const d = { ...create("plant", []), x: 280, y: 60 };
  assert.equal(warning(d), "");
  assert.match(warning({ ...d, y: 50 }), /стену/);
  assert.equal(warning({ ...d, x: 260, y: 50 }), "");
  assert.match(warning({ ...d, x: -10 }), /контур/);
});

test("Роли ИИ имеют приоритет на базовом плане, подпись не перекрывается кроватью", () => {
  const check = validate(apartment, null, items);
  Object.assign(check.rules, { rooms: [{ room: 0, role: "гостиная" }] });
  const html = renderToStaticMarkup(<Plan {...plan} check={check} roomRoles={[{ room: 0, role: "спальня" }]} />);
  assert.doesNotMatch(html, /гостиная/);
  const label = html.match(/<text x="300" y="([\d.]+)"[^>]*>спальня<\/text>/);
  assert.ok(label && Number(label[1]) > 200);
});

test("Новая перегородка делит план на комнаты со своими ролями", () => {
  const change: WallChange = { remove: [], add: [{ line: [300, 0, 300, 400], door: [300, 60, 300, 150] }] };
  const check = validate(apartment, change, []);
  Object.assign(check.rules, { rooms: [{ room: 0, role: "прихожая" }, { room: 1, role: "кабинет" }] });
  const html = renderToStaticMarkup(<Plan {...plan} change={change} items={[]} check={check} showDecor={false} />);
  assert.match(html, /<text x="150" y="200"[^>]*>прихожая<\/text>/);
  assert.match(html, /<text x="450" y="200"[^>]*>кабинет<\/text>/);
});
