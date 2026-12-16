"use client";

import { FormEvent, useEffect, useState } from "react";

export default function AdminPage() {
  const [password, setPassword] = useState("");
  const [csrf, setCsrf] = useState("");
  const [message, setMessage] = useState("Sign in to see callback requests and provider status.");
  const [overview, setOverview] = useState<string>("");

  useEffect(() => {
    fetch("/api/admin/overview")
      .then(async (response) => {
        if (!response.ok) return;
        setOverview(JSON.stringify(await response.json(), null, 2));
        setMessage("Signed in as a clinic admin.");
      })
      .catch(() => undefined);
  }, []);

  async function login(event: FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    const data = await response.json();
    if (!response.ok) {
      setMessage(data.error || "Sign-in failed.");
      return;
    }
    setCsrf(data.csrf);
    setMessage("Signed in.");
    const overviewResponse = await fetch("/api/admin/overview", { headers: { "x-csrf-token": data.csrf } });
    setOverview(JSON.stringify(await overviewResponse.json(), null, 2));
  }

  async function probe() {
    const response = await fetch("/api/admin/overview", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": csrf },
      body: JSON.stringify({ action: "probe" }),
    });
    const data = await response.json();
    setMessage(`Provider check: ${data.status || data.error}`);
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <p className="rounded bg-amber-50 px-3 py-2 text-sm">Staff tools for the fictional clinic. Not a patient record system.</p>
      <h1 className="mt-4 text-2xl font-semibold">Reception desk</h1>
      <form onSubmit={login} className="mt-4 flex gap-2">
        <label className="flex-1 text-sm">Admin password
          <input className="mt-1 w-full rounded border px-3 py-2" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
        </label>
        <button className="self-end rounded bg-stone-900 px-4 py-2 text-white" type="submit">Sign in</button>
      </form>
      <p className="mt-3 text-sm" role="status">{message}</p>
      {csrf && (
        <button className="mt-3 rounded border px-3 py-2 text-sm" type="button" onClick={probe}>
          Test chat provider
        </button>
      )}
      {overview && <pre className="mt-4 overflow-auto rounded bg-stone-100 p-3 text-xs">{overview}</pre>}
    </main>
  );
}
