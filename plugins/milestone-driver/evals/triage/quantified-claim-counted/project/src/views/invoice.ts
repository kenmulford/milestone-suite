import { formatDate } from "../lib/date";

export function invoiceDates(issued: Date, due: Date): string {
  return `Issued ${formatDate(issued)}, due ${formatDate(due)}`;
}
