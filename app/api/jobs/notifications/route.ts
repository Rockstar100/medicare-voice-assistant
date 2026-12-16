import { NextRequest, NextResponse } from "next/server";
import { getDatabase } from "@/lib/db/client";
import { prepareDatabase } from "@/lib/db/migrate";
import { processNotificationJobs } from "@/lib/notifications/jobs";

export async function POST(request: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected || request.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Notification worker is not authorized." }, { status: 401 });
  }
  const database = await getDatabase();
  if (!database) return NextResponse.json({ error: "Scheduling storage is not configured." }, { status: 503 });
  await prepareDatabase(database);
  const results = await processNotificationJobs(database);
  return NextResponse.json({
    results: results.map((job) => ({ id: job.id, status: job.status, sent: false, delivered: false })),
  });
}
