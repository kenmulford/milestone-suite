export interface Item {
  id: number;
  name: string;
  collection: string;
}
const items: Item[] = [];
export function allItems(): Item[] {
  return items;
}
