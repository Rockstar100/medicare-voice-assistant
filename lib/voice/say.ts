import { formatSpokenWhen } from "../time/clinic-time";

/**
 * Turn clinic facts into something a receptionist would say out loud.
 * Every number, name, and clock time has to already be in the source text.
 */

const DAY =
  "Monday(?:\\s*-\\s*Friday)?|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday";

export function speakClinicFact(excerpt: string, question = ""): string {
  const text = excerpt.replace(/\s+/g, " ").trim();
  if (!text) return "";

  const hours = speakHours(text);
  if (hours) return hours;

  const askingForNumber = /\b(phone|number|call)\b/i.test(question);
  const place = askingForNumber ? null : speakPlace(text);
  if (place) return place;

  const prices = speakPrices(text, question);
  if (prices) return prices;

  if (!askingForNumber) {
    const insurers = speakInsurers(text);
    if (insurers) return insurers;
    const durations = speakDurations(text);
    if (durations) return durations;
  }

  const phone = text.match(/\(\d{3}\)\s*\d{3}-\d{4}/);
  if (phone && /\b(phone|call|contact|number)\b/i.test(text)) {
    return `The number is ${phone[0]}.`;
  }

  const sentences = text.match(/[^.!?]+[.!?]+/g);
  if (sentences && sentences[0].trim().length > 40) {
    return sentences.slice(0, 2).join(" ").trim();
  }

  return text.replace(/\b([A-Z][A-Z /-]{3,}):\s*/g, "").trim();
}

function speakHours(text: string): string | null {
  if (!/\bmonday\b/i.test(text) || !/\b(am|pm|closed)\b/i.test(text)) return null;
  const found: string[] = [];
  const pattern = new RegExp(`\\b(${DAY})\\s*:\\s*(.+?)(?=\\s+(?:${DAY})\\s*:|$)`, "gi");
  for (const match of text.matchAll(pattern)) {
    const day = match[1].replace(/\s*-\s*/g, " through ");
    const hours = match[2].trim().replace(/\s*-\s*/g, " to ").replace(/[.,]$/, "");
    found.push(/closed/i.test(hours) ? `${day}, we're closed` : `${day}, ${hours}`);
  }
  if (found.length < 2) return null;
  return found
    .map((line, index) => {
      const sentence = `${line}.`;
      if (index === 0 && !/closed/i.test(line)) return `We're open ${sentence}`;
      return sentence.charAt(0).toUpperCase() + sentence.slice(1);
    })
    .join(" ");
}

function speakPlace(text: string): string | null {
  const street = text.match(/\d+\s+[A-Za-z]+(?:\s+[A-Za-z]+)?\s+Street(?:,\s*Suite\s*\d+)?/i)?.[0];
  if (!street) return null;
  const city = text.match(/San Francisco,\s*CA(?:\s*\d{5})?/i)?.[0];
  return city ? `We're at ${street}, ${city}.` : `We're at ${street}.`;
}

function speakPrices(text: string, question: string): string | null {
  if (/\bmonday\b/i.test(text)) return null;
  const prices = [...text.matchAll(/([A-Za-z][A-Za-z -]{2,40}?):\s*(\$\d+)/g)];
  if (prices.length === 0) return null;
  const generic = new Set(["visit", "patient", "cost", "price", "much", "does", "what", "how", "your", "with", "without", "the"]);
  const asked = new Set(
    (question.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((word) => !generic.has(word))
  );
  const focused = prices.filter((row) =>
    row[1]
      .toLowerCase()
      .split(/[^a-z]+/)
      .some((word) => word.length > 2 && asked.has(word))
  );
  const chosen = (focused.length > 0 ? focused : prices.slice(0, 3)).slice(0, 3);
  const qualifier = /without insurance/i.test(text) ? " without insurance" : "";
  return `${chosen.map((row) => `${withArticle(row[1].trim())} is ${row[2]}${qualifier}`).join(". ")}.`;
}

const INSURERS = [
  "Blue Cross Blue Shield",
  "Aetna",
  "Cigna",
  "UnitedHealthcare",
  "Medicare",
  "Medicaid (Medi-Cal in California)",
  "Kaiser Permanente (referrals only)",
];

function speakInsurers(text: string): string | null {
  const names = INSURERS.filter((name) => text.includes(name));
  if (names.length < 3) return null;
  const last = names[names.length - 1];
  return `We take ${names.slice(0, -1).join(", ")}, and ${last}.`;
}

function speakDurations(text: string): string | null {
  const rows = [...text.matchAll(/([A-Za-z][A-Za-z -]{2,40}?)\s*\(([^)]*minutes[^)]*)\)/gi)];
  if (rows.length < 2) return null;
  return `${rows
    .slice(0, 5)
    .map((row) => `${withArticle(row[1].trim())} is ${row[2].replace(/\s*-\s*/g, " to ")}`)
    .join(". ")}.`;
}

function withArticle(name: string): string {
  const lower = name.toLowerCase();
  return `${/^[aeiou]/i.test(lower) ? "An" : "A"} ${lower}`;
}

export function casualWhen(full: string): string {
  const clock = full.split(" at ")[1];
  const weekday = full.split(",")[0];
  if (!clock || !weekday || weekday === full) return full;
  return `${weekday} at ${clock}`;
}

/** "Friday, December 18 at 10:30 AM with Dr. Michael Chen" */
export function spokenOpening(date: string, time: string, doctor?: string | null): string {
  const clock = String(time).match(/\d{2}:\d{2}/)?.[0] ?? String(time).slice(0, 5);
  const day = String(date).match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? "";
  let when = day ? `${day} at ${clock}` : `${date} at ${clock}`;
  if (day && clock) {
    try {
      const full = formatSpokenWhen(day, clock);
      if (full) when = full.replace(/, \d{4},/, "");
    } catch {
      when = `${day} at ${clock}`;
    }
  }
  return doctor ? `${when} with ${doctor}` : when;
}
