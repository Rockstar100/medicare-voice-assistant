import { NextRequest, NextResponse } from "next/server";
import { readAdmin } from "@/lib/admin/auth";
import { getRequestSession } from "@/lib/auth/guard";
import { hasPermission } from "@/lib/auth/roles";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { readCookie } from "@/lib/http";
import { integrationStatus } from "@/lib/notifications/jobs";
import { probeProvider } from "@/lib/providers/probe";
import { resolveChatProvider } from "@/lib/providers/config";
import { logError } from "@/lib/security/redact";

function authorized(request: NextRequest): boolean {
  const session = getRequestSession(request);
  if (session && hasPermission(session.role, "manageUsers")) return true;
  return readAdmin(readCookie(request, "mc_admin"), request.headers.get("x-csrf-token"), request.method);
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Admin sign-in required." }, { status: 401 });
  const database = await getDatabase();
  if (!database) return NextResponse.json({ error: "Scheduling storage is not configured." }, { status: 503 });
  await prepareDatabase(database);
  const handoffs = await database.query(
    `SELECT id, reason, summary, status, created_at FROM handoff_tasks ORDER BY created_at DESC LIMIT 50`
  );
  const metrics = await database.query(
    `SELECT name, COUNT(*)::int AS count FROM metrics GROUP BY name ORDER BY name`
  );
  return NextResponse.json({ handoffs, metrics, integrations: integrationStatus() });
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Admin sign-in required." }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  if (body.action === "delete-session" && typeof body.sessionId === "string") {
    const database = await getDatabase();
    if (!database) return NextResponse.json({ error: "Scheduling storage is not configured." }, { status: 503 });
    await prepareDatabase(database);
    await database.query(`DELETE FROM sessions WHERE id = $1`, [body.sessionId]);
    return NextResponse.json({ deleted: true });
  }
  if (body.action === "probe") {
    const chat = resolveChatProvider();
    if (!chat.ok) return NextResponse.json({ status: chat.status, message: chat.message });
    try {
      const status = await probeProvider({ provider: chat.provider, credential: chat.credential });
      return NextResponse.json({ provider: chat.provider, status });
    } catch (error) {
      logError("probe", error);
      return NextResponse.json({ status: "temporary_failure" });
    }
  }
  return NextResponse.json({ error: "Unknown admin action." }, { status: 400 });
}
