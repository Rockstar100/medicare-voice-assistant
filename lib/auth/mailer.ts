/**
 * Sends the sign-in code. With RESEND_API_KEY and MAIL_FROM set it sends a real email.
 * Without them, local development prints the code in the server log, and production refuses to pretend.
 */

export type VerificationMailer = (to: string, code: string) => Promise<void>;

export function mailerConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.RESEND_API_KEY?.trim() && env.MAIL_FROM?.trim());
}

/** A fixed code for local runs and tests. Never honoured in production. */
export function fixedDevCode(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.NODE_ENV === "production") return null;
  const value = env.AUTH_DEV_CODE?.trim();
  return value && /^\d{6}$/.test(value) ? value : null;
}

export const sendVerificationEmail: VerificationMailer = async (to, code) => {
  if (mailerConfigured()) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
      body: JSON.stringify({
        from: process.env.MAIL_FROM,
        to,
        subject: "Your MediCare Clinic sign-in code",
        text: `Your MediCare Clinic code is ${code}. It works for 15 minutes. If you did not ask for it, ignore this email.`,
      }),
    });
    if (!response.ok) throw new Error(`The email service answered ${response.status}`);
    return;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("Email sending is not set up. Add RESEND_API_KEY and MAIL_FROM.");
  }
  console.log(`[dev email] Sign-in code for ${to}: ${code}`);
};
