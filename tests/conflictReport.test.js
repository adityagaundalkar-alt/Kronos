import { describe, it, expect } from "vitest";
import { getAllConflicts } from "../src/conflicts.js";
import { groupClashes, ruleIssues, suggestSeriesFixes, termRules, rulesSummary, weeksLabel, matchesFilter } from "../src/conflictReport.js";

const slots = [{ id: "am", label: "09:00 – 12:00", short: "Morning" }, { id: "pm", label: "13:00 – 16:00", short: "Afternoon" }, { id: "ev", label: "17:00 – 20:00", short: "Evening" }];
const A = (id, o = {}) => ({ id, weekNum: 1, dayIdx: 1, timeId: "am", courseId: "c1", instructorId: "", roomId: "", groupIds: ["g1"], section: "", ...o });
const base = (appointments, o = {}) => ({
  week1Start: "2027-02-08", slots, holidays: [], instructors: [], courses: [{ id: "c1", code: "C1" }, { id: "c2", code: "C2" }],
  groups: [{ id: "g1", name: "Cohort 2 CS", size: 20 }, { id: "g2", name: "Cohort 3 CS", size: 30 }],
  rooms: [{ id: "small", name: "Room 305", capacity: 20 }, { id: "big", name: "Room 301", capacity: 72 }, { id: "mid", name: "Room 302", capacity: 48 }],
  settings: {}, appointments, ...o,
});
const weekly = (prefix, weeks, o) => Object.fromEntries(weeks.map(w => [`${prefix}${w}`, A(`${prefix}${w}`, { weekNum: w, ...o })]));

describe("groupClashes", () => {
  it("folds a clash that repeats every week into one series", () => {
    const apps = { ...weekly("a", [1, 2, 3, 5], { courseId: "c1" }), ...weekly("b", [1, 2, 3, 5], { courseId: "c2" }) };
    const st = base(apps);
    const s = groupClashes(getAllConflicts(apps, slots), st);
    expect(s).toHaveLength(1);
    expect(s[0].weeks).toEqual([1, 2, 3, 5]);
    expect(s[0].sideA).toHaveLength(4);
    expect(s[0].text).toBe("Cohort 2 CS has two classes at once.");
    expect(weeksLabel(s[0].weeks)).toBe("W1–W3, W5");
  });
  it("keeps different clash types and different times apart", () => {
    const apps = { a: A("a", { instructorId: "i1" }), b: A("b", { courseId: "c2", instructorId: "i1" }), c: A("c", { weekNum: 2, dayIdx: 2 }), d: A("d", { weekNum: 2, dayIdx: 2, courseId: "c2" }) };
    const s = groupClashes(getAllConflicts(apps, slots), base(apps, { instructors: [{ id: "i1", name: "Dr Lee" }] }));
    expect(s.map(x => x.type).sort()).toEqual(["group", "group", "instructor"]);
    expect(s.find(x => x.type === "instructor").text).toBe("Dr Lee is teaching two classes at once.");
  });
});

describe("termRules", () => {
  it("defaults to every day and slot, and reads Firebase-style objects", () => {
    expect(termRules(base({})).days).toEqual([0, 1, 2, 3, 4, 5]);
    const st = base({}, { settings: { rules: { days: { 0: 1, 1: 2, 2: 3, 3: 4, 4: 5 }, slotIds: ["am", "pm"] } } });
    expect(termRules(st).days).toEqual([1, 2, 3, 4, 5]);
    expect(rulesSummary(st)).toBe("Tue–Sat · Morning, Afternoon");
  });
});

describe("ruleIssues", () => {
  const rules = { settings: { rules: { days: [1, 2, 3, 4, 5], slotIds: ["am", "pm"] } } };
  it("flags Monday and evening sessions as series", () => {
    const apps = { ...weekly("m", [1, 2], { dayIdx: 0 }), e: A("e", { timeId: "ev", courseId: "c2" }) };
    const r = ruleIssues(base(apps, rules));
    expect(r.offday).toHaveLength(1);
    expect(r.offday[0].ids).toEqual(["m1", "m2"]);
    expect(r.offday[0].text).toBe("Monday isn't a teaching day this term.");
    expect(r.offhours[0].text).toMatch(/Evening .* isn't a teaching time/);
  });
  it("flags custom times that spill out of their slot", () => {
    const r = ruleIssues(base({ a: A("a", { timeId: "pm", start: "15:00", end: "17:00" }) }, rules));
    expect(r.offhours[0].text).toBe("It runs 15:00–17:00, outside the Afternoon slot (13:00 – 16:00).");
  });
  it("flags rooms too small, holidays, and instructor availability", () => {
    const apps = { a: A("a", { roomId: "small", groupIds: ["g1", "g2"] }), h: A("h", { weekNum: 1, dayIdx: 2, courseId: "c2", groupIds: ["g2"], instructorId: "i1" }) };
    const r = ruleIssues(base(apps, { holidays: [{ date: "2027-02-10", name: "Makha Bucha" }], instructors: [{ id: "i1", name: "Dr Lee", availability: { 1: ["am"] } }] }));
    expect(r.capacity[0].text).toBe("Room 305 seats 20, but 50 students are booked into it.");
    expect(r.holiday[0].text).toBe("This is on Makha Bucha.");
    expect(r.availability[0].text).toBe("Dr Lee isn't available on Wednesday mornings.");
  });
  it("flags courses with the wrong number of lectures", () => {
    const r = ruleIssues(base(weekly("a", [1, 2, 3], {})));
    expect(r.count.map(x => x.text)).toEqual(["C1 has 3 lectures; it needs 15 (12 missing)."]);
  });
});

describe("suggestSeriesFixes", () => {
  const rules = { settings: { rules: { days: [1, 2, 3, 4, 5], slotIds: ["am", "pm"] } } };
  it("moves a whole series to a time that is free every week, keeping to the teaching days and slots", () => {
    const apps = { ...weekly("a", [1, 2], { roomId: "big" }), ...weekly("b", [1, 2], { courseId: "c2", roomId: "mid" }), x: A("x", { weekNum: 2, timeId: "pm", courseId: "c2", groupIds: ["g1"] }) };
    const { moves } = suggestSeriesFixes(base(apps, rules), ["a1", "a2"]);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every(m => m.changes.dayIdx >= 1)).toBe(true);
    expect(moves.every(m => m.changes.timeId !== "ev")).toBe(true);
    expect(moves.some(m => m.changes.dayIdx === 1 && m.changes.timeId === "pm")).toBe(false); // W2 Tue pm is busy for g1
    expect(moves.some(m => "weekNum" in m.changes)).toBe(false);
  });
  it("picks a room that fits when the current one is too small", () => {
    const apps = { a: A("a", { roomId: "small", groupIds: ["g1", "g2"] }) };
    const { rooms, moves } = suggestSeriesFixes(base(apps, rules), ["a"]);
    expect(rooms.map(r => r.changes.roomId)).toEqual(["big"]); // Room 302 has 48 seats, 50 are needed
    expect(moves[0].changes.roomId).toBe("big");
  });
  it("can move a single session to a nearby week", () => {
    const apps = { a: A("a") };
    const st = base(apps, { settings: { rules: { days: [1], slotIds: ["am"] } } });
    const { moves } = suggestSeriesFixes(st, ["a"]);
    expect(moves.map(m => m.changes.weekNum)).toEqual([2, 3]);
  });
});

describe("matchesFilter", () => {
  it("filters by week, group, course and instructor", () => {
    const s = [A("a", { weekNum: 3, instructorId: "i1" })];
    expect(matchesFilter(s, { week: "3", groupId: "g1", courseId: "c1", instructorId: "i1" })).toBe(true);
    expect(matchesFilter(s, { week: "4" })).toBe(false);
    expect(matchesFilter(s, { week: "", groupId: "g2" })).toBe(false);
  });
});
