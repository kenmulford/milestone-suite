export interface User {
  id: string;
  name: string;
}
const users = new Map<string, User>();
export function loadUser(id: string): User {
  const user = users.get(id);
  if (!user) throw new Error(`no user ${id}`);
  return user;
}
