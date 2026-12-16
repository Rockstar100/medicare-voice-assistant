import type { Db } from "../db/client";
import type { Draft } from "../booking/interpret";
import { handlePatientMessage } from "../booking/service";

export interface ToolRequest {
  name: string;
  arguments: Record<string, unknown>;
}

function textArg(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

async function currentDraft(db: Db, sessionId: string): Promise<Draft | null> {
  const rows = await db.query<{ state: Draft | string }>(`SELECT state FROM booking_drafts WHERE session_id = $1`, [
    sessionId,
  ]);
  const state = rows[0]?.state;
  if (!state) return null;
  return typeof state === "string" ? (JSON.parse(state) as Draft) : state;
}

/**
 * Model tool calls cannot invent a confirmation. Writes run in order and
 * only the open server proposal can be confirmed, and only after the patient said yes.
 */
export async function applyModelToolCalls(
  db: Db,
  sessionId: string,
  calls: ToolRequest[],
  userAffirmed: boolean,
  now = new Date()
): Promise<{ name: string; ok: boolean; error?: string }[]> {
  const results: { name: string; ok: boolean; error?: string }[] = [];
  for (const call of calls.slice(0, 8)) {
    if (call.name === "confirm_booking") {
      const draft = await currentDraft(db, sessionId);
      const proposalId = textArg(call.arguments.proposalId);
      const revision = call.arguments.revision;
      const matches =
        userAffirmed &&
        draft?.proposal &&
        draft.proposal.id === proposalId &&
        draft.proposal.revision === revision &&
        draft.proposal.phase === "ready" &&
        draft.proposal.draftRevision === draft.revision;
      if (!matches) {
        results.push({ name: call.name, ok: false, error: "confirmation_required" });
        continue;
      }
      await handlePatientMessage(db, { sessionId, message: "yes", now });
      results.push({ name: call.name, ok: true });
      continue;
    }

    if (call.name === "propose_appointment") {
      const draft = await currentDraft(db, sessionId);
      const date = textArg(call.arguments.date);
      const time = textArg(call.arguments.time);
      if (!draft || !date || !time || draft.date !== date || draft.time !== time) {
        results.push({ name: call.name, ok: false, error: "stale_pair" });
        continue;
      }
      results.push({ name: call.name, ok: true });
      continue;
    }

    if (
      call.name === "search_knowledge" ||
      call.name === "check_availability" ||
      call.name === "lookup_booking" ||
      call.name === "cancel_booking" ||
      call.name === "reschedule_booking" ||
      call.name === "request_human"
    ) {
      if (call.arguments.sessionId && call.arguments.sessionId !== sessionId) {
        results.push({ name: call.name, ok: false, error: "session_mismatch" });
        continue;
      }
      results.push({ name: call.name, ok: true });
      continue;
    }

    results.push({ name: call.name, ok: false, error: "unknown_tool" });
  }
  return results;
}
