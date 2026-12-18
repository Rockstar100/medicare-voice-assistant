import crypto from "crypto";
import { CLINIC, DOCTORS, VISITS, doctorById, type VisitType } from "../clinic/catalog";
import { getClinicTimezone } from "../clinic-schedule";
import type { Db } from "../db/client";
import { resolveFollowUp, searchKnowledge, type SupportingSource } from "../rag/grounded";
import { speakFacts } from "../rag/llm";
import { MIRA_FACTS } from "../prompts/receptionist";
import { askNextReply, asideReply, capabilityReply, greetingReply, identityReply, isAside, isPresenceCheck, isVagueHelp, noticeReply, presenceReply, stillCancellingReply, vagueHelpReply } from "./plain-reply";
import { claimsMissingName, dropsNameQuestion, givesMedicalAdvice, readsLikeScript, rejectedRewrite, stripInventedNow } from "./speech-guard";
import { redact } from "../security/redact";
import { formatClinicDate, formatSpokenWhen } from "../time/clinic-time";
import { casualWhen } from "../voice/say";
import { findOpening, type Opening } from "./schedule";
import {
  emptyDraft,
  interpret,
  isAboutMira,
  nextMissingQuestion,
  type Draft,
  type ProposalSnapshot,
} from "./interpret";
import { normalizeBookingTime } from "./clock";

export type Channel = "text" | "browser" | "live";

export interface TurnCard {
  kind: "proposal" | "appointment" | "handoff" | "waitlist";
  id: string;
  summary: string;
  date?: string;
  time?: string;
  doctor?: string;
  patientName?: string;
  visitType?: string;
  status: string;
}

export interface TurnResult {
  sessionId: string;
  response: string;
  sources: SupportingSource[];
  card: TurnCard | null;
  draft: Draft;
  persistence: "postgres";
  replayed?: boolean;
}

export interface TurnInput {
  sessionId?: string | null;
  message: string;
  now?: Date;
  channel?: Channel;
  idempotencyKey?: string | null;
  bookedBy?: string | null;
  details?: { patientName?: string | null; date?: string | null; time?: string | null };
  complete?: (instructions: string, user: string) => Promise<string>;
}

function titleName(value: string): string {
  return value.replace(/\S+/g, (word) => word.charAt(0).toUpperCase() + word.slice(1));
}

function applySpokenDetails(draft: Draft, details: TurnInput["details"]): void {
  if (!details) return;
  let changed = false;
  const name = details.patientName?.trim();
  if (name && titleName(name) !== draft.patientName) {
    draft.patientName = titleName(name).slice(0, 80);
    changed = true;
  }
  const date = details.date?.trim();
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date !== draft.date) {
    draft.date = date;
    changed = true;
  }
  const rawTime = details.time?.trim();
  if (rawTime) {
    const clock = normalizeBookingTime(rawTime);
    if (clock.time && clock.time !== draft.time) {
      draft.time = clock.time;
      draft.timePreference = null;
      draft.ambiguousTime = null;
      changed = true;
    } else if (!clock.time && clock.ambiguous && clock.ambiguous !== draft.ambiguousTime) {
      draft.time = null;
      draft.ambiguousTime = clock.ambiguous;
      changed = true;
    }
  }
  if (changed) {
    draft.proposal = null;
    draft.revision += 1;
  }
}

function tidyDraftClock(draft: Draft): void {
  if (!draft.time || /^\d{2}:\d{2}$/.test(draft.time)) return;
  const clock = normalizeBookingTime(draft.time);
  if (clock.time) {
    draft.time = clock.time;
    draft.ambiguousTime = null;
  } else if (clock.ambiguous) {
    draft.time = null;
    draft.ambiguousTime = clock.ambiguous;
  } else {
    draft.time = null;
  }
}

const PROPOSAL_MS = 10 * 60 * 1000;
const MAX_TURNS = 80;

interface SessionRow {
  id: string;
  created_at: Date | string;
  last_seen_at: Date | string;
  expires_at: Date | string;
  ended_at: Date | string | null;
  language: string;
  introduced: boolean;
  language_note_sent: boolean;
  last_topic: string | null;
  turn_count: number;
}

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function asDraft(value: unknown): Draft {
  const base = emptyDraft();
  if (!value || typeof value !== "object") return base;
  return { ...base, ...(value as Draft), evidence: Array.isArray((value as Draft).evidence) ? (value as Draft).evidence : [] };
}

async function recordMetric(db: Db, name: string, value = 1): Promise<void> {
  await db.query(`INSERT INTO metrics (name, value, created_at) VALUES ($1, $2, NOW())`, [name, value]);
}

function idleLimit(): number {
  return Number(process.env.SESSION_IDLE_MINUTES ?? 15) * 60_000;
}

function maxLimit(): number {
  return Number(process.env.SESSION_MAX_MINUTES ?? 60) * 60_000;
}

function detectLanguage(text: string): "en" | "hi" | "hinglish" | null {
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  const markers = /\b(haan|kal|aaj|subah|namaste|theek|thik|mujhe|chahiye|parson)\b/i.test(text);
  if (markers && /[a-z]/i.test(text)) return "hinglish";
  if (markers) return "hi";
  if (/[a-z]/i.test(text)) return "en";
  return null;
}

async function createSession(db: Db, now: Date): Promise<SessionRow> {
  const id = crypto.randomUUID();
  const expires = new Date(now.getTime() + maxLimit()).toISOString();
  const stamp = now.toISOString();
  await db.query(
    `INSERT INTO sessions (id, created_at, last_seen_at, expires_at, language)
     VALUES ($1, $2, $2, $3, 'en')`,
    [id, stamp, expires]
  );
  await db.query(`INSERT INTO booking_drafts (session_id, state, updated_at) VALUES ($1, $2::jsonb, $3)`, [
    id,
    JSON.stringify(emptyDraft()),
    stamp,
  ]);
  return {
    id,
    created_at: now.toISOString(),
    last_seen_at: now.toISOString(),
    expires_at: expires,
    ended_at: null,
    language: "en",
    introduced: false,
    language_note_sent: false,
    last_topic: null,
    turn_count: 0,
  };
}

async function readSession(db: Db, id: string): Promise<SessionRow | null> {
  const rows = await db.query<SessionRow>(`SELECT * FROM sessions WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

async function loadDraft(db: Db, sessionId: string): Promise<Draft> {
  const rows = await db.query<{ state: Draft | string }>(`SELECT state FROM booking_drafts WHERE session_id = $1`, [
    sessionId,
  ]);
  const raw = rows[0]?.state;
  if (typeof raw === "string") return asDraft(JSON.parse(raw));
  return asDraft(raw);
}

async function saveDraft(db: Db, sessionId: string, draft: Draft, now: Date): Promise<void> {
  await db.query(
    `INSERT INTO booking_drafts (session_id, state, updated_at) VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (session_id) DO UPDATE SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at`,
    [sessionId, JSON.stringify(draft), now.toISOString()]
  );
}

async function addTranscript(db: Db, sessionId: string, role: "user" | "assistant", content: string, now: Date) {
  await db.query(
    `INSERT INTO transcripts (session_id, role, content, created_at) VALUES ($1, $2, $3, $4)`,
    [sessionId, role, content.slice(0, 2000), now.toISOString()]
  );
}

async function supersedeOpen(db: Db, sessionId: string): Promise<void> {
  await db.query(`UPDATE proposals SET status = 'superseded' WHERE session_id = $1 AND status = 'open'`, [sessionId]);
}

function proposalFromOpening(draft: Draft, opening: Opening, phase: "offer" | "ready", now: Date): ProposalSnapshot {
  return {
    id: crypto.randomUUID(),
    revision: draft.revision,
    draftRevision: draft.revision,
    date: opening.date,
    time: opening.time,
    doctorId: opening.doctorId,
    doctorName: opening.doctorName,
    visitType: draft.visitType,
    durationMinutes: opening.durationMinutes,
    patientName: draft.patientName,
    phase,
    expiresAt: new Date(now.getTime() + PROPOSAL_MS).toISOString(),
  };
}

async function storeProposal(db: Db, sessionId: string, proposal: ProposalSnapshot, now: Date): Promise<void> {
  await supersedeOpen(db, sessionId);
  await db.query(
    `INSERT INTO proposals (
      id, session_id, revision, draft_revision, doctor_id, visit_type, duration_minutes,
      local_date, local_time, patient_name, phase, status, expires_at, created_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'open',$12,$13)`,
    [
      proposal.id,
      sessionId,
      proposal.revision,
      proposal.draftRevision,
      proposal.doctorId,
      proposal.visitType,
      proposal.durationMinutes,
      proposal.date,
      proposal.time,
      proposal.patientName,
      proposal.phase,
      proposal.expiresAt,
      now.toISOString(),
    ]
  );
}

export function spokenWhen(date: string, time: string): string {
  const full = formatSpokenWhen(date, time, getClinicTimezone()) ?? `${date} at ${time}`;
  const casual = casualWhen(full);
  const today = formatClinicDate(new Date());
  const tomorrow = formatClinicDate(new Date(Date.now() + 24 * 3600 * 1000));
  const clock = casual.split(" at ")[1];
  if (clock && date === today) return `today at ${clock}`;
  if (clock && date === tomorrow) return `tomorrow at ${clock}`;
  return casual;
}

function readyFacts(proposal: ProposalSnapshot): string {
  const visit = proposal.visitType ? VISITS[proposal.visitType].label : "visit";
  const name = proposal.patientName ?? "not given";
  return [
    "Offer, not booked.",
    `When: ${spokenWhen(proposal.date, proposal.time)}`,
    `Doctor: ${proposal.doctorName}`,
    `Visit: ${visit}`,
    `Patient: ${name}`,
    "Ask them to confirm before booking.",
  ].join("\n");
}

function offerFacts(proposal: ProposalSnapshot): string {
  return [
    "Suggestion, not booked.",
    `When: ${spokenWhen(proposal.date, proposal.time)}`,
    `Doctor: ${proposal.doctorName}`,
    "Ask if that time works.",
  ].join("\n");
}

const GREETING_FACTS = {
  hello: "They greeted you. You can answer a clinic question or book a visit. Do not mention the current day or clock time.",
  thanks: "They said thank you.",
  bye: `They said goodbye. Clinic phone: ${CLINIC.phone}.`,
  stop: "They asked you to stop. Say okay, no problem, and that they can ask for anything when they are ready. Do not keep booking.",
};

const ADVICE_FACTS = [
  "They asked for advice about a problem.",
  "You are not a doctor or a nurse.",
  "Do not give medical advice, a diagnosis, or a treatment.",
  "Do not ask them to describe how they feel.",
  "You can book a visit.",
  `Clinic phone: ${CLINIC.phone}.`,
].join("\n");

const CAPABILITY_FACTS = [
  MIRA_FACTS,
  "You can answer a clinic question from the notes and book, change, or cancel a visit.",
  "Do not invent a service, a price, an hour, or the current time.",
].join("\n");

const ADVICE_REFUSAL = `I can't give medical advice. I can book a visit, or you can call the front desk at ${CLINIC.phone}.`;

const EMERGENCY_FACTS = [
  "Possible emergency.",
  "Tell them to call 911 now.",
  `After-hours phone: ${CLINIC.afterHours}.`,
  "Do not diagnose.",
  "Do not book a visit.",
].join("\n");

function correctionLead(changedDate: boolean, changedTime: boolean, draft: Draft): string {
  if (!changedDate && !changedTime) return "";
  if (changedDate && draft.date) {
    const when = spokenWhen(draft.date, draft.time ?? "12:00").split(" at ")[0];
    if (!draft.time) return `The day changed to ${when}. Morning or afternoon is still needed.\n`;
    return `The day changed to ${when}.\n`;
  }
  return "The time changed.\n";
}

function isOverlap(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: string; message?: string };
  return record.code === "23P01" || (record.message ?? "").includes("appointment_overlap");
}

function newAppointmentId(): string {
  return `APT-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

async function finish(
  db: Db,
  session: SessionRow & { channelNote?: string },
  draft: Draft,
  response: string,
  now: Date,
  extra: Partial<TurnResult> & { userMessage?: string; ensureEmergency?: boolean } = {}
): Promise<TurnResult> {
  let text = response;
  if (session.channelNote) text = `${text} ${session.channelNote}`;
  if (extra.ensureEmergency && !/\b911\b/.test(text)) text = `${text} Call 911.`.trim();
  const stamp = now.toISOString();
  await db.query(
    `WITH saved AS (
       INSERT INTO booking_drafts (session_id, state, updated_at) VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (session_id) DO UPDATE SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at
     ),
     noted AS (
       INSERT INTO transcripts (session_id, role, content, created_at) VALUES ($1, 'assistant', $4, $3)
     )
     UPDATE sessions SET last_seen_at = $3, turn_count = turn_count + 1, language = $5,
       introduced = true, language_note_sent = $6, last_topic = $7 WHERE id = $1`,
    [
      session.id,
      JSON.stringify(draft),
      stamp,
      text.slice(0, 2000),
      session.language,
      session.language_note_sent,
      session.last_topic,
    ]
  );
  return {
    sessionId: session.id,
    response: text,
    sources: extra.sources ?? [],
    card: extra.card ?? null,
    draft,
    persistence: "postgres",
    replayed: extra.replayed,
  };
}

async function proposeFromDraft(
  db: Db,
  sessionId: string,
  draft: Draft,
  now: Date,
  ignoreAppointmentId?: string
): Promise<{ draft: Draft; speech: string; card: TurnCard | null }> {
  const missing = nextMissingQuestion(draft);
  const canSearch = Boolean(draft.date && (draft.time || draft.timePreference) && draft.visitType);
  if (!canSearch) {
    return { draft, speech: missing ?? "A day is still needed.", card: null };
  }
  const found = await findOpening(db, now, {
    date: draft.date!,
    time: draft.time,
    preference: draft.time ? null : draft.timePreference,
    doctorId: draft.doctorId,
    visitType: draft.visitType as VisitType,
    ignoreAppointmentId,
  });
  if (!found.ok) {
    if (found.reason === "elapsed") return { draft, speech: "That time has already passed today.", card: null };
    if (found.reason === "gap") return { draft, speech: "That clock time does not exist when the clocks change.", card: null };
    if (found.reason === "ambiguous") {
      return { draft, speech: "That hour happens twice when the clocks change. Earlier or later is still needed.", card: null };
    }
    if (found.reason === "outside") return { draft, speech: "Booking is only open for the next two weeks.", card: null };
    if (found.reason === "closed") return { draft, speech: "The clinic is closed then.", card: null };
    return { draft, speech: "There is no opening then. The desk can call them.", card: null };
  }

  const phase = !found.alternative && draft.time && draft.patientName && draft.visitType ? "ready" : "offer";
  const proposal = proposalFromOpening(draft, found.opening, phase, now);
  if (phase === "offer") {
    proposal.patientName = draft.patientName;
  }
  await storeProposal(db, sessionId, proposal, now);
  const withProposal = { ...draft, proposal, doctorId: found.opening.doctorId };
  const speech = phase === "ready" ? readyFacts(proposal) : offerFacts(proposal);
  const prefix = found.alternative ? "That time isn't open.\n" : "";
  return {
    draft: withProposal,
    speech: `${prefix}${speech}`,
    card: {
      kind: "proposal",
      id: proposal.id,
      summary: speech,
      date: proposal.date,
      time: proposal.time,
      doctor: proposal.doctorName,
      patientName: proposal.patientName ?? undefined,
      visitType: proposal.visitType ?? undefined,
      status: phase,
    },
  };
}

async function commitBooking(
  db: Db,
  sessionId: string,
  draft: Draft,
  idempotencyKey: string,
  now: Date,
  bookedBy: string | null
): Promise<{ ok: true; id: string; replayed: boolean } | { ok: false; reason: string }> {
  const proposal = draft.proposal;
  if (!proposal || proposal.phase !== "ready" || !proposal.patientName || !proposal.visitType) {
    return { ok: false, reason: "not_ready" };
  }
  if (new Date(proposal.expiresAt).getTime() <= now.getTime()) return { ok: false, reason: "expired" };
  if (proposal.draftRevision !== draft.revision) return { ok: false, reason: "stale" };

  try {
    return await db.tx(async (tx) => {
      const existing = await tx.query<{ id: string }>(
        `SELECT id FROM appointments WHERE idempotency_key = $1`,
        [idempotencyKey]
      );
      if (existing[0]) return { ok: true as const, id: existing[0].id, replayed: true };

      const locked = await tx.query<{ status: string; session_id: string; revision: number; expires_at: string }>(
        `SELECT session_id, status, revision, expires_at FROM proposals WHERE id = $1 FOR UPDATE`,
        [proposal.id]
      );
      const row = locked[0];
      if (!row || row.session_id !== sessionId || row.status !== "open" || row.revision !== proposal.revision) {
        return { ok: false as const, reason: "stale" };
      }
      if (new Date(row.expires_at).getTime() <= now.getTime()) return { ok: false as const, reason: "expired" };

      await tx.query(`SELECT doctor_id FROM doctor_locks WHERE doctor_id = $1 FOR UPDATE`, [proposal.doctorId]);
      const still = await findOpening(tx, now, {
        date: proposal.date,
        time: proposal.time,
        preference: null,
        doctorId: proposal.doctorId,
        visitType: proposal.visitType as VisitType,
      });
      if (!still.ok || still.alternative || still.opening.time !== proposal.time) {
        await recordMetric(tx, "booking_conflict");
        return { ok: false as const, reason: "conflict" };
      }

      const id = newAppointmentId();
      await tx.query(
        `INSERT INTO appointments (
          id, session_id, proposal_id, doctor_id, patient_name, phone, visit_type, reason,
          local_date, local_time, starts_at, ends_at, status, idempotency_key, created_at, booked_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'booked',$13,$14,$15)`,
        [
          id,
          sessionId,
          proposal.id,
          proposal.doctorId,
          proposal.patientName,
          draft.phone,
          proposal.visitType,
          draft.reason,
          proposal.date,
          proposal.time,
          still.opening.startsAt,
          still.opening.endsAt,
          idempotencyKey,
          now.toISOString(),
          bookedBy,
        ]
      );
      await tx.query(`UPDATE proposals SET status = 'booked' WHERE id = $1`, [proposal.id]);
      await recordMetric(tx, "booking_completed");
      return { ok: true as const, id, replayed: false };
    });
  } catch (error) {
    if (isOverlap(error)) {
      await recordMetric(db, "booking_conflict");
      return { ok: false, reason: "conflict" };
    }
    throw error;
  }
}

export async function handlePatientMessage(db: Db, input: TurnInput): Promise<TurnResult> {
  const now = input.now ?? new Date();
  const message = input.message.trim();
  if (!message) throw new Error("Message is required");
  if (message.length > 1000) throw new Error("Message is too long");

  let session = input.sessionId ? await readSession(db, input.sessionId) : null;
  let timeoutNote = "";
  if (session) {
    const idle = now.getTime() - asDate(session.last_seen_at).getTime() > idleLimit();
    const expired = session.ended_at !== null || now.getTime() > asDate(session.expires_at).getTime() || idle;
    const tooLong = session.turn_count >= MAX_TURNS;
    if (expired || tooLong) {
      await db.query(`UPDATE sessions SET ended_at = $2 WHERE id = $1 AND ended_at IS NULL`, [
        session.id,
        now.toISOString(),
      ]);
      session = null;
      timeoutNote = "The previous conversation timed out.\n";
    }
  }
  const created = !session;
  if (!session) session = await createSession(db, now);

  if (input.idempotencyKey) {
    const prior = await db.query<{ session_id: string; response: TurnResult | string }>(
      `SELECT session_id, response FROM idempotency_keys WHERE key = $1`,
      [input.idempotencyKey]
    );
    if (prior[0]) {
      if (prior[0].session_id !== session.id) throw new Error("Idempotency key belongs to another session");
      const stored = typeof prior[0].response === "string" ? JSON.parse(prior[0].response) : prior[0].response;
      return { ...stored, replayed: true };
    }
    const booked = await db.query<{ id: string }>(`SELECT id FROM appointments WHERE idempotency_key = $1`, [
      input.idempotencyKey,
    ]);
    if (booked[0]) {
      const draft = await loadDraft(db, session.id);
      return finish(db, annotate(session, input.channel, message), draft, `Status: booked.\nConfirmation: ${booked[0].id}`, now, {
        replayed: true,
        userMessage: message,
        card: {
          kind: "appointment",
          id: booked[0].id,
          summary: booked[0].id,
          status: "booked",
        },
      });
    }
  }

  const language = detectLanguage(message);
  if (language && language !== session.language && !/^(yes|ok|okay|haan)$/i.test(message)) {
    session.language = language;
  }
  const annotated = annotate(session, input.channel, message);
  let draft = created ? emptyDraft() : await loadDraft(db, session.id);
  tidyDraftClock(draft);
  (draft as Draft & { sessionId: string }).sessionId = session.id;
  await addTranscript(db, session.id, "user", message, now);
  applySpokenDetails(draft, input.details);

  const interpreted = interpret(draft, message, now);
  draft = interpreted.draft;
  (draft as Draft & { sessionId: string }).sessionId = session.id;
  if (interpreted.invalidateProposal) await supersedeOpen(db, session.id);

  const lead = `${timeoutNote}${correctionLead(interpreted.changedDate, interpreted.changedTime, draft)}`;
  let result: TurnResult;
  const speak = true;
  /** What the patient hears if the reply writer does not run. Never the desk facts. */
  let plain: string | undefined;
  let skipRewrite = false;

  const heard = { userMessage: message };
  if (interpreted.action.type === "emergency") {
    await recordMetric(db, "emergency_redirect");
    result = await finish(db, annotated, draft, `${lead}${EMERGENCY_FACTS}`, now, { ...heard, ensureEmergency: true });
  } else if (interpreted.action.type === "knowledge") {
    const query = resolveFollowUp(message, session.last_topic);
    const found = searchKnowledge(query);
    plain = noticeReply(found.sources, query);
    if (!found.enough) {
      result = await finish(db, annotated, draft, `${lead}${plain}`, now, heard);
    } else {
      annotated.last_topic = query.slice(0, 160);
      const notes = found.sources.map((source) => source.excerpt.replace(/\b[A-Z][A-Z /-]{3,}:\s*/g, "")).join("\n");
      result = await finish(db, annotated, draft, `${lead}${notes}`, now, { ...heard, sources: found.sources });
    }
  } else if (interpreted.action.type === "handoff") {
    result = await createHandoff(db, annotated, draft, interpreted.action.reason, now, lead, message);
  } else if (interpreted.action.type === "lookup") {
    result = await lookupBooking(db, annotated, draft, message, now, lead);
  } else if (interpreted.action.type === "cancel") {
    result = await startCancel(db, annotated, draft, message, now, lead, input.bookedBy ?? null);
  } else if (interpreted.action.type === "waitlist") {
    result = await createWaitlist(db, annotated, draft, now, lead, message);
  } else if (interpreted.action.type === "affirm") {
    result = await affirm(db, annotated, draft, input.idempotencyKey, now, lead, input.bookedBy ?? null, message);
  } else if (interpreted.action.type === "reschedule") {
    result = await startReschedule(db, annotated, draft, message, now, lead, input.bookedBy ?? null);
  } else if (interpreted.action.type === "advice") {
    plain = ADVICE_REFUSAL;
    result = await finish(db, annotated, draft, `${lead}${ADVICE_FACTS}`, now, heard);
  } else if (interpreted.action.type === "capability") {
    plain = capabilityReply();
    result = await finish(db, annotated, draft, `${lead}${CAPABILITY_FACTS}`, now, heard);
  } else if (interpreted.action.type === "conversation") {
    const bookingOpen = Boolean(
      draft.date || draft.time || draft.timePreference || draft.ambiguousTime || draft.proposal || draft.patientName || draft.visitType
    );
    if (isPresenceCheck(message)) {
      plain = presenceReply();
      skipRewrite = true;
      result = await finish(db, annotated, draft, `${lead}${plain}`, now, heard);
    } else if (draft.pending?.type === "cancel") {
      // A cancel is waiting for a yes. Say so plainly and do not let the writer add offers of its own.
      plain = stillCancellingReply();
      skipRewrite = true;
      result = await finish(db, annotated, draft, `${lead}${plain}`, now, heard);
    } else if (bookingOpen) {
      const missing = nextMissingQuestion(draft) ?? "The visit is not booked yet.";
      result = await finish(db, annotated, draft, `${lead}${missing}`, now, heard);
    } else if (isVagueHelp(message)) {
      plain = vagueHelpReply();
      result = await finish(db, annotated, draft, `${lead}${plain}`, now, heard);
    } else if (isAside(message)) {
      plain = asideReply();
      result = await finish(db, annotated, draft, `${lead}${plain}`, now, heard);
    } else if (isAboutMira(message)) {
      plain = identityReply();
      result = await finish(db, annotated, draft, `${lead}${plain}`, now, heard);
    } else {
      const query = resolveFollowUp(message, session.last_topic);
      const found = searchKnowledge(query);
      plain = noticeReply(found.sources, query);
      if (!found.enough) {
        result = await finish(db, annotated, draft, `${lead}${plain}`, now, heard);
      } else {
        annotated.last_topic = query.slice(0, 160);
        const notes = found.sources.map((source) => source.excerpt.replace(/\b[A-Z][A-Z /-]{3,}:\s*/g, "")).join("\n");
        result = await finish(db, annotated, draft, `${lead}${notes}`, now, { ...heard, sources: found.sources });
      }
    }
  } else if (interpreted.action.type === "greeting") {
    plain = greetingReply(interpreted.action.kind);
    result = await finish(db, annotated, draft, `${lead}${GREETING_FACTS[interpreted.action.kind]}`, now, heard);
  } else {
    const proposed = await proposeFromDraft(db, session.id, draft, now, draft.pending?.appointmentId);
    result = await finish(db, annotated, proposed.draft, `${lead}${proposed.speech}`.trim(), now, { ...heard, card: proposed.card });
  }

  let rewritten = false;
  if (input.complete && !result.replayed && speak && !skipRewrite) {
    const earlier = await db.query<{ role: string; content: string }>(
      `SELECT role, content FROM transcripts WHERE session_id = $1 ORDER BY id DESC LIMIT 8`,
      [result.sessionId]
    );
    const history = earlier
      .reverse()
      .slice(0, -1)
      .map((row) => `${row.role}: ${row.content}`)
      .join("\n");
    try {
      const spoken = (
        await input.complete(
          `${history ? `Earlier in this conversation:\n${history}\n\n` : ""}Answer the patient's last message like a friendly front-desk person. When clinic notes are included, answer only from them, in your own words, and do not mention "notes". Do not copy the wording. Keep every name, time, price, phone number, and whether a visit is booked.\n\n${result.response}`,
          message
        )
      ).trim();
      const ungrounded = (result.sources?.length ?? 0) === 0 && interpreted.action.type !== "greeting";
      const reject =
        readsLikeScript(spoken) ||
        claimsMissingName(spoken, result.draft.patientName) ||
        dropsNameQuestion(result.response, spoken) ||
        (ungrounded && plain !== undefined && rejectedRewrite(plain, spoken, message));
      if (reject && plain === undefined) plain = askNextReply(result.draft);
      if (spoken && !reject) {
        rewritten = true;
        result.response = spoken.slice(0, 600);
        await db.query(
          `UPDATE transcripts SET content = $1 WHERE id = (
             SELECT id FROM transcripts WHERE session_id = $2 AND role = 'assistant' ORDER BY id DESC LIMIT 1
           )`,
          [result.response, result.sessionId]
        );
      }
    } catch {
      // The desk decision stays if the reply writer does not answer.
    }
  }

  if (!rewritten && plain !== undefined && !result.replayed) {
    result.response = plain;
    await db.query(
      `UPDATE transcripts SET content = $1 WHERE id = (
         SELECT id FROM transcripts WHERE session_id = $2 AND role = 'assistant' ORDER BY id DESC LIMIT 1
       )`,
      [result.response, result.sessionId]
    );
  }

  if (interpreted.action.type === "greeting" || interpreted.action.type === "capability") {
    const cleaned = stripInventedNow(result.response);
    if (cleaned !== result.response) {
      result.response = cleaned;
      await db.query(
        `UPDATE transcripts SET content = $1 WHERE id = (
           SELECT id FROM transcripts WHERE session_id = $2 AND role = 'assistant' ORDER BY id DESC LIMIT 1
         )`,
        [result.response, result.sessionId]
      );
    }
  }

  if (interpreted.action.type === "advice" && rewritten && givesMedicalAdvice(result.response)) {
    result.response = ADVICE_REFUSAL;
    await db.query(
      `UPDATE transcripts SET content = $1 WHERE id = (
         SELECT id FROM transcripts WHERE session_id = $2 AND role = 'assistant' ORDER BY id DESC LIMIT 1
       )`,
      [result.response, result.sessionId]
    );
  }

  if (interpreted.action.type === "emergency" && !/\b911\b/.test(result.response)) {
    result.response = `${result.response} Call 911.`.trim();
    await db.query(
      `UPDATE transcripts SET content = $1 WHERE id = (
         SELECT id FROM transcripts WHERE session_id = $2 AND role = 'assistant' ORDER BY id DESC LIMIT 1
       )`,
      [result.response, result.sessionId]
    );
  }

  if (input.idempotencyKey) {
    await db.query(
      `INSERT INTO idempotency_keys (key, session_id, response, created_at) VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (key) DO NOTHING`,
      [input.idempotencyKey, session.id, JSON.stringify(result), now.toISOString()]
    );
  }
  return result;
}

function annotate(session: SessionRow, channel: Channel | undefined, message: string): SessionRow & { channelNote?: string } {
  const language = detectLanguage(message);
  const next = { ...session };
  if (channel === "browser" && language && language !== "en" && !session.language_note_sent) {
    next.language_note_sent = true;
    return { ...next, channelNote: "I can follow that, and spoken replies in this browser are in English." };
  }
  return next;
}

async function createHandoff(
  db: Db,
  session: SessionRow,
  draft: Draft,
  reason: string,
  now: Date,
  lead: string,
  userMessage: string
): Promise<TurnResult> {
  const id = crypto.randomUUID();
  const summary = redact(draft.evidence.slice(-3).join(" ").slice(0, 400));
  await db.query(
    `INSERT INTO handoff_tasks (id, session_id, reason, summary, status, created_at) VALUES ($1,$2,$3,$4,'open',$5)`,
    [id, session.id, reason.slice(0, 200), summary, now.toISOString()]
  );
  await recordMetric(db, "handoff_created");
  return finish(
    db,
    session,
    draft,
    `${lead}Not a live transfer. The front desk will call them back. Reference: ${id.slice(0, 8)}.`,
    now,
    { userMessage, card: { kind: "handoff", id, summary: "Callback request", status: "open" } }
  );
}

async function createWaitlist(db: Db, session: SessionRow, draft: Draft, now: Date, lead: string, userMessage: string): Promise<TurnResult> {
  const id = crypto.randomUUID();
  await db.query(
    `INSERT INTO waitlist_requests (id, session_id, patient_name, phone, note, status, created_at)
     VALUES ($1,$2,$3,$4,$5,'open',$6)`,
    [id, session.id, draft.patientName, draft.phone, "Callback if a visit opens", now.toISOString()]
  );
  return finish(db, session, draft, `${lead}A callback request was added. This is not an appointment.`, now, {
    userMessage,
    card: { kind: "waitlist", id, summary: "Callback request", status: "open" },
  });
}

async function lookupBooking(
  db: Db,
  session: SessionRow,
  draft: Draft,
  message: string,
  now: Date,
  lead: string
): Promise<TurnResult> {
  const confirmation = message.match(/\bAPT-[A-F0-9]+\b/i)?.[0]?.toUpperCase();
  const phone = draft.phone?.slice(-4);
  if (!draft.patientName || (!confirmation && !phone)) {
    return finish(db, session, draft, `${lead}The name is needed, plus the confirmation number or the last four digits of the phone.`, now, { userMessage: message });
  }
  const rows = await db.query<{
    id: string;
    patient_name: string;
    local_date: string;
    local_time: string;
    doctor_id: string;
    status: string;
    phone: string | null;
  }>(
    `SELECT id, patient_name, to_char(local_date, 'YYYY-MM-DD') AS local_date, local_time, doctor_id, status, phone
     FROM appointments
     WHERE lower(patient_name) = lower($1) AND status = 'booked'
       AND ($2::text IS NULL OR id = $2)
       AND ($3::text IS NULL OR right(phone, 4) = $3)`,
    [draft.patientName, confirmation ?? null, confirmation ? null : phone ?? null]
  );
  if (rows.length !== 1) {
    return finish(db, session, draft, `${lead}No matching visit was found.`, now, { userMessage: message });
  }
  const doctor = doctorById(rows[0].doctor_id)?.name ?? "the clinic";
  const when = spokenWhen(rows[0].local_date, rows[0].local_time.slice(0, 5));
  return finish(db, session, draft, `${lead}${rows[0].patient_name} has a visit. When: ${when}. Doctor: ${doctor}.`, now, {
    userMessage: message,
    card: {
      kind: "appointment",
      id: rows[0].id,
      summary: `${when} with ${doctor}`,
      date: rows[0].local_date,
      time: rows[0].local_time.slice(0, 5),
      doctor,
      patientName: rows[0].patient_name,
      status: "booked",
    },
  });
}

async function ownedVisits(
  db: Db,
  sessionId: string,
  bookedBy: string | null,
  appointmentId: string | null
): Promise<{ id: string; visit_type: string; patient_name: string; phone: string | null; local_date: string; local_time: string }[]> {
  return db.query(
    `SELECT id, visit_type, patient_name, phone, to_char(local_date, 'YYYY-MM-DD') AS local_date, local_time
     FROM appointments
     WHERE status = 'booked'
       AND (session_id = $1 OR ($2::text IS NOT NULL AND booked_by = $2))
       AND ($3::text IS NULL OR id = $3)`,
    [sessionId, bookedBy, appointmentId]
  );
}

function visitChoices(rows: { id: string; local_date: string; local_time: string }[]): string {
  return rows
    .map((row) => `${spokenWhen(row.local_date, row.local_time.slice(0, 5))} (${row.id})`)
    .join(", or ");
}

async function startCancel(
  db: Db,
  session: SessionRow,
  draft: Draft,
  message: string,
  now: Date,
  lead: string,
  bookedBy: string | null
): Promise<TurnResult> {
  const confirmation = message.match(/\bAPT-[A-F0-9]+\b/i)?.[0]?.toUpperCase() ?? null;
  const rows = await ownedVisits(db, session.id, bookedBy, confirmation);
  if (rows.length !== 1) {
    const which = rows.length > 1 ? `Visits: ${visitChoices(rows)}.\n` : "";
    return finish(db, session, draft, `${lead}${which}The confirmation to cancel is still needed.`, now, { userMessage: message });
  }
  draft.pending = { type: "cancel", appointmentId: rows[0].id };
  draft.proposal = null;
  const when = spokenWhen(rows[0].local_date, rows[0].local_time.slice(0, 5));
  return finish(db, session, draft, `${lead}Cancel is not done. Patient: ${rows[0].patient_name}. When: ${when}. Ask them to confirm.`, now, { userMessage: message });
}

async function startReschedule(
  db: Db,
  session: SessionRow,
  draft: Draft,
  message: string,
  now: Date,
  lead: string,
  bookedBy: string | null
): Promise<TurnResult> {
  const confirmation = message.match(/\bAPT-[A-F0-9]+\b/i)?.[0]?.toUpperCase() ?? null;
  const rows = await ownedVisits(db, session.id, bookedBy, confirmation);
  if (rows.length !== 1) {
    const which = rows.length > 1 ? `Visits: ${visitChoices(rows)}.\n` : "";
    return finish(db, session, draft, `${lead}${which}The visit to move is still needed.`, now, { userMessage: message });
  }
  draft.pending = { type: "reschedule", appointmentId: rows[0].id };
  draft.patientName = draft.patientName ?? rows[0].patient_name;
  draft.visitType = draft.visitType ?? (rows[0].visit_type as VisitType);
  draft.phone = draft.phone ?? rows[0].phone;
  if (!draft.date || (!draft.time && !draft.timePreference)) {
    return finish(db, session, draft, `${lead}A new day and time are needed before the visit can move.`, now, { userMessage: message });
  }
  const proposed = await proposeFromDraft(db, session.id, draft, now, rows[0].id);
  proposed.draft.pending = { type: "reschedule", appointmentId: rows[0].id };
  return finish(db, session, proposed.draft, `${lead}${proposed.speech}`.trim(), now, { userMessage: message, card: proposed.card });
}

async function affirm(
  db: Db,
  session: SessionRow,
  draft: Draft,
  idempotencyKey: string | null | undefined,
  now: Date,
  lead: string,
  bookedBy: string | null,
  userMessage: string
): Promise<TurnResult> {
  if (draft.pending?.type === "cancel") {
    const updated = await db.query(
      `UPDATE appointments SET status = 'cancelled'
       WHERE id = $1 AND status = 'booked'
         AND (session_id = $2 OR ($3::text IS NOT NULL AND booked_by = $3))
       RETURNING id`,
      [draft.pending.appointmentId, session.id, bookedBy]
    );
    if (updated.length === 0) {
      return finish(db, session, draft, `${lead}The visit was not cancelled. It is unchanged.`, now, { userMessage });
    }
    const cancelledId = String((updated[0] as { id?: string } | undefined)?.id ?? draft.pending.appointmentId);
    draft.pending = null;
    return finish(db, session, draft, `${lead}Status: cancelled. Confirmation: ${cancelledId}.`, now, {
      userMessage,
      card: { kind: "appointment", id: cancelledId, summary: "Cancelled", status: "cancelled" },
    });
  }

  const proposal = draft.proposal;
  if (!proposal) {
    return finish(db, session, draft, `${lead}There is no offer waiting to confirm.`, now, { userMessage });
  }
  if (new Date(proposal.expiresAt).getTime() <= now.getTime() || proposal.draftRevision !== draft.revision) {
    draft.proposal = null;
    await supersedeOpen(db, session.id);
    return finish(db, session, draft, `${lead}The offer expired.`, now, { userMessage });
  }

  if (proposal.phase === "offer") {
    draft.date = proposal.date;
    draft.time = proposal.time;
    draft.doctorId = proposal.doctorId;
    draft.timePreference = null;
    draft.ambiguousTime = null;
    draft.proposal = null;
    draft.revision += 1;
    const missing = nextMissingQuestion(draft);
    if (missing) return finish(db, session, draft, `${lead}${missing}`, now, { userMessage });
    const proposed = await proposeFromDraft(db, session.id, draft, now, draft.pending?.appointmentId);
    return finish(db, session, proposed.draft, `${lead}${proposed.speech}`.trim(), now, { userMessage, card: proposed.card });
  }

  const key = idempotencyKey || `affirm:${session.id}:${proposal.id}:${proposal.revision}`;
  if (draft.pending?.type === "reschedule") {
    const moved = await commitReschedule(db, session.id, draft, key, now, bookedBy);
    if (!moved.ok) {
      return finish(db, session, draft, `${lead}The visit was not moved. The original visit is unchanged.`, now, { userMessage });
    }
    return finish(db, session, { ...draft, proposal: null, pending: null }, `${lead}Status: booked.\nConfirmation: ${moved.id}\nWhen: ${spokenWhen(proposal.date, proposal.time)}\nDoctor: ${proposal.doctorName}`, now, {
      userMessage,
      card: appointmentCard(moved.id, proposal),
      replayed: moved.replayed,
    });
  }

  const booked = await commitBooking(db, session.id, draft, key, now, bookedBy);
  if (!booked.ok) {
    const speech =
      booked.reason === "expired" || booked.reason === "stale"
        ? "That confirmation is no longer valid."
        : "That time was just taken. It is not booked.";
    if (booked.reason === "expired" || booked.reason === "stale") draft.proposal = null;
    return finish(db, session, draft, `${lead}${speech}`, now, { userMessage });
  }
  await maybeNotify(db, session.id, booked.id, proposal, now);
  return finish(db, session, { ...draft, proposal: null, pending: null }, `${lead}Status: booked.\nConfirmation: ${booked.id}\nWhen: ${spokenWhen(proposal.date, proposal.time)}\nDoctor: ${proposal.doctorName}`, now, {
    userMessage,
    card: appointmentCard(booked.id, proposal),
    replayed: booked.replayed,
  });
}

function appointmentCard(id: string, proposal: ProposalSnapshot): TurnCard {
  return {
    kind: "appointment",
    id,
    summary: id,
    date: proposal.date,
    time: proposal.time,
    doctor: proposal.doctorName,
    patientName: proposal.patientName ?? undefined,
    visitType: proposal.visitType ?? undefined,
    status: "booked",
  };
}

async function commitReschedule(
  db: Db,
  sessionId: string,
  draft: Draft,
  idempotencyKey: string,
  now: Date,
  bookedBy: string | null
): Promise<{ ok: true; id: string; replayed: boolean } | { ok: false }> {
  const proposal = draft.proposal;
  const appointmentId = draft.pending?.appointmentId;
  if (!proposal || !appointmentId || proposal.phase !== "ready") return { ok: false };
  try {
    return await db.tx(async (tx) => {
      const replay = await tx.query<{ id: string }>(`SELECT id FROM appointments WHERE idempotency_key = $1`, [
        idempotencyKey,
      ]);
      if (replay[0]) return { ok: true as const, id: replay[0].id, replayed: true };
      await tx.query(`SELECT doctor_id FROM doctor_locks WHERE doctor_id = $1 FOR UPDATE`, [proposal.doctorId]);
      const current = await tx.query<{ id: string; doctor_id: string }>(
        `SELECT id, doctor_id FROM appointments WHERE id = $1 AND status = 'booked'
           AND (session_id = $2 OR ($3::text IS NOT NULL AND booked_by = $3)) FOR UPDATE`,
        [appointmentId, sessionId, bookedBy]
      );
      if (!current[0]) return { ok: false as const };
      if (current[0].doctor_id !== proposal.doctorId) {
        const [first, second] = [current[0].doctor_id, proposal.doctorId].sort();
        await tx.query(`SELECT doctor_id FROM doctor_locks WHERE doctor_id = $1 FOR UPDATE`, [first]);
        if (second !== first) await tx.query(`SELECT doctor_id FROM doctor_locks WHERE doctor_id = $1 FOR UPDATE`, [second]);
      }
      const still = await findOpening(tx, now, {
        date: proposal.date,
        time: proposal.time,
        preference: null,
        doctorId: proposal.doctorId,
        visitType: proposal.visitType as VisitType,
        ignoreAppointmentId: appointmentId,
      });
      if (!still.ok || still.alternative) return { ok: false as const };
      await tx.query(
        `UPDATE appointments
         SET doctor_id = $2, local_date = $3, local_time = $4, starts_at = $5, ends_at = $6, proposal_id = $7, idempotency_key = $8
         WHERE id = $1`,
        [appointmentId, proposal.doctorId, proposal.date, proposal.time, still.opening.startsAt, still.opening.endsAt, proposal.id, idempotencyKey]
      );
      await tx.query(`UPDATE proposals SET status = 'booked' WHERE id = $1`, [proposal.id]);
      return { ok: true as const, id: appointmentId, replayed: false };
    });
  } catch (error) {
    if (isOverlap(error)) return { ok: false };
    throw error;
  }
}

function notificationConfigured(channel: string): boolean {
  if (channel === "email") return Boolean(process.env.NOTIFY_EMAIL_URL);
  if (channel === "sms") return Boolean(process.env.NOTIFY_SMS_URL);
  if (channel === "whatsapp") return Boolean(process.env.NOTIFY_WHATSAPP_URL);
  return false;
}

async function maybeNotify(db: Db, sessionId: string, appointmentId: string, proposal: ProposalSnapshot, now: Date) {
  const prefs = await db.query<{ channel: string | null; opted_out: boolean; email: string | null; phone: string | null }>(
    `SELECT channel, opted_out, email, phone FROM contact_preferences WHERE session_id = $1`,
    [sessionId]
  );
  const pref = prefs[0];
  if (!pref || pref.opted_out || !pref.channel) return;
  const status = notificationConfigured(pref.channel) ? "pending" : "not_configured";
  await db.query(
    `INSERT INTO notification_jobs (id, appointment_id, channel, dedupe_key, status, payload, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$7)
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [
      crypto.randomUUID(),
      appointmentId,
      pref.channel,
      `${appointmentId}:${pref.channel}:confirmation`,
      status,
      JSON.stringify({
        appointmentId,
        when: spokenWhen(proposal.date, proposal.time),
        doctor: proposal.doctorName,
        patientName: proposal.patientName,
      }),
      now.toISOString(),
    ]
  );
}

export async function notePlaybackInterrupted(db: Db, appointmentId: string): Promise<{ status: string; response: string }> {
  const rows = await db.query<{ status: string }>(`SELECT status FROM appointments WHERE id = $1`, [appointmentId]);
  await recordMetric(db, "interrupted_turns");
  if (!rows[0] || rows[0].status !== "booked") {
    return { status: rows[0]?.status ?? "missing", response: await speakFacts("There is no booking to change.", "playback interrupted") };
  }
  return {
    status: "booked",
    response: await speakFacts("The visit is still booked. It was not cancelled.", "playback interrupted"),
  };
}

export async function setContactPreference(
  db: Db,
  sessionId: string,
  input: { channel: "email" | "sms" | "whatsapp" | null; email?: string; phone?: string; optedOut?: boolean },
  now = new Date()
): Promise<void> {
  await db.query(
    `INSERT INTO contact_preferences (session_id, email, phone, channel, opted_out, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (session_id) DO UPDATE SET email = EXCLUDED.email, phone = EXCLUDED.phone,
       channel = EXCLUDED.channel, opted_out = EXCLUDED.opted_out, updated_at = EXCLUDED.updated_at`,
    [sessionId, input.email ?? null, input.phone ?? null, input.channel, Boolean(input.optedOut), now.toISOString()]
  );
}

export function calendarIcs(appointment: {
  id: string;
  startsAt: string;
  endsAt: string;
  doctor: string;
  patientName: string;
}): string {
  const stamp = (value: string) => new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MediCare Clinic//Receptionist//EN",
    "BEGIN:VEVENT",
    `UID:${appointment.id}@medicareclinic.example`,
    `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(appointment.startsAt)}`,
    `DTEND:${stamp(appointment.endsAt)}`,
    `SUMMARY:Visit with ${appointment.doctor}`,
    `DESCRIPTION:Confirmation ${appointment.id} for ${appointment.patientName}`,
    "LOCATION:456 Market Street, Suite 200, San Francisco, CA 94103",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

export async function reviseDraft(
  db: Db,
  sessionId: string,
  patch: { patientName?: string | null; date?: string | null; time?: string | null },
  now = new Date()
): Promise<Draft> {
  const draft = await loadDraft(db, sessionId);
  if (patch.patientName !== undefined) draft.patientName = patch.patientName ? titleName(patch.patientName.trim()).slice(0, 80) : null;
  if (patch.date !== undefined) draft.date = patch.date;
  if (patch.time !== undefined) {
    const clock = patch.time?.trim() ? normalizeBookingTime(patch.time) : { time: null, ambiguous: null };
    draft.time = clock.time;
    draft.ambiguousTime = clock.ambiguous;
    if (clock.time) draft.timePreference = null;
  }
  draft.revision += 1;
  draft.proposal = null;
  await supersedeOpen(db, sessionId);
  await saveDraft(db, sessionId, draft, now);
  return draft;
}

export const DOCTOR_DIRECTORY = DOCTORS;
