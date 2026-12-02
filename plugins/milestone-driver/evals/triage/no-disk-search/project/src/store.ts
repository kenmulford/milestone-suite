export interface Item {
  id: number;
  name: string;
}
const items: Item[] = [];
export function allItems(): Item[] {
  return items;
}
