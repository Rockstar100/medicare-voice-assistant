const WEEKDAY = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";

/** Removes a made-up "it's Friday at 2:10" from a greeting. Visit times stay. */
export function stripInventedNow(text: string): string {
  const stripped = text
    .replace(new RegExp(`\\b(?:it'?s|it is)\\s+(?:${WEEKDAY})(?:\\s+at\\s+\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)?)?\\b\\s*[.,—–-]*\\s*`, "gi"), "")
    .replace(/\b(?:it'?s|it is)\s+\d{1,2}:\d{2}\s*(?:a\.?m\.?|p\.?m\.?)?\b\s*[.,—–-]*\s*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return stripped || "How can I help you today?";
}

export function givesMedicalAdvice(text: string): boolean {
  return /\b(symptoms?|diagnos\w*|treatments?|medications?|medicines?|prescri\w*)\b/i.test(text);
}
