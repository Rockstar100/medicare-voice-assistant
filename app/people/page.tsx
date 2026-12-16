"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AccountBar } from "@/app/components/account-bar";
import { ROLES, roleLabel, type Role } from "@/lib/auth/roles";

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export default function AdminPage() {
  const router = useRouter();
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/users")
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) {
          setError(data.error || "Could not load people");
          setUsers([]);
          return;
        }
        setUsers(data.users);
      })
      .catch(() => {
        setError("Could not load people");
        setUsers([]);
      });
  }, []);

  async function saveRole(userId: string, role: Role) {
    setError(null);
    setNotice(null);
    const response = await fetch("/api/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, role }),
    });
    const data = await response.json();
    if (!response.ok) {
      setError(data.error || "Could not update the role");
      return;
    }
    setUsers((current) =>
      current?.map((user) => (user.id === userId ? { ...user, role: data.user.role } : user)) ?? null
    );
    setNotice(`${data.user.name} is now ${roleLabel(data.user.role)}.`);

    const me = await fetch("/api/auth/me");
    if (me.ok) {
      const session = await me.json();
      if (!session.permissions?.manageUsers) {
        router.push("/");
        router.refresh();
      }
    }
  }

  return (
    <main className="min-h-screen bg-[#f4f1ea] px-4 py-6 text-stone-900 md:px-8 md:py-10">
      <div className="mx-auto max-w-3xl">
        <AccountBar />
        <p className="text-sm font-medium text-stone-500">MediCare Clinic</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">People</h1>
        <p className="mt-2 text-sm text-stone-600">
          Admins assign patient, receptionist, and admin roles.
        </p>
        {error && (
          <p className="mt-4 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        {notice && <p className="mt-4 text-sm text-stone-700">{notice}</p>}
        {users === null ? (
          <p className="mt-6 text-sm text-stone-600">Loading people</p>
        ) : (
          <ul className="mt-6 space-y-3">
            {users.map((user) => (
              <li
                key={user.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3"
              >
                <div>
                  <p className="font-medium">{user.name}</p>
                  <p className="text-sm text-stone-600">{user.email}</p>
                </div>
                <label className="text-sm">
                  <span className="sr-only">Role for {user.name}</span>
                  <select
                    value={user.role}
                    onChange={(event) => void saveRole(user.id, event.target.value as Role)}
                    className="rounded-lg border border-stone-300 bg-white px-3 py-2"
                  >
                    {ROLES.map((role) => (
                      <option key={role} value={role}>
                        {roleLabel(role)}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}
