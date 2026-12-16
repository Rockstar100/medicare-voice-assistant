import { NextRequest, NextResponse } from "next/server";
import { getAllAvailableSlots, bookSlot, isSlotAvailable } from "@/lib/appointment-slots";
import { isSession, requirePermission } from "@/lib/auth/guard";
import { checkRateLimit, tooManyRequests } from "@/lib/rate-limit";

const RATE_LIMIT = { name: "appointment", limit: 10, windowMs: 60_000 };

export async function GET(request: NextRequest) {
  const auth = requirePermission(request, "book");
  if (!isSession(auth)) return auth;

  const limit = checkRateLimit(request, { ...RATE_LIMIT, name: "appointment-list", limit: 60 });
  if (!limit.allowed) {
    return tooManyRequests(limit.retryAfterSeconds);
  }

  return NextResponse.json({
    availableSlots: getAllAvailableSlots(),
  });
}

export async function POST(request: NextRequest) {
  const auth = requirePermission(request, "book");
  if (!isSession(auth)) return auth;

  const limit = checkRateLimit(request, RATE_LIMIT);
  if (!limit.allowed) {
    return tooManyRequests(limit.retryAfterSeconds);
  }

  try {
    const { date, time, reason, patientName } = await request.json();

    if (typeof date !== "string" || typeof time !== "string" || !date || !time) {
      return NextResponse.json(
        { error: "Date and time are required" },
        { status: 400 }
      );
    }

    if (!isSlotAvailable(date, time)) {
      return NextResponse.json(
        { error: "Requested time slot is not available" },
        { status: 409 }
      );
    }

    const result = bookSlot(date, time, patientName, reason, auth.userId);

    if (!result.success) {
      return NextResponse.json(
        { error: "Failed to book appointment" },
        { status: 500 }
      );
    }

    // Log only the appointment id; patient names and reasons are personal data.
    console.log("Appointment booked:", { appointmentId: result.appointmentId });

    return NextResponse.json({
      success: true,
      appointmentId: result.appointmentId,
      patientName,
      reason,
      message: `Appointment booked successfully for ${date} at ${time}`,
    });
  } catch (error) {
    console.error(
      "Error booking appointment:",
      error instanceof Error ? error.message : "unknown error"
    );
    return NextResponse.json(
      { error: "Failed to book appointment" },
      { status: 500 }
    );
  }
}
