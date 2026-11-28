import assert from "node:assert/strict";
import { test } from "node:test";
import { eventText } from "../lib/roles.ts";
import { EMAIL_TAKEN, ONLY_OWNER, OWNER_IS_MANAGER, ownerProblem, ownersReady, readTeam, teamProblem } from "../lib/team.ts";

const rows = [
  { id: "d", name: "Doc", email: "doc@x.example", role: "manager", is_owner: true, disabled: false, last_login_at: "2026-11-28T12:00:00Z", pin_hash: "scrypt$a$b", password_hash: "scrypt$c$d" },
  { id: "m", name: "Max", email: "max@x.example", role: "manager", is_owner: false, disabled: false, last_login_at: null, pin_hash: null, password_hash: "scrypt$c$d" },
  { id: "k", name: "Kim", email: "kim@x.example", role: "worker", is_owner: false, disabled: false, last_login_at: null, pin_hash: null, password_hash: "scrypt$c$d" },
  { id: "g", name: "Abe", email: "abe@x.example", role: "worker", is_owner: false, disabled: true, last_login_at: null, pin_hash: null, password_hash: "scrypt$c$d" },
];
const team = readTeam(rows, "d");

test("the team list is every login, switched on first, with no password or PIN", () => {
  assert.deepEqual(team.map((p) => [p.name, p.role, p.owner, p.disabled, p.has_pin, p.me]), [
    ["Doc", "manager", true, false, true, true],
    ["Kim", "worker", false, false, false, false],
    ["Max", "manager", false, false, false, false],
    ["Abe", "worker", false, true, false, false],
  ]);
  assert.ok(!JSON.stringify(team).includes("scrypt"));
  assert.equal(ownersReady(rows), true);
  assert.equal(ownersReady([{ id: "x", role: "manager" }]), false);
  assert.equal(ownersReady([]), false);
});

test("the only owner can't be turned off, demoted or have owner removed", () => {
  assert.equal(teamProblem(team, "d", { kind: "owner", owner: false }), ONLY_OWNER);
  assert.equal(teamProblem(team, "d", { kind: "role", role: "worker" }), OWNER_IS_MANAGER);
  assert.equal(teamProblem(team, "d", { kind: "disable", disabled: true }), "You can't turn off your own login. Another owner can.");
  const asMax = readTeam(rows, "m");
  assert.equal(teamProblem(asMax, "d", { kind: "disable", disabled: true }), ONLY_OWNER);
});

test("with a second owner, the first can step down or be turned off by the other", () => {
  const two = readTeam(rows.map((r) => (r.id === "m" ? { ...r, is_owner: true } : r)), "m");
  assert.equal(teamProblem(two, "d", { kind: "owner", owner: false }), null);
  assert.equal(teamProblem(two, "d", { kind: "disable", disabled: true }), null);
  assert.equal(teamProblem(two, "m", { kind: "owner", owner: false }), null, "an owner may step down when another remains");
  const offOwner = readTeam(rows.map((r) => (r.id === "m" ? { ...r, is_owner: true, disabled: true } : r)), "d");
  assert.equal(teamProblem(offOwner, "d", { kind: "owner", owner: false }), ONLY_OWNER, "an owner who is turned off doesn't count");
});

test("only a manager who is switched on can be made an owner", () => {
  assert.equal(teamProblem(team, "m", { kind: "owner", owner: true }), null);
  assert.equal(teamProblem(team, "k", { kind: "owner", owner: true }), "Make Kim a manager first.");
  assert.equal(teamProblem(team, "g", { kind: "owner", owner: true }), "Turn Abe's login on first.");
});

test("everyday changes are fine, and your own password isn't changed here", () => {
  assert.equal(teamProblem(team, "k", { kind: "role", role: "manager" }), null);
  assert.equal(teamProblem(team, "m", { kind: "role", role: "worker" }), null);
  assert.equal(teamProblem(team, "k", { kind: "disable", disabled: true }), null);
  assert.equal(teamProblem(team, "g", { kind: "disable", disabled: false }), null);
  assert.equal(teamProblem(team, "k", { kind: "password" }), null);
  assert.equal(teamProblem(team, "d", { kind: "password" }), "To change your own password, ask another owner or Backroad Iron.");
  assert.equal(teamProblem(team, "nope", { kind: "password" }), "That person isn't on this dealership's list.");
});

test("the database's refusals read in plain words", () => {
  assert.equal(ownerProblem({ message: "last owner" }), ONLY_OWNER);
  assert.equal(ownerProblem({ message: "owner must be a manager" }), OWNER_IS_MANAGER);
  assert.equal(ownerProblem({ code: "23505", message: "duplicate key value violates unique constraint" }), EMAIL_TAKEN);
  assert.equal(ownerProblem({ message: "boom" }), null);
  assert.equal(ownerProblem(null), null);
});

test("changes to the team go on the activity record in plain words", () => {
  assert.equal(eventText({ action: "team_added", user_name: "Doc", detail: { whose: "Kim", role: "worker" } }), "Doc added a login for Kim (worker)");
  assert.equal(eventText({ action: "team_password", user_name: "Doc", detail: { whose: "Kim" } }), "Doc set a new password for Kim");
  assert.equal(eventText({ action: "team_role", user_name: "Doc", detail: { whose: "Kim", role: "manager" } }), "Doc made Kim a manager");
  assert.equal(eventText({ action: "team_owner", user_name: "Doc", detail: { whose: "Max", owner: true } }), "Doc made Max an owner");
  assert.equal(eventText({ action: "team_owner", user_name: "Doc", detail: { whose: "Max", owner: false } }), "Doc removed owner from Max");
  assert.equal(eventText({ action: "team_off", user_name: "Doc", detail: { whose: "Kim" } }), "Doc turned Kim's login off");
  assert.equal(eventText({ action: "team_on", user_name: "Doc", detail: { whose: "Kim" } }), "Doc turned Kim's login back on");
});
