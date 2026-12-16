/**
 * Server-owned booking draft.
 *
 * The model may ask to book. This module decides whether the patient's own
 * words support that request. A date from one turn is not paired with a time
 * from an unrelated later turn. "Morning" does not become 9:00. "Yes" confirms
 * only the proposal this server created.
 */

import { parseRelativeDate, normalizeTime } from "./appointment-slots";
import { extractClockTimes, extractTimeWindow, extractUserDates } from "./booking-grounding";

export const PROPOSAL_TTL_MS = 10 * 60 * 1000;

export interface BookingDraft {
  date?: string;
  time?: string;
  awaiting: "none" | "day" | "time" | "clock";
}

export interface BookingProposal {
  id: string;
  revision: number;
  patientName: string;
  date: string;
  time: string;
  reason: string;
  doctor: string;
  expiresAt: number;
  appointmentId?: string;
}

export interface BookingState {
  utterances: string[];
  draft: BookingDraft;
  proposal: BookingProposal | null;
  revision: number;
}

export type BookingEffect =
  | { type: "chat" }
  | { type: "ready" }
  | { type: "confirm"; proposal: BookingProposal }
  | { type: "ask"; prompt: "day" | "time" | "clock" | "which" | "expired" };

const AGREEMENTS = new Set([
  "yes",
  "yeah",
  "yep",
  "yup",
  "sure",
  "ok",
  "okay",
  "that works",
  "that works for me",
  "book it",
  "go ahead",
  "sounds good",
  "please do",
  "yes please",
  "yes that works",
  "yeah that works",
]);

export function emptyBookingState(): BookingState {
  return {
    utterances: [],
    draft: { awaiting: "none" },
    proposal: null,
    revision: 0,
  };
}

export function isAffirmative(text: string): boolean {
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/g, "")
    .replace(/\s+/g, " ");
  return AGREEMENTS.has(normalized);
}

function isBookingIntent(text: string): boolean {
  return /\b(book|appointment|schedule)\b/i.test(text);
}

export function applyBookingTurn(
  state: BookingState,
  message: string,
  now: number
): { state: BookingState; effect: BookingEffect } {
  const next: BookingState = {
    utterances: [...state.utterances, message],
    draft: { ...state.draft },
    proposal: state.proposal,
    revision: state.revision,
  };

  if (isAffirmative(message)) {
    if (!next.proposal) {
      return { state: next, effect: { type: "chat" } };
    }
    if (!next.proposal.appointmentId && next.proposal.expiresAt <= now) {
      next.proposal = null;
      next.draft = { awaiting: "day" };
      return { state: next, effect: { type: "ask", prompt: "expired" } };
    }
    return { state: next, effect: { type: "confirm", proposal: next.proposal } };
  }

  const dates = [...extractUserDates(message)];
  const times = [...extractClockTimes(message)];
  const window = extractTimeWindow(message);

  const dropProposal = () => {
    if (next.proposal && !next.proposal.appointmentId) {
      next.proposal = null;
      next.revision += 1;
    }
  };

  if (dates.length > 1 || times.length > 1) {
    dropProposal();
    next.draft = { awaiting: "none" };
    return { state: next, effect: { type: "ask", prompt: "which" } };
  }

  if (dates.length === 1 && times.length === 1) {
    dropProposal();
    next.draft = { date: dates[0], time: times[0], awaiting: "none" };
    return { state: next, effect: { type: "ready" } };
  }

  if (dates.length === 1) {
    dropProposal();
    next.draft = { date: dates[0], awaiting: "time" };
    return { state: next, effect: { type: "ask", prompt: "time" } };
  }

  if (times.length === 1) {
    if (state.draft.awaiting === "time" && state.draft.date) {
      dropProposal();
      next.draft = { date: state.draft.date, time: times[0], awaiting: "none" };
      return { state: next, effect: { type: "ready" } };
    }
    dropProposal();
    next.draft = { awaiting: "day" };
    return { state: next, effect: { type: "ask", prompt: "day" } };
  }

  if (window && !next.proposal?.appointmentId) {
    dropProposal();
    next.draft = {
      date: state.draft.awaiting === "time" ? state.draft.date : undefined,
      awaiting: "clock",
    };
    return { state: next, effect: { type: "ask", prompt: "clock" } };
  }

  if (isBookingIntent(message) && !state.proposal) {
    next.draft = { awaiting: "day" };
    return { state: next, effect: { type: "ask", prompt: "day" } };
  }

  if (state.draft.awaiting === "time" || state.draft.awaiting === "clock") {
    next.draft = { awaiting: "none" };
    if (next.proposal && !next.proposal.appointmentId) next.proposal = null;
  }

  return { state: next, effect: { type: "chat" } };
}

/** The tool's date and time must be the draft the server built from this session. */
export function toolMatchesDraft(
  state: BookingState,
  args: { patientName?: string; date?: string; time?: string; reason?: string }
): boolean {
  if (!state.draft.date || !state.draft.time) return false;
  if (!args.patientName || !args.date || !args.time || !args.reason) return false;
  if (/\b(morning|afternoon|evening)\b/i.test(args.time) && !/\d/.test(args.time)) return false;

  const date = parseRelativeDate(args.date);
  const time = normalizeTime(args.time);
  if (date !== state.draft.date || time !== state.draft.time) return false;

  const said = state.utterances.join("\n").toLowerCase();
  return (
    said.includes(args.patientName.trim().toLowerCase()) &&
    said.includes(args.reason.trim().toLowerCase())
  );
}
