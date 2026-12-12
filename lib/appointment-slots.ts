/**
 * Shared appointment slot management logic
 */

export interface AppointmentSlot {
  date: string; // YYYY-MM-DD format
  time: string; // HH:MM format
  doctor: string;
}

// Simulated appointment slots (in a real app, this would be a database)
const AVAILABLE_SLOTS: AppointmentSlot[] = [
  { date: "2026-12-15", time: "09:00", doctor: "Dr. Sarah Johnson" },
  { date: "2026-12-15", time: "10:30", doctor: "Dr. Michael Chen" },
  { date: "2026-12-15", time: "14:00", doctor: "Dr. Sarah Johnson" },
  { date: "2026-12-16", time: "09:30", doctor: "Dr. Emily Rodriguez" },
  { date: "2026-12-16", time: "11:00", doctor: "Dr. Michael Chen" },
  { date: "2026-12-16", time: "15:00", doctor: "Dr. Sarah Johnson" },
  { date: "2026-12-17", time: "10:00", doctor: "Dr. Sarah Johnson" },
  { date: "2026-12-17", time: "13:30", doctor: "Dr. Emily Rodriguez" },
  { date: "2026-12-18", time: "09:00", doctor: "Dr. Sarah Johnson" },
  { date: "2026-12-18", time: "14:00", doctor: "Dr. Michael Chen" },
  { date: "2026-12-19", time: "10:00", doctor: "Dr. Emily Rodriguez" },
  { date: "2026-12-19", time: "15:00", doctor: "Dr. Sarah Johnson" },
  { date: "2026-12-20", time: "09:30", doctor: "Dr. Michael Chen" },
  { date: "2026-12-20", time: "11:00", doctor: "Dr. Sarah Johnson" },
];

import { getBookingStore } from "./booking-store";

/**
 * Injectable clock for testing
 */
let clockOverride: Date | null = null;

export function setTestClock(date: Date | null): void {
  clockOverride = date;
}

function getNow(): Date {
  return clockOverride || new Date();
}

/**
 * Parse relative date strings to concrete dates
 */
export function parseRelativeDate(dateStr: string): string | null {
  const now = getNow();
  now.setHours(0, 0, 0, 0); // Normalize to start of day
  const lowerDate = dateStr.toLowerCase().trim();

  // Handle "today"
  if (lowerDate === "today") {
    return now.toISOString().split("T")[0];
  }

  // Handle "tomorrow"
  if (lowerDate === "tomorrow") {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return tomorrow.toISOString().split("T")[0];
  }

  const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

  // Handle "next Monday", "next week", etc. (check this first!)
  if (lowerDate.includes("next")) {
    const dayIndex = dayNames.findIndex((d) => lowerDate.includes(d));
    if (dayIndex !== -1) {
      const currentDay = now.getDay();
      // Calculate days to next occurrence, then add another 7 days
      let daysToNextOccurrence = dayIndex - currentDay;
      if (daysToNextOccurrence <= 0) {
        daysToNextOccurrence += 7;
      }
      const daysToAdd = daysToNextOccurrence + 7; // Next week's occurrence
      const targetDate = new Date(now);
      targetDate.setDate(targetDate.getDate() + daysToAdd);
      return targetDate.toISOString().split("T")[0];
    }
  }

  // Handle day names (Monday, Tuesday, etc.)
  const dayIndex = dayNames.findIndex((d) => lowerDate.includes(d));
  if (dayIndex !== -1) {
    const currentDay = now.getDay();
    const daysToAdd = dayIndex - currentDay + (dayIndex - currentDay <= 0 ? 7 : 0);
    const targetDate = new Date(now);
    targetDate.setDate(targetDate.getDate() + daysToAdd);
    return targetDate.toISOString().split("T")[0];
  }

  // If it already looks like YYYY-MM-DD, return it
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr;
  }

  // Handle "12/15" or "12/15/2026"
  const slashMatch = lowerDate.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (slashMatch) {
    const monthIndex = parseInt(slashMatch[1], 10) - 1;
    const day = parseInt(slashMatch[2], 10);
    let year = slashMatch[3] ? parseInt(slashMatch[3], 10) : now.getFullYear();
    if (year < 100) year += 2000;
    if (monthIndex >= 0 && monthIndex <= 11 && day >= 1 && day <= 31) {
      let targetDate = new Date(year, monthIndex, day);
      if (!slashMatch[3] && targetDate < now) {
        targetDate = new Date(year + 1, monthIndex, day);
      }
      return targetDate.toISOString().split("T")[0];
    }
  }

  // Handle "December 15", "Dec 15", "12/15" etc. without year
  const monthDayMatch = dateStr.match(/(\w+)\s+(\d{1,2})/);
  if (monthDayMatch) {
    const monthStr = monthDayMatch[1].toLowerCase();
    const day = parseInt(monthDayMatch[2], 10);

    const months = [
      "january", "february", "march", "april", "may", "june",
      "july", "august", "september", "october", "november", "december"
    ];
    const monthIndex = months.findIndex((m) => m.startsWith(monthStr));

    if (monthIndex !== -1 && day >= 1 && day <= 31) {
      // Try current year first
      let targetDate = new Date(now.getFullYear(), monthIndex, day);
      
      // If the date is in the past, use next year
      if (targetDate < now) {
        targetDate = new Date(now.getFullYear() + 1, monthIndex, day);
      }
      
      return targetDate.toISOString().split("T")[0];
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
 * Check if a slot is available
 */
export function isSlotAvailable(date: string, time: string): boolean {
  const store = getBookingStore();
  if (store.isBooked(date, time)) {
    return false;
  }

  return AVAILABLE_SLOTS.some((slot) => slot.date === date && slot.time === time);
}

/**
 * Find available slots near a requested time
 */
export function findNearbySlots(date: string, maxResults = 3): AppointmentSlot[] {
  const store = getBookingStore();
  return AVAILABLE_SLOTS.filter((slot) => {
    return slot.date === date && !store.isBooked(slot.date, slot.time);
  }).slice(0, maxResults);
}

/**
 * Find alternative slots within N days of requested date
 */
export function findAlternativeSlots(
  requestedDate: string,
  maxResults = 3,
  daysAhead = 14
): AppointmentSlot[] {
  const requested = new Date(requestedDate);
  const maxDate = new Date(requested);
  maxDate.setDate(maxDate.getDate() + daysAhead);
  const maxDateStr = maxDate.toISOString().split("T")[0];

  const store = getBookingStore();
  return AVAILABLE_SLOTS.filter((slot) => {
    return slot.date >= requestedDate && slot.date <= maxDateStr && !store.isBooked(slot.date, slot.time);
  })
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, maxResults);
}

/**
 * Book an appointment slot
 */
export function bookSlot(
  date: string,
  time: string,
  patientName?: string,
  reason?: string
): { success: boolean; appointmentId?: string } {
  if (!isSlotAvailable(date, time)) {
    return { success: false };
  }

  const appointmentId = `APT-${Date.now()}-${Math.random().toString(36).substr(2, 6).toUpperCase()}`;
  
  const store = getBookingStore();
  const booked = store.book({
    date,
    time,
    patientName: patientName || "Unknown",
    reason: reason || "Not specified",
    appointmentId,
  });

  if (!booked) {
    return { success: false };
  }

  return { success: true, appointmentId };
}

/**
 * Get all available slots
 */
export function getAllAvailableSlots(): AppointmentSlot[] {
  const store = getBookingStore();
  return AVAILABLE_SLOTS.filter((slot) => {
    return !store.isBooked(slot.date, slot.time);
  });
}
