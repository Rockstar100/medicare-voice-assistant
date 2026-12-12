import { NextRequest, NextResponse } from "next/server";
import { getAllAvailableSlots, bookSlot, isSlotAvailable } from "@/lib/appointment-slots";

export async function GET() {
  return NextResponse.json({
    availableSlots: getAllAvailableSlots(),
  });
}

export async function POST(request: NextRequest) {
  try {
    const { date, time, reason, patientName } = await request.json();

    if (!date || !time) {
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

    const result = bookSlot(date, time, patientName, reason);

    if (!result.success) {
      return NextResponse.json(
        { error: "Failed to book appointment" },
        { status: 500 }
      );
    }

    console.log("Booking appointment:", {
      appointmentId: result.appointmentId,
      date,
      time,
      reason,
      patientName,
    });

    return NextResponse.json({
      success: true,
      appointmentId: result.appointmentId,
      patientName,
      reason,
      message: `Appointment booked successfully for ${date} at ${time}`,
    });
  } catch (error) {
    console.error("Error booking appointment:", error);
    return NextResponse.json(
      { error: "Failed to book appointment" },
      { status: 500 }
    );
  }
}
