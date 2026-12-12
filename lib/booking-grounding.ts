/**
 * Confirm a booking's date and time were actually said by the user.
 * The model's arguments are resolved to the same concrete values as
 * phrases in the conversation, so "9am" matches "09:00" and "December 15"
 * matches "2026-12-15". Words like "name" or "exam" are not times.
 */

import { parseRelativeDate, normalizeTime } from "./appointment-slots";

export interface GroundingMessage {
  role: string;
  content: string;
}

const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

const MONTH_PATTERN =
  "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec";

const CLOCK_WITH_MERIDIEM = /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi;
const CLOCK_24H = /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g;

function addParsedDate(dates: Set<string>, phrase: string) {
  const parsed = parseRelativeDate(phrase);
  if (parsed) dates.add(parsed);
}

export function extractUserDates(text: string): Set<string> {
  const dates = new Set<string>();
  const lower = text.toLowerCase();

  if (/\btoday\b/.test(lower)) addParsedDate(dates, "today");
  if (/\btomorrow\b/.test(lower)) addParsedDate(dates, "tomorrow");

  let withoutNextDay = lower;
  for (const match of lower.matchAll(
    new RegExp(`\\bnext\\s+(${DAY_NAMES.join("|")})\\b`, "g")
  )) {
    addParsedDate(dates, match[0]);
    withoutNextDay = withoutNextDay.replace(match[0], " ");
  }

  for (const day of DAY_NAMES) {
    if (new RegExp(`\\b${day}\\b`).test(withoutNextDay)) {
      addParsedDate(dates, day);
    }
  }

  for (const match of lower.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)) {
    dates.add(match[0]);
  }

  for (const match of lower.matchAll(
    new RegExp(`\\b(${MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "g")
  )) {
    addParsedDate(dates, `${match[1]} ${match[2]}`);
  }

  for (const match of lower.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
    addParsedDate(dates, match[0]);
  }

  return dates;
}

export function extractUserTimes(text: string): Set<string> {
  const times = new Set<string>();
  const lower = text.toLowerCase();

  for (const match of lower.matchAll(CLOCK_WITH_MERIDIEM)) {
    const normalized = normalizeTime(match[0]);
    if (normalized) times.add(normalized);
  }

  // Drop "10:30pm" before scanning bare 24-hour times, so 10:30pm is not also 10:30.
  const withoutMeridiem = lower.replace(CLOCK_WITH_MERIDIEM, " ");
  for (const match of withoutMeridiem.matchAll(CLOCK_24H)) {
    const normalized = normalizeTime(match[0]);
    if (normalized) times.add(normalized);
  }

  // Period words stand in for a time only when the user did not name a clock time.
  if (times.size === 0) {
    if (/\bmorning\b/.test(lower)) times.add("09:00");
    if (/\bafternoon\b/.test(lower)) times.add("14:00");
    if (/\bevening\b/.test(lower)) times.add("17:00");
  }
  if (/\bnoon\b/.test(lower)) times.add("12:00");
  if (/\bmidnight\b/.test(lower)) times.add("00:00");

  return times;
}

export function isBookingGrounded(
  currentMessage: string,
  history: GroundingMessage[],
  args: { date?: string; time?: string }
): boolean {
  if (!args.date || !args.time) return false;

  const userText = [
    ...history.filter((message) => message.role === "user").map((message) => message.content),
    currentMessage,
  ].join(" ");

  const statedDates = extractUserDates(userText);
  const statedTimes = extractUserTimes(userText);
  const requestedDate = parseRelativeDate(args.date);
  const requestedTime = normalizeTime(args.time);

  if (!requestedDate || !requestedTime) return false;

  return statedDates.has(requestedDate) && statedTimes.has(requestedTime);
}
