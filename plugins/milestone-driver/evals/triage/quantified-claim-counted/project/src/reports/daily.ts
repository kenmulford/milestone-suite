import { formatDate } from "../lib/date";

export function dailyTitle(from: Date, to: Date): string {
  return `Daily ${formatDate(from)} to ${formatDate(to)}`;
}
