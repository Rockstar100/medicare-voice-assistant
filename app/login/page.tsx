"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

function nextPath(): string {
  const next = new URLSearchParams(window.location.search).get("next") || "/";
  if (!next.startsWith("/") || next.startsWith("//")) return "/";
  return next;
}

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "create" | "code">("signin");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const reason = new URLSearchParams(window.location.search).get("siwc");
    if (!reason) return null;
    return reason === "unavailable"
      ? "ChatGPT sign-in is not available on this host."
      : "ChatGPT sign-in did not finish.";
  });
  const [pending, setPending] = useState(false);
  const [chatgpt, setChatgpt] = useState(false);

  useEffect(() => {
    void fetch("/api/siwc/status")
      .then((response) => response.json())
      .then((data: { available?: boolean }) => setChatgpt(Boolean(data.available)))
      .catch(() => setChatgpt(false));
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

  async function post(path: string, body: Record<string, string>) {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      setPending(false);
      return { ok: response.ok, data: data as { error?: string; needsCode?: boolean; sent?: boolean } };
    } catch {
      setPending(false);
      return { ok: false, data: { error: "That did not work. Please try again." } as { error?: string; needsCode?: boolean } };
    }
  }

  async function submit() {
    if (mode === "signin") {
      const { ok, data } = await post("/api/auth/login", { email, password });
      if (ok) return router.push(nextPath());
      if (data.needsCode) {
        setMode("code");
        setNotice("We sent a 6-digit code to your email. Enter it to finish.");
        return;
      }
      setError(data.error || "Sign in failed");
    } else if (mode === "create") {
      const { ok, data } = await post("/api/auth/register", { email, name, password });
      if (!ok) return setError(data.error || "Could not create the account");
      setMode("code");
      setNotice("We sent a 6-digit code to your email. Enter it to finish.");
    } else {
      const { ok, data } = await post("/api/auth/verify", { email, code });
      if (ok) return router.push(nextPath());
      setError(data.error || "That code did not work");
    }
  }

  return (
    <main className="min-h-screen bg-[#f4f1ea] px-4 py-10 text-stone-900">
      <div className="mx-auto max-w-md">
        <p className="text-sm font-medium text-stone-500">MediCare Clinic</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-2 text-sm text-stone-600">
          One sign-in for everyone. Your clinic role comes from your email address.
        </p>

        <form
          className="mt-6 space-y-4 rounded-xl border border-stone-200 bg-white p-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <h2 className="font-medium">
            {mode === "signin" ? "Sign in" : mode === "create" ? "Create your account" : "Confirm your email"}
          </h2>
          {mode === "create" && (
            <label className="block text-sm font-medium">
              Name
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="name"
                required
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2"
              />
            </label>
          )}
          <label className="block text-sm font-medium">
            Email
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="username"
              required
              readOnly={mode === "code"}
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2"
            />
          </label>
          {mode !== "code" && (
            <label className="block text-sm font-medium">
              Password
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={mode === "create" ? "new-password" : "current-password"}
                minLength={mode === "create" ? 8 : undefined}
                required
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2"
              />
            </label>
          )}
          {mode === "code" && (
            <label className="block text-sm font-medium">
              6-digit code
              <input
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 font-mono tracking-widest"
              />
            </label>
          )}
          {notice && <p className="text-sm text-stone-600">{notice}</p>}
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
            {pending ? "One moment" : mode === "signin" ? "Sign in" : mode === "create" ? "Create account" : "Confirm email"}
          </button>
          {mode === "signin" ? (
            <button
              type="button"
              className="w-full text-sm text-stone-600 underline"
              onClick={() => {
                setMode("create");
                setError(null);
              }}
            >
              New here? Create an account
            </button>
          ) : (
            <button
              type="button"
              className="w-full text-sm text-stone-600 underline"
              onClick={() => {
                setMode("signin");
                setError(null);
                setNotice(null);
              }}
            >
              Back to sign in
            </button>
          )}
        </form>

        {chatgpt && (
          <section className="mt-6 rounded-xl border border-stone-200 bg-white p-5">
            <h2 className="font-medium">ChatGPT</h2>
            <button
              type="button"
              disabled={pending}
              onClick={() => void continueWithChatgpt()}
              className="mt-3 w-full rounded-lg bg-teal-800 px-4 py-2 font-medium text-white disabled:opacity-50"
            >
              Continue with ChatGPT
            </button>
          </section>
        )}

      </div>
    </main>
  );
}
