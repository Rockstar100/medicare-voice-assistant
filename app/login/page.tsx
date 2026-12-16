"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Role } from "@/lib/auth/roles";

const DEMOS: { role: Role; label: string; email: string; password: string; detail: string }[] = [
  {
    role: "patient",
    label: "Patient",
    email: "patient@medicare.clinic",
    password: "patient123",
    detail: "Talk to Mira and book a visit",
  },
  {
    role: "receptionist",
    label: "Receptionist",
    email: "desk@medicare.clinic",
    password: "desk123",
    detail: "See every booking at the front desk",
  },
  {
    role: "admin",
    label: "Admin",
    email: "admin@medicare.clinic",
    password: "admin123",
    detail: "Change who has which role",
  },
];

function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get("next") || "/";
  if (!next.startsWith("/") || next.startsWith("//")) return "/";
  return next;
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState(DEMOS[0].email);
  const [password, setPassword] = useState(DEMOS[0].password);
  const [error, setError] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const reason = new URLSearchParams(window.location.search).get("siwc");
    if (!reason) return null;
    return reason === "unavailable"
      ? "ChatGPT sign-in is not available on this host."
      : "ChatGPT sign-in did not finish.";
  });
  const [pending, setPending] = useState(false);
  const [chatgpt, setChatgpt] = useState<{ available: boolean; reason?: string } | null>(null);

  useEffect(() => {
    void fetch("/api/siwc/status")
      .then((response) => response.json())
      .then((data: { available?: boolean; reason?: string }) => setChatgpt({ available: Boolean(data.available), reason: data.reason }))
      .catch(() => setChatgpt({ available: false }));
  }, []);

  async function continueWithChatgpt() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/siwc/start", { method: "POST" });
      const data = await response.json();
      if (!response.ok || !data.url) {
        setError(data.reason || "ChatGPT sign-in is not available on this host.");
        setPending(false);
        return;
      }
      window.location.assign(data.url);
    } catch {
      setError("ChatGPT sign-in did not start.");
      setPending(false);
    }
  }

  async function submit(nextEmail = email, nextPassword = password) {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: nextEmail, password: nextPassword }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Sign in failed");
        setPending(false);
        return;
      }
      router.push(nextPath());
    } catch {
      setError("Sign in failed. Please try again.");
      setPending(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f4f1ea] px-4 py-10 text-stone-900">
      <div className="mx-auto max-w-md">
        <p className="text-sm font-medium text-stone-500">MediCare Clinic</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-2 text-sm text-stone-600">
          Patients book visits. Receptionists see the schedule. Admins assign roles.
        </p>

        <form
          className="mt-6 space-y-4 rounded-xl border border-stone-200 bg-white p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label className="block text-sm font-medium">
            Email
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="username"
              required
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2"
            />
          </label>
          <label className="block text-sm font-medium">
            Password
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2"
            />
          </label>
          {error && (
            <p className="text-sm text-red-700" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-lg bg-stone-900 px-4 py-2 font-medium text-white disabled:opacity-50"
          >
            {pending ? "Signing in" : "Sign in"}
          </button>
        </form>

        <section className="mt-6 rounded-xl border border-stone-200 bg-white p-5">
          <h2 className="font-medium">ChatGPT</h2>
          {chatgpt?.available ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => void continueWithChatgpt()}
              className="mt-3 w-full rounded-lg bg-teal-800 px-4 py-2 font-medium text-white disabled:opacity-50"
            >
              Continue with ChatGPT
            </button>
          ) : (
            <p className="mt-2 text-sm text-stone-600">
              {chatgpt?.reason || "Checking whether ChatGPT sign-in can run here."} Demo clinic accounts below still work. Voice, speech, and embeddings stay on the clinic setup and never use a ChatGPT plan token.
            </p>
          )}
        </section>

        <div className="mt-6 space-y-2">
          <p className="text-sm font-medium text-stone-700">Demo accounts</p>
          {DEMOS.map((demo) => (
            <button
              key={demo.role}
              type="button"
              disabled={pending}
              onClick={() => {
                setEmail(demo.email);
                setPassword(demo.password);
                void submit(demo.email, demo.password);
              }}
              className="block w-full rounded-lg border border-stone-300 bg-white px-4 py-3 text-left hover:bg-stone-50 disabled:opacity-50"
            >
              <span className="font-medium">{demo.label}</span>
              <span className="mt-0.5 block text-sm text-stone-600">{demo.detail}</span>
              <span className="mt-1 block font-mono text-xs text-stone-500">
                {demo.email} / {demo.password}
              </span>
            </button>
          ))}
        </div>
      </div>
    </main>
  );
}
