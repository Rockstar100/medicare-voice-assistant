import { NextRequest, NextResponse } from "next/server";
import { adminCookie, loginAdmin } from "@/lib/admin/auth";
import { limit, originAllowed } from "@/lib/http";

export async function POST(request: NextRequest) {
  const blocked = limit(request, { name: "admin-login", limit: 5, windowMs: 60_000 });
  if (blocked) return blocked;
  if (!originAllowed(request)) return NextResponse.json({ error: "Unexpected origin" }, { status: 403 });
  if (!process.env.ADMIN_PASSWORD || !process.env.ADMIN_SESSION_SECRET) {
    return NextResponse.json({ error: "Admin sign-in is not configured." }, { status: 503 });
  }
  const body = await request.json().catch(() => ({}));
  const session = loginAdmin(typeof body.password === "string" ? body.password : "");
  if (!session) return NextResponse.json({ error: "The password was not accepted." }, { status: 401 });
  const response = NextResponse.json({ csrf: session.csrf });
  response.headers.set("Set-Cookie", adminCookie(session.token));
  return response;
}
