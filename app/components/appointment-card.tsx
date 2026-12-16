"use client";

import { useState } from "react";
import { formatBookedSlot } from "@/lib/format-slot";

export interface AppointmentData {
  patientName: string;
  date: string;
  time: string;
  reason: string;
  bookingId?: string;
  doctor?: string;
}

interface AppointmentCardProps {
  appointment: AppointmentData;
  offered?: boolean;
  disabled?: boolean;
  onRequestChange: (message: string) => void;
}

export function AppointmentCard({ appointment, offered, disabled, onRequestChange }: AppointmentCardProps) {
  const [editing, setEditing] = useState(false);
  const [patientName, setPatientName] = useState(appointment.patientName);
  const [date, setDate] = useState(appointment.date);
  const [time, setTime] = useState(appointment.time);
  const [reason, setReason] = useState(appointment.reason);
  const formatted = formatBookedSlot(appointment.date, appointment.time);

  const submitChange = (event: React.FormEvent) => {
    event.preventDefault();
    const nextName = patientName.trim();
    const nextDate = date.trim();
    const nextTime = time.trim();
    const nextReason = reason.trim();
    if (!nextName || !nextDate || !nextTime || !nextReason) return;
    onRequestChange(
      `Please update confirmation ${appointment.bookingId}. Patient name: ${nextName}. Date: ${nextDate}. Time: ${nextTime}. Reason: ${nextReason}.`
    );
    setEditing(false);
  };

  return (
    <div
      className={`mt-3 px-4 py-3 rounded-lg border ${
        offered
          ? "bg-amber-50 border-amber-200 text-amber-950"
          : "bg-green-50 border-green-200 text-green-950"
      }`}
      data-testid={offered ? "proposal-card" : "appointment-card"}
    >
      <h3 className="font-semibold mb-2">
        {offered ? "Not booked yet" : "Appointment confirmed"}
      </h3>
      <div className="space-y-1 text-sm">
        <p>
          <strong>Patient:</strong> {appointment.patientName}
        </p>
        <p>
          <strong>Date:</strong> {formatted.dateLabel}
        </p>
        <p>
          <strong>Time:</strong> {formatted.timeLabel}
          <span className="opacity-80"> (clinic local time)</span>
        </p>
        {appointment.doctor && (
          <p>
            <strong>Clinician:</strong> {appointment.doctor}
          </p>
        )}
        <p>
          <strong>Reason:</strong> {appointment.reason}
        </p>
        {offered ? (
          <p className="pt-2 border-t border-amber-300">Say yes to book this. It is not booked yet.</p>
        ) : (
          <p className="pt-2 border-t border-green-300">
            <strong>Confirmation Number:</strong>{" "}
            <span className="font-mono text-base">{appointment.bookingId}</span>
          </p>
        )}
      </div>

      {!offered && editing ? (
        <form onSubmit={submitChange} className="mt-3 space-y-2">
          <label className="block text-xs font-medium">
            Patient name
            <input
              value={patientName}
              onChange={(event) => setPatientName(event.target.value)}
              className="mt-1 w-full rounded-md border border-green-300 bg-white px-2 py-1 text-sm text-stone-900"
            />
          </label>
          <label className="block text-xs font-medium">
            Date
            <input
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="mt-1 w-full rounded-md border border-green-300 bg-white px-2 py-1 text-sm text-stone-900"
            />
          </label>
          <label className="block text-xs font-medium">
            Time
            <input
              value={time}
              onChange={(event) => setTime(event.target.value)}
              className="mt-1 w-full rounded-md border border-green-300 bg-white px-2 py-1 text-sm text-stone-900"
            />
          </label>
          <label className="block text-xs font-medium">
            Reason
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className="mt-1 w-full rounded-md border border-green-300 bg-white px-2 py-1 text-sm text-stone-900"
            />
          </label>
          <div className="flex gap-2 pt-1">
            <button
              type="submit"
              disabled={disabled}
              className="rounded-full bg-green-800 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
            >
              Send this change
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-full px-3 py-1 text-xs font-medium text-green-900"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        !offered && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="mt-3 text-xs font-medium text-green-900 underline-offset-2 hover:underline"
          >
            Change these details
          </button>
        )
      )}
    </div>
  );
}
