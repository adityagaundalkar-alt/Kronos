// One instructor's or one room's week: a table on wide screens, a day-by-day list on phones.
import { useMemo, useState } from "react";
import { DAYS, DAYS_FULL, termWeeks, weekLabel, initials, paletteById } from "../constants.js";
import { iso, slotDate, fmt } from "../dates.js";
import { startKey, timeLabel } from "../timeslots.js";
import { sessionLabel, isExam, byTimeline } from "../plan.js";
import { instructorLoad } from "../load.js";
import { taOf } from "../ta.js";
import { toCSV, downloadText, fileName } from "../download.js";
import { buildCalendar } from "../calendar.js";
import { Badge, Btn, useMedia } from "../ui/kit.jsx";
import SearchSelect from "../ui/SearchSelect.jsx";
import Icon from "../ui/Icon.jsx";

const dateLine = { fontFamily: "var(--mono)", fontSize: 13, fontWeight: 500 };

/** by: "instructor" | "room".  renderChip(session) draws one session. */
export default function WeekView({ state, by, renderChip, onExport }) {
  const { appointments, courses, instructors, rooms, groups, week1Start, slots, holidays = [] } = state;
  const isRoom = by === "room";
  const list = isRoom ? rooms : instructors, field = isRoom ? "roomId" : "instructorId", noun = isRoom ? "room" : "instructor";
  const isPhone = useMedia("(max-width: 760px)");
  const [chosen, setChosen] = useState("");
  const [week, setWeek] = useState(1);
  const item = list.find(x => x.id === chosen) || list[0]; // the first one until someone picks, or when the chosen one is deleted
  const weeks = termWeeks(state);
  const all = useMemo(() => Object.values(appointments).filter(a => item && a[field] === item.id).sort(byTimeline(slots)), [appointments, item?.id, field, slots]);
  const mine = all.filter(a => a.weekNum === week);
  const days = DAYS.slice(0, Object.values(appointments).some(x => x.dayIdx >= 5) ? DAYS.length : 5);
  const at = (di, slotId) => mine.filter(a => a.dayIdx === di && a.timeId === slotId).sort((x, y) => startKey(x, slots) - startKey(y, slots));
  const holidayOn = di => { const d = iso(slotDate(week1Start, week, di)); return holidays.find(h => h.date === d) || null; };
  const isToday = di => iso(slotDate(week1Start, week, di)) === iso(new Date());

  if (!item) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "var(--muted)", padding: 20, textAlign: "center" }}>
      No {noun}s yet. Add them in Instructors &amp; rooms.
    </div>
  );

  const load = isRoom ? null : instructorLoad(appointments, item.id);
  function downloadCSV() {
    const rows = [["Week", "Date", "Day", "Time", "Course", "Code", "Section", "Session", "Type", isRoom ? "Instructor" : "Room", "TA", "Groups"]];
    all.forEach(a => rows.push([weekLabel(a.weekNum), iso(slotDate(week1Start, a.weekNum, a.dayIdx)), DAYS_FULL[a.dayIdx], timeLabel(a, slots), a.courseName, a.courseCode, a.section, sessionLabel(a),
      isExam(a) ? "Exam" : a.kind === "extra" ? "Extra class" : "Lecture",
      isRoom ? instructors.find(i => i.id === a.instructorId)?.name : rooms.find(r => r.id === a.roomId)?.name || "TBD", taOf(a),
      (a.groupIds || []).map(g => groups.find(x => x.id === g)?.name).filter(Boolean).join(", ")]));
    downloadText(`${fileName(item.name)}-schedule.csv`, toCSV(rows), "text/csv;charset=utf-8");
  }
  const downloadICS = () => {
    downloadText(`${fileName(item.name)}.ics`, buildCalendar(state, all, `${item.name}${state.settings?.semester ? ` · ${state.settings.semester}` : ""}`), "text/calendar;charset=utf-8");
    onExport?.();
  };
  const pal = paletteById(item.colorId);
  const facts = isRoom
    ? [item.building, item.type, item.capacity ? `${item.capacity} seats` : ""].filter(Boolean).join(" · ")
    : [item.dept, item.email].filter(Boolean).join(" · ");

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 10, flexShrink: 0, flexWrap: "wrap" }}>
        <SearchSelect label={isRoom ? "Room" : "Instructor"} value={item.id} onChange={setChosen} style={{ width: 240, maxWidth: "100%", flex: isPhone ? "1 1 100%" : undefined }} placeholder={`Choose a ${noun}`}
          options={list.map(x => ({ value: x.id, label: x.name, ...(isRoom && x.capacity ? { hint: `${x.capacity} seats` } : {}) }))} />
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <Btn variant="outline" icon label="Previous week" disabled={week <= weeks[0].n} onClick={() => setWeek(w => w - 1)}><Icon name="left" size={16} /></Btn>
          <select aria-label="Week" value={week} onChange={e => setWeek(+e.target.value)} style={{ width: 140 }}>
            {weeks.map(w => <option key={w.n} value={w.n}>{w.label}</option>)}
          </select>
          <Btn variant="outline" icon label="Next week" disabled={week >= weeks[weeks.length - 1].n} onClick={() => setWeek(w => w + 1)}><Icon name="right" size={16} /></Btn>
        </div>
        <div style={{ flex: 1 }} />
        <Btn variant="outline" onClick={downloadCSV} disabled={!all.length}><Icon name="download" size={15} /> CSV</Btn>
        <Btn variant="outline" onClick={downloadICS} disabled={!all.length} title="A file to import into Google Calendar, Outlook or Apple Calendar"><Icon name="schedule" size={15} /> Calendar file</Btn>
      </div>
      <div style={{ padding: "8px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", gap: 12, background: "var(--bg2)", flexWrap: "wrap" }}>
        {!isRoom && <div aria-hidden="true" style={{ width: 32, height: 32, borderRadius: "50%", background: pal.bg, border: `1px solid ${pal.border}`, display: "grid", placeItems: "center", fontSize: 12, fontWeight: 700, color: pal.accent }}>{initials(item.name)}</div>}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600 }}>{item.name} {!isRoom && item.available === false && <Badge color="red">Away</Badge>}</div>
          {facts && <div style={{ fontSize: 13, color: "var(--muted)", overflowWrap: "anywhere" }}>{facts}</div>}
        </div>
        <div style={{ marginLeft: "auto", fontSize: 13, color: "var(--muted)" }}>
          {mine.length} this week{load && item.maxLoad ? ` of max ${item.maxLoad}` : ""} · {all.length} in the term
        </div>
      </div>
      <div style={{ flex: 1, overflow: "auto", padding: isPhone ? 12 : 16, minHeight: 0, WebkitOverflowScrolling: "touch" }}>
        {isPhone ? (
          <div className="agenda">
            {!mine.length && <div style={{ color: "var(--muted)", fontSize: 14, padding: "20px 4px", textAlign: "center" }}>Nothing scheduled in {weekLabel(week).toLowerCase()}.</div>}
            {days.map((_, di) => {
              const h = holidayOn(di), used = slots.filter(s => at(di, s.id).length);
              if (!used.length && !h) return null;
              return (
                <section key={di} aria-label={DAYS_FULL[di]} style={{ background: "var(--bg2)", border: "1px solid var(--border2)", borderRadius: "var(--r2)", overflow: "hidden" }}>
                  <h2 style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, padding: "10px 12px", background: "var(--bg3)", fontSize: 15, fontWeight: 700, color: h ? "var(--warn)" : undefined }}>
                    {DAYS_FULL[di]}<span style={{ ...dateLine, color: h ? "var(--warn)" : "var(--muted)" }}>{h ? `${h.name || "Holiday"} · ` : ""}{fmt(slotDate(week1Start, week, di))}</span>
                  </h2>
                  {used.map(s => (
                    <div key={s.id} style={{ padding: "8px 12px", borderTop: "1px solid var(--border)" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, marginBottom: 6 }}><b>{s.short}</b><span style={{ fontFamily: "var(--mono)", color: "var(--muted)" }}>{s.label}</span></div>
                      {at(di, s.id).map(renderChip)}
                    </div>
                  ))}
                </section>
              );
            })}
          </div>
        ) : (
          <table className="sheet" style={{ minWidth: 760 }}>
            <thead>
              <tr>
                <th className="period"><span className="sr-only">Period</span></th>
                {days.map((d, di) => {
                  const h = holidayOn(di);
                  return (
                    <th key={di} className={isToday(di) ? "today" : undefined} style={{ color: h ? "var(--warn)" : undefined }}>
                      <div>{d}</div>
                      <div style={{ ...dateLine, color: h ? "var(--warn)" : "var(--muted)" }}>{h ? h.name || "Holiday" : fmt(slotDate(week1Start, week, di))}</div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {slots.map(slot => (
                <tr key={slot.id}>
                  <th scope="row" className="period" style={{ textAlign: "left" }}><div className="period-name">{slot.short}</div><div className="period-time">{slot.label}</div></th>
                  {days.map((_, di) => <td key={di} className={`cell readonly${holidayOn(di) ? " holiday" : ""}`}>{at(di, slot.id).map(renderChip)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
