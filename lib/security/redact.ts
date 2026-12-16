const SECRET = /\b(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{8,})\b/g;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE = /\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g;

/** Remove keys, emails, and phone numbers before writing a log line. */
export function redact(value: string): string {
  return value.replace(SECRET, "[redacted-key]").replace(EMAIL, "[redacted-email]").replace(PHONE, "[redacted-phone]");
}

export function logError(scope: string, error: unknown): void {
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(scope, redact(message));
}
