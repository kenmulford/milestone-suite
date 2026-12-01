import { formatDate } from "../lib/date";

export function weeklyTitle(start: Date): string {
  return `Week of ${formatDate(start)}`;
}
