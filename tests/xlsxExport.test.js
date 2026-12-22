import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import { buildTimetableWorkbook, sheetNamer, exportModel, xlsxFileName, programmeOf, groupFamilies, splitNotes, isLanguageSplit } from "../src/xlsxExport.js";

const SLOTS = [{ id: "am", label: "09:00 – 12:00", short: "Morning" }, { id: "pm", label: "13:00 – 16:00", short: "Afternoon" }, { id: "ev", label: "16:30 – 19:30", short: "Evening" }];
const state = () => ({
  week1Start: "2026-09-07",
  slots: SLOTS,
  settings: { institution: "Uni", semester: "Sep 2026", logo: "" },
  rooms: [{ id: "r1", name: "Room 301", capacity: 72 }, { id: "r2", name: "Studio Room", capacity: 24 }],
  instructors: [{ id: "i1", name: "Sorn" }, { id: "i2", name: "Pete" }],
  groups: [{ id: "g1", name: "C1 CS", size: 20 }, { id: "g2", name: "C1 IBM" }, { id: "g3", name: "Bad/Name:*?" }],
  courses: [{ id: "c1", code: "125-218", name: "Numerical Method", colorId: "cyan", sections: [] },
            { id: "c2", code: "117-403", name: "English", colorId: "amber", sections: [{ id: "s1", name: "Group 1", instructorId: "i2", groupIds: ["g1", "g2"], roomId: "" }] }],
  holidays: [{ id: "h", date: "2026-09-15", name: "Public Holiday" }],
  changelog: [{ at: Date.UTC(2026, 8, 1), action: "Session moved", detail: "125-218" }],
  appointments: {
    a: { id: "a", weekNum: 1, dayIdx: 3, timeId: "pm", courseId: "c1", courseCode: "125-218", courseName: "Numerical Method", instructorId: "i1", groupIds: ["g1"], roomId: "r1", num: 1 },
    b: { id: "b", weekNum: 2, dayIdx: 3, timeId: "pm", courseId: "c1", courseCode: "125-218", courseName: "Numerical Method", instructorId: "i1", groupIds: ["g1"], roomId: "r1", num: 2 },
    c: { id: "c", weekNum: 1, dayIdx: 0, timeId: "am", courseId: "c2", courseCode: "117-403", courseName: "English", instructorId: "i2", groupIds: ["g1", "g2"], roomId: "", sectionId: "s1", section: "Group 1", num: 1 },
  },
});

describe("Excel export", () => {
  it("makes the sample's sheets in the sample's order", () => {
    const wb = buildTimetableWorkbook(ExcelJS, state());
    expect(wb.worksheets.map(w => w.name)).toEqual(["C1 CS", "C1 IBM", "Course Date Summary", "Master Timetable", "Confirmed Dates Instructors", "Change Tracker"]);
  });

  it("lays the master grid out as week / day / room / slot with merged cells", () => {
    const ws = buildTimetableWorkbook(ExcelJS, state()).getWorksheet("Master Timetable");
    // Rooms (plus "No room yet", because one session has no room) under each day: 3 columns per day from C.
    expect(ws.getCell("A2").value).toBe("Week 1");
    expect(ws.getCell("C2").value).toBe("Monday, 7 September");
    expect(ws.getCell("F2").value).toBe("Tuesday, 8 September");
    expect(ws.getCell("C3").value).toBe("Room 301 (72)");
    expect(ws.getCell("E3").value).toBe("No room yet");
    expect(ws.getCell("B4").value).toBe("09:00 -\n12:00");
    // Thursday (day 3) starts at column C + 9 = L; afternoon starts at row 4 + 5.
    expect(ws.getCell("L9").value).toBe("125-218 Numerical Method\nSorn\nC1 CS\nSession 1");
    expect(ws.getCell("L9").fill.fgColor.argb).toBe("FF44BAB3");
    expect(ws.getCell("L13").isMerged).toBe(true);
    expect(ws.getCell("E4").value).toBe("117-403 English\nPete\nC1 CS, C1 IBM\nGroup 1\nSession 1");
    // Week 2's Tuesday is a holiday with nothing on it: one red band across the day per slot.
    const wk2 = 2 + 2 + 3 * 5; // row of Week 2's header
    expect(ws.getCell(`A${wk2}`).value).toBe("Week 2");
    expect(ws.getCell(`F${wk2 + 2}`).value).toBe("Public Holiday");
    expect(ws.getCell(`H${wk2 + 6}`).master.address).toBe(`F${wk2 + 2}`);
  });

  it("lists each group's own sessions and courses on its sheet", () => {
    const wb = buildTimetableWorkbook(ExcelJS, state());
    const ibm = wb.getWorksheet("C1 IBM");
    expect(ibm.getCell("L9").value).toBe(null);
    expect(ibm.getCell("E4").value).toContain("English");
    const cs = wb.getWorksheet("C1 CS");
    expect(cs.getCell("W2").value).toBe("C1 CS (20 students)"); // grid ends at T, then a gap, numbers in V, names in W
    expect([cs.getCell("V3").value, cs.getCell("W3").value, cs.getCell("W4").value]).toEqual([1, "117-403 English", "125-218 Numerical Method"]);
  });

  it("fills the course date summary with links into the master grid", () => {
    const ws = buildTimetableWorkbook(ExcelJS, state()).getWorksheet("Course Date Summary");
    expect(ws.getCell("A1").value).toBe("Course Date Summary");
    expect(ws.getRow(5).values.slice(1)).toEqual(["Course", "Instructor", "Event", "Schedule", "Copy-ready Summary", "Source Cell"]);
    expect(ws.getCell("A7").value).toBe("125-218 Numerical Method");
    expect(ws.getCell("D7").value).toBe("Thursday, 10 September 2026 13:00 - 16:00 Room 301");
    expect(ws.getCell("E7").value.result).toBe("Course: 125-218 Numerical Method by Sorn\nSession 1: Thursday, 10 September 2026 13:00 - 16:00 Room 301");
    expect(ws.getCell("F7").value).toEqual({ text: "Master Timetable!L9", hyperlink: "#'Master Timetable'!L9" });
  });

  it("writes one dates table per course or section, and the change log", () => {
    const wb = buildTimetableWorkbook(ExcelJS, state());
    const ws = wb.getWorksheet("Confirmed Dates Instructors");
    expect(ws.getCell("B2").value).toBe("117-403 English — Group 1");
    expect(ws.getCell("H2").value).toBe("125-218 Numerical Method");
    expect(ws.getCell("H3").value).toBe("Instructor : Sorn");
    expect(ws.getRow(5).values.slice(8, 13)).toEqual(["Session", "Date", "Time", "Room", "Remark"]);
    expect(ws.getRow(7).values.slice(8, 12)).toEqual([2, "Thursday, 17 September 2026", "13:00 - 16:00", "Room 301"]);
    expect(wb.getWorksheet("Change Tracker").getCell("B4").value).toBe("Session moved");
  });

  it("saves as a valid .xlsx that reads back", async () => {
    const buf = await buildTimetableWorkbook(ExcelJS, state()).xlsx.writeBuffer();
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(buf);
    expect(back.getWorksheet("Master Timetable").getCell("L9").value).toContain("Numerical Method");
  });

  it("copes with an empty term", () => {
    const wb = buildTimetableWorkbook(ExcelJS, { slots: SLOTS, week1Start: "2026-09-07" });
    expect(wb.getWorksheet("Master Timetable").getCell("C3").value).toBe("No room yet");
    expect(exportModel({}).appts).toEqual([]);
  });

  it("names sheets the way Excel allows", () => {
    const n = sheetNamer(["Master Timetable"]);
    expect(n("master timetable")).toBe("master timetable (2)");
    expect(n("x".repeat(40))).toHaveLength(31);
    expect(n("x".repeat(40))).toBe("x".repeat(27) + " (2)");
    expect(xlsxFileName({ settings: { semester: "Term 1/2026" } })).toBe("Term 1-2026 - Master Timetable.xlsx");
  });

  it("colours classes by programme like the sample: CS teal, business orange, gen-ed yellow", () => {
    const ws = buildTimetableWorkbook(ExcelJS, state()).getWorksheet("Master Timetable");
    expect(ws.getCell("L9").fill.fgColor.argb).toBe("FF44BAB3"); // 125-218: CS
    expect(ws.getCell("E4").fill.fgColor.argb).toBe("FFFFC000"); // 117-403: gen-ed
    expect([ws.getCell("C1").value, ws.getCell("D1").value, ws.getCell("E1").value]).toEqual(["CS classes", "Business classes", "Gen-ed classes"]);
    expect(ws.getCell("D1").fill.fgColor.argb).toBe("FFED7D31");
    const g = new Map([["a", { name: "C4 CS" }], ["b", { name: "C4 IBM" }]]);
    expect(programmeOf({ courseCode: "135-303", courseId: "x" })).toBe("business");
    expect(programmeOf({ courseCode: "128-104", courseId: "x" })).toBe("gened");
    expect(programmeOf({ courseCode: "BUS3SSP", courseId: "x", groupIds: ["a"] }, g)).toBe("business");
    expect(programmeOf({ courseCode: "128-105", courseId: "x" })).toBe("cs");
    expect(programmeOf({ courseCode: "MKT1", courseId: "x", groupIds: ["b"] }, g)).toBe("business");
    expect(programmeOf({ courseCode: "ENG", courseId: "x", groupIds: ["a", "b"] }, g)).toBe("gened");
    expect(programmeOf({ courseCode: "ENG", courseId: "x", groupIds: [] }, g)).toBe("");
  });

  it("puts sessions without their own groups on the sheets of their section's or course's groups", () => {
    const s = state();
    s.appointments.a.groupIds = [];                 // falls back to the course's default groups
    s.courses[0].defaultGroupIds = ["g2"];
    s.appointments.c.groupIds = undefined;          // falls back to its section's groups (g1, g2)
    const wb = buildTimetableWorkbook(ExcelJS, s);
    expect(wb.getWorksheet("C1 IBM").getCell("L9").value).toContain("Numerical Method");
    expect(wb.getWorksheet("C1 IBM").getCell("E4").value).toContain("English");
    expect(wb.getWorksheet("Bad Name")).toBeUndefined(); // a group with nothing on it gets no tab
  });

  it("treats a group whose name another extends as its parent", () => {
    const f = groupFamilies([{ id: "c1", name: "Cohort 1" }, { id: "c1cs", name: "Cohort 1 CS" }, { id: "c12", name: "Cohort 12" },
      { id: "c3", name: "Cohort 3" }, { id: "c3a", name: "Cohort 3A IBM" }, { id: "x", name: "Year 1", parentId: "c3" }]);
    expect([...f.get("c1")].sort()).toEqual(["c1", "c1cs"]);
    expect([...f.get("c1cs")].sort()).toEqual(["c1", "c1cs"]);
    expect([...f.get("c3")].sort()).toEqual(["c3", "c3a", "x"]);
    expect([...f.get("c12")]).toEqual(["c12"]);
  });

  it("shows an umbrella group's tab with its sub-groups' classes", () => {
    const s = state();
    s.groups.push({ id: "g0", name: "C1" });
    const ws = buildTimetableWorkbook(ExcelJS, s).getWorksheet("C1");
    expect(ws.getCell("L9").value).toContain("Numerical Method");
    expect(ws.getCell("E4").value).toContain("English");
  });

  it("doesn't repeat the session number from the notes, and puts the TA on the dates tables", () => {
    expect(splitNotes({ num: 1, notes: "Session 1 · TA: Ann Lee" })).toEqual({ parts: ["TA: Ann Lee"], ta: "Ann Lee", rest: [] });
    expect(splitNotes({ num: 2, notes: "Session 1" }).parts).toEqual(["Session 1"]); // a different number is kept
    const s = state();
    s.appointments.a.notes = "Session 1 · TA: Ann Lee";
    s.appointments.b.notes = "Session 2 · TA: Ann Lee · Review";
    const wb = buildTimetableWorkbook(ExcelJS, s);
    expect(wb.getWorksheet("Master Timetable").getCell("L9").value).toBe("125-218 Numerical Method\nSorn\nC1 CS\nSession 1\nTA: Ann Lee");
    const t = wb.getWorksheet("Confirmed Dates Instructors");
    expect(t.getCell("H4").value).toBe("TA: Ann Lee");
    expect(t.getCell("L7").value).toBe("Review");
  });

  it("puts English/Thai split classes on each programme tab of their cohort, with no tab of their own", () => {
    const s = state();
    s.week1Start = "2027-06-21";
    s.groups = [{ id: "cs", name: "Cohort 9 CS" }, { id: "biz", name: "Cohort 9 Biz" }, { id: "fe", name: "Cohort 9 FE" }, { id: "th", name: "Cohort 9 TH" }, { id: "c19", name: "Cohort 19 CS" }];
    s.appointments = {
      e: { id: "e", weekNum: 1, dayIdx: 1, timeId: "am", courseId: "c2", courseCode: "117-401", courseName: "Fundamental English", groupIds: ["fe"], roomId: "r1", num: 1 },
      k: { id: "k", weekNum: 1, dayIdx: 2, timeId: "am", courseId: "c1", courseCode: "128-101", courseName: "Maths", groupIds: ["cs", "c19"], roomId: "r1", num: 1 },
    };
    const wb = buildTimetableWorkbook(ExcelJS, s);
    expect(wb.worksheets.map(w => w.name).slice(0, 3)).toEqual(["Cohort 9 CS", "Cohort 9 Biz", "Cohort 19 CS"]);
    expect(wb.getWorksheet("Cohort 9 CS").getCell("E4").value).toContain("Fundamental English"); // 2 rooms a day, so Tuesday starts at E
    expect(wb.getWorksheet("Cohort 9 Biz").getCell("E4").value).toContain("Fundamental English");
    expect(wb.getWorksheet("Cohort 19 CS").getCell("E4").value).toBe(null);
    expect(isLanguageSplit("Cohort 7 TH")).toBe(true);
    expect(isLanguageSplit("Cohort 7 CS")).toBe(false);
  });
});
