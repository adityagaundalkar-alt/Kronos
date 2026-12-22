// The Dec 2026 round of fixes: history, slots, load, Away, TA, exams, exports, "what changed" and offline changes.
import { describe, it, expect } from "vitest";
import { withHistory, byDay } from "../src/changelog.js";
import { replaceSlots, destination, slotUse } from "../src/slots.js";
import { instructorLoad } from "../src/load.js";
import { splitTA, taOf } from "../src/ta.js";
import { ruleIssues, suggestSeriesFixes } from "../src/conflictReport.js";
import { buildPlan, sessionLabel, numberSessions } from "../src/plan.js";
import { buildCalendar } from "../src/calendar.js";
import { timetableHTML } from "../src/htmlExport.js";
import { toCSV } from "../src/download.js";
import { snapshot, changesSince, summary } from "../src/whatsNew.js";
import { createOutbox } from "../src/outbox.js";
import { versionsToPrune } from "../src/versions.js";
import { sanitizeState, termFrom } from "../src/state.js";
import { stateToFlat, treeToState, flatToTree, applyRemoteChange, diffFlat } from "../src/sync.js";
import { isMonday } from "../src/dates.js";
import { applyCommentEvent, openTotal } from "../src/comments.js";
import { runAutoSchedule } from "../src/scheduler.js";

const appt = (id, extra = {}) => ({ id, weekNum: 1, dayIdx: 0, timeId: "am", courseId: "c1", courseCode: "CS1", courseName: "Intro", instructorId: "i1", roomId: "r1", groupIds: ["g1"], ...extra });
const term = (apps = [appt("a")], extra = {}) => sanitizeState({
  week1Start: "2027-02-08", settings: { semester: "Feb 2027" }, changelog: [], holidays: [],
  slots: [{ id: "am", short: "Morning", label: "09:00 – 12:00" }, { id: "pm", short: "Afternoon", label: "13:00 – 16:00" }, { id: "ev", short: "Evening", label: "17:00 – 20:00" }],
  courses: [{ id: "c1", code: "CS1", name: "Intro" }], instructors: [{ id: "i1", name: "Ann Lee", maxLoad: 2, available: true, email: "ann@uni.example" }],
  rooms: [{ id: "r1", name: "R1", capacity: 40 }, { id: "r2", name: "R2", capacity: 40 }], groups: [{ id: "g1", name: "Cohort 1" }],
  appointments: Object.fromEntries(apps.map(a => [a.id, a])), ...extra,
});

describe("history", () => {
  const old = [{ at: 1, action: "A" }];
  it("adds the person's name to new entries and leaves old ones alone", () => {
    const next = withHistory({ changelog: old }, { changelog: [...old, { at: 2, action: "Session moved", detail: "x" }] }, { opType: "moved", by: "Ann" });
    expect(next.changelog).toEqual([{ at: 1, action: "A" }, { at: 2, action: "Session moved", detail: "x", by: "Ann" }]);
  });
  it("writes an entry for changes that didn't, and never loses the past", () => {
    const next = withHistory({ changelog: old }, { changelog: [] }, { opType: "cleared term", by: "Ann", at: 5 });
    expect(next.changelog).toEqual([old[0], { at: 5, action: "Cleared term", detail: "", by: "Ann" }]);
  });
  it("groups by day, newest first", () => {
    const d = (day, h) => new Date(2026, 11, day, h).getTime();
    const g = byDay([{ at: d(21, 9), action: "a" }, { at: d(22, 9), action: "b" }, { at: d(22, 11), action: "c" }]);
    expect(g.map(x => x.items.map(e => e.action))).toEqual([["c", "b"], ["a"]]);
    expect(g[0].day).toMatch(/22 Dec 2026/);
  });
  it("is only ever added to in the database", () => {
    expect(diffFlat({ "changelog/1": { at: 1 }, "courses/x": { id: "x" } }, { "changelog/2": { at: 2 } })).toEqual({ "changelog/2": { at: 2 }, "courses/x": null });
  });
});

describe("removing a time slot", () => {
  it("moves its sessions, availability and teaching times", () => {
    const s = term([appt("a", { start: "09:30", end: "11:00" }), appt("b", { timeId: "pm" })], { settings: { rules: { days: [1], slotIds: ["am", "pm"] } } });
    s.instructors[0].availability = { 0: ["am", "pm"] };
    const { state, moved, stuck } = replaceSlots(s, s.slots.filter(x => x.id !== "am"), { am: "ev" });
    expect([moved, stuck]).toEqual([1, 0]);
    expect(state.appointments.a).toMatchObject({ timeId: "ev" });
    expect(state.appointments.a.start).toBeUndefined();
    expect(state.instructors[0].availability[0]).toEqual(["pm"]);
    expect(state.settings.rules.slotIds).toEqual(["pm"]);
    expect(slotUse(s.appointments, "am")).toBe(1);
  });
  it("follows a chain, and reports sessions with nowhere to go", () => {
    const s = term();
    expect(destination("am", { am: "pm", pm: "ev" }, [{ id: "ev" }])).toBe("ev");
    expect(destination("am", { am: "pm", pm: "am" }, [{ id: "ev" }])).toBe("");
    expect(replaceSlots(s, s.slots.slice(1)).stuck).toBe(1);
  });
});

describe("instructors", () => {
  it("load is the busiest week, not the whole term", () => {
    const l = instructorLoad(term([1, 2, 3].map(w => appt("a" + w, { weekNum: w })).concat(appt("x", { weekNum: 2, dayIdx: 1 }))).appointments, "i1");
    expect(l).toMatchObject({ total: 4, peak: 2, peakWeeks: [2] });
    expect(instructorLoad({}, "i1")).toMatchObject({ total: 0, peak: 0 });
  });
  it("someone marked Away with sessions is one issue; other fixes still work", () => {
    const s = term([appt("a"), appt("b", { weekNum: 2, dayIdx: 3 })]);
    expect(ruleIssues(s).availability).toHaveLength(0);
    s.instructors[0].available = false;
    const [card, ...rest] = ruleIssues(s).availability;
    expect(rest).toHaveLength(0);
    expect(card).toMatchObject({ away: true, fix: null, ids: ["a", "b"] });
    expect(card.text).toMatch(/Ann Lee is marked Away/);
    expect(suggestSeriesFixes(s, ["a"]).moves.length).toBeGreaterThan(0);
  });
  it("emails are stored apart and come back together", () => {
    const flat = stateToFlat(term());
    expect(flat["instructors/i1"].email).toBeUndefined();
    expect(flat["contacts/i1"]).toEqual({ email: "ann@uni.example" });
    expect(treeToState(flatToTree(flat)).instructors[0].email).toBe("ann@uni.example");
  });
  it("live changes keep, change and clear the email, in either order", () => {
    const s = term();
    expect(applyRemoteChange(s, "instructors", "i1", { id: "i1", name: "Ann B", _o: 0 }).instructors[0]).toMatchObject({ name: "Ann B", email: "ann@uni.example" });
    expect(applyRemoteChange(s, "contacts", "i1", null).instructors[0].email).toBe("");
    let t = applyRemoteChange(s, "contacts", "i2", { email: "b@uni.example" });
    t = applyRemoteChange(t, "instructors", "i2", { id: "i2", name: "Bo", _o: 1 });
    expect(t.instructors[1]).toMatchObject({ name: "Bo", email: "b@uni.example" });
  });
});

describe("TA and exams", () => {
  it("reads the TA from its own field or from the notes", () => {
    expect(splitTA("Session 3 · TA: Ann · bring laptops")).toEqual({ ta: "Ann", notes: "Session 3 · bring laptops" });
    expect(splitTA("a; b")).toEqual({ ta: "", notes: "a; b" });
    expect(taOf({ ta: "Bo", notes: "TA: Ann" })).toBe("Bo");
  });
  it("an exam counts towards the course and keeps its S-number", () => {
    const s = numberSessions(term([appt("a"), appt("b", { weekNum: 2, kind: "exam" }), appt("c", { weekNum: 3, kind: "extra" })]));
    expect(sessionLabel(s.appointments.b)).toBe("S2");
    expect(buildPlan(s).rows[0]).toMatchObject({ lectures: [{ id: "a" }, { id: "b" }], extras: [{ id: "c" }] });
  });
  it("auto-schedule's replace option leaves exams where they are", () => {
    const s = term([appt("a"), appt("b", { dayIdx: 3, kind: "exam" })]);
    const res = runAutoSchedule(s, [{ courseId: "c1", instructorId: "i1", groupIds: ["g1"], weeks: [1], replaceExisting: true }]);
    expect(res.removed).toEqual(["a"]);
  });
});

describe("exports", () => {
  it("the printable page escapes everything people type", () => {
    const x = "<img src=x onerror=alert(1)>";
    const s = term([appt("a", { courseName: x, courseCode: x, section: x, ta: x })], { settings: { semester: x, institution: x } });
    s.slots[0] = { id: "am", short: x, label: x }; s.rooms[0].name = x; s.instructors[0].name = x;
    s.holidays = [{ id: "h", date: "2027-02-09", name: x }];
    const html = timetableHTML(s, x, Object.values(s.appointments));
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).not.toMatch(/https?:\/\//); // nothing is loaded from elsewhere
  });
  it("CSV doubles quotes", () => { expect(toCSV([['say "hi"', null, 3]])).toBe('"say ""hi""","","3"'); });
  it("the calendar file has one event per session at the right local time", () => {
    const s = term([appt("a", { ta: "Bo", notes: "one, two; three" }), appt("b", { dayIdx: 1, start: "10:00", end: "11:30", courseName: "ภาษาไทย".repeat(20) })]);
    const ics = buildCalendar(s, Object.values(s.appointments), "Ann", new Date(0));
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).toContain("DTSTART:20270208T090000\r\nDTEND:20270208T120000");
    expect(ics).toContain("DTSTART:20270209T100000\r\nDTEND:20270209T113000");
    expect(ics.replace(/\r\n /g, "")).toContain("Notes: one\\, two\\; three");
    ics.split("\r\n").forEach(l => expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75));
  });
});

describe("what changed since last time", () => {
  it("lists moved, added and removed sessions", () => {
    const before = snapshot(term([appt("a"), appt("b", { weekNum: 2 }), appt("c", { weekNum: 3 })]));
    const list = changesSince(before, term([appt("a", { dayIdx: 2, timeId: "pm", roomId: "r2" }), appt("b", { weekNum: 2, notes: "only a note" }), appt("d", { weekNum: 4 })]));
    expect(list.map(x => [x.id, x.kind])).toEqual([["a", "changed"], ["c", "removed"], ["d", "added"]]);
    expect(list[0].text).toBe("W1 Mon 09:00 – 12:00 → W1 Wed 13:00 – 16:00, room R1 → R2");
    expect(summary(list)).toBe("1 changed, 1 added, 1 removed");
  });
});

describe("data that arrives broken", () => {
  it("is made safe to show", () => {
    const s = sanitizeState({ appointments: { x: { id: "x", courseName: { a: 1 }, weekNum: "3", dayIdx: null, timeId: "am", groupIds: [{ a: 1 }, "g1"] }, y: "text" }, courses: ["bad", { id: "c", name: { z: 1 } }, { id: "d" }], slots: { 0: { id: "am" } } });
    expect(Object.keys(s.appointments)).toEqual(["x"]);
    expect(s.appointments.x).toMatchObject({ courseName: "", weekNum: 3, dayIdx: 0, groupIds: ["g1"] });
    expect(s.courses.map(c => c.name)).toEqual(["", ""]);
    expect(s.slots).toEqual([{ id: "am", label: "", short: "" }]);
  });
  it("malformed comments are dropped or cleaned", () => {
    expect(applyCommentEvent({}, "1", { text: { a: 1 } })).toEqual({});
    expect(applyCommentEvent({}, "1", { text: "hi", name: { a: 1 }, apptId: "a" })["1"].name).toBe("Someone");
    expect(openTotal({ a: 2, gone: 3 }, { a: {} })).toBe(2);
  });
});

describe("smaller things", () => {
  it("knows a Monday", () => { expect([isMonday("2027-02-08"), isMonday("2027-02-09"), isMonday(""), isMonday("x")]).toEqual([true, false, false, false]); });
  it("copies last term's weekly pattern to new dates", () => {
    const old = term([appt("a", { locked: true })], { holidays: [{ id: "h", date: "2027-02-09" }], settings: { weeks: 8, semester: "Old" } });
    const t = termFrom(old, "New", { classes: true, week1Start: "2027-06-21" });
    expect(t).toMatchObject({ week1Start: "2027-06-21", holidays: [], changelog: [], settings: { semester: "New", weeks: 8 } });
    expect(t.appointments.a).toMatchObject({ weekNum: 1, dayIdx: 0, timeId: "am" });
    expect(t.appointments.a.locked).toBeUndefined();
    expect(termFrom(old, "New").appointments).toEqual({});
  });
  it("editors only tidy away old automatic versions", () => {
    const now = 100 * 86400000, day = 86400000;
    const list = [{ id: "m", kind: "manual", at: 1 }, { id: "old", kind: "auto", at: now - 20 * day }, { id: "new", kind: "auto", at: now - day }];
    expect(versionsToPrune(list, 1, { admin: false, now })).toEqual(["old"]);
    expect(versionsToPrune(list, 1, { admin: true, now })).toEqual(["old", "new"]);
  });
  it("the outbox keeps changes until they are confirmed, and survives a full or broken store", () => {
    const m = new Map(), store = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
    const o = createOutbox(store);
    o.add("r", { id: "1", at: Date.now(), changes: [] }); o.add("r", { id: "2", at: Date.now(), changes: [] });
    o.remove("r", "1");
    expect(o.list("r").map(b => b.id)).toEqual(["2"]);
    o.remove("r", ["2"]); expect(m.size).toBe(0);
    expect(createOutbox({ getItem: () => "{oops", setItem() { throw new Error("full"); }, removeItem() {} }).add("r", { id: "1" })).toBe(false);
  });
});
