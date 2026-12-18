import { NextRequest, NextResponse } from "next/server";
import { getRequestSession } from "@/lib/auth/guard";
import { hasPermission } from "@/lib/auth/roles";
import { findAccount } from "@/lib/auth/accounts";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { AUTH_COOKIE, authCookieOptions, createSessionToken } from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  let session = getRequestSession(request);
  if (!session) {
    return NextResponse.json({ error: "Sign in to continue" }, { status: 401 });
  }
  // The cookie carries the role. Reading the account again picks up a role an admin changed.
  const db = await getDatabase();
  if (db) {
    await prepareDatabase(db);
    const account = await findAccount(db, session.userId);
    if (account) session = { ...session, name: account.name, email: account.email, role: account.role };
    else if (session.userId.startsWith("usr_") && !session.userId.match(/^usr_(patient|desk|admin)$/)) {
      return NextResponse.json({ error: "Sign in to continue" }, { status: 401 });
    }
  }

  const response = NextResponse.json({
    user: {
      id: session.userId,
      email: session.email,
      name: session.name,
      role: session.role,
    },
    permissions: {
      viewAllBookings: hasPermission(session.role, "viewAllBookings"),
      manageUsers: hasPermission(session.role, "manageUsers"),
    },
  });
  response.cookies.set(
    AUTH_COOKIE,
    createSessionToken({
      userId: session.userId,
      email: session.email,
      name: session.name,
      role: session.role,
    }),
    authCookieOptions()
  );
  return response;
}
