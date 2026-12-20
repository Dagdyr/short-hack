import type { Apartment, Result, Placement } from './model'
export const studio: Apartment = {
  id: 'S47',
  name: 'Квартира 47 м²',
  studio: true,
  outline: [
    [0, 0],
    [854, 0],
    [854, 550],
    [0, 550],
  ],
  entry: [530, 0, 625, 0],
  windows: [
    [96, 550, 313, 550],
    [561, 550, 778, 550],
  ],
  walls: [
    { id: 'kitchen', line: [0, 160, 355, 160], load_bearing: false },
    { id: 'bedroom', line: [482, 195, 482, 550], load_bearing: true },
    { id: 'hall', line: [482, 195, 854, 195], door: [513, 195, 603, 195], load_bearing: true },
    { id: 'bath', line: [648, 0, 648, 195], door: [648, 37, 648, 122], load_bearing: true },
  ],
  furniture: [
    { id: 'sofa', name: 'Диван', size: [220, 90], height: 84, required: true },
    { id: 'closet', name: 'Шкаф', size: [210, 60], height: 200, required: true },
    { id: 'table', name: 'Стол', size: [110, 110], height: 75, required: true },
    { id: 'bed', name: 'Кровать', size: [180, 220], height: 95, required: true },
    { id: 'coffee', name: 'Столик', size: [130, 65], height: 43, required: false },
    { id: 'tv', name: 'ТВ-тумба', size: [245, 35], height: 55, required: false },
  ],
  wishes: [],
}
const items: Placement[] = studio.furniture.map(({ id }, i) => ({
  id,
  x: [125, 607, 378, 575, 172, 108][i],
  y: [390, 202, 23, 315, 268, 173][i],
  angle: 0,
}))
export const studioResult: Result = {
  id: studio.id,
  base: { items },
  remodel: { remove: ['kitchen'], add: [{ line: [0, 130, 355, 130] }], items },
}
