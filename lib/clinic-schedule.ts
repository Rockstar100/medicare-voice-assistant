/**
 * Clinic schedule and calendar-date helpers.
 *
 * Hours mirror knowledge-base/hours-and-appointments.txt (a test keeps them in
 * sync). All dates are plain "YYYY-MM-DD" strings in the clinic's timezone, and
 * all date arithmetic is done on those strings in UTC, so results do not depend
 * on the timezone of the machine running the code.
 */

export function getClinicTimezone(): string {
  return process.env.CLINIC_TIMEZONE || "America/Los_Angeles";
}

/** Default captured at import. Prefer getClinicTimezone() so tests can change it. */
export const CLINIC_TIMEZONE = getClinicTimezone();

/** Appointment length and spacing, in minutes. */
export const SLOT_MINUTES = 30;

/** Patients can book from today through this many days ahead (inclusive of today). */
export const BOOKING_WINDOW_DAYS = 14;

export interface DayHours {
  open: string; // HH:MM, 24-hour
  close: string; // HH:MM, 24-hour
}

/** Index 0 = Sunday ... 6 = Saturday. null means closed. */
export const CLINIC_HOURS: (DayHours | null)[] = [
  null, // Sunday: closed
  { open: "08:00", close: "18:00" }, // Monday
  { open: "08:00", close: "18:00" },
  { open: "08:00", close: "18:00" },
  { open: "08:00", close: "18:00" },
  { open: "08:00", close: "18:00" }, // Friday
  { open: "09:00", close: "14:00" }, // Saturday
];

export function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function formatTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
}

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split("-").map(Number);
  return [y, m, d];
}

function toUtcDate(date: string): Date {
  const [y, m, d] = parts(date);
  return new Date(Date.UTC(y, m - 1, d));
}

function fromUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** True when the string is a real calendar date such as 2026-12-15. */
export function isValidDateString(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  return fromUtcDate(toUtcDate(date)) === date;
}

export function addDays(date: string, days: number): string {
  const d = toUtcDate(date);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtcDate(d);
}

/** 0 = Sunday ... 6 = Saturday */
export function weekdayOf(date: string): number {
  return toUtcDate(date).getUTCDay();
}

/** Build a date string from calendar parts, or null if it is not a real date. */
export function buildDate(year: number, month: number, day: number): string | null {
  const candidate = `${year.toString().padStart(4, "0")}-${month
    .toString()
    .padStart(2, "0")}-${day.toString().padStart(2, "0")}`;
  return isValidDateString(candidate) ? candidate : null;
}

/** Current calendar date and minutes since midnight in the clinic timezone. */
export function getClinicNow(now: Date): { date: string; minutes: number } {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: getClinicTimezone(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const values: Record<string, string> = {};
  for (const part of formatter.formatToParts(now)) {
    values[part.type] = part.value;
  }
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    minutes: Number(values.hour) * 60 + Number(values.minute),
  };
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, n: number): string {
  const first = buildDate(year, month, 1)!;
  const offset = (weekday - weekdayOf(first) + 7) % 7;
  return addDays(first, offset + (n - 1) * 7);
}

function lastWeekdayOfMonth(year: number, month: number, weekday: number): string {
  const nextMonthFirst =
    month === 12 ? buildDate(year + 1, 1, 1)! : buildDate(year, month + 1, 1)!;
  const lastDay = addDays(nextMonthFirst, -1);
  const offset = (weekdayOf(lastDay) - weekday + 7) % 7;
  return addDays(lastDay, -offset);
}

/** Major holidays listed in the knowledge base: the clinic is closed. */
export function isClinicHoliday(date: string): boolean {
  const [year, month, day] = parts(date);
  if (month === 1 && day === 1) return true; // New Year's Day
  if (month === 7 && day === 4) return true; // Independence Day
  if (month === 12 && day === 25) return true; // Christmas
  if (date === lastWeekdayOfMonth(year, 5, 1)) return true; // Memorial Day
  if (date === nthWeekdayOfMonth(year, 9, 1, 1)) return true; // Labor Day
  if (date === nthWeekdayOfMonth(year, 11, 4, 4)) return true; // Thanksgiving
  return false;
}

/** Opening hours for a date, or null when the clinic is closed that day. */
export function getHoursForDate(date: string): DayHours | null {
  if (!isValidDateString(date) || isClinicHoliday(date)) return null;
  return CLINIC_HOURS[weekdayOf(date)];
}

/** Start times (HH:MM) of every appointment slot the clinic offers on a date. */
export function getSlotTimesForDate(date: string): string[] {
  const hours = getHoursForDate(date);
  if (!hours) return [];
  const times: string[] = [];
  const close = toMinutes(hours.close);
  for (let t = toMinutes(hours.open); t + SLOT_MINUTES <= close; t += SLOT_MINUTES) {
    times.push(formatTime(t));
  }
  return times;
}
