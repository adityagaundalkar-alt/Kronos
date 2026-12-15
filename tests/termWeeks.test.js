import { describe, it, expect } from "vitest";
import { termWeekCount, termWeeks, teachingWeeks, weekLabel, DEFAULT_WEEKS, MAX_WEEKS } from "../src/constants.js";
import { jobWeeks, runAutoSchedule } from "../src/scheduler.js";
import { buildPlan, paceOf, suggestPlacements } from "../src/plan.js";
import { ruleIssues, suggestSeriesFixes } from "../src/conflictReport.js";
import { planMoves } from "../src/move.js";
import { exportModel } from "../src/xlsxExport.js";

const slots = [{ id: "am", label: "09:00 – 12:00", short: "Morning" }, { id: "pm", label: "13:00 – 16:00", short: "Afternoon" }];
const A = (id, o = {}) => ({ id, weekNum: 1, dayIdx: 1, timeId: "am", courseId: "c1", courseCode: "C1", courseName: "Course 1", instructorId: "", roomId: "", groupIds: ["g1"], section: "", ...o });
// Jun 2027 summer term: 8 weeks from Mon 21 Jun.
const summer = (appointments = {}, weeks = 8) => ({
  week1Start: "2027-06-21", slots, holidays: [], instructors: [], rooms: [{ id: "r1", name: "Room 301", capacity: 72 }],
  groups: [{ id: "g1", name: "Cohort 9 CS", size: 15 }], courses: [{ id: "c1", code: "C1", name: "Course 1", running: true, targetSessions: 15 }],
  settings: weeks == null ? {} : { weeks }, appointments,
});

describe("term length setting", () => {
  it("is 16 weeks when unset, and reads settings.weeks otherwise", () => {
    expect(termWeekCount({})).toBe(DEFAULT_WEEKS);
    expect(termWeekCount(summer({}, null))).toBe(16);
    expect(termWeekCount(summer())).toBe(8);
    expect(termWeekCount(summer({}, "10"))).toBe(10);
    expect(termWeekCount(summer({}, 0))).toBe(16);
    expect(termWeekCount(summer({}, 99))).toBe(MAX_WEEKS);
  });
  it("lists orientation and weeks 1..n, plus later weeks that still have sessions", () => {
    expect(termWeeks(summer()).map(w => w.n)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const late = termWeeks(summer({ x: A("x", { weekNum: 12 }) }));
    expect(late.map(w => w.n)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 12]);
    expect(late.at(-1)).toMatchObject({ outside: true, label: "Week 12 (after term)" });
    expect(weekLabel(0)).toBe("Orientation");
  });
});

describe("scheduler and course plan respect the term length", () => {
  it("'all weeks' means the term's weeks, and ranges are cut at the last week", () => {
    expect(jobWeeks({ weeksMode: "all" }, 8)).toEqual(teachingWeeks(8));
    expect(jobWeeks({ weeksMode: "range", weekStart: 5, weekEnd: 16 }, 8)).toEqual([5, 6, 7, 8]);
    expect(jobWeeks({ weeksMode: "custom", customWeeks: [2, 9, 12] }, 8)).toEqual([2]);
    expect(jobWeeks({ weeksMode: "all" })).toHaveLength(16);
  });
  it("auto-schedule places nothing after week 8", () => {
    const st = summer();
    const res = runAutoSchedule(st, [{ courseId: "c1", groupIds: ["g1"], weeksMode: "all", sessionsPerWeek: 1 }], { makeId: (() => { let i = 0; return () => `n${i++}`; })() });
    const weeks = res.scheduled.map(a => a.weekNum);
    expect(weeks.length).toBe(8);
    expect(Math.max(...weeks)).toBe(8);
  });
  it("suggests missing lectures only inside the term", () => {
    const st = summer({ a: A("a") });
    const row = buildPlan(st).rows[0];
    const { perWeek } = suggestPlacements(st, row);
    expect(perWeek.every(p => p.weekNum <= 8)).toBe(true);
    expect(perWeek.length).toBe(7);
  });
  it("pace flags lectures after the last week", () => {
    const st = summer({ a: A("a", { weekNum: 7 }), b: A("b", { weekNum: 10 }) });
    const pace = buildPlan(st).rows[0].pace;
    expect(pace.afterTerm.map(a => a.id)).toEqual(["b"]);
    expect(pace.gaps).toEqual([]);
    expect(paceOf([A("a", { weekNum: 16 })], () => "").issues).toBe(0); // default 16-week term
  });
});

describe("Conflicts tab and moves respect the term length", () => {
  it("reports sessions after the last week as a rule issue", () => {
    const issues = ruleIssues(summer({ a: A("a", { weekNum: 8 }), b: A("b", { weekNum: 9 }), c: A("c", { weekNum: 10 }) }));
    expect(issues.outside).toHaveLength(1);
    expect(issues.outside[0].ids).toEqual(["b", "c"]);
    expect(issues.outside[0].text).toBe("This term ends after week 8.");
    expect(ruleIssues(summer({ a: A("a", { weekNum: 16 }) }, null)).outside).toHaveLength(0);
  });
  it("doesn't suggest fixes past the last week", () => {
    const st = summer({ a: A("a", { weekNum: 8 }) });
    const { moves } = suggestSeriesFixes(st, ["a"], { limit: 50 });
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every(m => (m.changes.weekNum ?? 8) <= 8)).toBe(true);
  });
  it("blocks moving a session past the last week", () => {
    const st = summer({ a: A("a", { weekNum: 7 }) });
    expect(planMoves(st, [{ id: "a", weekNum: 9 }]).blocked).toEqual([{ id: "a", reason: "outside the term's weeks" }]);
    expect(planMoves(st, [{ id: "a", weekNum: 8 }]).moved).toEqual(["a"]);
  });
});

describe("Excel export respects the term length", () => {
  it("draws only the term's weeks, plus later weeks that still have sessions", () => {
    expect(exportModel(summer({ a: A("a") })).weeks.map(w => w.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const m = exportModel(summer({ a: A("a"), b: A("b", { weekNum: 11 }) }));
    expect(m.weeks.map(w => w.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 11]);
    expect(m.appts.map(a => a.id)).toEqual(["a", "b"]);
    expect(exportModel(summer({}, null)).weeks).toHaveLength(16);
  });
});
