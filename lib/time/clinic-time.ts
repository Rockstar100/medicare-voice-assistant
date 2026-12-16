import { getClinicTimezone } from "../clinic-schedule";

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export type ZonedInstant =
  | { kind: "unique"; utc: Date }
  | { kind: "gap" }
  | { kind: "ambiguous"; earlier: Date; later: Date };

/** Wall-clock parts of an instant in an IANA timezone. */
export function getZonedParts(instant: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const values: Record<string, string> = {};
  for (const part of formatter.formatToParts(instant)) {
    if (part.type !== "literal") values[part.type] = part.value;
  }
  let hour = Number(values.hour);
  if (hour === 24) hour = 0;
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour,
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

export function formatClinicDate(instant: Date, timeZone = getClinicTimezone()): string {
  const parts = getZonedParts(instant, timeZone);
  const month = String(parts.month).padStart(2, "0");
  const day = String(parts.day).padStart(2, "0");
  return `${parts.year}-${month}-${day}`;
}

/**
 * Convert a clinic wall-clock date and time to UTC.
 * A spring-forward gap has no instant. A fall-back hour has two.
 */
export function zonedLocalToUtc(date: string, time: string, timeZone: string): ZonedInstant {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const nominal = Date.UTC(year, month - 1, day, hour, minute, 0);
  const matches: Date[] = [];

  for (let offsetMin = -14 * 60; offsetMin <= 14 * 60; offsetMin += 15) {
    const utc = new Date(nominal - offsetMin * 60_000);
    const parts = getZonedParts(utc, timeZone);
    if (
      parts.year === year &&
      parts.month === month &&
      parts.day === day &&
      parts.hour === hour &&
      parts.minute === minute
    ) {
      if (!matches.some((item) => item.getTime() === utc.getTime())) matches.push(utc);
    }
  }

  matches.sort((a, b) => a.getTime() - b.getTime());
  if (matches.length === 0) return { kind: "gap" };
  if (matches.length === 1) return { kind: "unique", utc: matches[0] };
  return { kind: "ambiguous", earlier: matches[0], later: matches[matches.length - 1] };
}

export type SlotClock =
  | { kind: "ok"; utc: Date }
  | { kind: "elapsed"; utc: Date }
  | { kind: "gap" }
  | { kind: "ambiguous" };

/** Reject times that have already started, and times that are not a real local instant. */
export function classifySlotClock(
  date: string,
  time: string,
  now: Date,
  timeZone = getClinicTimezone()
): SlotClock {
  const zoned = zonedLocalToUtc(date, time, timeZone);
  if (zoned.kind === "gap") return { kind: "gap" };
  if (zoned.kind === "ambiguous") return { kind: "ambiguous" };
  if (zoned.utc.getTime() <= now.getTime()) return { kind: "elapsed", utc: zoned.utc };
  return { kind: "ok", utc: zoned.utc };
}

export function addMinutes(instant: Date, minutes: number): Date {
  return new Date(instant.getTime() + minutes * 60_000);
}

export function formatSpokenWhen(
  date: string,
  time: string,
  timeZone = getClinicTimezone()
): string | null {
  const zoned = zonedLocalToUtc(date, time, timeZone);
  if (zoned.kind !== "unique") return null;
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(zoned.utc);
  const datePart = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(zoned.utc);
  const timePart = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(zoned.utc);
  return `${weekday}, ${datePart}, at ${timePart}`;
}
