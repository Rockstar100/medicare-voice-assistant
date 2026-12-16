import { NextRequest, NextResponse } from "next/server";
import { isSession, requirePermission } from "@/lib/auth/guard";
import { hasPermission } from "@/lib/auth/roles";
import { getBookingStore } from "@/lib/booking-store";
import { checkRateLimit, tooManyRequests } from "@/lib/rate-limit";

export async function GET(request: NextRequest) {
  const limit = checkRateLimit(request, { name: "bookings-list", limit: 60, windowMs: 60_000 });
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const auth = requirePermission(request, "book");
  if (!isSession(auth)) return auth;

  const bookings = getBookingStore().list();
  const visible = hasPermission(auth.role, "viewAllBookings")
    ? bookings
    : bookings.filter((booking) => booking.bookedBy === auth.userId);

  return NextResponse.json({ bookings: visible });
}
