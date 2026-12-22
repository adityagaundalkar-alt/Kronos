import { useState } from "react";
import { Btn, Modal, Field } from "../ui/kit.jsx";
import Icon from "../ui/Icon.jsx";
import GroupPicker from "../ui/GroupPicker.jsx";
import { familyIds } from "../groups.js";
import { DAYS_FULL, weekLabel } from "../constants.js";
import { iso, slotDate } from "../dates.js";
import { timeLabel } from "../timeslots.js";
import { sessionLabel, byTimeline, isExam } from "../plan.js";
import { taOf } from "../ta.js";
import { downloadTimetableXlsx } from "../xlsxExport.js";
import { timetableHTML } from "../htmlExport.js";
import { buildCalendar } from "../calendar.js";
import { toCSV, downloadText, fileName } from "../download.js";

/** Every session that any of these groups attends, each once: sub-groups, umbrella groups and English/Thai splits too, as in the Excel export. */
export function groupSelection(state, ids) {
  const names = ids.map(id => state.groups.find(g => g.id === id)?.name).filter(Boolean);
  const reach = familyIds(state.groups, ids);
  return {
    label: names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`,
    base: fileName(names.length <= 2 ? names.join("+") : `${names.length}-groups`),
    appts: Object.values(state.appointments).filter(a => (a.groupIds || []).some(g => reach.has(String(g)))).sort(byTimeline(state.slots)),
  };
}

function sessionRows(state, appts) {
  const name = (list, id) => list.find(x => x.id === id)?.name || "";
  return [["Week", "Date", "Day", "Slot", "Time", "Course Code", "Section", "Session", "Type", "Course Name", "Instructor", "TA", "Room", "All Groups"],
    ...appts.map(a => [weekLabel(a.weekNum), iso(slotDate(state.week1Start, a.weekNum, a.dayIdx)), DAYS_FULL[a.dayIdx], state.slots.find(s => s.id === a.timeId)?.short || a.timeId, timeLabel(a, state.slots),
      a.courseCode, a.section, sessionLabel(a), isExam(a) ? "Exam" : a.kind === "extra" ? "Extra class" : a.courseId ? "Lecture" : "Event", a.courseName,
      name(state.instructors, a.instructorId), taOf(a), name(state.rooms, a.roomId), (a.groupIds || []).map(g => name(state.groups, g)).filter(Boolean).join("|")])];
}

const FORMATS = [
  { id: "html", icon: "eye", title: "Printable page", body: "Opens in any browser. Print it or save it as a PDF.",
    save: (s, x) => downloadText(`${x.base}-timetable.html`, timetableHTML(s, x.label, x.appts), "text/html;charset=utf-8") },
  { id: "csv", icon: "log", title: "Spreadsheet (CSV)", body: "One row per session, for Excel or Google Sheets.",
    save: (s, x) => downloadText(`${x.base}-timetable.csv`, toCSV(sessionRows(s, x.appts)), "text/csv;charset=utf-8") },
  { id: "ics", icon: "schedule", title: "Calendar file (.ics)", body: "Import it into Google Calendar, Outlook or Apple Calendar.",
    save: (s, x) => downloadText(`${x.base}.ics`, buildCalendar(s, x.appts, `${x.label}${s.settings?.semester ? ` · ${s.settings.semester}` : ""}`), "text/calendar;charset=utf-8") },
];

function Row({ icon, title, body, bad, ...rest }) {
  return (
    <button type="button" className="menu-row" {...rest}>
      <Icon name={icon} size={18} style={{ color: "var(--muted)" }} />
      <span style={{ flex: 1, minWidth: 0 }}><b>{title}</b><span className={bad ? "bad" : ""}>{body}</span></span>
      <Icon name="download" size={16} style={{ color: "var(--muted2)" }} />
    </button>
  );
}

export default function ExportButton({ state, filterGroups = [] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Btn variant="outline" onClick={() => setOpen(true)}><Icon name="download" size={15} /> Export</Btn>
      {open && <ExportModal state={state} initial={filterGroups} onClose={() => setOpen(false)} />}
    </>
  );
}

function ExportModal({ state, initial, onClose }) {
  const [groups, setGroups] = useState(() => initial.filter(id => state.groups.some(g => g.id === id)));
  const [apart, setApart] = useState(false);
  const [xlsx, setXlsx] = useState(""); // "", "busy" or an error message
  async function excel() {
    setXlsx("busy");
    try { await downloadTimetableXlsx(state); onClose(); }
    catch (e) { console.error(e); setXlsx("Couldn't build the Excel file. Please try again."); }
  }
  const sel = groups.length ? groupSelection(state, groups) : null;
  const save = f => { (apart && groups.length > 1 ? groups.map(id => groupSelection(state, [id])) : [sel]).forEach((x, i) => setTimeout(() => f.save(state, x), i * 250)); };
  return (
    <Modal title="Export" onClose={onClose} width={500}>
      <div style={{ padding: 20 }}>
        <h3 className="menu-head">Whole timetable</h3>
        <Row icon="courses" title={xlsx === "busy" ? "Preparing the Excel file…" : "Excel workbook (.xlsx)"} disabled={xlsx === "busy"} onClick={excel}
          bad={!!xlsx && xlsx !== "busy"} body={xlsx && xlsx !== "busy" ? xlsx : "Master timetable, a sheet per group, and course dates."} />
        <h3 className="menu-head" style={{ marginTop: 20 }}>Student groups</h3>
        <Field label="Which groups?" hint={sel ? `${sel.appts.length} session${sel.appts.length === 1 ? "" : "s"}${groups.length > 1 && !apart ? ", each shown once" : ""}.` : "Choose at least one group."}>
          <GroupPicker groups={state.groups} value={groups} onChange={setGroups} placeholder="Choose groups…" />
        </Field>
        {groups.length > 1 && (
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14, marginBottom: 10, cursor: "pointer" }}>
            <input type="checkbox" checked={apart} onChange={e => setApart(e.target.checked)} /> A separate file for each group
          </label>
        )}
        {FORMATS.map(f => <Row key={f.id} icon={f.icon} title={f.title} body={f.body} disabled={!sel} onClick={() => save(f)} />)}
      </div>
    </Modal>
  );
}
