import { NextRequest, NextResponse } from "next/server";
import { isSession, requirePermission } from "@/lib/auth/guard";
import { hasPermission } from "@/lib/auth/roles";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { checkRateLimit, tooManyRequests } from "@/lib/rate-limit";

interface AppointmentRow {
  id: string;
  local_date: string | Date;
  local_time: string;
  patient_name: string;
  reason: string | null;
  booked_by: string | null;
}

export async function GET(request: NextRequest) {
  const limit = checkRateLimit(request, { name: "bookings-list", limit: 60, windowMs: 60_000 });
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const auth = requirePermission(request, "book");
  if (!isSession(auth)) return auth;

  const database = await getDatabase();
  if (!database) {
    return NextResponse.json({ bookings: [], persistence: "not_configured" });
  }
  await prepareDatabase(database);
  const rows = await database.query<AppointmentRow>(
    `SELECT id, local_date, local_time, patient_name, reason, booked_by
     FROM appointments
     WHERE status = 'booked'
     ORDER BY starts_at`
  );
  const bookings = rows.map((row) => ({
    appointmentId: row.id,
    date: String(row.local_date).slice(0, 10),
    time: row.local_time,
    patientName: row.patient_name,
    reason: row.reason || "Not specified",
    bookedBy: row.booked_by,
  }));
  const visible = hasPermission(auth.role, "viewAllBookings")
    ? bookings
    : bookings.filter((booking) => booking.bookedBy === auth.userId);

  return NextResponse.json({ bookings: visible, persistence: "postgres" });
}
