import type { Db } from "../db/client";

export type NotificationStatus = "pending" | "not_configured" | "accepted" | "failed";

function endpoint(channel: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (channel === "email") return env.NOTIFY_EMAIL_URL || null;
  if (channel === "sms") return env.NOTIFY_SMS_URL || null;
  if (channel === "whatsapp") return env.NOTIFY_WHATSAPP_URL || null;
  return null;
}

export function integrationStatus(env: NodeJS.ProcessEnv = process.env) {
  return {
    email: endpoint("email", env) ? "configured_unverified" : "not_configured",
    sms: endpoint("sms", env) ? "configured_unverified" : "not_configured",
    whatsapp: endpoint("whatsapp", env) ? "configured_unverified" : "not_configured",
    telephony: "not_configured",
    calendar: "not_configured",
    ehr: "not_configured",
  };
}

/** A job is accepted only after the provider's endpoint returns success. Missing credentials stay not_configured. */
export async function processNotificationJobs(
  db: Db,
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ id: string; status: NotificationStatus }[]> {
  const jobs = await db.query<{ id: string; channel: string; payload: unknown; status: string }>(
    `SELECT id, channel, payload, status FROM notification_jobs WHERE status = 'pending' ORDER BY created_at LIMIT 20`
  );
  const results: { id: string; status: NotificationStatus }[] = [];
  for (const job of jobs) {
    const url = endpoint(job.channel, env);
    if (!url) {
      await db.query(`UPDATE notification_jobs SET status = 'not_configured', updated_at = NOW() WHERE id = $1`, [job.id]);
      results.push({ id: job.id, status: "not_configured" });
      continue;
    }
    try {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(job.payload),
      });
      const status: NotificationStatus = response.ok ? "accepted" : "failed";
      await db.query(
        `UPDATE notification_jobs SET status = $2, provider_response = $3, updated_at = NOW() WHERE id = $1`,
        [job.id, status, `http ${response.status}`]
      );
      results.push({ id: job.id, status });
    } catch {
      await db.query(`UPDATE notification_jobs SET status = 'failed', updated_at = NOW() WHERE id = $1`, [job.id]);
      results.push({ id: job.id, status: "failed" });
    }
  }
  return results;
}
