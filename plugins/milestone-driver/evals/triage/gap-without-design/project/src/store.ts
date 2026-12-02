export interface Item {
  name: string;
  sku: string;
  quantity: number;
}
const items: Item[] = [];
export function addItem(item: Item): void {
  items.push(item);
}
