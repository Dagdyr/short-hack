import type { Furniture } from "@metrazh/core";

export function CustomFurniture({ full, add }: {
  full: boolean; add: (item: Omit<Furniture, "id">) => boolean;
}) {
  return <form className="custom-furniture" onSubmit={e => {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get("name")).trim();
    if (!name || full) return;
    if (add({ name, size: [Number(fields.get("width")), Number(fields.get("depth"))], required: fields.has("required") })) {
      form.reset();
    }
  }}>
    <h4>Свой предмет</h4>
    <div className="row small">
      <label>Название<input name="name" required pattern=".*\S.*" placeholder="Например, мольберт" /></label>
      <label>Ширина, см<input name="width" type="number" required min={10} max={1000} step={10} defaultValue={80} /></label>
      <label>Глубина, см<input name="depth" type="number" required min={10} max={1000} step={10} defaultValue={60} /></label>
      <label><input name="required" type="checkbox" /> Обязательный</label>
      <button className="btn primary" disabled={full}>Добавить предмет</button>
    </div>
    <div className="small">{full ? "Достигнут лимит в 14 предметов." : "Размеры от 10 до 1000 см с шагом 10 см. После добавления пересчитайте квартиру или расставьте мебель под свои стены."}</div>
  </form>;
}
