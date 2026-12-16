export type VisitType = "new_patient" | "follow_up" | "annual_physical" | "sick" | "telemedicine";
export type Daypart = "morning" | "afternoon" | "evening";

export interface VisitDefinition {
  id: VisitType;
  label: string;
  minutes: number;
}

export const VISITS: Record<VisitType, VisitDefinition> = {
  new_patient: { id: "new_patient", label: "new patient visit", minutes: 60 },
  follow_up: { id: "follow_up", label: "follow-up", minutes: 30 },
  annual_physical: { id: "annual_physical", label: "annual physical", minutes: 45 },
  sick: { id: "sick", label: "sick visit", minutes: 20 },
  telemedicine: { id: "telemedicine", label: "telemedicine visit", minutes: 30 },
};

export interface DoctorProfile {
  id: string;
  name: string;
  specialty: string;
  pattern: RegExp;
  hours: { weekday: number; open: string; close: string }[];
}

/** Hours stay inside the published clinic schedule. */
export const DOCTORS: DoctorProfile[] = [
  {
    id: "dr-johnson",
    name: "Dr. Sarah Johnson",
    specialty: "Primary care",
    pattern: /\b(?:dr\.?|doctor)\s+(?:sarah\s+)?johnson\b|\bwith\s+johnson\b/i,
    hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open: "08:00", close: "12:00" })),
  },
  {
    id: "dr-chen",
    name: "Dr. Michael Chen",
    specialty: "Internal medicine",
    pattern: /\b(?:dr\.?|doctor)\s+(?:michael\s+)?chen\b|\bwith\s+chen\b/i,
    hours: [
      ...[1, 2, 3, 4, 5].map((weekday) => ({ weekday, open: "09:00", close: "17:00" })),
      { weekday: 6, open: "09:00", close: "14:00" },
    ],
  },
  {
    id: "dr-rodriguez",
    name: "Dr. Emily Rodriguez",
    specialty: "Pediatrics",
    pattern: /\b(?:dr\.?|doctor)\s+(?:emily\s+)?rodriguez\b|\bwith\s+rodriguez\b/i,
    hours: [1, 3, 5].map((weekday) => ({ weekday, open: "08:00", close: "16:00" })),
  },
];

export const CLINIC = {
  name: "MediCare Clinic",
  location: "456 Market Street, Suite 200, San Francisco, CA 94103",
  phone: "(415) 555-0123",
  afterHours: "(415) 555-0123",
  emergency: "911",
};

export const EMERGENCY_REPLY =
  "If this is an emergency, call 911 now. If it's urgent but not an emergency, call the clinic after-hours line at 415-555-0123. I can't diagnose this, and I won't book it as a regular visit.";

export function visitLabel(id: string | null | undefined): string | null {
  if (!id || !(id in VISITS)) return null;
  return VISITS[id as VisitType].label;
}

export function doctorById(id: string | null | undefined): DoctorProfile | undefined {
  return DOCTORS.find((doctor) => doctor.id === id);
}

export function bufferMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.CLINIC_BUFFER_MINUTES ?? "0");
  if (!Number.isFinite(raw) || raw < 0 || raw > 60) return 0;
  return Math.floor(raw);
}

export function daypartWindow(part: Daypart): { start: string; end: string } {
  if (part === "morning") return { start: "08:00", end: "12:00" };
  if (part === "afternoon") return { start: "12:00", end: "17:00" };
  return { start: "17:00", end: "18:00" };
}
