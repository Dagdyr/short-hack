import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { validate, type Apartment, type Placement, type WallChange } from "@metrazh/core";
import { Plan } from "./Plan";

const apartment: Apartment = {
  id: "a", name: "Тест", outline: [[0, 0], [600, 0], [600, 400], [0, 400]],
  walls: [], entry: [50, 0, 140, 0], windows: [[480, 400, 580, 400]],
  furniture: [{ id: "b", name: "Кровать", size: [160, 200], required: true }], wishes: [],
};
const items: Placement[] = [{ id: "b", x: 220, y: 200, angle: 0 }];
const plan = { apartment, items, change: null, check: validate(apartment, null, items),
  scale: 0.6, bbox: { w: 600, h: 400 }, selected: null };

test("Декор под мебелью не перехватывает мышь и скрывается вместе со сводкой", () => {
  const html = renderToStaticMarkup(<Plan {...plan} />);
  assert.match(html, /class="decor-layer" pointer-events="none"/);
  assert.match(html, /<title>Ковёр<\/title>/);
  assert.ok(html.indexOf("decor-layer") < html.indexOf('class="item"'));
  assert.match(html, /Декор: 2 тумбочки, растение, ковёр/);
  assert.doesNotMatch(html, /<text[^>]*>Ковёр/);
  const hidden = renderToStaticMarkup(<Plan {...plan} showDecor={false} />);
  assert.doesNotMatch(hidden, /decor-layer|Декор:|Ковёр/);
  assert.match(hidden, /<title>Кровать 160×200 см \(обязательный\)<\/title>/);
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
