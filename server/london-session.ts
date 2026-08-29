/**
 * UK DST and London session time helpers.
 *
 * London Stock Exchange session:
 *   Open  — 08:00 London time (07:00 UTC in BST, 08:00 UTC in GMT)
 *   Close — 16:30 London time (15:30 UTC in BST, 16:30 UTC in GMT)
 *
 * UK clocks change at 01:00 UTC:
 *   BST (UTC+1) starts on the last Sunday of March
 *   GMT (UTC+0) resumes on the last Sunday of October
 */

/** Last Sunday of month (0-indexed) in the given year — day-of-month number. */
export function lastSundayOfMonth(year: number, month: number): number {
  const lastDay = new Date(Date.UTC(year, month + 1, 0)); // last calendar day of month
  return lastDay.getUTCDate() - lastDay.getUTCDay();      // subtract day-of-week to reach Sunday
}

/** Is `date` inside UK British Summer Time (UTC+1)? */
export function isUkBst(date: Date): boolean {
  const y = date.getUTCFullYear();
  const bstStart = new Date(Date.UTC(y, 2, lastSundayOfMonth(y, 2), 1, 0, 0)); // last Sun Mar 01:00 UTC
  const bstEnd   = new Date(Date.UTC(y, 9, lastSundayOfMonth(y, 9), 1, 0, 0)); // last Sun Oct 01:00 UTC
  return date >= bstStart && date < bstEnd;
}

/** London open time in UTC for the given date. */
export function londonOpenUtc(date: Date): { hour: number; minute: number } {
  return isUkBst(date) ? { hour: 7, minute: 0 } : { hour: 8, minute: 0 };
}

/** London close time in UTC for the given date. */
export function londonCloseUtc(date: Date): { hour: number; minute: number } {
  return isUkBst(date) ? { hour: 15, minute: 30 } : { hour: 16, minute: 30 };
}

/** True when `now` is at or after London close for that same UTC date. */
export function isAfterLondonClose(now: Date): boolean {
  const { hour, minute } = londonCloseUtc(now);
  return now.getUTCHours() * 60 + now.getUTCMinutes() >= hour * 60 + minute;
}

/**
 * UTC epoch milliseconds bracketing the London equity session for the given date.
 * Use these to bound any candle query to London-open through London-close.
 */
export function londonSessionWindow(date: Date): { openMs: number; closeMs: number } {
  const y  = date.getUTCFullYear();
  const mo = date.getUTCMonth();
  const d  = date.getUTCDate();
  const bst = isUkBst(date);
  return {
    openMs:  Date.UTC(y, mo, d, bst ? 7 : 8,  0,  0),
    closeMs: Date.UTC(y, mo, d, bst ? 15 : 16, 30, 0),
  };
}
