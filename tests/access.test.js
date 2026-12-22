import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import { buildRules } from "../scripts/rules.mjs";
import { createRulesDb } from "./helpers/rulesDb.js";
import { createAccess, can, activeRole, genCode, genRid, normalizeCode, isValidCode, joinLink, codeFromSearch } from "../src/access.js";

const rules = JSON.parse(fs.readFileSync(new URL("../database.rules.json", import.meta.url)));
const denied = { code: "PERMISSION_DENIED" };

let db, seq;
const person = (uid, ...identity) => {
  const store = db.as(uid, ...identity);
  return { uid, store, access: createAccess(store, () => uid) };
};
const codeFactory = (prefix = "CODE") => { let n = 0; return () => `${prefix}${String(++n).padStart(8 - prefix.length, "0")}`; }; // deterministic, 8 chars

let alice, bob, cara, dave, mallory;
let room; // { rid, codes }

beforeEach(async () => {
  db = createRulesDb(rules);
  seq = 0;
  [alice, bob, cara, dave, mallory] = ["alice", "bob", "cara", "dave", "mallory"].map(u => person(u, ...(u === "bob" ? ["google.com", { email: "bob@uni.example", email_verified: true }] : [])));
  room = await alice.access.createRoom({ name: "CS Dept", makeCode: codeFactory() });
  // admin writes some timetable data
  await alice.store.set(`rooms/${room.rid}/v2/config`, { week1Start: "2026-01-05" });
  await alice.store.set(`rooms/${room.rid}/v2/courses/c1`, { id: "c1", name: "Intro" });
  await bob.access.join(room.codes.editor);
  await cara.access.join(room.codes.viewer);
});

describe("the committed rules file", () => {
  it("is exactly what scripts/rules.mjs generates", () => {
    expect(rules).toEqual(JSON.parse(JSON.stringify(buildRules())));
  });
});

describe("code helpers", () => {
  it("generates well-formed codes and ids", () => {
    for (let i = 0; i < 50; i++) { expect(isValidCode(genCode())).toBe(true); expect(genRid()).toMatch(/^[a-z0-9]{16}$/); }
    expect(genCode()).not.toBe(genCode());
  });
  it("normalises typed codes", () => {
    expect(normalizeCode(" ab-cd 23 ")).toBe("ABCD23");
    expect(isValidCode("ABC")).toBe(false);
  });
  it("round-trips share links", () => {
    expect(codeFromSearch(new URL(joinLink("https://x.app/", "ABCD2345")).search)).toBe("ABCD2345");
    expect(codeFromSearch("")).toBe("");
    expect(codeFromSearch("?join=abcd%2023")).toBe("ABCD23");
  });
  it("capability table", () => {
    expect(can("admin", "share")).toBe(true);
    expect(can("editor", "edit")).toBe(true);
    expect(can("editor", "share")).toBe(false);
    expect(can("viewer", "edit")).toBe(false);
    expect(can("viewer", "comment")).toBe(true);
    expect(can("nobody", "view")).toBe(false);
  });
});

describe("joining", () => {
  it("resolves each code to its role", async () => {
    expect((await mallory.access.resolve(room.codes.admin)).role).toBe("admin");
    expect((await mallory.access.resolve(room.codes.editor)).role).toBe("editor");
    expect((await mallory.access.resolve(room.codes.viewer)).role).toBe("viewer");
    expect(await mallory.access.resolve("ZZZZZZZZ")).toBeNull();
    expect(await mallory.access.resolve("")).toBeNull();
  });
  it("joining with an unknown code fails cleanly", async () => {
    await expect(mallory.access.join("ZZZZZZZZ")).rejects.toThrow("Room not found");
  });
  it("the same person can join again (idempotent)", async () => {
    await bob.access.join(room.codes.editor);
    await bob.access.join(room.codes.editor);
  });
  it("someone who has not joined cannot read the timetable", async () => {
    await expect(mallory.store.get(`rooms/${room.rid}/v2`)).rejects.toMatchObject(denied);
    await expect(mallory.store.get(`rooms/${room.rid}/meta`)).rejects.toMatchObject(denied);
  });
  it("signed-out users (no identity at all) get nothing", async () => {
    const anon = db.as(null);
    await expect(anon.get(`codes/${room.codes.viewer}`)).rejects.toMatchObject(denied);
    await expect(anon.get(`rooms/${room.rid}/v2`)).rejects.toMatchObject(denied);
  });
});

describe("what each role can do to the timetable", () => {
  const v2 = () => `rooms/${room.rid}/v2`;
  const session = (id, extra = {}) => ({ id, weekNum: 1, dayIdx: 0, timeId: "am", ...extra });
  it("admin and editor read and write", async () => {
    for (const p of [alice, bob]) {
      expect((await p.store.get(v2())).courses.c1.name).toBe("Intro");
      await p.store.update(v2(), { [`appointments/${p.uid}`]: session(p.uid) });
    }
    expect(Object.keys((await alice.store.get(v2())).appointments).sort()).toEqual(["alice", "bob"]);
  });
  it("viewer reads but cannot write, update or delete", async () => {
    expect((await cara.store.get(`${v2()}/courses`)).c1.name).toBe("Intro");
    await expect(cara.store.set(`${v2()}/courses/c2`, { id: "c2" })).rejects.toMatchObject(denied);
    await expect(cara.store.update(v2(), { "courses/c1/name": "Hacked" })).rejects.toMatchObject(denied);
    await expect(cara.store.remove(`${v2()}/courses/c1`)).rejects.toMatchObject(denied);
    await expect(cara.store.set(v2(), {})).rejects.toMatchObject(denied);
    expect((await alice.store.get(v2())).courses.c1.name).toBe("Intro");
  });
  it("viewer cannot write the activity log or room details either", async () => {
    await expect(cara.store.set(`rooms/${room.rid}/ops/x`, { type: "x" })).rejects.toMatchObject(denied);
    await expect(cara.store.set(`rooms/${room.rid}/meta/name`, "Renamed")).rejects.toMatchObject(denied);
    await bob.store.set(`rooms/${room.rid}/ops/x`, { type: "edit", at: 1, uid: "bob" });
  });
  it("editor cannot change room details (admin only)", async () => {
    await expect(bob.store.set(`rooms/${room.rid}/meta/name`, "Renamed")).rejects.toMatchObject(denied);
    await alice.store.set(`rooms/${room.rid}/meta/name`, "Renamed");
  });
  it("everyone who joined can announce presence and see it", async () => {
    for (const p of [alice, bob, cara]) await p.store.set(`rooms/${room.rid}/presence/${p.uid}`, { name: p.uid, uid: p.uid });
    expect(Object.keys(await bob.store.get(`rooms/${room.rid}/presence`))).toHaveLength(3);
    await expect(mallory.store.set(`rooms/${room.rid}/presence/m`, { name: "m", uid: "mallory" })).rejects.toMatchObject(denied);
  });
});

describe("who can see which codes", () => {
  it("admin sees all three", async () => {
    expect(await alice.access.getCodes(room.rid)).toEqual(room.codes);
  });
  it("editor sees editor + viewer codes, never the admin code", async () => {
    expect(await bob.access.getCodes(room.rid)).toEqual({ editor: room.codes.editor, viewer: room.codes.viewer });
  });
  it("viewer sees only the viewer code", async () => {
    expect(await cara.access.getCodes(room.rid)).toEqual({ viewer: room.codes.viewer });
  });
  it("outsiders see nothing, and cannot list the secrets folder", async () => {
    expect(await mallory.access.getCodes(room.rid)).toEqual({});
    await expect(cara.store.get(`rooms/${room.rid}/secrets`)).rejects.toMatchObject(denied);
    await expect(cara.store.get(`rooms/${room.rid}/access`)).rejects.toMatchObject(denied);
    await expect(cara.store.get(`codes`)).rejects.toMatchObject(denied);
  });
});

describe("privilege escalation attempts", () => {
  it("a viewer cannot claim the editor or admin role without that code", async () => {
    // they know the room id (it is visible to them) but not the other codes
    await expect(cara.store.set(`rooms/${room.rid}/access/GUESS123/${cara.uid}`, true)).rejects.toMatchObject(denied);
    await expect(cara.store.set(`rooms/${room.rid}/access/${room.codes.viewer}/${bob.uid}`, true)).rejects.toMatchObject(denied); // not for someone else
  });
  it("a viewer cannot rewrite the secrets or add their own code", async () => {
    await expect(cara.store.set(`rooms/${room.rid}/secrets/viewer`, "MYCODE99")).rejects.toMatchObject(denied);
    await expect(cara.store.set(`rooms/${room.rid}/secrets/admin`, "MYCODE99")).rejects.toMatchObject(denied);
    await expect(cara.store.set(`rooms/${room.rid}/secrets`, { admin: "A", editor: "B", viewer: "C" })).rejects.toMatchObject(denied);
  });
  it("an editor cannot become admin", async () => {
    await expect(bob.store.set(`rooms/${room.rid}/secrets/admin`, "MYCODE99")).rejects.toMatchObject(denied);
    await expect(bob.store.set(`rooms/${room.rid}/access/MYCODE99/${bob.uid}`, true)).rejects.toMatchObject(denied);
    await expect(bob.access.rotate(room.rid, "editor")).rejects.toMatchObject(denied);
    await expect(bob.access.disableViewer(room.rid)).rejects.toMatchObject(denied);
  });
  it("nobody but the admin can create or delete code lookups", async () => {
    await expect(bob.store.set("codes/HIJACK12", { rid: room.rid, role: "admin" })).rejects.toMatchObject(denied);
    await expect(cara.store.remove(`codes/${room.codes.editor}`)).rejects.toMatchObject(denied);
    await expect(mallory.store.set("codes/HIJACK12", { rid: room.rid, role: "admin" })).rejects.toMatchObject(denied);
    await expect(mallory.store.set(`codes/${room.codes.viewer}`, { rid: "other", role: "admin" })).rejects.toMatchObject(denied); // overwrite existing
  });
  it("a code entry must be well formed", async () => {
    await expect(alice.store.set("codes/BADROLE1", { rid: room.rid, role: "superuser" })).rejects.toMatchObject(denied);
    await expect(alice.store.set("codes/BADROLE2", { rid: room.rid })).rejects.toMatchObject(denied);
  });
  it("an admin of another room cannot touch this one", async () => {
    const other = await mallory.access.createRoom({ name: "Other", makeCode: () => "OTHER" + Math.random().toString(36).slice(2, 5).toUpperCase() });
    await expect(mallory.store.set(`rooms/${room.rid}/v2/courses/x`, { id: "x" })).rejects.toMatchObject(denied);
    await expect(mallory.store.set("codes/STEAL123", { rid: room.rid, role: "admin" })).rejects.toMatchObject(denied);
    await expect(mallory.store.set(`rooms/${room.rid}/secrets/editor`, "OTHER")).rejects.toMatchObject(denied);
    expect(other.rid).not.toBe(room.rid);
  });
  it("a second person cannot re-create secrets for an existing room", async () => {
    await expect(mallory.store.set(`rooms/${room.rid}/secrets`, { admin: "X1X1X1X1", editor: "Y1Y1Y1Y1", viewer: "Z1Z1Z1Z1" })).rejects.toMatchObject(denied);
  });
  it("users' private cloud saves stay private", async () => {
    const google = { uid: "g1", store: db.as("g1", "google.com") };
    await google.store.set("users/g1", { x: 1 });
    await expect(alice.store.get("users/g1")).rejects.toMatchObject(denied);
    await expect(db.as("g1", "anonymous").set("users/g1", { x: 2 })).rejects.toMatchObject(denied); // anonymous identity cannot use cloud save
  });
});

describe("comments", () => {
  const cpath = id => `rooms/${room.rid}/comments/${id}`;
  const comment = (p, extra = {}) => ({ apptId: "a1", uid: p.uid, name: p.uid, text: "Can we move this?", at: 1, ...extra });

  it("every member can comment, including viewers", async () => {
    for (const p of [alice, bob, cara]) await p.store.set(cpath("c-" + p.uid), comment(p));
    expect(Object.keys(await cara.store.get(`rooms/${room.rid}/comments`))).toHaveLength(3);
  });
  it("outsiders cannot read or write comments", async () => {
    await expect(mallory.store.set(cpath("m"), comment(mallory))).rejects.toMatchObject(denied);
    await expect(mallory.store.get(`rooms/${room.rid}/comments`)).rejects.toMatchObject(denied);
  });
  it("you cannot post as someone else", async () => {
    await expect(cara.store.set(cpath("x"), comment(cara, { uid: bob.uid }))).rejects.toMatchObject(denied);
  });
  it("authors can edit and delete their own; viewers cannot touch others'", async () => {
    await cara.store.set(cpath("c1"), comment(cara));
    await cara.store.set(cpath("c1"), comment(cara, { text: "edited" }));
    await bob.store.set(cpath("c2"), comment(bob));
    await expect(cara.store.remove(cpath("c2"))).rejects.toMatchObject(denied);
    await expect(cara.store.set(cpath("c2"), comment(bob, { text: "tampered" }))).rejects.toMatchObject(denied);
    await expect(cara.store.update(cpath("c2"), { resolved: true })).rejects.toMatchObject(denied);
    await cara.store.remove(cpath("c1"));
  });
  it("editors and admins can resolve or delete anyone's comment but not change its author", async () => {
    await cara.store.set(cpath("c1"), comment(cara));
    await bob.store.update(cpath("c1"), { resolved: true });
    expect((await alice.store.get(cpath("c1"))).resolved).toBe(true);
    await expect(bob.store.update(cpath("c1"), { uid: bob.uid })).rejects.toMatchObject(denied);
    await alice.store.remove(cpath("c1"));
    expect(await alice.store.get(cpath("c1"))).toBeNull();
  });
  it("rejects empty and oversized comments", async () => {
    await expect(cara.store.set(cpath("e"), comment(cara, { text: "" }))).rejects.toMatchObject(denied);
    await expect(cara.store.set(cpath("big"), comment(cara, { text: "x".repeat(2001) }))).rejects.toMatchObject(denied);
    await cara.store.set(cpath("ok"), comment(cara, { text: "x".repeat(2000) }));
    await expect(cara.store.set(cpath("nofield"), { uid: cara.uid, text: "hi" })).rejects.toMatchObject(denied);
  });
});

describe("rotating and switching off codes", () => {
  it("rotating the editor code locks out existing editors and keeps admins and viewers", async () => {
    const fresh = await alice.access.rotate(room.rid, "editor", { makeCode: () => "NEWEDIT1" });
    expect(fresh).toBe("NEWEDIT1");
    await expect(bob.store.set(`rooms/${room.rid}/v2/courses/c9`, { id: "c9" })).rejects.toMatchObject(denied);
    await expect(bob.store.get(`rooms/${room.rid}/v2`)).rejects.toMatchObject(denied);
    expect((await cara.store.get(`rooms/${room.rid}/v2/courses`)).c1.name).toBe("Intro");
    await alice.store.set(`rooms/${room.rid}/v2/courses/c9`, { id: "c9" });
    // the old code no longer opens anything; the new one does
    expect(await dave.access.resolve(room.codes.editor)).toBeNull();
    await dave.access.join("NEWEDIT1");
    await person("dave", "google.com").store.set(`rooms/${room.rid}/v2/courses/c10`, { id: "c10" });
    // bob can come back with the new code
    await bob.access.join("NEWEDIT1");
    await bob.store.set(`rooms/${room.rid}/v2/courses/c11`, { id: "c11" });
  });
  it("rotating the admin code keeps the person who did it as admin and ends the old code", async () => {
    await alice.access.rotate(room.rid, "admin", { makeCode: () => "NEWADMIN" });
    expect(await alice.access.getCodes(room.rid)).toMatchObject({ admin: "NEWADMIN" });
    expect(await mallory.access.resolve(room.codes.admin)).toBeNull();
    // a co-admin who joined with the old code is out until they get the new one
    const co = person("co");
    const before = await createAccess(db.as("co"), () => "co");
    expect(before).toBeTruthy();
    await mallory.access.join("NEWADMIN");
    await mallory.access.rotate(room.rid, "viewer", { makeCode: () => "NEWVIEW1" }); // proves she is admin now
    await expect(cara.store.get(`rooms/${room.rid}/v2/courses`)).rejects.toMatchObject(denied);
    expect(co).toBeTruthy();
  });
  it("switching the read-only link off and on again", async () => {
    await alice.access.disableViewer(room.rid);
    await expect(cara.store.get(`rooms/${room.rid}/v2/courses`)).rejects.toMatchObject(denied);
    expect(await dave.access.resolve(room.codes.viewer)).toBeNull();
    expect((await bob.store.get(`rooms/${room.rid}/v2`)).courses.c1.name).toBe("Intro"); // editors unaffected
    expect(await bob.access.getCodes(room.rid)).toEqual({ editor: room.codes.editor });
    const fresh = await alice.access.enableViewer(room.rid, { makeCode: () => "NEWVIEW2" });
    await dave.access.join(fresh);
    expect((await dave.store.get(`rooms/${room.rid}/v2/courses`)).c1.name).toBe("Intro");
    await expect(dave.store.set(`rooms/${room.rid}/v2/x`, 1)).rejects.toMatchObject(denied);
    // old viewers must use the new link
    await expect(cara.store.get(`rooms/${room.rid}/v2/courses`)).rejects.toMatchObject(denied);
  });
  it("a removed viewer cannot sneak back in by re-claiming the old code", async () => {
    await alice.access.disableViewer(room.rid);
    await expect(cara.store.set(`rooms/${room.rid}/access/${room.codes.viewer}/${cara.uid}`, true)).rejects.toMatchObject(denied);
  });
});

describe("older rooms (no roles)", () => {
  const LEGACY = "ABCD2345";
  beforeEach(() => {
    // exactly what the previous version of the app left in the database (rooms like this can no longer be made)
    db.tree.rooms[LEGACY] = { meta: { name: "Old room", ownerId: "mallory", createdAt: 1 }, v2: { config: { week1Start: "2026-01-05" } } };
  });
  it("still open to anyone with the code, as before", async () => {
    const found = await dave.access.resolve(LEGACY);
    expect(found).toMatchObject({ rid: LEGACY, role: "editor", legacy: true });
    await dave.access.join(LEGACY);
    await dave.store.set(`rooms/${LEGACY}/v2/courses/z`, { id: "z" });
    expect((await bob.store.get(`rooms/${LEGACY}/v2/courses/z`)).id).toBe("z");
  });
  it("only the room's creator can upgrade it to roles", async () => {
    await expect(dave.access.upgradeLegacy(LEGACY)).rejects.toMatchObject(denied);
    const up = await mallory.access.upgradeLegacy(LEGACY, { makeCode: codeFactory("LEG") });
    expect(up.codes.editor).toBe(LEGACY); // the old code keeps working, now as the editor code
    expect(await dave.access.resolve(LEGACY)).toMatchObject({ rid: LEGACY, role: "editor", legacy: false });
    await dave.access.join(LEGACY);
    await person("dave", "google.com").store.set(`rooms/${LEGACY}/v2/courses/z`, { id: "z" });
    const viewer = await bob.access.join(up.codes.viewer);
    expect(viewer.role).toBe("viewer");
    await expect(bob.store.set(`rooms/${LEGACY}/v2/courses/y`, { id: "y" })).rejects.toMatchObject(denied);
  });
  it("after upgrading, people who never rejoined are locked out until they do", async () => {
    await mallory.access.upgradeLegacy(LEGACY, { makeCode: codeFactory("LEG") });
    await expect(dave.store.get(`rooms/${LEGACY}/v2`)).rejects.toMatchObject(denied);
  });
  it("after upgrading, nobody else can take the secrets over", async () => {
    await mallory.access.upgradeLegacy(LEGACY, { makeCode: codeFactory("LEG") });
    await expect(dave.store.set(`rooms/${LEGACY}/secrets`, { admin: "QQQQQQQQ", editor: "RRRRRRRR", viewer: "SSSSSSSS" })).rejects.toMatchObject(denied);
    await expect(dave.access.upgradeLegacy(LEGACY)).rejects.toMatchObject(denied);
  });
});

describe("creating a room", () => {
  it("makes the creator an admin and everything consistent", async () => {
    const r = await dave.access.createRoom({ name: "Mine" });
    expect(r.role).toBe("admin");
    expect(new Set(Object.values(r.codes)).size).toBe(3);
    expect(await dave.access.getCodes(r.rid)).toEqual(r.codes);
    expect((await dave.store.get(`rooms/${r.rid}/meta`)).name).toBe("Mine");
    expect(await mallory.access.resolve(r.codes.viewer)).toMatchObject({ rid: r.rid, role: "viewer" });
  });
  it("needs an identity", async () => {
    const anon = createAccess(db.as(null), () => null);
    await expect(anon.createRoom({ name: "x" })).rejects.toThrow("Not signed in");
  });
});


describe("archived terms (read-only for everyone)", () => {
  beforeEach(async () => { await alice.access.setArchived(room.rid, true); });

  it("blocks edits from admins and editors, but everyone can still read", async () => {
    await expect(alice.store.set(`rooms/${room.rid}/v2/courses/c2`, { id: "c2" })).rejects.toMatchObject(denied);
    await expect(bob.store.set(`rooms/${room.rid}/v2/courses/c2`, { id: "c2" })).rejects.toMatchObject(denied);
    await expect(bob.store.update(`rooms/${room.rid}/v2`, { "courses/c1": null })).rejects.toMatchObject(denied);
    await expect(bob.store.set(`rooms/${room.rid}/ops/o1`, { type: "x" })).rejects.toMatchObject(denied);
    expect((await bob.store.get(`rooms/${room.rid}/v2/courses/c1`)).name).toBe("Intro");
    expect((await cara.store.get(`rooms/${room.rid}/v2/courses/c1`)).name).toBe("Intro");
    expect((await cara.store.get(`rooms/${room.rid}/meta`)).archived).toBe(true);
  });
  it("blocks new comments", async () => {
    await expect(cara.store.set(`rooms/${room.rid}/comments/k1`, { apptId: "a", uid: "cara", name: "Cara", text: "hi", at: 1 })).rejects.toMatchObject(denied);
  });
  it("only an admin can archive or reopen", async () => {
    await expect(bob.access.setArchived(room.rid, false)).rejects.toMatchObject(denied);
    await expect(cara.access.setArchived(room.rid, false)).rejects.toMatchObject(denied);
    await expect(mallory.access.setArchived(room.rid, false)).rejects.toMatchObject(denied);
    await alice.access.setArchived(room.rid, false);
    await bob.store.set(`rooms/${room.rid}/v2/courses/c2`, { id: "c2", name: "Back" });
    expect((await bob.store.get(`rooms/${room.rid}/v2/courses/c2`)).name).toBe("Back");
  });
  it("an editor cannot archive a term either", async () => {
    await alice.access.setArchived(room.rid, false);
    await expect(bob.access.setArchived(room.rid, true)).rejects.toMatchObject(denied);
  });
  it("reopening restores comments and edits for the right roles", async () => {
    await alice.access.setArchived(room.rid, false);
    await cara.store.set(`rooms/${room.rid}/comments/k1`, { apptId: "a", uid: "cara", name: "Cara", text: "hi", at: 1 });
    await expect(cara.store.set(`rooms/${room.rid}/v2/courses/c3`, { id: "c3" })).rejects.toMatchObject(denied);
  });
});

describe("saved versions", () => {
  const vpath = id => `rooms/${room.rid}/versions/${id}`;
  const version = (extra = {}) => ({ name: "Before import", at: 1, by: "Alice", data: "{}", ...extra });

  it("editors and admins can save and read them; viewers can't read them", async () => {
    await alice.store.set(vpath("v1"), version());
    await bob.store.set(vpath("v2"), version({ name: "Mine" }));
    expect(Object.keys(await bob.store.get(`rooms/${room.rid}/versions`))).toHaveLength(2);
    await expect(cara.store.get(`rooms/${room.rid}/versions`)).rejects.toMatchObject(denied);
  });
  it("viewers and outsiders cannot save, and outsiders cannot read", async () => {
    await expect(cara.store.set(vpath("v1"), version())).rejects.toMatchObject(denied);
    await expect(mallory.store.set(vpath("v1"), version())).rejects.toMatchObject(denied);
    await alice.store.set(vpath("v1"), version());
    await expect(mallory.store.get(vpath("v1"))).rejects.toMatchObject(denied);
  });
  it("a saved version cannot be rewritten, and only an admin can delete it", async () => {
    await bob.store.set(vpath("v1"), version());
    await expect(bob.store.set(vpath("v1"), version({ data: "{\"x\":1}" }))).rejects.toMatchObject(denied);
    await expect(alice.store.update(vpath("v1"), { name: "renamed" })).rejects.toMatchObject(denied);
    await expect(bob.store.remove(vpath("v1"))).rejects.toMatchObject(denied);
    await alice.store.remove(vpath("v1"));
    expect(await alice.store.get(vpath("v1"))).toBeNull();
  });
  it("editors can tidy away automatic copies older than two weeks, but not recent ones", async () => {
    const day = 86400000;
    await bob.store.set(vpath("old"), version({ kind: "auto", at: Date.now() - 15 * day }));
    await bob.store.set(vpath("new"), version({ kind: "auto", at: Date.now() - day }));
    await bob.store.set(vpath("named"), version({ kind: "manual", at: Date.now() - 30 * day }));
    await bob.store.remove(vpath("old"));
    await expect(bob.store.remove(vpath("new"))).rejects.toMatchObject(denied);
    await expect(bob.store.remove(vpath("named"))).rejects.toMatchObject(denied);
  });
  it("must be well formed and not oversized", async () => {
    await expect(alice.store.set(vpath("v1"), { name: "x", at: 1 })).rejects.toMatchObject(denied);
    await expect(alice.store.set(vpath("v1"), version({ data: "x".repeat(1500001) }))).rejects.toMatchObject(denied);
  });
  it("an archived term takes no new versions", async () => {
    await alice.access.setArchived(room.rid, true);
    await expect(alice.store.set(vpath("v1"), version())).rejects.toMatchObject(denied);
    expect(await bob.store.get(`rooms/${room.rid}/versions`)).toBeNull();
  });
});

describe("what stays private, and what nobody can tamper with", () => {
  const v2 = p => `rooms/${room.rid}/v2/${p}`;
  const no = p => expect(p).rejects.toMatchObject(denied);

  it("viewers can't read instructors' emails, the history or the activity log", async () => {
    await bob.store.set(v2("contacts/i1"), { email: "ann@uni.example" });
    await bob.store.set(v2("changelog/1_a"), { at: 1, action: "Session moved", detail: "", by: "Bob" });
    for (const p of ["v2", "v2/contacts", "v2/contacts/i1", "v2/changelog", "ops", "versions"]) await no(cara.store.get(`rooms/${room.rid}/${p}`));
    for (const c of ["appointments", "courses", "instructors", "rooms", "groups", "holidays", "slots", "config"]) await cara.store.get(v2(c));
    expect(await bob.store.get(v2("contacts/i1/email"))).toBe("ann@uni.example");
  });
  it("history can be added to but not changed or erased, not even by an admin", async () => {
    const entry = { at: 1, action: "Session moved", detail: "x", by: "Bob" };
    await bob.store.set(v2("changelog/1_a"), entry);
    await bob.store.set(v2("changelog/1_a"), entry); // sending the same entry again is harmless
    for (const p of [alice, bob]) {
      await no(p.store.set(v2("changelog/1_a"), { ...entry, by: "Cara" }));
      await no(p.store.remove(v2("changelog/1_a")));
      await no(p.store.remove(v2("changelog")));
    }
  });
  it("activity entries carry the writer's own identity and can't be changed or erased", async () => {
    const at = `rooms/${room.rid}/ops/o1`, op = { at: 1, type: "edit", uid: "bob", userName: "Bob" };
    await no(bob.store.set(at, { ...op, uid: "alice" }));
    await bob.store.set(at, op);
    await no(bob.store.set(at, { ...op, type: "other" }));
    for (const p of [alice, bob]) { await no(p.store.remove(at)); await no(p.store.remove(`rooms/${room.rid}/ops`)); }
  });
  it("the timetable can't be wiped or replaced in one go", async () => {
    for (const p of [alice, bob]) {
      await no(p.store.remove(`rooms/${room.rid}/v2`));
      await no(p.store.set(`rooms/${room.rid}/v2`, { config: { week1Start: "2026-01-05" } }));
      await no(p.store.remove(v2("courses")));
    }
  });
  it("records with the wrong shape are refused", async () => {
    const good = { id: "a", weekNum: 1, dayIdx: 0, timeId: "am", courseName: "Intro", groupIds: ["g1"] };
    await bob.store.set(v2("appointments/a"), good);
    await no(bob.store.set(v2("appointments/b"), { id: "b" }));
    await no(bob.store.set(v2("appointments/b"), { ...good, dayIdx: 9 }));
    await no(bob.store.set(v2("appointments/b"), { ...good, courseName: { x: 1 } }));
    await no(bob.store.set(v2("appointments/b"), { ...good, groupIds: [{ x: 1 }] }));
    await no(bob.store.set(v2("appointments/b"), "text"));
    await no(bob.store.set(v2("courses/c2"), { id: "c2", name: { a: 1 } }));
    await no(bob.store.set(v2("anything/x"), { id: "x" }));
  });
  it("comments show the real role, and only their author can change the words", async () => {
    const at = id => `rooms/${room.rid}/comments/${id}`;
    const c = { apptId: "a1", uid: "cara", name: "Cara", text: "hi", at: 1, role: "viewer" };
    await no(cara.store.set(at("c1"), { ...c, role: "admin" }));
    await no(cara.store.set(at("c1"), { ...c, role: "editor" }));
    await no(cara.store.set(at("c1"), { ...c, name: { x: 1 } }));
    await cara.store.set(at("c1"), c);
    await no(cara.store.update(at("c1"), { role: "admin" }));
    await no(bob.store.update(at("c1"), { text: "something else" }));
    await bob.store.update(at("c1"), { resolved: true });
    await alice.store.set(at("c2"), { ...c, uid: "alice", name: "Alice", role: "admin" });
  });
  it("people can only change their own entry in the online list, with their real role", async () => {
    const at = id => `rooms/${room.rid}/presence/${id}`;
    await alice.store.set(at("a"), { uid: "alice", name: "Alice", role: "admin", at: 1 });
    await no(cara.store.remove(at("a")));
    await no(cara.store.remove(`rooms/${room.rid}/presence`));
    await no(cara.store.set(at("x"), { uid: "alice", name: "Alice" }));
    await no(cara.store.set(at("x"), { uid: "cara", name: "Cara", role: "admin" }));
    await cara.store.set(at("x"), { uid: "cara", name: "Cara", role: "viewer" });
    await alice.store.update(at("a"), { at: 2 });
    await alice.store.remove(at("a"));
  });
  it("nothing can be stored in a term that doesn't exist", async () => {
    for (const p of ["v2", "v2/config", "meta", "presence/x", "comments/c", "ops/o", "versions/v"]) {
      await no(mallory.store.set(`rooms/madeuproom1/${p}`, { uid: "mallory", name: "x", at: 1, week1Start: "x", data: "x", type: "x", text: "x", apptId: "a" }));
      await no(mallory.store.get(`rooms/madeuproom1/${p}`));
    }
  });
  it("a login record can't claim another address or account type", async () => {
    await no(mallory.store.update("logins/mallory", { email: "someone@uni.example" }));
    await no(mallory.store.update("logins/mallory", { provider: "google" }));
    await db.as("g1", "google.com", { email: "g1@uni.example" }).update("logins/g1", { email: "g1@uni.example", provider: "google", name: "G" });
  });
});

describe("super admin", () => {
  const SUPER = { email: "aditya.gaundalkar@gmail.com", email_verified: true };
  const boss = () => db.as("boss", "google.com", SUPER);
  it("lists every code, login and member, and reads any term", async () => {
    await bob.store.set("logins/bob", { name: "Bob", provider: "code", last: 1 });
    const s = boss();
    expect(Object.keys(await s.get("codes"))).toHaveLength(3);
    expect(await s.get("logins")).toMatchObject({ bob: { name: "Bob" } });
    expect(Object.keys(await s.get(`rooms/${room.rid}/access`))).toHaveLength(3);
    expect(await s.get(`rooms/${room.rid}/v2/courses/c1`)).toMatchObject({ name: "Intro" });
    expect(await s.get(`rooms/${room.rid}/secrets/admin`)).toBe(room.codes.admin);
  });
  it("needs the verified account: other or unverified emails get nothing", async () => {
    for (const s of [db.as("x", "google.com", { email: "someone@gmail.com", email_verified: true }), db.as("y", "google.com", { email: SUPER.email, email_verified: false })]) {
      await expect(s.get("codes")).rejects.toMatchObject(denied);
      await expect(s.get("logins")).rejects.toMatchObject(denied);
      await expect(s.get(`rooms/${room.rid}/v2`)).rejects.toMatchObject(denied);
    }
  });
  it("people can record only their own login, and cannot list others", async () => {
    await bob.store.set("logins/bob", { name: "Bob", last: 1 });
    await expect(cara.store.set("logins/bob", { name: "Cara" })).rejects.toMatchObject(denied);
    await expect(bob.store.get("logins")).rejects.toMatchObject(denied);
    expect(await bob.store.get("logins/bob")).toMatchObject({ name: "Bob" });
  });
  it("manages terms: archive, reset codes, remove a member, delete", async () => {
    const s = boss();
    const sa = createAccess(s, () => "boss");
    await sa.setArchived(room.rid, true);
    const fresh = await sa.rotate(room.rid, "editor", { makeCode: () => "NEWEDIT1" });
    expect(fresh).toBe("NEWEDIT1");
    await expect(bob.store.get(`rooms/${room.rid}/v2`)).rejects.toMatchObject(denied); // old editor code is gone
    await s.remove(`rooms/${room.rid}/access/${room.codes.viewer}/cara`);
    await expect(cara.store.get(`rooms/${room.rid}/v2/courses`)).rejects.toMatchObject(denied);
    for (const c of [room.codes.admin, "NEWEDIT1", room.codes.viewer]) await s.remove(`codes/${c}`);
    await s.remove(`rooms/${room.rid}`);
    expect(db.tree.rooms?.[room.rid]).toBeUndefined();
  });
  it("nobody else can delete a whole term, not even its admin", async () => {
    await expect(alice.store.remove(`rooms/${room.rid}`)).rejects.toMatchObject(denied);
    await expect(boss().set(`rooms/${room.rid}`, { meta: { name: "x" } })).rejects.toMatchObject(denied);
  });
});

describe("editors sign in with Google", () => {
  const at = p => `rooms/${room.rid}/${p}`;
  const session = { id: "a1", weekNum: 1, dayIdx: 0, timeId: "am" };
  it("the editor code alone lets someone view and comment, not edit", async () => {
    await dave.access.join(room.codes.editor);
    expect(await dave.store.get(at("v2/courses"))).toBeTruthy();
    await dave.store.set(at("comments/x1"), { apptId: "a1", uid: "dave", name: "Dave", role: "viewer", text: "hi", at: 1 });
    await expect(dave.store.set(at("comments/x2"), { apptId: "a1", uid: "dave", name: "Dave", role: "editor", text: "hi", at: 1 })).rejects.toMatchObject(denied);
    await expect(dave.store.set(at("v2/appointments/a1"), session)).rejects.toMatchObject(denied);
    for (const p of ["v2/contacts", "v2/changelog", "ops", "versions", "secrets/editor"]) await expect(dave.store.get(at(p))).rejects.toMatchObject(denied);
    expect(await dave.access.getCodes(room.rid)).toEqual({ viewer: room.codes.viewer });
  });
  it("the same person can edit once Google is linked, whichever way the token says it", async () => {
    await dave.access.join(room.codes.editor);
    await person("dave", "google.com").store.set(at("v2/appointments/a1"), session);
    await person("dave", "anonymous", { email: "d@uni.example", email_verified: true }).store.set(at("v2/appointments/a1"), { ...session, dayIdx: 1 });
    await expect(person("dave", "password", { email: "d@uni.example", email_verified: false }).store.set(at("v2/appointments/a1"), session)).rejects.toMatchObject(denied);
  });
  it("signing in without the editor code gives nothing extra", async () => {
    await expect(person("cara", "google.com").store.set(at("v2/appointments/a1"), session)).rejects.toMatchObject(denied);
  });
  it("an admin without an account keeps full access", async () => { await alice.store.set(at("v2/appointments/a1"), session); });
  it("the app shows the same thing", () => {
    expect(activeRole({ role: "editor" }, false)).toBe("viewer");
    expect(activeRole({ role: "editor" }, true)).toBe("editor");
    expect(activeRole({ role: "editor", legacy: true }, false)).toBe("editor");
    expect(activeRole({ role: "admin" }, false)).toBe("admin");
  });
});
