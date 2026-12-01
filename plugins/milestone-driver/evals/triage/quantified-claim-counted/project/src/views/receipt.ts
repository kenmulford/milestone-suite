import { formatDate } from "../lib/date";

export function receiptDate(paid: Date): string {
  return `Paid ${formatDate(paid)}`;
}
