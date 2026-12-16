/**
 * Format a booked clinic wall-clock slot for display.
 *
 * `date` is YYYY-MM-DD and `time` is HH:mm as stored by the clinic scheduler.
 * Both are calendar values in the clinic timezone, not instants, so they are
 * formatted from their parts. Parsing them with `new Date("YYYY-MM-DDTHH:mm")`
 * interprets the time in the browser's timezone and can shift the weekday.
 */

export interface FormattedSlot {
  dateLabel: string;
  timeLabel: string;
}

export function formatBookedSlot(date: string, time: string): FormattedSlot {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const timeMatch = /^(\d{1,2}):(\d{2})/.exec(time.trim());
  if (!dateMatch || !timeMatch) {
    return { dateLabel: date, timeLabel: time };
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hours = Number(timeMatch[1]);
  const minutes = timeMatch[2];

  if (month < 1 || month > 12 || day < 1 || day > 31 || hours > 23 || Number(minutes) > 59) {
    return { dateLabel: date, timeLabel: time };
  }

  const dateLabel = new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));

  const suffix = hours >= 12 ? "PM" : "AM";
  const hour12 = hours % 12 || 12;
  return { dateLabel, timeLabel: `${hour12}:${minutes} ${suffix}` };
}
