import { cmpStr, GRID, type Kitchen, type MenuItem, type StepSpec } from './types.js';

/** Parallel capacity of each station in the default kitchen. */
export const STATIONS = { grill: 6, fryer: 4, saute: 4, cold: 2, pastry: 1, pass: 2 } as const;

const step = (station: string | null, duration: number, label: string): StepSpec => ({
  station,
  duration,
  label,
});

const ITEMS: MenuItem[] = [
  // Starters
  { id: 'caesar', name: 'Caesar salad', course: 1, steps: [step('cold', 180, 'assemble')] },
  { id: 'burrata', name: 'Burrata and tomato', course: 1, steps: [step('cold', 150, 'assemble')] },
  { id: 'tartare', name: 'Beef tartare', course: 1, steps: [step('cold', 300, 'dress')] },
  { id: 'soup', name: 'Tomato soup', course: 1, steps: [step('saute', 240, 'heat and finish')] },
  { id: 'wings', name: 'Buffalo wings', course: 1, steps: [step('fryer', 480, 'fry')] },
  {
    id: 'calamari',
    name: 'Fried calamari',
    course: 1,
    steps: [step('fryer', 210, 'fry'), step('cold', 45, 'garnish')],
  },
  { id: 'arancini', name: 'Arancini', course: 1, steps: [step('fryer', 360, 'fry')] },
  { id: 'mushrooms', name: 'Garlic mushrooms', course: 1, steps: [step('saute', 300, 'saute')] },
  // Mains
  { id: 'sirloin', name: 'Sirloin steak', course: 2, steps: [step('grill', 600, 'grill')] },
  {
    id: 'ribeye',
    name: 'Ribeye',
    course: 2,
    steps: [step('grill', 720, 'grill'), step(null, 300, 'rest'), step('pass', 60, 'plate')],
  },
  { id: 'burger', name: 'House burger', course: 2, steps: [step('grill', 420, 'grill')] },
  { id: 'salmon', name: 'Seared salmon', course: 2, steps: [step('saute', 420, 'sear')] },
  { id: 'seabass', name: 'Sea bass', course: 2, steps: [step('saute', 480, 'pan roast')] },
  {
    id: 'chicken',
    name: 'Roast chicken',
    course: 2,
    steps: [step('grill', 720, 'roast'), step(null, 240, 'rest')],
  },
  {
    id: 'lamb',
    name: 'Lamb rack',
    course: 2,
    steps: [step('grill', 540, 'grill'), step(null, 240, 'rest')],
  },
  { id: 'fishchips', name: 'Fish and chips', course: 2, steps: [step('fryer', 480, 'fry')] },
  { id: 'linguine', name: 'Linguine vongole', course: 2, steps: [step('saute', 360, 'toss')] },
  { id: 'risotto', name: 'Mushroom risotto', course: 2, steps: [step('saute', 900, 'stir')] },
  {
    id: 'porkchop',
    name: 'Pork chop',
    course: 2,
    steps: [step('grill', 720, 'grill'), step('saute', 180, 'glaze')],
  },
  // Desserts
  { id: 'brulee', name: 'Creme brulee', course: 3, steps: [step('pastry', 240, 'torch')] },
  { id: 'tatin', name: 'Tarte tatin', course: 3, steps: [step('pastry', 480, 'warm')] },
  { id: 'fondant', name: 'Chocolate fondant', course: 3, steps: [step('pastry', 420, 'bake')] },
  { id: 'cheesecake', name: 'Cheesecake', course: 3, steps: [step('cold', 90, 'plate')] },
  { id: 'sundae', name: 'Sundae', course: 3, steps: [step('cold', 120, 'build')] },
];

export function makeKitchen(stations: Record<string, number>, items: MenuItem[]): Kitchen {
  const menu: Record<string, MenuItem> = {};
  for (const item of items) {
    if (menu[item.id]) throw new Error(`duplicate menu item ${item.id}`);
    if (item.steps.length === 0) throw new Error(`${item.id} has no steps`);
    for (const s of item.steps) {
      if (s.duration <= 0 || s.duration % GRID !== 0) {
        throw new Error(`${item.id}: duration ${s.duration} is not a multiple of ${GRID}`);
      }
      if (s.station !== null && !(s.station in stations)) {
        throw new Error(`${item.id}: unknown station ${s.station}`);
      }
    }
    menu[item.id] = item;
  }
  return { stations: { ...stations }, menu };
}

export const DEFAULT_KITCHEN: Kitchen = makeKitchen(STATIONS, ITEMS);

export const menuItems = (kitchen: Kitchen): MenuItem[] =>
  Object.values(kitchen.menu).sort((a, b) => cmpStr(a.id, b.id));

/** Total time of the longest chain of steps, passive steps included. */
export const chainDuration = (item: MenuItem): number =>
  item.steps.reduce((sum, s) => sum + s.duration, 0);
