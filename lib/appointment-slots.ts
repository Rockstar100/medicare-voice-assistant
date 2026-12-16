/**
 * Appointment slot management.
 *
 * Slots are generated on demand for a rolling window starting today, from the
 * clinic hours in ./clinic-schedule. Dates are "YYYY-MM-DD" strings in the
 * clinic timezone, so behaviour does not depend on the server's timezone.
 */

import { getBookingStore } from "./booking-store";
import {
  BOOKING_WINDOW_DAYS,
  addDays,
  buildDate,
  getClinicNow,
  getSlotTimesForDate,
  isValidDateString,
  toMinutes,
  weekdayOf,
} from "./clinic-schedule";

export interface AppointmentSlot {
  date: string; // YYYY-MM-DD format
  time: string; // HH:MM format
  doctor: string;
}

const DOCTORS = ["Dr. Sarah Johnson", "Dr. Michael Chen", "Dr. Emily Rodriguez"];

/**
 * Injectable clock for testing
 */
let clockOverride: Date | null = null;

export function setTestClock(date: Date | null): void {
  clockOverride = date;
}

function getNow(): Date {
  return clockOverride ? new Date(clockOverride) : new Date();
}

/** Milliseconds for the injectable test clock, or the real clock. */
export function getClockMs(): number {
  return getNow().getTime();
}

/** The scheduled slot at this clinic date and time, or null if the clinic is closed then. */
export function lookupSlot(date: string, time: string): AppointmentSlot | null {
  if (!isValidDateString(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  return slotsForDate(date).find((slot) => slot.time === time) ?? null;
}

/** Today's date in the clinic timezone. */
export function getClinicToday(): string {
  return getClinicNow(getNow()).date;
}

/** True when the date is before today in the clinic timezone. */
export function isPastDate(date: string): boolean {
  return date < getClinicToday();
}

function doctorFor(date: string, index: number): string {
  const dayOfMonth = Number(date.slice(8, 10));
  return DOCTORS[(dayOfMonth + index) % DOCTORS.length];
}

/** Every bookable slot on one date, ignoring existing bookings. */
function slotsForDate(date: string): AppointmentSlot[] {
  const clinicNow = getClinicNow(getNow());
  if (date < clinicNow.date || date > addDays(clinicNow.date, BOOKING_WINDOW_DAYS - 1)) {
    return [];
  }
  return getSlotTimesForDate(date)
    .map((time, index) => ({ date, time, doctor: doctorFor(date, index) }))
    .filter((slot) => date > clinicNow.date || toMinutes(slot.time) > clinicNow.minutes);
}

/** All slots in the rolling window, ignoring existing bookings. */
function scheduleSlots(): AppointmentSlot[] {
  const today = getClinicToday();
  const slots: AppointmentSlot[] = [];
  for (let i = 0; i < BOOKING_WINDOW_DAYS; i++) {
    slots.push(...slotsForDate(addDays(today, i)));
  }
  return slots;
}

/**
 * Parse relative date strings to concrete dates
 */
export function parseRelativeDate(dateStr: string): string | null {
  const today = getClinicToday();
  const lowerDate = dateStr.toLowerCase().trim();
  const currentYear = Number(today.slice(0, 4));

  // Handle "today"
  if (lowerDate === "today") {
    return today;
  }

  // Handle "tomorrow"
  if (lowerDate === "tomorrow") {
    return addDays(today, 1);
  }

  const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

  // Handle "next Monday", "next week", etc. (check this first!)
  if (lowerDate.includes("next")) {
    const dayIndex = dayNames.findIndex((d) => lowerDate.includes(d));
    if (dayIndex !== -1) {
      let daysToNextOccurrence = dayIndex - weekdayOf(today);
      if (daysToNextOccurrence <= 0) {
        daysToNextOccurrence += 7;
      }
      return addDays(today, daysToNextOccurrence + 7); // Next week's occurrence
    }
  }

  // Handle day names (Monday, Tuesday, etc.)
  const dayIndex = dayNames.findIndex((d) => lowerDate.includes(d));
  if (dayIndex !== -1) {
    const diff = dayIndex - weekdayOf(today);
    return addDays(today, diff + (diff <= 0 ? 7 : 0));
  }

  // If it already looks like YYYY-MM-DD, return it
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return isValidDateString(dateStr) ? dateStr : null;
  }

  // Handle "12/15" or "12/15/2026"
  const slashMatch = lowerDate.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (slashMatch) {
    const month = parseInt(slashMatch[1], 10);
    const day = parseInt(slashMatch[2], 10);
    let year = slashMatch[3] ? parseInt(slashMatch[3], 10) : currentYear;
    if (year < 100) year += 2000;
    let target = buildDate(year, month, day);
    if (target && !slashMatch[3] && target < today) {
      target = buildDate(year + 1, month, day);
    }
    return target;
  }

  // Handle "December 15", "Dec 15" etc. without year
  const monthDayMatch = dateStr.match(/(\w+)\s+(\d{1,2})/);
  if (monthDayMatch) {
    const monthStr = monthDayMatch[1].toLowerCase();
    const day = parseInt(monthDayMatch[2], 10);

    const months = [
      "january", "february", "march", "april", "may", "june",
      "july", "august", "september", "october", "november", "december"
    ];
    const monthIndex = monthStr.length >= 3 ? months.findIndex((m) => m.startsWith(monthStr)) : -1;

    if (monthIndex !== -1) {
      let target = buildDate(currentYear, monthIndex + 1, day);
      // If the date is in the past, use next year
      if (target && target < today) {
        target = buildDate(currentYear + 1, monthIndex + 1, day);
      }
      return target;
    }
  }

  // Otherwise, couldn't parse
  return null;
}

/**
 * Normalize time strings to HH:MM format
 */
export function normalizeTime(timeStr: string): string | null {
  const lowerTime = timeStr.toLowerCase().trim();

  // Handle "morning", "afternoon", "evening", "noon", "midnight"
  if (/\bmorning\b/.test(lowerTime)) return "09:00";
  if (/\bafternoon\b/.test(lowerTime)) return "14:00";
  if (/\bevening\b/.test(lowerTime)) return "17:00";
  if (/\bnoon\b/.test(lowerTime)) return "12:00";
  if (/\bmidnight\b/.test(lowerTime)) return "00:00";

  // Handle "9am", "2pm", "10:30am", etc.
  const timeMatch = lowerTime.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (timeMatch) {
    let hours = parseInt(timeMatch[1], 10);
    const minutes = timeMatch[2] || "00";
    const meridiem = timeMatch[3];

    if (meridiem === "pm" && hours !== 12) {
      hours += 12;
    } else if (meridiem === "am" && hours === 12) {
      hours = 0;
    }

    return `${hours.toString().padStart(2, "0")}:${minutes}`;
  }

  // If it already looks like HH:MM, return it
  if (/^\d{2}:\d{2}$/.test(timeStr)) {
    return timeStr;
  }

  return null;
}

/**
 * Check if a slot is available: it must be on the clinic schedule inside the
 * booking window (not in the past) and not already booked.
 */
export function isSlotAvailable(date: string, time: string): boolean {
  if (!isValidDateString(date) || !/^\d{2}:\d{2}$/.test(time)) {
    return false;
  }
  if (!slotsForDate(date).some((slot) => slot.time === time)) {
    return false;
  }
  return !getBookingStore().isBooked(date, time);
}

/**
 * Find available slots on a given date
 */
export function findNearbySlots(date: string, maxResults = 3): AppointmentSlot[] {
  const store = getBookingStore();
  return slotsForDate(date)
    .filter((slot) => !store.isBooked(slot.date, slot.time))
    .slice(0, maxResults);
}

/**
 * Find alternative slots within N days of the requested date. When a time is
 * given, slots on the same day are ordered by how close they are to it.
 */
export function findAlternativeSlots(
  requestedDate: string,
  maxResults = 3,
  daysAhead = 14,
  requestedTime?: string
): AppointmentSlot[] {
  if (!isValidDateString(requestedDate)) return [];
  const maxDate = addDays(requestedDate, daysAhead);
  const target = requestedTime ? toMinutes(requestedTime) : null;
  const store = getBookingStore();

  return scheduleSlots()
    .filter(
      (slot) =>
        slot.date >= requestedDate &&
        slot.date <= maxDate &&
        !store.isBooked(slot.date, slot.time)
    )
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (target === null) return a.time.localeCompare(b.time);
      return Math.abs(toMinutes(a.time) - target) - Math.abs(toMinutes(b.time) - target);
    })
    .slice(0, maxResults);
}

/**
 * Book an appointment slot
 */
export function bookSlot(
  date: string,
  time: string,
  patientName?: string,
  reason?: string,
  bookedBy?: string
): { success: boolean; appointmentId?: string } {
  if (!isSlotAvailable(date, time)) {
    return { success: false };
  }

  const appointmentId = `APT-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

  const store = getBookingStore();
  const booked = store.book({
    date,
    time,
    patientName: patientName || "Unknown",
    reason: reason || "Not specified",
    appointmentId,
    ...(bookedBy ? { bookedBy } : {}),
  });

  if (!booked) {
    return { success: false };
  }

  return { success: true, appointmentId };
}

/**
 * Get all available slots in the booking window
 */
export function getAllAvailableSlots(): AppointmentSlot[] {
  const store = getBookingStore();
  return scheduleSlots().filter((slot) => !store.isBooked(slot.date, slot.time));
}
