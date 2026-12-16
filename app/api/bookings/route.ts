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
  visit_type: string;
  doctor_name: string;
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
    `SELECT a.id, a.local_date, a.local_time, a.patient_name, a.reason, a.visit_type,
            d.name AS doctor_name, a.booked_by
     FROM appointments AS a
     JOIN doctors AS d ON d.id = a.doctor_id
     WHERE a.status = 'booked'
     ORDER BY a.starts_at`
  );
  const bookings = rows.map((row) => ({
    appointmentId: row.id,
    date: clinicDate(row.local_date),
    time: String(row.local_time).match(/\d{2}:\d{2}/)?.[0] ?? String(row.local_time).slice(0, 5),
    patientName: row.patient_name,
    reason: row.reason || "Not specified",
    visitType: row.visit_type,
    doctorName: row.doctor_name,
    bookedBy: row.booked_by,
  }));
  const mine = request.nextUrl.searchParams.get("mine") === "1";
  const visible = !mine && hasPermission(auth.role, "viewAllBookings")
    ? bookings
    : bookings.filter((booking) => booking.bookedBy === auth.userId);

  return NextResponse.json({ bookings: visible, persistence: "postgres" });
}

function clinicDate(value: string | Date): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  return String(value).match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? String(value).slice(0, 10);
}
