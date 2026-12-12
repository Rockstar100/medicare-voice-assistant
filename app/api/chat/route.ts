import { NextRequest, NextResponse } from "next/server";
import { retrieveRelevantContext } from "@/lib/rag/vector-store";
import { generateResponse, Message } from "@/lib/rag/llm";
import {
  parseRelativeDate,
  normalizeTime,
  isSlotAvailable,
  isPastDate,
  getClinicToday,
  bookSlot,
  findAlternativeSlots,
} from "@/lib/appointment-slots";
import { isBookingGrounded } from "@/lib/booking-grounding";
import { CLINIC_TIMEZONE } from "@/lib/clinic-schedule";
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

export async function POST(request: NextRequest) {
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
        } else if (!isBookingGrounded(message, boundedHistory, args)) {
          // Model made up date/time - ask for them
          finalResponse = "I want to make sure I book the right time for you. What date and time would you prefer for your appointment?";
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
              // Book the slot
              const bookingResult = bookSlot(concreteDate, concreteTime, args.patientName, args.reason);

              if (bookingResult.success && bookingResult.appointmentId) {
                actionTaken = {
                  type: "appointment",
                  data: {
                    patientName: args.patientName,
                    date: concreteDate,
                    time: concreteTime,
                    reason: args.reason,
                    bookingId: bookingResult.appointmentId,
                  },
                };

                // Format date and time for display
                const dateObj = new Date(concreteDate + "T" + concreteTime);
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

                finalResponse = `Perfect! I've booked your appointment for ${args.patientName} on ${dateStr} at ${timeStr} for ${args.reason}. Your confirmation number is ${bookingResult.appointmentId}. Is there anything else I can help you with?`;
              } else {
                finalResponse =
                  "I'm sorry, I encountered an error while booking your appointment. Let me transfer you to our front desk staff who can assist you.";
                actionTaken = {
                  type: "transfer",
                  data: {
                    reason: "Booking system error",
                  },
                };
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

    return NextResponse.json({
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
