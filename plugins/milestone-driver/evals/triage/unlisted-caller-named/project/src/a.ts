import { loadUser } from "./user";

export function greet(id: string): string {
  return `Hello ${loadUser(id).name}`;
}
