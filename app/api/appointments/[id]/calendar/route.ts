import { NextRequest, NextResponse } from "next/server";
import { calendarIcs } from "@/lib/booking/service";
import { doctorById } from "@/lib/clinic/catalog";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { readCookie, SESSION_COOKIE } from "@/lib/http";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const sessionId = readCookie(request, SESSION_COOKIE);
  const database = await getDatabase();
  if (!sessionId || !database) return NextResponse.json({ error: "No conversation." }, { status: 401 });
  await prepareDatabase(database);
  const rows = await database.query<{
    id: string;
    session_id: string;
    patient_name: string;
    doctor_id: string;
    starts_at: string;
    ends_at: string;
    status: string;
  }>(`SELECT id, session_id, patient_name, doctor_id, starts_at, ends_at, status FROM appointments WHERE id = $1`, [id]);
  const row = rows[0];
  if (!row || row.session_id !== sessionId || row.status !== "booked") {
    return NextResponse.json({ error: "Appointment not found." }, { status: 404 });
  }
  const starts = new Date(row.starts_at).toISOString();
  const ends = new Date(row.ends_at).toISOString();
  const ics = calendarIcs({
    id: row.id,
    startsAt: starts,
    endsAt: ends,
    doctor: doctorById(row.doctor_id)?.name ?? "MediCare Clinic",
    patientName: row.patient_name,
  });
  return new NextResponse(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${row.id}.ics"`,
    },
  });
}
