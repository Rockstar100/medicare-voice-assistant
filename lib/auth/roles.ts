export const ROLES = ["patient", "receptionist", "admin"] as const;

export type Role = (typeof ROLES)[number];

export const PERMISSIONS = {
  chat: ["patient", "receptionist", "admin"],
  book: ["patient", "receptionist", "admin"],
  viewAllBookings: ["receptionist", "admin"],
  manageUsers: ["admin"],
} as const;

export type Permission = keyof typeof PERMISSIONS;

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function hasPermission(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

export function roleLabel(role: Role): string {
  if (role === "receptionist") return "Receptionist";
  if (role === "admin") return "Admin";
  return "Patient";
}
