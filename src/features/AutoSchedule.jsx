import { useState, useMemo } from "react";
import { DAYS as ALL_DAYS, DAYS_FULL, uid, ROOM_TYPES, getPalette } from "../constants.js";
const DAYS = ALL_DAYS.slice(0, DAY_COUNT); // the auto-scheduler places sessions Monday to Friday
import { DAY_COUNT, runAutoSchedule, slotMatrix, slotOptions, jobWeeks, seatsNeeded, reasonText } from "../scheduler.js";
import { termWeekCount, teachingWeeks } from "../constants.js";
import { Btn, Badge, Field, Segmented, EmptyState } from "../ui/kit.jsx";
import Icon from "../ui/Icon.jsx";
import { askConfirm } from "../ui/Confirm.jsx";
import GroupPicker from "../ui/GroupPicker.jsx";
import SearchSelect from "../ui/SearchSelect.jsx";
import { sectionsOf } from "../sections.js";
import { runningCourses } from "../plan.js";

const withCurrent = (list, current) => (current && !list.includes(current) ? [...list, current] : list);
import AvailabilityGrid from "./AvailabilityGrid.jsx";

const MODES = [
  { value: "prefer", label: "Same time, move blocked weeks", help: "Uses one weekly time. If it's blocked in some week (a clash or a holiday), that week moves to another time." },
  { value: "strict", label: "Same time every week", help: "One weekly time only. Weeks where it's blocked are left empty." },
  { value: "free", label: "Any time each week", help: "Every week is placed separately, favouring the most-used time." },
];

const blankJob = (n = 16) => ({
  id: uid(), courseId: "", custom: false, customTitle: "", customCode: "", picks: {}, sectionId: "", sectionName: "", instructorId: "", groupIds: [], roomId: "", preferRoomType: "", ignoreCapacity: false,
  weeksMode: "all", weekStart: 1, weekEnd: n, customWeeks: [], sessionsPerWeek: 1, mode: "prefer",
  useInstructorAvailability: true, preferDays: [], preferSlots: [], avoidSlots: [], replaceExisting: false, requireAll: false, _open: true,
});

const toEngine = (job, state) => ({ ...job, weeks: jobWeeks(job, termWeekCount(state)) });
const weekText = (w, n) => w.length === n ? `all ${n} weeks` : w.length === 1 ? `week ${w[0]}` : w.length === w[w.length - 1] - w[0] + 1 ? `weeks ${w[0]} to ${w[w.length - 1]}` : `${w.length} weeks`;

function Chips({ options, value, onChange, label }) {
  return (
    <div role="group" aria-label={label} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {options.map(o => {
        const on = value.includes(o.value);
        return <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter(x => x !== o.value) : [...value, o.value])}
          className={`btn xs ${on ? "accent" : "outline"}`}>{o.label}</button>;
      })}
    </div>
  );
}

const roomsText = r => !r.length ? "a room is free each week, but not the same one" : r.length <= 3 ? r.join(", ") : `${r.slice(0, 3).join(", ")} +${r.length - 3}`;
const blockedText = b => {
  const shown = b.slice(0, 4).map(x => `W${x.weekNum} ${x.holiday ? "holiday" : x.codes.map(reasonText).join(", ")}`).join("; ");
  return b.length > 4 ? `${shown}; +${b.length - 4} more` : shown;
};

/** Lets the person pick the time(s) instead of leaving it to the scheduler, for all weeks or one week at a time. */
function TimePicker({ job, state, onUpdate }) {
  const { slots, groups } = state;
  const opts = useMemo(() => (job.courseId || job.custom) ? slotOptions(state, toEngine(job, state)) : null,
    [job, state.appointments, state.instructors, state.rooms, state.groups, state.holidays, state.slots, state.week1Start]);
  if (!opts) return null;
  const perWeek = Math.min(Math.max(Number(job.sessionsPerWeek) || 1, 1), 5);
  const picks = job.picks || {};
  const slotName = id => slots.find(x => x.id === id)?.short || id;
  const nm = (d, t) => `${DAYS[d]} ${slotName(t)}`;
  const count = Object.values(picks).reduce((n, a) => n + (a || []).filter(Boolean).length, 0);
  const setPick = (w, k, val) => {
    const arr = [...(picks[w] || [])]; while (arr.length <= k) arr.push(null); arr[k] = val;
    const next = { ...picks };
    if (arr.some(Boolean)) next[w] = arr; else delete next[w];
    onUpdate({ picks: next });
  };
  const applyToWeeks = (o, k) => {
    const next = { ...picks };
    opts.weeks.forEach(w => {
      if (!o.byWeek[w].ok) return;
      const arr = [...(next[w] || [])]; while (arr.length <= k) arr.push(null); arr[k] = { dayIdx: o.dayIdx, timeId: o.timeId }; next[w] = arr;
    });
    onUpdate({ picks: next });
  };
  const chosenAll = (o, k) => opts.weeks.filter(w => o.byWeek[w].ok).every(w => { const p = picks[w]?.[k]; return p && p.dayIdx === o.dayIdx && p.timeId === o.timeId; });
  const wantsLoad = (job.groupIds || []).length > 0;
  return (
    <details style={{ background: "var(--bg3)", border: "1px solid var(--border)", borderRadius: "var(--r)", padding: "8px 12px", marginBottom: 12 }}>
      <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 14, padding: "2px 0" }}>
        Choose the times yourself{count ? ` (${count} chosen)` : ""}
      </summary>
      <div style={{ fontSize: 13, color: "var(--muted)", margin: "6px 0 10px" }}>
        Optional. Anything you don't choose is placed automatically. A chosen time that turns out to be taken is replaced, and the result tells you.
      </div>
      {!opts.options.length && <div className="callout info">No time is free in any of these weeks. Change the weeks, groups or instructor.</div>}
      <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 280, overflowY: "auto", minHeight: 0 }}>
        {opts.options.map(o => (
          <div key={`${o.dayIdx}_${o.timeId}`} style={{ border: "1px solid var(--border)", borderRadius: "var(--r)", padding: "8px 10px", background: "var(--bg2)", flexShrink: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong style={{ fontSize: 14 }}>{DAYS_FULL[o.dayIdx]} {slotName(o.timeId)}</strong>
              <span style={{ fontSize: 12.5, color: "var(--muted)" }}>{slots.find(x => x.id === o.timeId)?.label}</span>
              <Badge color={o.blocked.length ? "yellow" : "green"}>{o.freeWeeks} of {opts.weeks.length} weeks free</Badge>
              <span style={{ marginLeft: "auto", display: "flex", gap: 6, flexWrap: "wrap" }}>
                {Array.from({ length: perWeek }, (_, k) => (
                  <Btn key={k} variant={chosenAll(o, k) ? "primary" : "outline"} onClick={() => applyToWeeks(o, k)}>
                    {chosenAll(o, k) ? "Chosen" : perWeek > 1 ? `Use for session ${k + 1}` : "Use every week"}
                  </Btn>
                ))}
              </span>
            </div>
            <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4, lineHeight: 1.45 }}>
              Rooms: {roomsText(o.rooms)}
              {wantsLoad && <> · Groups have {Math.round(o.avgLoad * 10) / 10} other class{Math.round(o.avgLoad * 10) / 10 === 1 ? "" : "es"} that day</>}
              {o.blocked.length > 0 && <><br />Blocked: {blockedText(o.blocked)}</>}
            </div>
          </div>
        ))}
      </div>
      {opts.options.length > 0 && (
        <details style={{ marginTop: 10 }}>
          <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 600 }}>Adjust week by week</summary>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: "6px 12px", marginTop: 8 }}>
            {opts.weeks.map(w => (
              <div key={w} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {Array.from({ length: perWeek }, (_, k) => {
                  const cur = picks[w]?.[k];
                  const here = opts.options.filter(o => o.byWeek[w].ok);
                  const stale = cur && !here.some(o => o.dayIdx === cur.dayIdx && o.timeId === cur.timeId);
                  return (
                    <label key={k} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                      <span style={{ width: perWeek > 1 ? 74 : 34, flexShrink: 0, color: "var(--muted)", font: "600 12px var(--mono)" }}>W{w}{perWeek > 1 ? ` · ${k + 1}` : ""}</span>
                      <select aria-label={`Week ${w}${perWeek > 1 ? `, session ${k + 1}` : ""}`} value={cur ? `${cur.dayIdx}_${cur.timeId}` : ""}
                        onChange={e => { const v = e.target.value; if (!v) setPick(w, k, null); else { const [d, t] = v.split("_"); setPick(w, k, { dayIdx: +d, timeId: t }); } }}>
                        <option value="">Automatic</option>
                        {stale && <option value={`${cur.dayIdx}_${cur.timeId}`}>{nm(cur.dayIdx, cur.timeId)} (taken)</option>}
                        {here.map(o => <option key={`${o.dayIdx}_${o.timeId}`} value={`${o.dayIdx}_${o.timeId}`}>
                          {nm(o.dayIdx, o.timeId)} · {roomsText(o.byWeek[w].rooms.slice(0, 2))}{wantsLoad ? ` · ${o.byWeek[w].load} other` : ""}</option>)}
                      </select>
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        </details>
      )}
      {count > 0 && <div style={{ marginTop: 10 }}><Btn variant="ghost" onClick={() => onUpdate({ picks: {} })}>Clear my choices</Btn></div>}
    </details>
  );
}

function JobCard({ job, ji, state, onUpdate, onRemove, onToggle, onInstructorAvailability, onSplit }) {
  const { courses, instructors, groups, rooms, slots } = state;
  const course = courses.find(c => c.id === job.courseId);
  const instr = instructors.find(i => i.id === job.instructorId);
  const secs = sectionsOf(course);
  const pal = course ? getPalette(course.id, courses) : null;
  const needed = seatsNeeded(job, groups);
  const biggest = rooms.length ? Math.max(...rooms.map(r => Number(r.capacity) || 0)) : 0;
  const matrix = useMemo(() => (job.courseId || job.custom) ? slotMatrix(state, toEngine(job, state)) : null,
    [job, state.appointments, state.instructors, state.rooms, state.groups, state.holidays, state.slots, state.week1Start]);

  function pickCourse(courseId) {
    const c = courses.find(x => x.id === courseId);
    if (courseId === "__other") { onUpdate({ courseId: "", custom: true, picks: {}, instructorId: "", groupIds: [], sectionId: "", sectionName: "" }); return; }
    onUpdate({ courseId, custom: false, picks: {}, sectionId: "", sectionName: "", instructorId: c?.defaultInstructorId || "", groupIds: c?.defaultGroupIds || [] });
  }
  function pickSection(id) {
    const sc = secs.find(x => x.id === id);
    if (!sc) { onUpdate({ sectionId: "", sectionName: "", instructorId: course?.defaultInstructorId || "", groupIds: course?.defaultGroupIds || [], roomId: "", preferRoomType: "" }); return; }
    onUpdate({ sectionId: sc.id, sectionName: sc.name, instructorId: sc.instructorId || course?.defaultInstructorId || "", groupIds: sc.groupIds?.length ? sc.groupIds : (course?.defaultGroupIds || []), roomId: sc.roomId || "", preferRoomType: sc.roomType || "" });
  }
  const weeks = jobWeeks(job, termWeekCount(state));

  return (
    <div style={{ background: "var(--bg2)", border: "1px solid var(--border2)", borderLeft: `4px solid ${pal ? pal.accent : "var(--border2)"}`, borderRadius: "var(--r2)", overflow: "hidden", flexShrink: 0 }}>
      <button type="button" onClick={onToggle} aria-expanded={job._open}
        style={{ width: "100%", padding: "12px 14px", display: "flex", alignItems: "center", gap: 10, textAlign: "left", background: job._open ? "var(--bg3)" : "transparent", borderBottom: job._open ? "1px solid var(--border)" : "none" }}>
        <span style={{ font: "600 13px var(--mono)", color: "var(--muted2)", width: 20 }}>{ji + 1}</span>
        <span style={{ fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {course ? `${course.code}${job.sectionName ? " §" + job.sectionName : ""}  ${course.name}` : job.custom ? `${job.customCode || "EXTRA"}  ${job.customTitle || "Other event"}` : "New job: choose a course"}
        </span>
        {matrix && <Badge color={matrix.feasible > 0 ? "green" : "yellow"}>{matrix.feasible > 0 ? `${matrix.feasible} time${matrix.feasible === 1 ? "" : "s"} free every week` : "No time free every week"}</Badge>}
        <Icon name={job._open ? "up" : "down"} size={16} style={{ color: "var(--muted)" }} />
      </button>

      {job._open && (
        <div style={{ padding: 16 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "0 14px" }}>
            <Field label="Course" required>
              <SearchSelect value={job.custom ? "__other" : job.courseId} onChange={pickCourse} placeholder="Choose a course…" options={[...withCurrent(runningCourses(courses), course).map(c => ({ value: c.id, label: `${c.code}  ${c.name}` })), { value: "__other", label: "Other event (extra class, workshop, exam…)" }]} />
            </Field>
            {course && !job.custom && (
              <Field label="Type" hint="Extra classes don't count towards the course's lectures">
                <select value={job.kind === "extra" ? "extra" : "lecture"} onChange={e => onUpdate({ kind: e.target.value === "extra" ? "extra" : "" })}>
                  <option value="lecture">Lecture</option>
                  <option value="extra">Extra class</option>
                </select>
              </Field>
            )}
            {secs.length > 0 && (
              <Field label="Section" hint="Each section is scheduled on its own">
                <select value={job.sectionId || ""} onChange={e => pickSection(e.target.value)}>
                  <option value="">Whole course (no section)</option>
                  {secs.map(sc => <option key={sc.id} value={sc.id}>{sc.name || "(unnamed)"}</option>)}
                </select>
                {!job.sectionId && <div style={{ marginTop: 6 }}><Btn variant="outline" size="sm" onClick={onSplit}>Add a job for every section</Btn></div>}
              </Field>
            )}
            {job.custom && (
              <Field label="Event title" required hint="Shown on the timetable">
                <input value={job.customTitle} onChange={e => onUpdate({ customTitle: e.target.value })} placeholder="e.g. Extra class: Machine Learning" />
              </Field>
            )}
            <Field label="Instructor">
              <SearchSelect value={job.instructorId || ""} onChange={v => onUpdate({ instructorId: v })} noneLabel="None" options={instructors.map(i => ({ value: i.id, label: i.name + (i.available === false ? " (away)" : "") }))} />
              {instr?.available === false && <div className="hint" style={{ marginTop: 5, color: "var(--orange)" }}>{instr.name} is marked Away this term.</div>}
            </Field>
          </div>
          <Field label="Student groups" hint="The scheduler avoids clashes for these groups, and picks a room big enough for them.">
            <GroupPicker groups={groups} showSize value={job.groupIds} onChange={v => onUpdate({ groupIds: v })} placeholder="Choose groups…" />
          </Field>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "0 14px" }}>
            <Field label="Sessions per week">
              <select value={job.sessionsPerWeek} onChange={e => onUpdate({ sessionsPerWeek: +e.target.value })}>
                {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}{n > 1 ? " (on different days)" : ""}</option>)}
              </select>
            </Field>
            <Field label="Weeks">
              <Segmented label="Weeks" value={job.weeksMode} onChange={v => onUpdate({ weeksMode: v })}
                options={[{ value: "all", label: `All ${termWeekCount(state)}` }, { value: "range", label: "A range" }, { value: "custom", label: "Pick weeks" }]} />
            </Field>
          </div>
          {job.weeksMode === "range" && (
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 14, maxWidth: 360 }}>
              <select aria-label="First week" value={job.weekStart} onChange={e => onUpdate({ weekStart: +e.target.value, weekEnd: Math.max(job.weekEnd, +e.target.value) })}>
                {teachingWeeks(termWeekCount(state)).map(w => <option key={w} value={w}>Week {w}</option>)}
              </select>
              <span style={{ color: "var(--muted)" }}>to</span>
              <select aria-label="Last week" value={job.weekEnd} onChange={e => onUpdate({ weekEnd: +e.target.value })}>
                {teachingWeeks(termWeekCount(state)).filter(w => w >= job.weekStart).map(w => <option key={w} value={w}>Week {w}</option>)}
              </select>
            </div>
          )}
          {job.weeksMode === "custom" && (
            <div style={{ marginBottom: 14 }}>
              <Chips label="Weeks" options={teachingWeeks(termWeekCount(state)).map(w => ({ value: w, label: `W${w}` }))} value={job.customWeeks} onChange={v => onUpdate({ customWeeks: [...v].sort((a, b) => a - b) })} />
              {!job.customWeeks.length && <div className="hint" style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>Nothing picked yet, so all {termWeekCount(state)} weeks will be used.</div>}
            </div>
          )}

          <fieldset className="field" style={{ border: "none" }}>
            <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, padding: 0 }}>How should weeks line up?</legend>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {MODES.map(m => (
                <label key={m.value} style={{ display: "flex", alignItems: "flex-start", gap: 9, padding: "8px 10px", borderRadius: "var(--r)", border: `1px solid ${job.mode === m.value ? "var(--accent-line)" : "var(--border)"}`, background: job.mode === m.value ? "var(--accent-soft)" : "transparent", cursor: "pointer" }}>
                  <input type="radio" name={`mode-${job.id}`} checked={job.mode === m.value} onChange={() => onUpdate({ mode: m.value })} style={{ marginTop: 3, width: "auto", minHeight: 0, accentColor: "var(--accent)" }} />
                  <span><span style={{ fontWeight: 600, fontSize: 14 }}>{m.label}</span><br /><span style={{ fontSize: 13, color: "var(--muted)" }}>{m.help}</span></span>
                </label>
              ))}
            </div>
          </fieldset>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "0 14px" }}>
            <Field label="Fixed room (optional)" hint="Leave on automatic to pick the smallest room that fits.">
              <SearchSelect value={job.roomId || ""} onChange={v => onUpdate({ roomId: v })} noneLabel="Choose automatically" options={rooms.map(r => ({ value: r.id, label: r.name, hint: `${r.capacity} seats` }))} />
            </Field>
            <Field label="Preferred room type">
              <select value={job.preferRoomType} onChange={e => onUpdate({ preferRoomType: e.target.value })}>
                <option value="">Any</option>
                {ROOM_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </Field>
          </div>
          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 14, marginBottom: 6 }}>
            <input type="checkbox" checked={job.ignoreCapacity} onChange={e => onUpdate({ ignoreCapacity: e.target.checked })} style={{ marginTop: 3 }} />
            <span>Ignore room size</span>
          </label>
          <div className={`callout ${!job.ignoreCapacity && needed > biggest && rooms.length ? "warn" : ""}`} style={{ marginBottom: 14 }}>
            {job.ignoreCapacity ? "Room size isn't checked for this job."
              : needed === 0 ? "Choose student groups and the scheduler will pick a room with enough seats."
              : `Needs ${needed} seats, from the groups you chose. ${rooms.length ? `The largest room has ${biggest}.` : "No rooms are defined yet."}${needed > biggest && rooms.length ? " No room is big enough, so nothing can be placed unless you split the groups or ignore room size." : ""}`}
          </div>

          <details style={{ marginBottom: 14 }}>
            <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 14, padding: "4px 0" }}>Preferences (optional)</summary>
            <div style={{ paddingTop: 10 }}>
              <div className="hint" style={{ fontSize: 13, color: "var(--muted)", marginBottom: 10 }}>Preferences only break ties between times that already work. They never override a clash, a holiday or room size.</div>
              <Field label="Prefer these days"><Chips label="Preferred days" options={DAYS.map((d, i) => ({ value: i, label: d }))} value={job.preferDays} onChange={v => onUpdate({ preferDays: v })} /></Field>
              <Field label="Prefer these times"><Chips label="Preferred times" options={state.slots.map(s => ({ value: s.id, label: s.short }))} value={job.preferSlots} onChange={v => onUpdate({ preferSlots: v })} /></Field>
              <Field label="Avoid these times"><Chips label="Times to avoid" options={state.slots.map(s => ({ value: s.id, label: s.short }))} value={job.avoidSlots} onChange={v => onUpdate({ avoidSlots: v })} /></Field>
            </div>
          </details>

          <fieldset style={{ border: "none", marginBottom: 14, display: "flex", flexDirection: "column", gap: 8 }}>
            <legend className="sr-only">Options</legend>
            <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 14 }}>
              <input type="checkbox" checked={job.replaceExisting} onChange={e => onUpdate({ replaceExisting: e.target.checked })} style={{ marginTop: 3 }} />
              <span>Replace this course's existing sessions in these weeks <span style={{ color: "var(--muted)" }}>(pinned sessions are never touched)</span></span>
            </label>
            <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 14 }}>
              <input type="checkbox" checked={job.requireAll} onChange={e => onUpdate({ requireAll: e.target.checked })} style={{ marginTop: 3 }} />
              <span>All weeks or nothing <span style={{ color: "var(--muted)" }}>(skip the job if any week can't be placed)</span></span>
            </label>
            {instr && (
              <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 14 }}>
                <input type="checkbox" checked={job.useInstructorAvailability} onChange={e => onUpdate({ useInstructorAvailability: e.target.checked })} style={{ marginTop: 3 }} />
                <span>Only use times {instr.name} is available</span>
              </label>
            )}
          </fieldset>

          <TimePicker job={job} state={state} onUpdate={onUpdate} />

          {matrix && (
            <div style={{ background: "var(--bg3)", border: "1px solid var(--border)", borderRadius: "var(--r)", padding: 12, marginBottom: 12 }}>
              <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 2 }}>What's free for {weekText(weeks, termWeekCount(state))}</div>
              <div style={{ fontSize: 13, color: "var(--muted)", marginBottom: 8 }}>Each cell shows in how many of the weeks that time works for the instructor, groups and a room.</div>
              <div style={{ overflowX: "auto" }}>
                <table style={{ borderCollapse: "separate", borderSpacing: 3, width: "100%", minWidth: 340 }}>
                  <thead><tr><th />{DAYS.map(d => <th key={d} style={{ fontSize: 13, fontWeight: 600, color: "var(--muted)", textAlign: "center" }}>{d}</th>)}</tr></thead>
                  <tbody>
                    {state.slots.map(slot => (
                      <tr key={slot.id}>
                        <td style={{ fontSize: 13, color: "var(--muted)", paddingRight: 8, whiteSpace: "nowrap" }}>{slot.short}</td>
                        {DAYS.map((_, di) => {
                          const c = matrix.cells[`${di}_${slot.id}`];
                          const tone = c.status === "free" ? ["var(--accent-soft)", "var(--accent-line)", "var(--accent)"]
                            : c.status === "partial" ? ["var(--warn-soft)", "var(--warn-line)", "var(--warn)"]
                            : c.status === "blocked" ? ["var(--danger-soft)", "var(--danger-line)", "var(--danger)"] : ["var(--bg4)", "var(--border)", "var(--muted2)"];
                          const why = c.status === "unavailable" ? "Outside the instructor's availability" : c.reasons.map(r => `${reasonText(r.code)} (${r.count} week${r.count === 1 ? "" : "s"})`).join("; ") || (c.holidays ? "Holiday in some weeks" : "Free");
                          return (
                            <td key={di} style={{ textAlign: "center" }}>
                              <div title={`${DAYS_FULL[di]} ${slot.short}: ${why}`} style={{ height: 30, borderRadius: 6, display: "grid", placeItems: "center", font: "600 12px var(--mono)", background: tone[0], border: `1px solid ${tone[1]}`, color: tone[2] }}>
                                {c.status === "unavailable" ? "–" : `${c.freeWeeks}/${c.weeks - (c.holidays || 0)}`}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {instr && (
            <details>
              <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 14, padding: "4px 0" }}>Edit {instr.name}'s weekly availability</summary>
              <div style={{ paddingTop: 8 }}><AvailabilityGrid availability={instr.availability || {}} onChange={a => onInstructorAvailability(instr.id, a)} slots={slots} compact /></div>
            </details>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
            <Btn variant="ghost" onClick={onRemove}><Icon name="trash" size={15} /> Remove job</Btn>
          </div>
        </div>
      )}
    </div>
  );
}

function ResultCard({ r, state, included, onInclude }) {
  const { rooms, slots, instructors } = state;
  const pal = getPalette(r.course?.id, state.courses);
  const tone = r.status === "full" ? "green" : r.status === "partial" ? "yellow" : "red";
  const label = r.status === "full" ? "All placed" : r.status === "partial" ? `${r.placed.length} placed, some weeks missing` : "Nothing placed";
  const instrName = instructors.find(i => i.id === r.job.instructorId)?.name;
  const byWeek = [...r.placed].sort((a, b) => a.weekNum - b.weekNum || a.dayIdx - b.dayIdx);
  const missing = r.missing.filter(m => !m.holiday);
  return (
    <section style={{ background: "var(--bg2)", border: "1px solid var(--border2)", borderLeft: `4px solid ${pal.accent}`, borderRadius: "var(--r2)", padding: "12px 14px", flexShrink: 0 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ font: "600 13px var(--mono)", color: pal.accent }}>{r.course?.code}{r.job.sectionName ? ` §${r.job.sectionName}` : ""}</span>
        <strong style={{ fontSize: 15 }}>{r.course?.name || "Unknown course"}</strong>
        {instrName && <span style={{ color: "var(--muted)", fontSize: 13 }}>{instrName}</span>}
        <div style={{ flex: 1 }} />
        <Badge color={tone}>{label}</Badge>
        {r.placed.length > 0 && (
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600 }}>
            <input type="checkbox" checked={included} onChange={e => onInclude(e.target.checked)} /> Add to timetable
          </label>
        )}
      </div>

      {r.removed.length > 0 && <div className="callout warn" style={{ marginTop: 10 }}>Replaces {r.removed.length} existing session{r.removed.length === 1 ? "" : "s"} of this course.</div>}

      {byWeek.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 10 }}>
          {byWeek.map(a => {
            const room = rooms.find(x => x.id === a.roomId);
            return <span key={a.id} style={{ font: "500 12px var(--mono)", padding: "3px 8px", borderRadius: 5, background: "var(--bg3)", border: "1px solid var(--border)" }}>
              W{a.weekNum} {DAYS[a.dayIdx]} {slots.find(s => s.id === a.timeId)?.short || a.timeId}{room ? ` · ${room.name}` : ""}</span>;
          })}
        </div>
      )}

      {missing.length > 0 && (
        <div style={{ marginTop: 10, fontSize: 14 }}>
          <strong>Couldn't place:</strong> {[...new Set(missing.map(m => `week ${m.weekNum}`))].join(", ")}
        </div>
      )}
      {(r.pickMisses || []).length > 0 && (
        <div className="callout info" style={{ marginTop: 10 }}>
          <strong>Some chosen times were taken:</strong> {r.pickMisses.map(m => `W${m.weekNum} ${DAYS[m.dayIdx]} ${slots.find(x => x.id === m.timeId)?.short || m.timeId} (${m.reasons.map(x => reasonText(x.code)).join(", ")})`).join("; ")}. Those weeks were placed automatically.
        </div>
      )}
      {r.explanation.length > 0 && (
        <ul style={{ margin: "8px 0 0 18px", fontSize: 14, color: "var(--muted)", lineHeight: 1.5 }}>
          {r.explanation.map((l, i) => <li key={i}>{l}</li>)}
        </ul>
      )}
      {r.suggestions.length > 0 && (
        <div className="callout info" style={{ marginTop: 10 }}>
          <strong>What would help:</strong>
          <ul style={{ margin: "4px 0 0 18px" }}>{r.suggestions.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

export default function AutoScheduleTab({ state, setState, toast }) {
  const [jobs, setJobs] = useState([blankJob(termWeekCount(state))]);
  const [result, setResult] = useState(null);       // engine output once run
  const [included, setIncluded] = useState({});     // job id -> bool

  const updateJob = (id, patch) => setJobs(j => j.map(x => x.id === id ? { ...x, ...patch } : x));
  function splitSections(job) {
    const c = state.courses.find(x => x.id === job.courseId);
    const secs = sectionsOf(c);
    if (!secs.length) return;
    setJobs(js => js.flatMap(x => x.id !== job.id ? [x] : secs.map(sc => ({ ...x, id: uid(), sectionId: sc.id, sectionName: sc.name,
      instructorId: sc.instructorId || c.defaultInstructorId || "", groupIds: sc.groupIds?.length ? sc.groupIds : (c.defaultGroupIds || []),
      roomId: sc.roomId || "", preferRoomType: sc.roomType || "", _open: false }))));
  }
  const ready = jobs.filter(j => j.courseId || (j.custom && j.customTitle.trim()));

  function run() {
    const res = runAutoSchedule(state, ready.map(j => toEngine(j, state)), { makeId: uid });
    setResult(res);
    setIncluded(Object.fromEntries(res.reports.map(r => [r.job.id, r.placed.length > 0])));
  }
  async function commit() {
    const take = result.reports.filter(r => included[r.job.id] && r.placed.length);
    const add = take.flatMap(r => r.placed);
    const drop = new Set(take.flatMap(r => r.removed));
    if (!add.length) return;
    if (drop.size && !await askConfirm({ title: "Replace existing sessions?", message: `${drop.size} existing session${drop.size === 1 ? "" : "s"} will be removed to make room for ${add.length} new one${add.length === 1 ? "" : "s"}.`, detail: "Pinned sessions are never touched. You can undo this afterwards.", confirmLabel: "Replace and add" })) return;
    setState(s => {
      const next = { ...s.appointments };
      drop.forEach(id => delete next[id]);
      add.forEach(a => { next[a.id] = a; });
      return { ...s, appointments: next, changelog: [...s.changelog.slice(-199), { at: Date.now(), action: "Auto-scheduled", detail: `${add.length} sessions across ${new Set(add.map(a => a.courseId)).size} course(s)${drop.size ? `, replacing ${drop.size}` : ""}` }] };
    }, "auto-scheduled", `${add.length} sessions`);
    toast(`${add.length} session${add.length === 1 ? "" : "s"} added${drop.size ? `, ${drop.size} replaced` : ""}`, "ok");
    setResult(null); setJobs([blankJob(termWeekCount(state))]);
  }
  const instructorAvailability = (id, availability) => setState(s => ({ ...s, instructors: s.instructors.map(i => i.id === id ? { ...i, availability } : i) }));

  // ── Results ──
  if (result) {
    const chosen = result.reports.filter(r => included[r.job.id] && r.placed.length);
    const total = chosen.reduce((n, r) => n + r.placed.length, 0);
    const swapped = chosen.reduce((n, r) => n + r.removed.length, 0);
    const failed = result.reports.filter(r => r.status !== "full").length;
    return (
      <div style={{ display: "flex", flexDirection: "column", flex: 1, height: "100%", minHeight: 0, overflow: "hidden" }}>
        <div style={{ padding: "12px 22px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", flexShrink: 0 }}>
          <Btn variant="outline" size="md" onClick={() => setResult(null)}><Icon name="left" size={16} /> Back to setup</Btn>
          <div style={{ flex: 1, minWidth: 180 }}>
            <strong>{total} session{total === 1 ? "" : "s"} ready to add</strong>
            <div style={{ fontSize: 13, color: "var(--muted)" }}>{failed ? `${failed} job${failed === 1 ? "" : "s"} need attention. ` : "Everything fit. "}Nothing changes until you add them.{swapped ? ` ${swapped} existing will be replaced.` : ""}</div>
          </div>
          <Btn variant="primary" size="md" onClick={commit} disabled={!total}>Add {total || ""} to timetable</Btn>
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "16px 22px 28px", display: "flex", flexDirection: "column", gap: 12, minHeight: 0 }}>
          {result.reports.map(r => <ResultCard key={r.job.id} r={r} state={state} included={!!included[r.job.id]} onInclude={v => setIncluded(m => ({ ...m, [r.job.id]: v }))} />)}
        </div>
      </div>
    );
  }

  // ── Setup ──
  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, height: "100%", minHeight: 0, overflow: "hidden" }}>
      <div style={{ padding: "12px 22px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", flexShrink: 0 }}>
        <div style={{ flex: 1, minWidth: 220, color: "var(--muted)", fontSize: 14 }}>Describe what needs a place. The scheduler finds times with no clashes, no holidays and a room that fits, then shows you the result before anything is added.</div>
        <Btn variant="outline" size="md" onClick={() => setJobs(j => [...j, blankJob(termWeekCount(state))])}><Icon name="plus" size={16} /> Add job</Btn>
        <Btn variant="primary" size="md" onClick={run} disabled={!ready.length}><Icon name="wand" size={16} /> Find times</Btn>
      </div>
      <div style={{ flex: 1, overflowY: "auto", padding: "16px 22px 28px", display: "flex", flexDirection: "column", gap: 12, minHeight: 0 }}>
        {state.courses.length === 0 && <EmptyState title="Add a course first">Jobs are built from your courses. Add one on the Courses page, then come back.</EmptyState>}
        {jobs.map((job, ji) => (
          <JobCard key={job.id} job={job} ji={ji} state={state} onUpdate={p => updateJob(job.id, p)}
            onRemove={() => setJobs(j => j.length > 1 ? j.filter(x => x.id !== job.id) : [blankJob(termWeekCount(state))])}
            onSplit={() => splitSections(job)} onToggle={() => updateJob(job.id, { _open: !job._open })} onInstructorAvailability={instructorAvailability} />
        ))}
      </div>
    </div>
  );
}
