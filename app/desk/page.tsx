"use client";

import { useEffect, useState } from "react";
import { AccountBar } from "@/app/components/account-bar";
import { visitLabel } from "@/lib/clinic/catalog";
import { spokenOpening } from "@/lib/voice/say";

interface Booking {
  date: string;
  time: string;
  patientName: string;
  reason: string;
  visitType?: string;
  doctorName?: string;
  appointmentId: string;
  bookedBy?: string;
}

export default function DeskPage() {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/bookings")
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) {
          setError(data.error || "Could not load bookings");
          setBookings([]);
          return;
        }
        if (data.persistence === "not_configured") {
          setNote("Scheduling storage is not configured, so there is no schedule to show.");
        }
        setBookings(data.bookings);
      })
      .catch(() => {
        setError("Could not load bookings");
        setBookings([]);
      });
  }, []);

  return (
    <main className="min-h-screen bg-[#f4f1ea] px-4 py-6 text-stone-900 md:px-8 md:py-10">
      <div className="mx-auto max-w-3xl">
        <AccountBar />
        <p className="text-sm font-medium text-stone-500">MediCare Clinic</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Front desk</h1>
        <p className="mt-2 text-sm text-stone-600">
          Every appointment on the clinic schedule. Patients only see the visits they booked.
        </p>
        {error && (
          <p className="mt-4 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        {note && <p className="mt-4 text-sm text-stone-700">{note}</p>}
        {bookings === null ? (
          <p className="mt-6 text-sm text-stone-600">Loading bookings</p>
        ) : bookings.length === 0 ? (
          note ? null : <p className="mt-6 text-sm text-stone-600">No appointments yet.</p>
        ) : (
          <ul className="mt-6 divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white">
            {bookings.map((booking) => {
              const kind = visitLabel(booking.visitType);
              return (
                <li key={booking.appointmentId} className="px-4 py-3 text-sm">
                  <p className="font-medium">{spokenOpening(booking.date, booking.time, booking.doctorName)}</p>
                  <p className="text-stone-600">
                    {booking.patientName}
                    {kind ? ` · ${kind}` : ""}
                  </p>
                  <p className="mt-1 font-mono text-xs text-stone-500">{booking.appointmentId}</p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}
