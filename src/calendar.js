// A calendar file (.ics) of a set of sessions, for Google Calendar, Outlook or Apple Calendar. Times are written without
// a time zone, so a 09:00 class shows at 09:00. Importing a newer file updates the same events instead of doubling them.
import { parseISO, slotDate, addDays } from "./dates.js";
import { apptRange } from "./timeslots.js";
import { sessionLabel, isExam } from "./plan.js";
import { taOf, splitTA } from "./ta.js";

const pad = n => String(n).padStart(2, "0");
const day = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const text = s => String(s ?? "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
/** Lines may be at most 75 bytes; longer ones continue on a new line that starts with a space. */
function fold(line) {
  const enc = new TextEncoder(); let out = "", size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > 74) { out += "\r\n "; size = 1; }
    out += ch; size += n;
  }
  return out;
}

export function buildCalendar(state, sessions, name, now = new Date()) {
  const w1 = state.week1Start ? parseISO(state.week1Start) : null;
  const find = (list, id) => (list || []).find(x => x.id === id)?.name || "";
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Kronos//Timetable//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${text(name)}`];
  (w1 ? sessions : []).forEach(a => {
    const d = slotDate(w1, a.weekNum, a.dayIdx), r = apptRange(a, state.slots);
    const time = m => `${day(d)}T${pad(Math.floor(m / 60))}${pad(m % 60)}00`;
    const label = isExam(a) ? "Exam" : sessionLabel(a);
    const groups = (a.groupIds || []).map(g => find(state.groups, g)).filter(Boolean).join(", ");
    const about = [["Instructor", find(state.instructors, a.instructorId)], ["TA", taOf(a)], ["Groups", groups], ["Notes", splitTA(a.notes).notes]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n");
    lines.push("BEGIN:VEVENT", `UID:${text(a.id)}-${day(w1)}@kronos`, `DTSTAMP:${stamp}`,
      ...(r ? [`DTSTART:${time(r.start)}`, `DTEND:${time(r.end)}`] : [`DTSTART;VALUE=DATE:${day(d)}`, `DTEND;VALUE=DATE:${day(addDays(d, 1))}`]),
      `SUMMARY:${text([a.courseCode, a.courseName].filter(Boolean).join(" ") + (a.section ? ` §${a.section}` : "") + (label ? ` (${label})` : ""))}`,
      ...(find(state.rooms, a.roomId) ? [`LOCATION:${text(find(state.rooms, a.roomId))}`] : []),
      ...(about ? [`DESCRIPTION:${text(about)}`] : []), "END:VEVENT");
  });
  return [...lines, "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
}
