import { DOCTORS, VISITS, bufferMinutes, daypartWindow, doctorById, type Daypart, type VisitType } from "../clinic/catalog";
import {
  BOOKING_WINDOW_DAYS,
  addDays,
  getHoursForDate,
  isClinicHoliday,
  toMinutes,
  weekdayOf,
} from "../clinic-schedule";
import { getClinicTimezone } from "../clinic-schedule";
import type { Db } from "../db/client";
import { addMinutes, classifySlotClock, formatClinicDate } from "../time/clinic-time";

export interface Opening {
  doctorId: string;
  doctorName: string;
  date: string;
  time: string;
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
}

interface Busy {
  id: string;
  doctorId: string;
  startsAt: number;
  endsAt: number;
}

interface BreakSpan {
  doctorId: string | null;
  weekday: number | null;
  start: number;
  end: number;
}

export interface ScheduleData {
  closures: Set<string>;
  breaks: BreakSpan[];
  busy: Busy[];
  buffer: number;
}

function asTime(value: unknown): number {
  return value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
}

export async function loadSchedule(db: Db, from: string, to: string): Promise<ScheduleData> {
  const closures = await db.query<{ date: string }>(
    `SELECT to_char(date, 'YYYY-MM-DD') AS date FROM clinic_closures WHERE date BETWEEN $1::date AND $2::date`,
    [from, to]
  );
  const breaks = await db.query<{
    doctor_id: string | null;
    weekday: number | null;
    start_time: string;
    end_time: string;
  }>(`SELECT doctor_id, weekday, start_time, end_time FROM clinic_breaks`);
  const busy = await db.query<{ id: string; doctor_id: string; starts_at: string; ends_at: string }>(
    `SELECT id, doctor_id, starts_at, ends_at
     FROM appointments
     WHERE status = 'booked' AND local_date BETWEEN $1::date AND $2::date`,
    [from, to]
  );
  return {
    closures: new Set(closures.map((row) => row.date)),
    breaks: breaks.map((row) => ({
      doctorId: row.doctor_id,
      weekday: row.weekday,
      start: toMinutes(row.start_time.slice(0, 5)),
      end: toMinutes(row.end_time.slice(0, 5)),
    })),
    busy: busy.map((row) => ({
      id: row.id,
      doctorId: row.doctor_id,
      startsAt: asTime(row.starts_at),
      endsAt: asTime(row.ends_at),
    })),
    buffer: bufferMinutes(),
  };
}

function overlapsBusy(schedule: ScheduleData, doctorId: string, start: number, end: number, ignoreId?: string): boolean {
  return schedule.busy.some(
    (item) =>
      item.doctorId === doctorId &&
      item.id !== ignoreId &&
      item.startsAt < end &&
      item.endsAt > start
  );
}

function overlapsBreak(schedule: ScheduleData, doctorId: string, weekday: number, startMin: number, endMin: number): boolean {
  return schedule.breaks.some((item) => {
    if (item.doctorId && item.doctorId !== doctorId) return false;
    if (item.weekday !== null && item.weekday !== weekday) return false;
    return startMin < item.end && endMin > item.start;
  });
}

export type OpeningFailure = "closed" | "elapsed" | "gap" | "ambiguous" | "conflict" | "outside" | "none";

function consider(
  schedule: ScheduleData,
  now: Date,
  date: string,
  time: string,
  doctorId: string,
  durationMinutes: number,
  ignoreId?: string
): { opening: Opening } | { failure: OpeningFailure } {
  const timeZone = getClinicTimezone();
  const doctor = doctorById(doctorId);
  const clinic = getHoursForDate(date);
  if (!doctor || !clinic || isClinicHoliday(date) || schedule.closures.has(date)) return { failure: "closed" };
  const today = formatClinicDate(now, timeZone);
  const last = addDays(today, BOOKING_WINDOW_DAYS - 1);
  if (date < today) return { failure: "elapsed" };
  if (date > last) return { failure: "outside" };

  const weekday = weekdayOf(date);
  const hours = doctor.hours.find((item) => item.weekday === weekday);
  if (!hours) return { failure: "closed" };
  const open = Math.max(toMinutes(hours.open), toMinutes(clinic.open));
  const close = Math.min(toMinutes(hours.close), toMinutes(clinic.close));
  const startMin = toMinutes(time);
  const endMin = startMin + durationMinutes;
  if (startMin < open || endMin > close) return { failure: "none" };
  if (overlapsBreak(schedule, doctorId, weekday, startMin, endMin)) return { failure: "conflict" };

  const clock = classifySlotClock(date, time, now, timeZone);
  if (clock.kind === "gap") return { failure: "gap" };
  if (clock.kind === "ambiguous") return { failure: "ambiguous" };
  if (clock.kind === "elapsed") return { failure: "elapsed" };

  const endsAt = addMinutes(clock.utc, durationMinutes + schedule.buffer);
  if (overlapsBusy(schedule, doctorId, clock.utc.getTime(), endsAt.getTime(), ignoreId)) {
    return { failure: "conflict" };
  }
  return {
    opening: {
      doctorId,
      doctorName: doctor.name,
      date,
      time,
      startsAt: clock.utc.toISOString(),
      endsAt: endsAt.toISOString(),
      durationMinutes,
    },
  };
}

function gridTimes(open: number, close: number, duration: number): string[] {
  const times: string[] = [];
  for (let minute = open; minute + duration <= close; minute += 30) {
    const hours = Math.floor(minute / 60);
    const mins = minute % 60;
    times.push(`${hours.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}`);
  }
  return times;
}

export function seekOpening(
  schedule: ScheduleData,
  now: Date,
  input: {
    date: string;
    time: string | null;
    preference: Daypart | null;
    doctorId: string | null;
    durationMinutes: number;
    ignoreAppointmentId?: string;
  }
): { ok: true; opening: Opening; alternative: boolean } | { ok: false; reason: OpeningFailure } {
  const doctors = input.doctorId ? [input.doctorId] : DOCTORS.map((doctor) => doctor.id);
  if (input.time) {
    let failure: OpeningFailure = "none";
    for (const doctorId of doctors) {
      const result = consider(
        schedule,
        now,
        input.date,
        input.time,
        doctorId,
        input.durationMinutes,
        input.ignoreAppointmentId
      );
      if ("opening" in result) return { ok: true, opening: result.opening, alternative: false };
      if (result.failure === "elapsed" || result.failure === "gap" || result.failure === "ambiguous" || result.failure === "outside") {
        return { ok: false, reason: result.failure };
      }
      failure = result.failure;
      if (failure === "closed" && input.doctorId) return { ok: false, reason: failure };
    }
    if (failure === "closed") return { ok: false, reason: failure };
  }

  const window = input.preference ? daypartWindow(input.preference) : null;
  const clinic = getHoursForDate(input.date);
  if (!clinic) return { ok: false, reason: isClinicHoliday(input.date) ? "closed" : "closed" };
  const weekday = weekdayOf(input.date);
  for (const doctorId of doctors) {
    const doctor = doctorById(doctorId);
    const hours = doctor?.hours.find((item) => item.weekday === weekday);
    if (!doctor || !hours) continue;
    let open = Math.max(toMinutes(hours.open), toMinutes(clinic.open));
    let close = Math.min(toMinutes(hours.close), toMinutes(clinic.close));
    if (window) {
      open = Math.max(open, toMinutes(window.start));
      close = Math.min(close, toMinutes(window.end));
    }
    for (const time of gridTimes(open, close, input.durationMinutes)) {
      if (input.time && time === input.time) continue;
      const result = consider(schedule, now, input.date, time, doctorId, input.durationMinutes, input.ignoreAppointmentId);
      if ("opening" in result) return { ok: true, opening: result.opening, alternative: Boolean(input.time) };
    }
  }
  return { ok: false, reason: "none" };
}

export async function findOpening(
  db: Db,
  now: Date,
  input: {
    date: string;
    time: string | null;
    preference: Daypart | null;
    doctorId: string | null;
    visitType: VisitType;
    ignoreAppointmentId?: string;
  }
): Promise<{ ok: true; opening: Opening; alternative: boolean } | { ok: false; reason: OpeningFailure }> {
  const today = formatClinicDate(now);
  const schedule = await loadSchedule(db, today, addDays(today, BOOKING_WINDOW_DAYS));
  return seekOpening(schedule, now, {
    ...input,
    durationMinutes: VISITS[input.visitType].minutes,
  });
}

export async function listOpenings(db: Db, now: Date, limit = 24): Promise<Opening[]> {
  const today = formatClinicDate(now);
  const schedule = await loadSchedule(db, today, addDays(today, BOOKING_WINDOW_DAYS - 1));
  const openings: Opening[] = [];
  for (let day = 0; day < BOOKING_WINDOW_DAYS && openings.length < limit; day += 1) {
    const date = addDays(today, day);
    const found = seekOpening(schedule, now, {
      date,
      time: null,
      preference: null,
      doctorId: null,
      durationMinutes: 30,
    });
    if (found.ok) {
      const clinic = getHoursForDate(date);
      if (!clinic) continue;
      for (const doctor of DOCTORS) {
        const hours = doctor.hours.find((item) => item.weekday === weekdayOf(date));
        if (!hours) continue;
        const open = Math.max(toMinutes(hours.open), toMinutes(clinic.open));
        const close = Math.min(toMinutes(hours.close), toMinutes(clinic.close));
        for (const time of gridTimes(open, close, 30)) {
          const slot = consider(schedule, now, date, time, doctor.id, 30);
          if ("opening" in slot) openings.push(slot.opening);
          if (openings.length >= limit) return openings;
        }
      }
    }
  }
  return openings;
}
