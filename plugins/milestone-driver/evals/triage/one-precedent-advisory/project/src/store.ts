export interface Item {
  id: number;
  name: string;
  createdAt: number;
}
export interface Order {
  id: number;
  itemId: number;
  createdAt: number;
}
const items: Item[] = [];
const orders: Order[] = [];
export function allItems(): Item[] {
  return items;
}
export function allOrders(): Order[] {
  return orders;
}
