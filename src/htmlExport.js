// The printable timetable (one HTML file that opens in any browser, with nothing loaded from elsewhere).
// Everything people typed goes through esc(), names of slots, groups and the term included.
import { esc } from "./download.js";
import { getWeekStart, slotDate, addDays, fmt } from "./dates.js";
import { DAYS, PALETTE, termWeeks } from "./constants.js";
import { customLabel, startKey } from "./timeslots.js";
import { sessionLabel, isExam } from "./plan.js";
import { taOf } from "./ta.js";

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{font:14px/1.45 Inter,system-ui,-apple-system,'Segoe UI',sans-serif;background:#fff;color:#111;padding:28px}
h1{font-size:26px;line-height:1.15;letter-spacing:-.02em;font-weight:700;margin-bottom:4px;padding-right:160px}
.sub{color:#4b5563;margin-bottom:24px}
section{margin-bottom:24px;break-inside:avoid}
h2{font-size:15px;font-weight:600;margin-bottom:8px}
h2 span{color:#4b5563;font-weight:400;margin-left:6px}
table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;border:1px solid #dfe2e7;border-radius:12px;overflow:hidden}
th,td{border-right:1px solid #eceef1;border-bottom:1px solid #eceef1;padding:8px;vertical-align:top;text-align:left}
tr>*:last-child{border-right:0}tbody tr:last-child>*{border-bottom:0}
thead th{font-size:13px;font-weight:600}
th small{display:block;font-size:12px;font-weight:400;color:#4b5563}
tbody th{background:#f8f9fa;font-size:13px;font-weight:600}
col.time{width:112px}
.s{border:1px solid;border-radius:8px;padding:6px 8px;margin-bottom:5px;break-inside:avoid}.s:last-child{margin-bottom:0}
.c{font-size:12px;font-weight:700}.n{font-size:13px;font-weight:600;line-height:1.3}.m{font-size:12px;color:#4b5563}
.hol{color:#92500a;font-size:13px}
button{position:fixed;top:24px;right:28px;background:#111;color:#fff;border:0;padding:10px 16px;border-radius:8px;cursor:pointer;font:600 14px/1 inherit;font-family:inherit}
@media print{body{padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}button{display:none}h1{font-size:20px;padding:0}.sub{margin-bottom:14px}@page{size:A4 landscape;margin:10mm}}
@media(max-width:760px){body{padding:16px}table{min-width:760px}section{overflow-x:auto}button{position:static;margin-bottom:14px}h1{padding:0}}`;

/** `label` names whose timetable it is; `appts` are its sessions. */
export function timetableHTML(state, label, appts) {
  const { courses = [], instructors = [], rooms = [], slots = [], holidays = [], week1Start, settings = {} } = state;
  const pal = id => { const c = courses.find(x => x.id === id); return PALETTE.find(p => p.id === c?.colorId) || PALETTE[0]; };
  const days = DAYS.slice(0, appts.some(a => a.dayIdx >= 5) ? 6 : 5);
  const nameOf = (list, id) => list.find(x => x.id === id)?.name || "";
  const localDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const block = a => {
    const p = pal(a.courseId), ta = taOf(a);
    const code = [`${a.courseCode || ""}${a.section ? ` §${a.section}` : ""}`, sessionLabel(a), isExam(a) ? "Exam" : "", customLabel(a)].filter(Boolean).join(" · ");
    const meta = [nameOf(instructors, a.instructorId), ta && `TA ${ta}`, nameOf(rooms, a.roomId)].filter(Boolean).join(" · ");
    return `<div class="s" style="background:${p.bg};border-color:${p.border}"><div class="c" style="color:${p.accent}">${esc(code)}</div><div class="n">${esc(a.courseName)}</div>${meta ? `<div class="m">${esc(meta)}</div>` : ""}</div>`;
  };
  const weeks = termWeeks(state).filter(w => appts.some(a => a.weekNum === w.n)).map(w => {
    const ws = getWeekStart(week1Start, w.n);
    const holidayOn = di => holidays.find(h => h.date && h.date === localDate(slotDate(week1Start, w.n, di)));
    const head = days.map((d, di) => { const h = holidayOn(di); return `<th scope="col">${d}<small>${esc(fmt(slotDate(week1Start, w.n, di)))}</small>${h ? `<div class="hol">${esc(h.name || "Holiday")}</div>` : ""}</th>`; }).join("");
    const rows = slots.map(s => `<tr><th scope="row">${esc(s.short)}<small>${esc(s.label)}</small></th>${days.map((_, di) =>
      `<td>${appts.filter(a => a.weekNum === w.n && a.dayIdx === di && a.timeId === s.id).sort((x, y) => startKey(x, slots) - startKey(y, slots)).map(block).join("")}</td>`).join("")}</tr>`).join("");
    return `<section><h2>${esc(w.label)}<span>${esc(fmt(ws))} to ${esc(fmt(addDays(ws, days.length - 1)))}</span></h2><table><colgroup><col class="time">${"<col>".repeat(days.length)}</colgroup><thead><tr><th scope="col">Time</th>${head}</tr></thead><tbody>${rows}</tbody></table></section>`;
  }).join("\n");
  const sub = [settings.institution, settings.semester, `${appts.length} session${appts.length === 1 ? "" : "s"}`].filter(Boolean).map(esc).join(" · ");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc([label, "Timetable", settings.semester].filter(Boolean).join(" — "))}</title><style>${CSS}</style></head>
<body><button type="button" onclick="window.print()">Print or save as PDF</button>
<h1>${esc(label)} timetable</h1><div class="sub">${sub}</div>
${weeks || "<p>No sessions scheduled yet.</p>"}
</body></html>`;
}
