import { CLINIC } from "../clinic/catalog";
import { excerptReply, type SupportingSource } from "../rag/grounded";

/**
 * Replies used when the reply writer is unavailable or skipped.
 * The desk facts are instructions for the writer, so they must never reach a patient.
 */

export const MIRA_INTRO = "I'm Mira, MediCare Clinic's AI receptionist in San Francisco.";

export const HELP_MENU = "I can answer questions about hours, insurance, and prices, or book, change, or cancel a visit.";

export function greetingReply(kind: "hello" | "thanks" | "bye" | "stop"): string {
  if (kind === "stop") return "No problem, I'll stop there. Just tell me when you want to book a visit or ask something.";
  if (kind === "thanks") return "You're welcome! Anything else I can help with?";
  if (kind === "bye") return `Take care! If you need anything, the front desk is at ${CLINIC.phone}.`;
  return "Hi, this is Mira at MediCare Clinic. What can I help you with?";
}

export function capabilityReply(): string {
  return `${MIRA_INTRO} ${HELP_MENU}`;
}

export function vagueHelpReply(): string {
  return "Happy to help. Are you looking to book a visit, or do you have a question about the clinic?";
}

export function identityReply(): string {
  return `${MIRA_INTRO} I can book a visit or answer a question about the clinic.`;
}

export function asideReply(): string {
  return "Sorry, that was unclear. I can book a visit or answer a question about the clinic. What do you need?";
}

/** The next thing the desk still needs, asked the way a person would. Undefined when nothing is missing. */
export function askNextReply(draft: {
  date: string | null;
  time: string | null;
  timePreference: string | null;
  ambiguousTime: unknown;
  visitType: string | null;
  patientName: string | null;
}): string | undefined {
  if (draft.ambiguousTime) return "Is that morning or afternoon?";
  if (!draft.date) return "What day works for you?";
  if (!draft.time && !draft.timePreference) return "What time works for you?";
  if (!draft.visitType) return "What kind of visit is it: a follow-up, a sick visit, or a physical?";
  if (!draft.patientName) return "Who should I put the visit under?";
  return undefined;
}

export function noAnswerReply(): string {
  return `I don't have that. I can book a visit, or answer something about hours or insurance. The front desk is at ${CLINIC.phone}.`;
}

export function noticeReply(sources: SupportingSource[], question: string): string {
  return sources.length > 0 ? excerptReply(sources, question) : noAnswerReply();
}

/** "need help", "help me", "can you help" with nothing else to go on. */
export function isVagueHelp(message: string): boolean {
  return /^\s*(?:(?:hi|hello|hey)[\s,!.]+)?(?:(?:i|we)\s+)?(?:(?:need|want)\s+(?:some\s+)?help|help(?:\s+me)?|can\s+(?:you|u)\s+help(?:\s+me)?|could\s+you\s+help(?:\s+me)?)\s*[?.!]*\s*$/i.test(
    message
  );
}

export function presenceReply(): string {
  return "Yes, I'm here and listening. What can I help you with?";
}

export function stillCancellingReply(): string {
  return "Just to be sure, do you want me to cancel that visit? Say yes to cancel it, or no to keep it.";
}

/** "are you listening", "hello?", "are you there". */
export function isPresenceCheck(message: string): boolean {
  return /\b(?:are you (?:still )?(?:listening|there|here|with me)|can you hear me|anyone there|you there)\b/i.test(message);
}

/** Confusion about Mira, not a clinic question. "why scripts", "wtf are you saying". */
export function isAside(message: string): boolean {
  return /\b(?:wtf|wth|huh|script(?:s|ed)?|confus\w*|what are you saying|are you saying|does(?:n'?t| not) make sense|don'?t understand|do not understand)\b/i.test(
    message
  );
}
