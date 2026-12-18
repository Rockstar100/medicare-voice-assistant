import { parseRelativeDate } from "../appointment-slots";
import { addDays, getClinicNow } from "../clinic-schedule";
import { DOCTORS, type Daypart, type VisitType } from "../clinic/catalog";
import { extractClock } from "./clock";

export { extractClock, normalizeBookingTime } from "./clock";

export interface ProposalSnapshot {
  id: string;
  revision: number;
  draftRevision: number;
  date: string;
  time: string;
  doctorId: string;
  doctorName: string;
  visitType: VisitType | null;
  durationMinutes: number;
  patientName: string | null;
  phase: "offer" | "ready";
  expiresAt: string;
}

export interface PendingAction {
  type: "cancel" | "reschedule";
  appointmentId: string;
}

export interface Draft {
  revision: number;
  patientName: string | null;
  phone: string | null;
  doctorId: string | null;
  visitType: VisitType | null;
  date: string | null;
  time: string | null;
  timePreference: Daypart | null;
  ambiguousTime: string | null;
  reason: string | null;
  proposal: ProposalSnapshot | null;
  pending: PendingAction | null;
  evidence: string[];
}

export type TurnAction =
  | { type: "emergency" }
  | { type: "knowledge" }
  | { type: "handoff"; reason: string }
  | { type: "lookup" }
  | { type: "cancel" }
  | { type: "reschedule" }
  | { type: "waitlist" }
  | { type: "affirm" }
  | { type: "greeting"; kind: "hello" | "thanks" | "bye" | "stop" }
  | { type: "conversation" }
  | { type: "advice" }
  | { type: "capability" }
  | { type: "scheduling" };

export interface Interpretation {
  draft: Draft;
  action: TurnAction;
  invalidateProposal: boolean;
  changedDate: boolean;
  changedTime: boolean;
}

const AFFIRMATIVES = new Set([
  "yes",
  "yeah",
  "yep",
  "yup",
  "sure",
  "ok",
  "okay",
  "that works",
  "that works for me",
  "sounds good",
  "book it",
  "please book it",
  "please book",
  "go ahead",
  "confirm",
  "please do",
  "do it",
  "haan",
  "haan ji",
  "theek hai",
  "thik hai",
  "yes please",
]);

const HINDI_DAYS: [RegExp, string][] = [
  [/\b(somvar|somvaar|somwar)\b/gi, "monday"],
  [/\b(mangalvar|mangalvaar)\b/gi, "tuesday"],
  [/\b(budhvar|budhvaar|budhwar)\b/gi, "wednesday"],
  [/\b(guruvar|guruvaar|brihaspativar)\b/gi, "thursday"],
  [/\b(shukravar|shukravaar)\b/gi, "friday"],
  [/\b(shanivar|shanivaar)\b/gi, "saturday"],
  [/\b(ravivar|ravivaar|itvar)\b/gi, "sunday"],
];

export function emptyDraft(): Draft {
  return {
    revision: 0,
    patientName: null,
    phone: null,
    doctorId: null,
    visitType: null,
    date: null,
    time: null,
    timePreference: null,
    ambiguousTime: null,
    reason: null,
    proposal: null,
    pending: null,
    evidence: [],
  };
}

export function acceptsPair(draft: Draft, date: string, time: string): boolean {
  return draft.date === date && draft.time === time;
}

export function isAffirmative(text: string): boolean {
  const normalized = text.trim().toLowerCase().replace(/[.!]+$/g, "").trim();
  return AFFIRMATIVES.has(normalized);
}

function titleCase(value: string): string {
  return value.replace(/\S+/g, (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
}

function extractName(text: string): string | null {
  const match = text.match(
    /\b(?:my name is|this is|i am|i'm|name's|patient is)\s+([a-z][a-z'’-]+(?:\s+[a-z][a-z'’-]+){0,3})/i
  );
  if (!match) return null;
  if (/^(interested|looking|calling|here|good|fine|trying|hoping|wondering)\b/i.test(match[1])) {
    return null;
  }
  return titleCase(match[1]);
}

const NOT_NAMES = new Set(
  (
    "yes no yeah yep yup nope ok okay sure stop hi hello hey thanks thank please help book visit appointment " +
    "today tomorrow tonight morning afternoon evening noon now later " +
    "monday tuesday wednesday thursday friday saturday sunday " +
    "january february march april may june july august september october november december " +
    "sick cough cold fever follow up followup physical annual new patient telemedicine telehealth virtual video " +
    "what when why how who where which not none nothing cancel change again wait hmm um umm uh idk maybe fine good great cool " +
    "you me my myself it this that there script scripts wtf what ai bot human time slot doctor"
  ).split(" ")
);
const TITLES = new Set(["dr", "mr", "mrs", "ms", "mx", "miss"]);

/** A plain reply such as "Parveen" or "sam patel", used only right after Mira asks who the visit is for. */
function bareName(text: string): string | null {
  const trimmed = text.trim().replace(/[.!,]+$/g, "");
  if (!/^[a-z][a-z'’.-]*(?:\s+[a-z][a-z'’.-]*){0,3}$/i.test(trimmed)) return null;
  const words = trimmed.split(/\s+/);
  const core = TITLES.has(words[0].toLowerCase().replace(/\./g, "")) ? words.slice(1) : words;
  if (core.length === 0) return null;
  for (const word of core) {
    const plain = word.toLowerCase().replace(/[.']/g, "");
    if (plain.length < 2 || NOT_NAMES.has(plain)) return null;
  }
  return titleCase(trimmed);
}

function nameIsNext(draft: Draft): boolean {
  return Boolean(draft.date && (draft.time || draft.timePreference) && draft.visitType && !draft.patientName && !draft.ambiguousTime);
}

function extractPhone(text: string): string | null {
  const match = text.match(/\b(\d{3})[-.\s]?(\d{3})[-.\s]?(\d{4})\b/);
  return match ? `${match[1]}${match[2]}${match[3]}` : null;
}

function extractDoctor(text: string): string | null {
  for (const doctor of DOCTORS) {
    if (doctor.pattern.test(text)) return doctor.id;
  }
  return null;
}

function extractVisit(text: string): VisitType | null {
  const lower = text.toLowerCase();
  if (/\bnew patient\b/.test(lower)) return "new_patient";
  if (/\b(annual physical|physical)\b/.test(lower)) return "annual_physical";
  if (/\bfollow[- ]?up\b/.test(lower)) return "follow_up";
  if (/\b(telemedicine|telehealth|video visit|virtual)\b/.test(lower)) return "telemedicine";
  if (/\b(sick|cough|cold|fever)\b/.test(lower)) return "sick";
  return null;
}

interface Indexed<T> {
  index: number;
  value: T;
}

function lastMatch<T>(items: Indexed<T>[]): T | null {
  if (items.length === 0) return null;
  return items.sort((a, b) => a.index - b.index)[items.length - 1].value;
}

export function extractDate(text: string, now: Date): string | null {
  const today = getClinicNow(now).date;
  const found: Indexed<string>[] = [];
  const lower = text.toLowerCase();

  if (/\b(parson|parso|day after tomorrow)\b/i.test(text)) {
    const index = lower.search(/\b(parson|parso|day after tomorrow)\b/);
    found.push({ index, value: addDays(today, 2) });
  }

  for (const word of ["today", "tomorrow", "aaj", "kal"]) {
    const pattern = new RegExp(`\\b${word}\\b`, "gi");
    for (const match of text.matchAll(pattern)) {
      const phrase = word === "aaj" ? "today" : word === "kal" ? "tomorrow" : word;
      const parsed = parseRelativeDate(phrase, now);
      if (parsed && match.index !== undefined) found.push({ index: match.index, value: parsed });
    }
  }

  for (const match of text.matchAll(/\bnext\s+(?:week\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi)) {
    const parsed = parseRelativeDate(match[0], now);
    if (parsed && match.index !== undefined) found.push({ index: match.index, value: parsed });
  }

  for (const [pattern, english] of HINDI_DAYS) {
    for (const match of text.matchAll(pattern)) {
      const parsed = parseRelativeDate(english, now);
      if (parsed && match.index !== undefined) found.push({ index: match.index, value: parsed });
    }
  }

  for (const match of text.matchAll(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi)) {
    if (match.index !== undefined && text.slice(Math.max(0, match.index - 5), match.index).toLowerCase().includes("next")) {
      continue;
    }
    const parsed = parseRelativeDate(match[0], now);
    if (parsed && match.index !== undefined) found.push({ index: match.index, value: parsed });
  }

  for (const match of text.matchAll(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\s+\d{1,2}(?:st|nd|rd|th)?\b/gi
  )) {
    const parsed = parseRelativeDate(match[0], now);
    if (parsed && match.index !== undefined) found.push({ index: match.index, value: parsed });
  }

  for (const match of text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)) {
    const parsed = parseRelativeDate(match[0], now);
    if (parsed && match.index !== undefined) found.push({ index: match.index, value: parsed });
  }

  for (const match of text.matchAll(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g)) {
    const parsed = parseRelativeDate(match[0], now);
    if (parsed && match.index !== undefined) found.push({ index: match.index, value: parsed });
  }

  return lastMatch(found);
}

function isClinicQuestion(text: string): boolean {
  const lower = text.toLowerCase();
  const clinic = /\b(price|prices|pricing|cost|costs|how much|charge|charges|copay|co-pay|self-pay|insurance|hours|open|closed|policy|located|address|accept|phone|parking|doctor|physician|fee)\b/.test(lower);
  const acts = /\b(book|schedule me|appointment for|reschedule|cancel my|i want to come|i need to come)\b/.test(lower);
  return clinic && !acts;
}

export function isAboutMira(text: string): boolean {
  return /\b(?:what|who)\s+are\s+(?:you|u)\b|\bare\s+(?:you|u)\s+(?:an?\s+)?(?:ai|bot|robot|human|real(?:\s+person)?|mira)\b|\bare\s+u\s+(?:an?\s+)?ai\b|\byour name\b|\b(?:an?\s+)?(?:ai|bot|robot)\b/i.test(
    text
  );
}

export function asksForMedicalAdvice(text: string): boolean {
  return /\b(advice|advise|advi[cs]e|diagnos\w*|symptoms?|medications?|medicines?|treatments?|prescri\w*|what should i take|my problems?)\b/i.test(text);
}

export function asksWhatMiraCanDo(text: string): boolean {
  return /\bwhat can (?:you|u|yo) do\b|\bwhat do (?:you|u|yo) do\b|\bhow can (?:you|u|yo) help\b/i.test(text);
}

function mentionsBooking(text: string): boolean {
  return /\b(book|appointment|schedule|visit|come in|see (?:a |the )?doctor)\b/i.test(text);
}

function isEmergency(text: string): boolean {
  return /\b(chest pain|can'?t breathe|cannot breathe|suicid|stroke|unconscious|severe bleeding|heart attack|not breathing)\b/i.test(text);
}

const CONFIRM_LEAD = "(?:(?:yes|yeah|yep|yup|ok|okay|sure|please|just|and)[\\s,]+)*";
const CONFIRM_TAIL = "(?:\\s+(?:and|it|that|this|now|please|do|the (?:visit|appointment)))*";
const CONFIRM_CANCEL = new RegExp(`^\\s*${CONFIRM_LEAD}(?:go ahead|do it|confirm|cancel)${CONFIRM_TAIL}(?:\\s+(?:go ahead|do it|cancel))*${CONFIRM_TAIL}[\\s.!]*$`, "i");
const CONFIRM_BOOK = new RegExp(`^\\s*${CONFIRM_LEAD}(?:go ahead|do it|confirm|book)${CONFIRM_TAIL}(?:\\s+(?:go ahead|do it|book))*${CONFIRM_TAIL}[\\s.!]*$`, "i");

/** "go ahead cancel it now" while a cancel (or an offer) is waiting for a yes. */
function confirmsWaitingAction(draft: Draft, text: string): boolean {
  if (draft.pending?.type === "cancel") return CONFIRM_CANCEL.test(text);
  if (draft.proposal && !draft.pending) return CONFIRM_BOOK.test(text);
  return false;
}

function isStop(text: string): boolean {
  return /^\s*(?:stop(?: it| that| talking)?|never ?mind|forget it|quit|enough|that'?s all)\s*[.!?]*\s*$/i.test(text);
}

function greetingKind(text: string): "hello" | "thanks" | "bye" | null {
  const trimmed = text.trim().toLowerCase().replace(/[!.,?]+$/g, "").replace(/\s+/g, " ");
  if (/^(?:thanks|thank you|thankyou|ok thanks)$/.test(trimmed)) return "thanks";
  if (/^(?:bye|goodbye|good night|see you)$/.test(trimmed)) return "bye";
  if (/^(?:hi|hello|hey|hiya|howdy|good morning|good afternoon|good evening|namaste|namaskar|salaam|salam|how are you|how's it going|hows it going)(?: there)?$/.test(trimmed)) {
    return "hello";
  }
  return null;
}

export function nextMissingQuestion(draft: Draft): string | null {
  if (draft.ambiguousTime) return "Morning or afternoon is still needed. Which do you want?";
  if (!draft.date) return "A day is still needed. What day works?";
  if (!draft.time && !draft.timePreference) return "A time is still needed. What time works?";
  if (!draft.visitType) return "The visit type is still needed: follow-up, sick visit, or physical. Which is it?";
  if (!draft.patientName) return "The patient's name is still needed. Who is the visit for?";
  return null;
}

export function interpret(draft: Draft, text: string, now: Date): Interpretation {
  const next: Draft = {
    ...draft,
    evidence: [...draft.evidence, text.trim().slice(0, 240)].slice(-6),
    proposal: draft.proposal ? { ...draft.proposal } : null,
  };

  if (isEmergency(text)) {
    return { draft: next, action: { type: "emergency" }, invalidateProposal: false, changedDate: false, changedTime: false };
  }
  if (isStop(text)) {
    // Backing out also drops a cancel that was waiting for a yes, so a later "yes" cannot cancel it.
    if (next.pending?.type === "cancel") next.pending = null;
    return { draft: next, action: { type: "greeting", kind: "stop" }, invalidateProposal: false, changedDate: false, changedTime: false };
  }
  if (confirmsWaitingAction(draft, text)) {
    return { draft: next, action: { type: "affirm" }, invalidateProposal: false, changedDate: false, changedTime: false };
  }
  const greeting = greetingKind(text);
  const bookingStarted = Boolean(
    draft.date ||
      draft.time ||
      draft.timePreference ||
      draft.visitType ||
      draft.patientName ||
      draft.phone ||
      draft.doctorId ||
      draft.proposal ||
      draft.pending
  );
  if (greeting && !bookingStarted) {
    return {
      draft: next,
      action: { type: "greeting", kind: greeting },
      invalidateProposal: false,
      changedDate: false,
      changedTime: false,
    };
  }
  if (isClinicQuestion(text)) {
    return { draft: next, action: { type: "knowledge" }, invalidateProposal: false, changedDate: false, changedTime: false };
  }
  if (isAboutMira(text)) {
    return { draft: next, action: { type: "conversation" }, invalidateProposal: false, changedDate: false, changedTime: false };
  }
  if (asksForMedicalAdvice(text) && !mentionsBooking(text)) {
    return { draft: next, action: { type: "advice" }, invalidateProposal: false, changedDate: false, changedTime: false };
  }
  if (asksWhatMiraCanDo(text) && !mentionsBooking(text)) {
    return { draft: next, action: { type: "capability" }, invalidateProposal: false, changedDate: false, changedTime: false };
  }
  if (/\b(?:what|how) about\b/i.test(text) && !mentionsBooking(text)) {
    return { draft: next, action: { type: "conversation" }, invalidateProposal: false, changedDate: false, changedTime: false };
  }
  const date = extractDate(text, now);
  const clock = extractClock(text);
  const spokenName = extractName(text);
  const phone = extractPhone(text);
  const doctorId = extractDoctor(text);
  const visitType = extractVisit(text);
  const name =
    spokenName ??
    (nameIsNext(draft) && !date && !clock.time && !clock.preference && !clock.ambiguous && !visitType && !doctorId && !isAffirmative(text)
      ? bareName(text)
      : null);
  let changedDate = false;
  let changedTime = false;

  if (date && date !== next.date) {
    changedDate = next.date !== null;
    next.date = date;
  }
  if (clock.time && clock.time !== next.time) {
    changedTime = next.time !== null || next.timePreference !== null;
    next.time = clock.time;
    next.ambiguousTime = null;
  } else if (clock.ambiguous && !clock.time) {
    next.ambiguousTime = clock.ambiguous;
    next.time = null;
    changedTime = true;
  }
  if (!clock.time && clock.preference) {
    next.timePreference = clock.preference;
    if (next.time) {
      next.time = null;
      changedTime = true;
    }
  }
  if (name) next.patientName = name;
  if (phone) next.phone = phone;
  if (doctorId) next.doctorId = doctorId;
  if (visitType) {
    next.visitType = visitType;
    next.reason = next.reason ?? visitType;
  }

  const schedulingChange = changedDate || changedTime || Boolean(doctorId || visitType || name);
  if (schedulingChange && next.proposal) {
    next.proposal = null;
    next.pending = next.pending?.type === "reschedule" ? next.pending : null;
  }
  if (schedulingChange) next.revision += 1;

  if (/\b(talk to (a )?(human|person|someone|receptionist|staff)|real person|representative|transfer me|front desk)\b/i.test(text)) {
    return {
      draft: next,
      action: { type: "handoff", reason: "Patient asked for a person" },
      invalidateProposal: schedulingChange && Boolean(draft.proposal),
      changedDate,
      changedTime,
    };
  }
  if (/\b(look up|find my appointment|confirmation number|what time is my)\b/i.test(text)) {
    return { draft: next, action: { type: "lookup" }, invalidateProposal: false, changedDate, changedTime };
  }
  if (/\b(wait\s?list|waiting list|call me if something opens)\b/i.test(text)) {
    return { draft: next, action: { type: "waitlist" }, invalidateProposal: false, changedDate, changedTime };
  }
  if (/\b(cancel my|cancel the appointment|call off my)\b/i.test(text)) {
    return { draft: next, action: { type: "cancel" }, invalidateProposal: schedulingChange, changedDate, changedTime };
  }
  if (/\b(reschedule|move (my |the )?appointment|change my appointment)\b/i.test(text)) {
    return { draft: next, action: { type: "reschedule" }, invalidateProposal: true, changedDate, changedTime };
  }
  const bookingWordForCancel = draft.pending?.type === "cancel" && /\bbook\b/i.test(text);
  if (isAffirmative(text) && !schedulingChange && !bookingWordForCancel) {
    return { draft: next, action: { type: "affirm" }, invalidateProposal: false, changedDate: false, changedTime: false };
  }

  const slotSignal = Boolean(date || clock.time || clock.preference || clock.ambiguous || name || phone || doctorId || visitType);
  if (!slotSignal && !mentionsBooking(text)) {
    return { draft: next, action: { type: "conversation" }, invalidateProposal: false, changedDate, changedTime };
  }

  return {
    draft: next,
    action: { type: "scheduling" },
    invalidateProposal: schedulingChange && Boolean(draft.proposal),
    changedDate,
    changedTime,
  };
}
