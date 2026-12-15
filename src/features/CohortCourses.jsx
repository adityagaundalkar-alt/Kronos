// Cohort courses: for the current term, which cohorts (and the groups inside them) take which courses.
import { useMemo, useState } from "react";
import { buildCohortCourses } from "../cohorts.js";
import { planStarted } from "../plan.js";
import { getPalette } from "../constants.js";
import { Segmented, EmptyState } from "../ui/kit.jsx";
import Icon from "../ui/Icon.jsx";

const muted = { color: "var(--muted)", fontSize: 13.5 };
const card = { background: "var(--bg2)", border: "1px solid var(--border2)", borderRadius: "var(--r2)" };
const th = { textAlign: "left", padding: "8px 10px", fontWeight: 600, fontSize: 13, background: "var(--bg3)", borderBottom: "1px solid var(--border2)", whiteSpace: "nowrap" };
const td = { padding: "7px 10px", borderBottom: "1px solid var(--border)", fontSize: 13.5, verticalAlign: "middle" };

function CourseName({ course, courses }) {
  const pal = getPalette(course.id, courses);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
      <span aria-hidden="true" style={{ width: 4, alignSelf: "stretch", minHeight: 18, borderRadius: 2, background: pal.accent, flexShrink: 0 }} />
      <span style={{ fontFamily: "var(--mono)", fontSize: 12.5, color: "var(--muted)", flexShrink: 0 }}>{course.code}</span>
      <span style={{ minWidth: 0 }}>{course.name}</span>
    </div>
  );
}

function Cell({ cell, groupName }) {
  if (!cell) return <span aria-label="Not taking" style={{ color: "var(--border2)" }}>·</span>;
  const tip = cell.inherited
    ? `${groupName}: through the whole cohort`
    : `${groupName}${cell.sections.length ? ` · ${cell.sections.join(", ")}` : ""} · ${cell.sessions} session${cell.sessions === 1 ? "" : "s"} on the timetable`;
  return (
    <span title={tip} aria-label={tip} style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 2, color: cell.inherited ? "var(--muted)" : "var(--ok, var(--accent))", opacity: cell.inherited ? 0.7 : 1 }}>
      <Icon name="check" size={15} style={{ strokeWidth: cell.inherited ? 1.7 : 2.6 }} />
      {cell.sections.length > 0 && <span style={{ fontSize: 11, fontFamily: "var(--mono)", color: "var(--muted)", lineHeight: 1.3 }}>{cell.sections.join(", ")}</span>}
    </span>
  );
}

function CohortCard({ co, courses }) {
  const [open, setOpen] = useState(true);
  return (
    <section style={{ ...card, overflow: "hidden" }}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        style={{ width: "100%", display: "flex", alignItems: "baseline", gap: 10, padding: "12px 14px", background: "none", border: "none", cursor: "pointer", textAlign: "left", color: "var(--text)" }}>
        <Icon name={open ? "down" : "right"} size={15} style={{ alignSelf: "center" }} />
        <span style={{ fontSize: 16, fontWeight: 650 }}>{co.label}</span>
        <span style={muted}>{co.rows.length} course{co.rows.length === 1 ? "" : "s"} · {co.groups.length} group{co.groups.length === 1 ? "" : "s"}</span>
        {co.sub && <span style={{ ...muted, fontSize: 12.5, marginLeft: "auto" }}>{co.sub}</span>}
      </button>
      {open && (co.rows.length === 0
        ? <div style={{ ...muted, padding: "0 14px 14px 39px" }}>No courses list these groups yet.</div>
        : <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={{ ...th, width: "46%" }}>Course</th>
                  {co.groups.map(g => (
                    <th key={g.id} style={{ ...th, textAlign: "center", width: 96 }} title={`${g.name}${g.size ? ` · ${g.size} students` : ""}`}>
                      {g.label}{g.size ? <div style={{ fontWeight: 400, fontSize: 11, color: "var(--muted)" }}>{g.size}</div> : null}
                    </th>
                  ))}
                  <th style={th}>Also taken by</th>
                </tr>
              </thead>
              <tbody>
                {co.rows.map(r => (
                  <tr key={r.course.id}>
                    <td style={td}><CourseName course={r.course} courses={courses} /></td>
                    {co.groups.map(g => <td key={g.id} style={{ ...td, textAlign: "center" }}><Cell cell={r.cells[g.id]} groupName={g.name} /></td>)}
                    <td style={{ ...td, ...muted, fontSize: 12.5 }}>{r.others.join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>)}
    </section>
  );
}

export default function CohortCourses({ state }) {
  const data = useMemo(() => buildCohortCourses(state), [state.groups, state.courses, state.appointments]);
  const [view, setView] = useState("cohort");
  const [q, setQ] = useState("");
  const ql = q.trim().toLowerCase();
  const match = c => !ql || `${c.code} ${c.name}`.toLowerCase().includes(ql);
  const started = planStarted(state.courses);

  if (!(state.groups || []).length || !(state.courses || []).length) {
    return <div style={{ padding: 16 }}><EmptyState title="Nothing to show yet">Add student groups and courses, and give each course its groups. They'll appear here by cohort.</EmptyState></div>;
  }

  const cohorts = data.cohorts.map(co => ({ ...co, rows: co.rows.filter(r => match(r.course)) })).filter(co => co.groups.length && (!ql || co.rows.length));
  const unassigned = data.courses.filter(r => !r.byCohort.length && match(r.course));

  return (
    <div style={{ padding: 16, overflowY: "auto", minHeight: 0, height: "100%", WebkitOverflowScrolling: "touch", overscrollBehavior: "contain" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <p style={{ ...muted, fontSize: 14.5, lineHeight: 1.5, maxWidth: 760, margin: 0 }}>
          Which cohorts take which courses this term{started ? "" : " (every course, until you choose the running ones in Course plan)"}.
          A tick comes from the course's groups, its sections, or sessions already on the timetable. A faint tick means the course is set for the whole cohort.
        </p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <Segmented label="Show" value={view} onChange={setView} options={[{ value: "cohort", label: "By cohort" }, { value: "course", label: "By course" }]} />
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a course…" aria-label="Find a course"
            style={{ flex: "1 1 220px", maxWidth: 320, padding: "7px 10px", borderRadius: "var(--r1, 6px)", border: "1px solid var(--border2)", background: "var(--bg2)", color: "var(--text)", fontSize: 14 }} />
        </div>

        {view === "cohort" && (
          <>
            {cohorts.map(co => <CohortCard key={co.key} co={co} courses={state.courses} />)}
            {cohorts.length === 0 && <div style={muted}>No courses match “{q}”.</div>}
          </>
        )}

        {view === "course" && (
          <div style={{ ...card, overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={th}>Course</th><th style={th}>Cohorts and groups</th><th style={{ ...th, textAlign: "right" }}>Sessions</th></tr></thead>
              <tbody>
                {data.courses.filter(r => match(r.course)).map(r => (
                  <tr key={r.course.id}>
                    <td style={td}><CourseName course={r.course} courses={state.courses} /></td>
                    <td style={td}>
                      {r.byCohort.length === 0
                        ? <span style={{ color: "var(--warn)", fontSize: 13 }}>No groups yet</span>
                        : <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            {r.byCohort.map(k => (
                              <span key={k.key} className="pill" style={{ fontSize: 12.5 }}>
                                <span><b style={{ fontWeight: 650 }}>{k.label}</b>{k.groups.length ? <span style={{ fontWeight: 500 }}>{`: ${k.groups.join(", ")}`}</span> : null}</span>
                              </span>
                            ))}
                          </div>}
                    </td>
                    <td style={{ ...td, textAlign: "right", fontFamily: "var(--mono)", fontSize: 12.5 }}>{r.sessions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {view === "cohort" && unassigned.length > 0 && (
          <div className="callout info">
            {unassigned.length} course{unassigned.length === 1 ? " has" : "s have"} no groups yet: {unassigned.map(r => r.course.code || r.course.name).join(", ")}.
          </div>
        )}
      </div>
    </div>
  );
}
