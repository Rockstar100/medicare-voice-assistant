export interface LiveDelegation {
  delegationId: string;
}

export type LiveHandling =
  | { type: "transcript"; text: string; final: boolean }
  | { type: "delegate"; delegationId: string }
  | { type: "ignore" };

/** Accept only GPT-Live client-delegation events. Realtime session fields are ignored. */
export function handleLiveEvent(event: unknown): LiveHandling {
  if (!event || typeof event !== "object") return { type: "ignore" };
  const record = event as { type?: string; delta?: string; transcript?: string; delegation?: { id?: string } };
  if (record.type === "session.input_transcript.delta" && typeof record.delta === "string") {
    return { type: "transcript", text: record.delta, final: false };
  }
  if (record.type === "session.input_transcript.done" && typeof record.transcript === "string") {
    return { type: "transcript", text: record.transcript, final: true };
  }
  if (record.type === "session.delegation.created" && record.delegation?.id) {
    return { type: "delegate", delegationId: record.delegation.id };
  }
  return { type: "ignore" };
}

export function liveSessionBody(sdp: string, instructions: string, model: string) {
  return {
    session: {
      model,
      instructions,
      delegation: { type: "client" as const },
    },
    transport: { type: "webrtc" as const, sdp },
  };
}

export function commentaryEvent(delegationId: string, content: string, eventId: string) {
  return {
    type: "session.commentary.append" as const,
    event_id: eventId,
    delegation_id: delegationId,
    content: content.slice(0, 2000),
  };
}
