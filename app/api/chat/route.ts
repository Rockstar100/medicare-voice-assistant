import { NextRequest, NextResponse } from "next/server";
import { retrieveRelevantContext } from "@/lib/rag/vector-store";
import { generateResponse, Message } from "@/lib/rag/llm";
import {
  parseRelativeDate,
  normalizeTime,
  isSlotAvailable,
  isPastDate,
  getClinicToday,
  getClockMs,
  bookSlot,
  findAlternativeSlots,
  lookupSlot,
} from "@/lib/appointment-slots";
import { applyBookingTurn, toolMatchesDraft, type BookingProposal, type BookingState } from "@/lib/booking-turn";
import { getBookingState, saveBookingState } from "@/lib/booking-sessions";
import { formatBookedSlot } from "@/lib/format-slot";
import { CLINIC_TIMEZONE } from "@/lib/clinic-schedule";
import { isSession, requirePermission } from "@/lib/auth/guard";
import { checkRateLimit, tooManyRequests } from "@/lib/rate-limit";

const RATE_LIMIT = { name: "chat", limit: 20, windowMs: 60_000 };

function getSystemPrompt(): string {
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-US', {
    timeZone: CLINIC_TIMEZONE,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const timeStr = now.toLocaleTimeString('en-US', {
    timeZone: CLINIC_TIMEZONE,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });

  return `You are a helpful voice assistant for MediCare Clinic, a healthcare facility in San Francisco.

Current date and time: ${dateStr} at ${timeStr}

Your role:
- Answer questions about the clinic's services, hours, pricing, insurance, and policies
- Help patients book appointments
- Provide information in a warm, professional, and concise manner
- Keep responses SHORT and conversational (2-3 sentences max) since this is a voice conversation
- If you don't know something, say so and offer to transfer to a human staff member
- Always ground your answers in the provided context from the knowledge base

Voice conversation guidelines:
- Use natural, spoken language (avoid bullet points or long lists)
- Keep answers brief and to the point
- Use phrases like "Let me help you with that" or "I'd be happy to assist"
- If asked to do something you can't do, offer alternatives or human handoff

Important for appointment booking:
- ONLY use date/time information the patient explicitly provides
- If patient says "I want to book" without date/time, ASK for them - don't make them up
- Appointments can be booked from today through the next 14 days, in 30-minute slots during clinic hours
- Never invent or assume dates like "tomorrow" or times like "morning" unless patient said those exact words
- If you're unsure whether the patient provided date/time, ASK rather than guessing

Important:
- Only answer based on the provided context
- Don't make up information about services, pricing, or policies
- If unsure, say "I don't have that specific information, but I can transfer you to our front desk staff"`;
}

const TOOLS = [
  {
    type: "function",
    function: {
      name: "book_appointment",
      description:
        "Book an appointment for the patient at MediCare Clinic. ALL fields (patientName, date, time, reason) are REQUIRED. Only call this when you have collected all required information from the patient. Ask for missing information rather than making assumptions.",
      parameters: {
        type: "object",
        properties: {
          patientName: {
            type: "string",
            description: "Patient's full name (REQUIRED - ask if not provided)",
          },
          date: {
            type: "string",
            description:
              "Specific date for the appointment in YYYY-MM-DD format, or relative date like 'tomorrow', 'Monday', 'next Friday' (REQUIRED)",
          },
          time: {
            type: "string",
            description:
              "Specific time for the appointment like '2pm', '10:30am', or general time like 'morning', 'afternoon' (REQUIRED)",
          },
          reason: {
            type: "string",
            description:
              "Reason for the appointment like 'annual physical', 'sick visit', 'follow-up' (REQUIRED)",
          },
        },
        required: ["patientName", "date", "time", "reason"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "transfer_to_human",
      description: "Transfer the caller to a human staff member",
      parameters: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            description: "Reason for the transfer",
          },
        },
        required: ["reason"],
      },
    },
  },
];

interface ToolCall {
  id: string;
  type: string;
  function: {
    name: string;
    arguments: string;
  };
}

const MAX_MESSAGE_LENGTH = 1000;
const SESSION_COOKIE = "medicare_session";

function readSessionId(request: NextRequest): string {
  const existing = request.cookies.get(SESSION_COOKIE)?.value;
  if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
  return crypto.randomUUID();
}

function jsonWithSession(sessionId: string, body: unknown, status = 200) {
  const response = NextResponse.json(body, { status });
  response.cookies.set(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
  return response;
}

function askFor(prompt: "day" | "time" | "clock" | "which" | "expired", state: BookingState): string {
  if (prompt === "day") return "Sure. What day would work for you?";
  if (prompt === "expired") return "That offer expired. What day would work for you?";
  if (prompt === "which") return "Which day and time did you mean?";
  if (prompt === "clock") {
    return "Morning or afternoon is a preference, not a time I can book. What time would work?";
  }
  if (state.draft.date) {
    const label = formatBookedSlot(state.draft.date, "12:00").dateLabel;
    return `${label}. What time would work for you?`;
  }
  return "What time would work for you?";
}

function offerSentence(proposal: BookingProposal): string {
  const when = formatBookedSlot(proposal.date, proposal.time);
  return `There's an opening with ${proposal.doctor} on ${when.dateLabel} at ${when.timeLabel}, for ${proposal.patientName}. Shall I book it?`;
}

export async function POST(request: NextRequest) {
  const auth = requirePermission(request, "chat");
  if (!isSession(auth)) return auth;

  const limit = checkRateLimit(request, RATE_LIMIT);
  if (!limit.allowed) {
    return tooManyRequests(limit.retryAfterSeconds);
  }

  try {
    const { message, conversationHistory } = await request.json();

    if (!message || typeof message !== "string") {
      return NextResponse.json({ error: "Message is required" }, { status: 400 });
    }
    if (message.length > MAX_MESSAGE_LENGTH) {
      return NextResponse.json({ error: "Message is too long" }, { status: 400 });
    }

    // Log only metadata. Messages and booking details can contain personal health information.
    const sessionId = readSessionId(request);
    const bookingState = applyBookingTurn(getBookingState(sessionId), message, getClockMs());
    saveBookingState(sessionId, bookingState.state);

    if (bookingState.effect.type === "ask") {
      return jsonWithSession(sessionId, {
        response: askFor(bookingState.effect.prompt, bookingState.state),
        sources: [],
        actionTaken: null,
      });
    }

    if (bookingState.effect.type === "confirm") {
      const proposal = bookingState.effect.proposal;
      if (!proposal.appointmentId) {
        if (!isSlotAvailable(proposal.date, proposal.time)) {
          bookingState.state.proposal = null;
          saveBookingState(sessionId, bookingState.state);
          return jsonWithSession(sessionId, {
            response: "That time is no longer available. What day would work instead?",
            sources: [],
            actionTaken: null,
          });
        }
        const booked = bookSlot(
          proposal.date,
          proposal.time,
          proposal.patientName,
          proposal.reason,
          auth.userId
        );
        if (!booked.success || !booked.appointmentId) {
          return jsonWithSession(sessionId, {
            response: "I could not confirm that booking. What day would work instead?",
            sources: [],
            actionTaken: null,
          });
        }
        proposal.appointmentId = booked.appointmentId;
        bookingState.state.proposal = proposal;
        saveBookingState(sessionId, bookingState.state);
      }

      return jsonWithSession(sessionId, {
        response: "You're booked. Your confirmation is on screen.",
        sources: [],
        actionTaken: {
          type: "appointment",
          data: {
            patientName: proposal.patientName,
            date: proposal.date,
            time: proposal.time,
            reason: proposal.reason,
            doctor: proposal.doctor,
            bookingId: proposal.appointmentId,
          },
        },
      });
    }

    console.log("Chat request:", {
      messageLength: message.length,
      historyLength: conversationHistory?.length || 0,
    });

    const relevantDocs = await retrieveRelevantContext(message, 3);
    const context = relevantDocs.map((doc) => doc.content).join("\n\n");
    const sources = [...new Set(relevantDocs.map((doc) => doc.source))];

    console.log("Retrieved sources:", sources);

    // Limit conversation history to last 10 turns (20 messages)
    const boundedHistory: Message[] = (conversationHistory || []).slice(-20);

    const { response, toolCalls } = await generateResponse(
      getSystemPrompt(),
      message,
      context,
      TOOLS,
      boundedHistory
    );

    console.log("Model result:", {
      responseLength: response?.length || 0,
      toolCalls: (toolCalls || []).map((call) => (call as ToolCall).function?.name),
    });

    let finalResponse = response;
    let actionTaken: { type: string; data: Record<string, string> } | null = null;

    if (toolCalls && toolCalls.length > 0) {
      const toolCall = toolCalls[0] as ToolCall;
      const functionName = toolCall.function.name;
      const args = JSON.parse(toolCall.function.arguments) as Record<string, string>;

      if (functionName === "book_appointment") {
        // Validate all required fields are present
        if (!args.patientName || !args.date || !args.time || !args.reason) {
          const missing: string[] = [];
          if (!args.patientName) missing.push("your name");
          if (!args.date) missing.push("preferred date");
          if (!args.time) missing.push("preferred time");
          if (!args.reason) missing.push("reason for visit");

          finalResponse = `I need a bit more information to book your appointment. Could you please provide ${missing.join(", ")}?`;
        } else if (!toolMatchesDraft(bookingState.state, args)) {
          finalResponse =
            "I want to make sure I book the right time for you. What date and time would you prefer for your appointment?";
        } else {
          // Parse date and time
          const concreteDate = parseRelativeDate(args.date);
          const concreteTime = normalizeTime(args.time);

          if (!concreteDate || !concreteTime) {
            finalResponse =
              "I'm having trouble understanding the date or time you requested. Could you please specify a date like 'December 15th' or 'Monday', and a time like '2pm' or '10:30am'?";
          } else if (isPastDate(concreteDate)) {
            finalResponse = `I'm sorry, but ${args.date} appears to be in the past. Could you provide a future date for your appointment?`;
          } else {
            // Check if slot is available
            if (isSlotAvailable(concreteDate, concreteTime)) {
              const slot = lookupSlot(concreteDate, concreteTime);
              if (!slot) {
                finalResponse =
                  "I want to make sure I book the right time for you. What date and time would you prefer for your appointment?";
              } else {
                const proposal: BookingProposal = {
                  id: crypto.randomUUID(),
                  revision: bookingState.state.revision,
                  patientName: args.patientName,
                  date: concreteDate,
                  time: concreteTime,
                  reason: args.reason,
                  doctor: slot.doctor,
                  expiresAt: getClockMs() + 10 * 60 * 1000,
                };
                bookingState.state.proposal = proposal;
                saveBookingState(sessionId, bookingState.state);
                actionTaken = {
                  type: "proposal",
                  data: {
                    patientName: proposal.patientName,
                    date: proposal.date,
                    time: proposal.time,
                    reason: proposal.reason,
                    doctor: proposal.doctor,
                    proposalId: proposal.id,
                  },
                };
                finalResponse = offerSentence(proposal);
              }
            } else {
              // Slot not available, find alternatives. If the requested date is
              // outside the booking window, offer the earliest openings instead.
              let alternatives = findAlternativeSlots(concreteDate, 3, 14, concreteTime);
              if (alternatives.length === 0) {
                alternatives = findAlternativeSlots(getClinicToday(), 3, 14, concreteTime);
              }

              if (alternatives.length > 0) {
                const slot = alternatives[0];
                const dateObj = new Date(slot.date + "T" + slot.time);
                const dateStr = dateObj.toLocaleDateString("en-US", {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                });
                const timeStr = dateObj.toLocaleTimeString("en-US", {
                  hour: "numeric",
                  minute: "2-digit",
                  hour12: true,
                });

                finalResponse = `I'm sorry, that time isn't available. We have an opening on ${dateStr} at ${timeStr} with ${slot.doctor}. Would that work for you?`;
              } else {
                finalResponse =
                  "I'm sorry, we don't have any available appointments in the next two weeks. Let me transfer you to our scheduling team who can help find a time that works for you.";
                actionTaken = {
                  type: "transfer",
                  data: {
                    reason: "No availability within 14 days",
                  },
                };
              }
            }
          }
        }
      } else if (functionName === "transfer_to_human") {
        actionTaken = {
          type: "transfer",
          data: args,
        };
        finalResponse =
          "Let me transfer you to one of our staff members who can better assist you. Please hold for a moment.";
      }
    }

    return jsonWithSession(sessionId, {
      response: finalResponse,
      sources,
      actionTaken,
    });
  } catch (error) {
    console.error("Error in chat API:", error instanceof Error ? error.message : "unknown error");
    const errorMessage = error instanceof Error ? error.message : "Failed to generate response";

    // Determine if it's a transient error
    const errorLower = errorMessage.toLowerCase();
    const isTransient =
      errorLower.includes("503") ||
      errorLower.includes("429") ||
      errorLower.includes("high demand") ||
      errorLower.includes("overload") ||
      errorLower.includes("timeout");

    const errorResponse: { error: string; isTransient?: boolean } = {
      error: isTransient
        ? "The service is temporarily busy. Please try again in a moment."
        : "I'm having trouble processing that right now. Please try again.",
    };

    if (isTransient) {
      errorResponse.isTransient = true;
    }

    return NextResponse.json(errorResponse, { status: isTransient ? 503 : 500 });
  }
}
