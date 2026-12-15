import { describe, it, expect } from "vitest";
import { buildCohortCourses, cohortOfName, trackLabel } from "../src/cohorts.js";

const g = (id, name, size = 10, parentId = null) => ({ id, name, size, parentId });
const c = (id, code, defaultGroupIds = [], extra = {}) => ({ id, code, name: code + " name", defaultGroupIds, sections: [], ...extra });

describe("cohort names", () => {
  it("sorts groups into cohorts", () => {
    expect(cohortOfName("Cohort 3A CS").label).toBe("Cohort 3");
    expect(cohortOfName("Cohort 10 Biz").key).toBe("c10");
    expect(cohortOfName("Part B AI Major").key).toBe("partb");
    expect(cohortOfName("Staff").key).toBe("other");
  });
  it("gives short column labels", () => {
    expect(trackLabel("Cohort 3A CS")).toBe("3A CS");
    expect(trackLabel("Cohort 7 FE")).toBe("FE");
    expect(trackLabel("Cohort 7")).toBe("Whole cohort");
    expect(trackLabel("Part B SE Major")).toBe("SE Major");
  });
});

describe("cohort courses", () => {
  const groups = [g("g1", "Cohort 1 CS"), g("g2", "Cohort 2 CS"), g("g3", "Cohort 3A CS"), g("g4", "Cohort 3B CS"),
    g("pb", "Part B AI Major"), g("u7", "Cohort 7", 0), g("c7", "Cohort 7 CS"), g("b7", "Cohort 7 Biz"), g("fe", "Cohort 7 FE"), g("th", "Cohort 7 TH")];
  const state = {
    groups,
    courses: [
      c("k1", "128-501", ["g1", "g2", "g3", "g4"]),
      c("k2", "128-445", ["pb"]),
      c("k3", "130-101", ["u7"]),
      c("k4", "117-201", [], { sections: [{ id: "s1", name: "FE", groupIds: ["fe"] }, { id: "s2", name: "TH", groupIds: ["th"] }] }),
      c("k5", "999-000", []),
    ],
    appointments: {
      a: { id: "a", courseId: "k1", groupIds: ["g1", "g2"], weekNum: 1, dayIdx: 1, timeId: "am" },
      b: { id: "b", courseId: "k1", groupIds: ["g1"], weekNum: 2, dayIdx: 1, timeId: "am", kind: "extra" },
    },
  };
  const r = buildCohortCourses(state);
  const card = key => r.cohorts.find(x => x.key === key);

  it("orders cohorts with Part B after Cohort 3", () => {
    expect(r.cohorts.map(x => x.key)).toEqual(["c1", "c2", "c3", "partb", "c7"]);
  });
  it("lists a shared course in each cohort and names the others", () => {
    const row = card("c1").rows.find(x => x.course.id === "k1");
    expect(row.others).toEqual(["Cohort 2", "Cohort 3"]);
    expect(row.cells.g1.sessions).toBe(1); // extra classes are not counted
    expect(card("c3").groups.map(x => x.label)).toEqual(["3A CS", "3B CS"]);
  });
  it("keeps Part B courses out of the cohort cards", () => {
    expect(card("partb").rows.map(x => x.course.id)).toEqual(["k2"]);
    expect(card("c1").rows.map(x => x.course.id)).toEqual(["k1"]);
  });
  it("shows whole-cohort courses as inherited by the tracks", () => {
    const row = card("c7").rows.find(x => x.course.id === "k3");
    expect(row.cells.u7.direct).toBe(true);
    expect(row.cells.fe.inherited).toBe(true);
    expect(card("c7").groups[0].label).toBe("Whole cohort");
  });
  it("reads sections", () => {
    const row = card("c7").rows.find(x => x.course.id === "k4");
    expect(row.cells.fe.sections).toEqual(["FE"]);
    expect(row.cells.c7).toBeUndefined();
  });
  it("lists courses with no groups", () => {
    expect(r.courses.find(x => x.course.id === "k5").byCohort).toEqual([]);
    expect(r.courses.find(x => x.course.id === "k1").byCohort.map(k => k.label)).toEqual(["Cohort 1", "Cohort 2", "Cohort 3"]);
  });
  it("only counts running courses once some are chosen", () => {
    const s = { ...state, courses: state.courses.map(x => ({ ...x, running: x.id === "k2" })) };
    expect(buildCohortCourses(s).courses.map(x => x.course.id)).toEqual(["k2"]);
  });
});
