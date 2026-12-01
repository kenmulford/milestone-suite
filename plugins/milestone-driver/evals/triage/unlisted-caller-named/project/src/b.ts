import { loadUser } from "./user";

export function owner(id: string): string {
  return loadUser(id).name;
}
