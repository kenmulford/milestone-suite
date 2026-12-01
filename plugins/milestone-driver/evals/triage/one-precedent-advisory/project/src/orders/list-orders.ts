import { allOrders, Order } from "../store";

export const PAGE_SIZE = 25;

export function listOrders(page: number): Order[] {
  const start = (page - 1) * PAGE_SIZE;
  return allOrders().slice(start, start + PAGE_SIZE);
}
