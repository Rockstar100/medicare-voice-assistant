import type { Daypart } from "../clinic/catalog";

interface Indexed<T> {
  index: number;
  value: T;
}

function lastMatch<T>(items: Indexed<T>[]): T | null {
  if (items.length === 0) return null;
  return items.sort((a, b) => a.index - b.index)[items.length - 1].value;
}

function padTime(hours: number, minutes: string): string | null {
  if (hours > 23 || Number(minutes) > 59) return null;
  return `${hours.toString().padStart(2, "0")}:${minutes}`;
}

export function extractClock(text: string): { time: string | null; ambiguous: string | null; preference: Daypart | null } {
  const lower = text.toLowerCase();
  const clocks: Indexed<string>[] = [];
  for (const match of lower.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/g)) {
    let hours = Number(match[1]);
    const minutes = match[2] ?? "00";
    const meridiem = match[3];
    if (meridiem === "pm" && hours !== 12) hours += 12;
    if (meridiem === "am" && hours === 12) hours = 0;
    const time = padTime(hours, minutes);
    if (time && match.index !== undefined) clocks.push({ index: match.index, value: time });
  }
  for (const match of lower.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)) {
    const after = lower.slice((match.index ?? 0) + match[0].length);
    if (/^\s*(am|pm)\b/.test(after)) continue;
    const time = padTime(Number(match[1]), match[2]);
    if (time && match.index !== undefined) clocks.push({ index: match.index, value: time });
  }
  if (/\bnoon\b/.test(lower)) clocks.push({ index: lower.indexOf("noon"), value: "12:00" });
  if (/\bmidnight\b/.test(lower)) clocks.push({ index: lower.indexOf("midnight"), value: "00:00" });

  let bareAmbiguous: string | null = null;
  if (clocks.length === 0) {
    const atHour = lower.match(/\bat\s+(\d{1,2})(?::([0-5]\d))?\b/);
    const onlyHour = lower.trim().match(/^(\d{1,2})(?::([0-5]\d))?$/);
    const hourMatch = atHour ?? onlyHour;
    if (hourMatch) {
      const hour = Number(hourMatch[1]);
      const minutes = hourMatch[2] ?? "00";
      if ((hour >= 8 && hour <= 11) || hour === 12) {
        const time = padTime(hour, minutes);
        if (time) clocks.push({ index: hourMatch.index ?? 0, value: time });
      } else if (hour >= 1 && hour <= 7) {
        bareAmbiguous = String(hour);
      }
    }
  }

  let preference: Daypart | null = null;
  if (/\b(morning|subah|savere)\b/.test(lower)) preference = "morning";
  else if (/\b(afternoon|dopahar)\b/.test(lower)) preference = "afternoon";
  else if (/\b(evening|shaam|sham)\b/.test(lower)) preference = "evening";

  const time = lastMatch(clocks);
  const ambiguous = time ? null : bareAmbiguous ?? (/\bat\s+(?:two|2)\b/.test(lower) ? "2" : null);
  return { time, ambiguous, preference };
}

/** A form value such as "11" is 11:00. 1 through 7 still need morning or afternoon. */
export function normalizeBookingTime(raw: string): { time: string | null; ambiguous: string | null } {
  const parsed = extractClock(raw.trim());
  return { time: parsed.time, ambiguous: parsed.ambiguous };
}
