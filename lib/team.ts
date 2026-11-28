// A dealership's own logins, managed by its owner from the dealer page: who is
// on the list, what an owner may change, and the database's refusals in plain
// words. Pure, so the page, the server and the tests agree. The database
// enforces the rules that matter (supabase/add-dealer-owners.sql): an owner is
// always a manager, and a dealer always keeps one owner switched on.
import type { Role } from "./roles.ts";

export type TeamPerson = {
  id: string;
  name: string;
  email: string;
  role: Role;
  owner: boolean;
  disabled: boolean;
  last_login_at: string | null;
  has_pin: boolean;
  me: boolean;
};

/** True once supabase/add-dealer-owners.sql has run: the login rows carry the owner column. */
export function ownersReady(rows: Array<Record<string, unknown>>): boolean {
  return rows.length > 0 && rows.every((r) => "is_owner" in r);
}

/** Every login at the dealer, switched on first, then by name. Never carries a password or PIN. */
export function readTeam(rows: Array<Record<string, unknown>>, meId: string): TeamPerson[] {
  return rows
    .map((r) => ({
      id: String(r.id),
      name: String(r.name ?? ""),
      email: String(r.email ?? ""),
      role: (r.role === "worker" ? "worker" : "manager") as Role,
      owner: r.is_owner === true,
      disabled: r.disabled === true,
      last_login_at: typeof r.last_login_at === "string" ? r.last_login_at : null,
      has_pin: typeof r.pin_hash === "string" && r.pin_hash !== "",
      me: r.id === meId,
    }))
    .sort((a, b) => Number(a.disabled) - Number(b.disabled) || (a.name || a.email).localeCompare(b.name || b.email, "en", { sensitivity: "base" }));
}

export const ONLY_OWNER = "This is the dealership's only owner. Make another manager an owner first.";
export const OWNER_IS_MANAGER = "An owner has to be a manager. Remove owner from them first.";
export const OWNERS_ONLY = "Only the dealership's owner can manage logins.";
export const EMAIL_TAKEN = "That email already has a login. Use a different email.";

export type TeamChange = { kind: "role"; role: Role } | { kind: "owner"; owner: boolean } | { kind: "disable"; disabled: boolean } | { kind: "password" };

/**
 * Why an owner can't make this change, or null when they can. The database
 * has the last word on "the only owner"; this catches it early with the same
 * words, and adds the rules about your own login.
 */
export function teamProblem(team: TeamPerson[], targetId: string, change: TeamChange): string | null {
  const target = team.find((p) => p.id === targetId);
  if (!target) return "That person isn't on this dealership's list.";
  const otherOwner = team.some((p) => p.owner && !p.disabled && p.id !== target.id);
  const who = target.name || target.email;
  if (change.kind === "password") return target.me ? "To change your own password, ask another owner or Backroad Iron." : null;
  if (change.kind === "disable") {
    if (!change.disabled) return null;
    if (target.me) return "You can't turn off your own login. Another owner can.";
    return target.owner && !otherOwner ? ONLY_OWNER : null;
  }
  if (change.kind === "role") {
    if (change.role === "worker" && target.owner) return OWNER_IS_MANAGER;
    return null;
  }
  if (change.owner) {
    if (target.disabled) return `Turn ${who}'s login on first.`;
    return target.role === "manager" ? null : `Make ${who} a manager first.`;
  }
  return target.owner && !otherOwner ? ONLY_OWNER : null;
}

/** The database's refusals, in plain words; null when it's something else. */
export function ownerProblem(e: { code?: string; message?: string } | null): string | null {
  const m = e?.message ?? "";
  if (/last owner/.test(m)) return ONLY_OWNER;
  if (/owner must be a manager/.test(m)) return OWNER_IS_MANAGER;
  if (e?.code === "23505" || /duplicate key/.test(m)) return EMAIL_TAKEN;
  return null;
}
