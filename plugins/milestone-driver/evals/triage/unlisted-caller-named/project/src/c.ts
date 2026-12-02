import { loadUser } from "./user";

export function label(id: string): string {
  return loadUser(id).name.toUpperCase();
}
