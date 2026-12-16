"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { roleLabel, type Role } from "@/lib/auth/roles";

interface Me {
  user: { id: string; email: string; name: string; role: Role };
  permissions: { viewAllBookings: boolean; manageUsers: boolean };
}

export function AccountBar() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => setMe(data))
      .catch(() => setMe(null));
  }, []);

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  if (!me) return null;

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-sm">
      <p className="text-stone-600">
        <span className="font-medium text-stone-900">{me.user.name}</span>
        <span className="ml-2 rounded-full bg-stone-200 px-2 py-0.5 text-xs font-medium text-stone-800">
          {roleLabel(me.user.role)}
        </span>
      </p>
      <nav className="flex flex-wrap items-center gap-3">
        <Link href="/" className="font-medium text-stone-800 underline">
          Assistant
        </Link>
        {me.permissions.viewAllBookings && (
          <Link href="/desk" className="font-medium text-stone-800 underline">
            Front desk
          </Link>
        )}
        {me.permissions.manageUsers && (
          <Link href="/people" className="font-medium text-stone-800 underline">
            People
          </Link>
        )}
        {me.permissions.manageUsers && (
          <Link href="/admin" className="font-medium text-stone-800 underline">
            Staff tools
          </Link>
        )}
        <button type="button" onClick={signOut} className="font-medium text-stone-800 underline">
          Sign out
        </button>
      </nav>
    </div>
  );
}
