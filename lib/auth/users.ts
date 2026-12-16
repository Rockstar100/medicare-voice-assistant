import { verifyPassword } from "./password";
import { isRole, type Role } from "./roles";

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

interface UserRecord extends PublicUser {
  salt: string;
  passwordHash: string;
}

const SEED: UserRecord[] = [
  {
    id: "usr_patient",
    email: "patient@medicare.clinic",
    name: "Ava Patel",
    role: "patient",
    salt: "medicare-patient-salt",
    passwordHash: "e73e4e8fc2122d64ec3b807d2ecf60b3bb1a60366bf8ac21653c6465a04b4d6e",
  },
  {
    id: "usr_desk",
    email: "desk@medicare.clinic",
    name: "Sam Ortiz",
    role: "receptionist",
    salt: "medicare-desk-salt",
    passwordHash: "3de90c9ca508f30d7f26ee1d678c07b739c38e156853515e29d72fc5721d4a83",
  },
  {
    id: "usr_admin",
    email: "admin@medicare.clinic",
    name: "Riley Chen",
    role: "admin",
    salt: "medicare-admin-salt",
    passwordHash: "55438c3ca1c10aa8b6c547170739a0cfec25ba9f6f78c31f90ff5864c4f9194a",
  },
];

let users: UserRecord[] = SEED.map((user) => ({ ...user }));

export function resetUsers(): void {
  users = SEED.map((user) => ({ ...user }));
}

export function toPublicUser(user: UserRecord): PublicUser {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

export function authenticate(email: string, password: string): PublicUser | null {
  const user = users.find((entry) => entry.email === email.trim().toLowerCase());
  if (!user) return null;
  if (!verifyPassword(password, user.salt, user.passwordHash)) return null;
  return toPublicUser(user);
}

export function findUserById(id: string): PublicUser | null {
  const user = users.find((entry) => entry.id === id);
  return user ? toPublicUser(user) : null;
}

export function listUsers(): PublicUser[] {
  return users.map(toPublicUser);
}

export function updateUserRole(id: string, role: string): PublicUser | { error: string } {
  if (!isRole(role)) return { error: "Unknown role" };
  const user = users.find((entry) => entry.id === id);
  if (!user) return { error: "User not found" };
  if (user.role === "admin" && role !== "admin") {
    const admins = users.filter((entry) => entry.role === "admin");
    if (admins.length <= 1) return { error: "The clinic needs at least one admin" };
  }
  user.role = role;
  return toPublicUser(user);
}
