// Full-term Excel export, laid out like the team's "Master Timetable" workbook:
//   • one sheet per student group (the group's sessions on the full room grid, plus its course list)
//   • Course Date Summary (every session of every course, one per row, with a copy-ready line)
//   • Master Timetable (every week: days across, rooms under each day, slots down)
//   • Confirmed Dates Instructors (one small table per course or section: session, date, time, room)
//   • Change Tracker (the term's change log)
// `buildTimetableWorkbook` is pure apart from the ExcelJS instance it is given, so it runs in tests;
// `downloadTimetableXlsx` loads ExcelJS on demand (it is large) and saves the file.
import { termWeeks, DAYS_FULL } from "./constants.js";
import { iso, slotDate } from "./dates.js";
import { startKey, customLabel, apptRange, fromMinutes } from "./timeslots.js";
import { byTimeline, isExtra } from "./plan.js";
import { sectionsOf } from "./sections.js";

const ROWS_PER_SLOT = 5;   // each slot is 5 rows tall, merged per room, as in the sample
const DAY_COUNT = 6;       // Monday to Saturday
const NO_ROOM = "__none";

// Solid cell fills for the app's course colours (light enough for black text).
export const XLSX_FILLS = {
  sky: "9BC2E6", emerald: "A9D08E", rose: "F4B6C2", violet: "C9B6E8", amber: "FFC000",
  orange: "F4B183", lime: "C6E0B4", pink: "F8CBE0", cyan: "44BAB3", slate: "D0D7E1",
};
// The sample's colour code: CS classes teal, business (IBM) classes orange, general education yellow.
export const PROGRAMME_FILLS = { cs: "44BAB3", business: "ED7D31", gened: "FFC000" };
export const PROGRAMME_LABELS = { cs: "CS classes", business: "Business classes", gened: "Gen-ed classes" };

/**
 * Which programme a class belongs to, for its colour: "cs", "business", "gened" or "" (unknown: the course colour is used).
 * The course code decides first, as in the sample (117-… gen-ed, 125-/128-… CS, 130- to 139-… business); otherwise its
 * student groups: only CS groups → CS, only IBM/business groups → business, both → gen-ed.
 */
// Courses whose code alone would put them in the wrong programme.
const PROGRAMME_BY_CODE = { "128-104": "gened" }; // Contemporary Business Practices is gen-ed despite its 128- code

export function programmeOf(a, groupById = new Map()) {
  const code = String(a?.courseCode || "").trim();
  const key = code.toUpperCase().replace(/\s+/g, "");
  if (PROGRAMME_BY_CODE[key]) return PROGRAMME_BY_CODE[key];
  if (/^BUS/.test(key)) return "business"; // e.g. BUS3SSP
  const m = /^(\d{3})\s*-/.exec(code);
  if (m) {
    const p = Number(m[1]);
    if (p === 117) return "gened";
    if (p === 125 || p === 128) return "cs";
    if (p >= 130 && p <= 139) return "business";
  }
  const kinds = new Set((a?.groupIds || []).map(id => {
    const name = String(groupById.get(String(id))?.name || "").toUpperCase();
    if (/\bCS\b/.test(name)) return "cs";
    if (/\b(IBM|IB|BBA|BUSINESS|BUS)\b/.test(name)) return "business";
    return "";
  }).filter(Boolean));
  if (!a?.courseId && !code) return "";
  return kinds.size === 2 ? "gened" : kinds.size === 1 ? [...kinds][0] : "";
}
const ROOM_HEADER = "FFC000";
const HOLIDAY = "E95554";
const NAVY = "17365D", BLUE = "4472C4", PALE = "D9EAF7", HEAD = "E7E6E6";

const thin = { style: "thin" }, medium = { style: "medium" };
const box = { top: thin, left: thin, bottom: thin, right: thin };
const fill = hex => ({ type: "pattern", pattern: "solid", fgColor: { argb: "FF" + hex } });
const font = (size, bold = false, color = "000000") => ({ name: "Calibri", size, bold, color: { argb: "FF" + color } });
const center = { horizontal: "center", vertical: "middle", wrapText: true };

const longDate = d => `${DAYS_FULL[(d.getDay() + 6) % 7] || "Sunday"}, ${d.getDate()} ${d.toLocaleDateString("en-GB", { month: "long" })}`;
const longDateYear = d => `${longDate(d)} ${d.getFullYear()}`;
const spaced = label => String(label || "").replace(/\s*[–—-]\s*/, " - ");

/** Excel sheet names: ≤ 31 characters, none of []:*?/\ , unique (case-insensitive). */
export function sheetNamer(reserved = []) {
  const used = new Set(reserved.map(n => n.toLowerCase()));
  return raw => {
    const base = String(raw || "Sheet").replace(/[[\]:*?/\\]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || "Sheet";
    let name = base, i = 2;
    while (used.has(name.toLowerCase())) { const suf = ` (${i++})`; name = base.slice(0, 31 - suf.length) + suf; }
    used.add(name.toLowerCase());
    return name;
  };
}

/**
 * A session's notes split into parts ("Session 1 · TA: Ann" → ["Session 1", "TA: Ann"]), without a "Session N" that
 * only repeats the session's own number (the cell already shows it). `ta` is the TA named in the notes, if any.
 */
export function splitNotes(a) {
  const parts = String(a?.notes || "").split(/\s*(?:·|\n|;|\|)\s*/).map(x => x.trim()).filter(Boolean);
  const own = Number(a?.num) > 0 ? Number(a.num) : null;
  const kept = parts.filter(p => { const m = /^(?:session|s)\s*#?\s*(\d+)$/i.exec(p); return !(m && own != null && Number(m[1]) === own); });
  const taPart = kept.find(p => /^TA\s*:/i.test(p));
  return { parts: kept, ta: taPart ? taPart.replace(/^TA\s*:\s*/i, "").trim() : "", rest: kept.filter(p => p !== taPart) };
}

/** Everything the sheets need, resolved once: names, ordered weeks, rooms, sessions per cell. */
export function exportModel(state) {
  const s = state || {};
  const slots = (s.slots || []).filter(Boolean);
  const rooms = (s.rooms || []).filter(Boolean);
  const groups = (s.groups || []).filter(Boolean);
  const courses = (s.courses || []).filter(Boolean);
  const byId = list => new Map(list.map(x => [x.id, x]));
  const roomById = byId(rooms), instrById = byId((s.instructors || []).filter(Boolean)), groupById = new Map(groups.map(g => [String(g.id), g])), courseById = byId(courses);
  const slotIds = new Set(slots.map(x => x.id));
  const idList = v => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : []).filter(Boolean).map(String);
  // A session's groups; when it has none of its own, those of its section, else the course's default groups.
  const groupsOf = a => {
    const own = idList(a.groupIds);
    if (own.length) return own;
    const course = courseById.get(a.courseId);
    const sec = sectionsOf(course).find(x => x.id === a.sectionId);
    return idList(sec?.groupIds).length ? idList(sec.groupIds) : idList(course?.defaultGroupIds);
  };
  // The term's weeks (settings.weeks, 16 by default), plus any later week that still has sessions, so nothing is left out.
  const termWeekList = termWeeks(s);
  const appts = Object.values(s.appointments || {})
    .filter(a => a && slotIds.has(a.timeId) && a.dayIdx >= 0 && a.dayIdx < DAY_COUNT && termWeekList.some(w => w.n === a.weekNum))
    .map(a => ({ ...a, groupIds: groupsOf(a) }))
    .sort(byTimeline(slots));
  const roomKey = a => (a.roomId && roomById.has(a.roomId) ? a.roomId : NO_ROOM);
  const columns = rooms.map(r => ({ key: r.id, label: Number(r.capacity) > 0 ? `${r.name} (${r.capacity})` : r.name, name: r.name }));
  if (!columns.length || appts.some(a => roomKey(a) === NO_ROOM)) columns.push({ key: NO_ROOM, label: "No room yet", name: "" });
  const weeks = termWeekList.filter(w => w.n > 0 || appts.some(a => a.weekNum === 0));
  const holidays = new Map((s.holidays || []).filter(h => h && h.date).map(h => [h.date, h.name || "Holiday"]));
  const groupNames = a => (a.groupIds || []).map(id => groupById.get(id)?.name).filter(Boolean).join(", ");
  const instructorOf = a => instrById.get(a.instructorId)?.name || "";
  const title = a => [a.courseCode, a.courseName].filter(Boolean).join(" ") || "Untitled session";
  const event = a => (Number(a.num) > 0 && a.courseId ? `${isExtra(a) ? "Extra class" : "Session"} ${a.num}` : "");
  const timeText = a => { const r = apptRange(a, slots); return r ? `${fromMinutes(r.start)} - ${fromMinutes(r.end)}` : spaced(slots.find(x => x.id === a.timeId)?.label); };
  const cellText = a => [title(a), instructorOf(a), groupNames(a), a.section, customLabel(a), event(a), splitNotes(a).parts.join(" · ")]
    .map(x => String(x || "").trim()).filter(Boolean).join("\n");
  const colorOf = a => {
    const kind = programmeOf(a, groupById);
    return kind ? PROGRAMME_FILLS[kind] : XLSX_FILLS[courseById.get(a.courseId)?.colorId] || (a.courseId ? XLSX_FILLS.sky : null);
  };
  return { s, slots, rooms, groups, courses, appts, columns, weeks, holidays, roomKey, roomById, instrById, groupById, courseById, groupNames, instructorOf, title, event, timeText, cellText, colorOf };
}

/**
 * Group families. A group's parent is its parentId, or else the group whose name it extends ("Cohort 1" for
 * "Cohort 1 CS", "Cohort 3" for "Cohort 3A IBM", but not "Cohort 1" for "Cohort 12"). A group's sheet shows the
 * sessions of the group itself, of its sub-groups and of the groups above it.
 */
export function groupFamilies(groups) {
  const list = groups.map(g => ({ id: String(g.id), name: String(g.name || "").trim(), parentId: g.parentId ? String(g.parentId) : "" }));
  const ids = new Set(list.map(g => g.id));
  const parentOf = new Map();
  list.forEach(g => {
    if (g.parentId && ids.has(g.parentId) && g.parentId !== g.id) { parentOf.set(g.id, g.parentId); return; }
    let best = null;
    list.forEach(p => {
      if (p.id === g.id || !p.name || g.name.length <= p.name.length) return;
      if (!g.name.toLowerCase().startsWith(p.name.toLowerCase())) return;
      const next = g.name[p.name.length];
      if (/\d/.test(next)) return;                          // "Cohort 1" is not the parent of "Cohort 12"
      if (!/\s/.test(next) && !/\d$/.test(p.name)) return;  // whole words, or a letter after a number ("Cohort 3" → "Cohort 3A")
      if (!best || p.name.length > best.name.length) best = p;
    });
    if (best) parentOf.set(g.id, best.id);
  });
  const kids = new Map();
  parentOf.forEach((p, c) => (kids.get(p) || kids.set(p, []).get(p)).push(c));
  const fam = new Map();
  list.forEach(g => {
    const out = new Set([g.id]);
    for (let p = parentOf.get(g.id); p && !out.has(p); p = parentOf.get(p)) out.add(p);
    const stack = [...(kids.get(g.id) || [])];
    while (stack.length) { const id = stack.pop(); if (out.has(id)) continue; out.add(id); stack.push(...(kids.get(id) || [])); }
    fam.set(g.id, out);
  });
  // Language splits ("Cohort 9 FE", "Cohort 9 TH") take students from every programme of their cohort, so their
  // classes go on each programme's tab ("Cohort 9 CS", "Cohort 9 Biz") and they get no tab of their own.
  list.filter(x => isLanguageSplit(x.name)).forEach(sp => {
    const stem = sp.name.replace(/\s+\S+$/, "").toLowerCase();
    if (!stem) return;
    list.forEach(g => {
      if (isLanguageSplit(g.name) || !g.name.toLowerCase().startsWith(stem + " ")) return;
      fam.get(g.id).add(sp.id);
    });
  });
  return fam;
}

/** Fundamental English / Thai split groups: names ending in "FE" or "TH" ("Cohort 9 FE"). */
export const isLanguageSplit = name => /\s(FE|TH)$/i.test(String(name || "").trim());

/**
 * Draw the week grid on `ws`. Returns a Map of appointment id → "B12"-style address of the cell it landed in.
 * Layout per week: header row (week, "Time", day names), room row, then ROWS_PER_SLOT rows per slot.
 */
function drawGrid(ws, m, appts) {
  const { slots, columns, weeks, holidays } = m;
  const R = columns.length, firstCol = 3;
  const colOf = (di, ri) => firstCol + di * R + ri;
  const lastCol = colOf(DAY_COUNT - 1, R - 1);
  const where = new Map();

  ws.getColumn(1).width = 17;
  ws.getColumn(2).width = 21;
  for (let c = firstCol; c <= lastCol; c++) ws.getColumn(c).width = 25;

  const cells = new Map(); // "week|day|slot|room" → [appt]
  appts.forEach(a => { const k = `${a.weekNum}|${a.dayIdx}|${a.timeId}|${m.roomKey(a)}`; (cells.get(k) || cells.set(k, []).get(k)).push(a); });
  cells.forEach(list => list.sort((x, y) => startKey(x, slots) - startKey(y, slots)));

  // Colour key in the empty first row.
  Object.assign(ws.getCell(1, 2), { value: "Colour code", font: font(12, true), alignment: center });
  Object.keys(PROGRAMME_FILLS).forEach((k, i) => Object.assign(ws.getCell(1, firstCol + i), {
    value: PROGRAMME_LABELS[k], font: font(12, true), alignment: center, fill: fill(PROGRAMME_FILLS[k]), border: box,
  }));
  ws.getRow(1).height = 20;
  const blockRows = 2 + slots.length * ROWS_PER_SLOT;
  let row = 2;
  weeks.forEach(w => {
    const top = row, bottom = row + blockRows - 1;
    ws.mergeCells(top, 1, bottom, 1);
    Object.assign(ws.getCell(top, 1), { value: w.label, font: font(26, true), alignment: center, border: { ...box, left: medium, top: medium } });
    ws.mergeCells(top, 2, top + 1, 2);
    Object.assign(ws.getCell(top, 2), { value: "Time", font: font(18, true), alignment: center, border: { ...box, top: medium } });
    ws.getRow(top).height = 24;
    ws.getRow(top + 1).height = 19;
    for (let di = 0; di < DAY_COUNT; di++) {
      const date = slotDate(m.s.week1Start, w.n, di);
      ws.mergeCells(top, colOf(di, 0), top, colOf(di, R - 1));
      Object.assign(ws.getCell(top, colOf(di, 0)), { value: longDate(date), font: font(18, true), alignment: center, border: { ...box, left: medium, top: medium } });
      columns.forEach((col, ri) => Object.assign(ws.getCell(top + 1, colOf(di, ri)), {
        value: col.label, font: font(14, true), alignment: center, fill: fill(ROOM_HEADER), border: { ...box, left: ri === 0 ? medium : thin },
      }));
    }
    slots.forEach((slot, si) => {
      const r0 = top + 2 + si * ROWS_PER_SLOT, r1 = r0 + ROWS_PER_SLOT - 1;
      for (let r = r0; r <= r1; r++) ws.getRow(r).height = 33;
      ws.mergeCells(r0, 2, r1, 2);
      Object.assign(ws.getCell(r0, 2), { value: spaced(slot.label).replace(" - ", " -\n") || slot.short || "", font: font(14, true), alignment: center, border: box });
      for (let di = 0; di < DAY_COUNT; di++) {
        const date = iso(slotDate(m.s.week1Start, w.n, di));
        const holiday = holidays.get(date);
        const busy = columns.some(col => cells.has(`${w.n}|${di}|${slot.id}|${col.key}`));
        if (holiday && !busy) { // a free holiday slot: one red band across the day
          ws.mergeCells(r0, colOf(di, 0), r1, colOf(di, R - 1));
          Object.assign(ws.getCell(r0, colOf(di, 0)), { value: holiday, font: font(14, true), alignment: center, fill: fill(HOLIDAY), border: { ...box, left: medium } });
          continue;
        }
        columns.forEach((col, ri) => {
          const c = colOf(di, ri);
          ws.mergeCells(r0, c, r1, c);
          const list = cells.get(`${w.n}|${di}|${slot.id}|${col.key}`) || [];
          const cell = ws.getCell(r0, c);
          const color = list.length ? m.colorOf(list[0]) : holiday ? HOLIDAY : null;
          Object.assign(cell, { value: list.map(m.cellText).join("\n\n") || null, font: font(12), alignment: center, border: { ...box, left: ri === 0 ? medium : thin } });
          if (color) cell.fill = fill(color);
          list.forEach(a => where.set(a.id, cell.address));
        });
      }
    });
    row = bottom + 1;
  });
  return { where, lastCol };
}

function addTimetableSheet(wb, name, m, appts, extra) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", xSplit: 2, ySplit: 0, zoomScale: 90 }] });
  const grid = drawGrid(ws, m, appts);
  if (extra) extra(ws, grid);
  return { ws, ...grid };
}

/** Course list beside a group's grid, like the numbered list on the cohort sheets. */
function courseList(ws, lastCol, group, appts, m) {
  const n = lastCol + 2, t = lastCol + 3;
  ws.getColumn(n).width = 5;
  ws.getColumn(t).width = 70;
  const head = ws.getCell(2, t);
  Object.assign(head, { value: Number(group.size) > 0 ? `${group.name} (${group.size} students)` : group.name, font: font(14, true), fill: fill(XLSX_FILLS.cyan), border: box, alignment: { vertical: "middle", wrapText: true } });
  const seen = new Map();
  appts.forEach(a => { const k = a.courseId || m.title(a); if (!seen.has(k)) seen.set(k, a); });
  [...seen.values()].sort((a, b) => m.title(a).localeCompare(m.title(b), undefined, { numeric: true })).forEach((a, i) => {
    Object.assign(ws.getCell(3 + i, n), { value: i + 1, font: font(14, true), border: box, alignment: { horizontal: "center" } });
    Object.assign(ws.getCell(3 + i, t), { value: m.title(a), font: font(14, true), border: box });
  });
}

function fillCourseDateSummary(ws, m, where, master) {
  [34, 18, 20, 44, 52, 22].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  const term = [m.s.settings?.institution, m.s.settings?.semester].filter(Boolean).join(" · ");
  const rows = [...m.appts].sort((a, b) => m.title(a).localeCompare(m.title(b), undefined, { numeric: true }) || (a.section || "").localeCompare(b.section || "", undefined, { numeric: true }));
  const courseCount = new Set(rows.map(a => a.courseId || m.title(a))).size;
  const banner = (r, value, f, fnt, h) => { ws.mergeCells(r, 1, r, 5); Object.assign(ws.getCell(r, 1), { value, fill: fill(f), font: fnt, alignment: { vertical: "middle", wrapText: true } }); ws.getRow(r).height = h; };
  banner(1, "Course Date Summary", NAVY, font(18, true, "FFFFFF"), 30);
  ws.mergeCells(2, 1, 2, 5);
  Object.assign(ws.getCell(2, 1), { value: `All course sessions, dates, times, rooms and instructors${term ? ` — ${term}` : ""}`, font: font(10, false, "595959") });
  banner(3, `${courseCount} course${courseCount === 1 ? "" : "s"} and ${rows.length} timetable entr${rows.length === 1 ? "y" : "ies"}.`, PALE, font(11), 30);
  banner(4, "ALL COURSE DATES", BLUE, font(11, true, "FFFFFF"), 20);
  ["Course", "Instructor", "Event", "Schedule", "Copy-ready Summary", "Source Cell"].forEach((h, i) =>
    Object.assign(ws.getCell(5, i + 1), { value: h, font: font(11, true), fill: fill(HEAD), border: box }));
  rows.forEach((a, i) => {
    const r = 6 + i;
    const date = slotDate(m.s.week1Start, a.weekNum, a.dayIdx);
    const room = m.roomById.get(a.roomId)?.name;
    const course = m.title(a) + (a.section ? ` (${a.section})` : "");
    const event = m.event(a) || "session";
    const schedule = `${longDateYear(date)} ${m.timeText(a)}${room ? ` ${room}` : ""}`;
    const instr = m.instructorOf(a);
    const values = [course, instr, event, schedule];
    values.forEach((v, c) => Object.assign(ws.getCell(r, c + 1), { value: v, border: box, alignment: { vertical: "top", wrapText: true } }));
    Object.assign(ws.getCell(r, 5), {
      value: { formula: `"Course: "&A${r}&IF(B${r}<>""," by "&B${r},"")&CHAR(10)&C${r}&": "&D${r}`, result: `Course: ${course}${instr ? ` by ${instr}` : ""}\n${event}: ${schedule}` },
      border: box, alignment: { vertical: "top", wrapText: true },
    });
    const addr = where.get(a.id);
    if (addr) Object.assign(ws.getCell(r, 6), { value: { text: `${master}!${addr}`, hyperlink: `#'${master}'!${addr}` }, font: { ...font(11, false, "0563C1"), underline: true }, border: box, alignment: { vertical: "top" } });
    ws.getRow(r).height = 48;
  });
  ws.views = [{ state: "frozen", ySplit: 5 }];
  ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5 + rows.length, column: 6 } };
}

function addInstructorDates(wb, m) {
  const ws = wb.addWorksheet("Confirmed Dates Instructors");
  // One table per course, or per section when a course is split into sections.
  const blocks = new Map();
  m.appts.filter(a => a.courseId).forEach(a => {
    const k = `${a.courseId}|${a.sectionId || a.section || ""}`;
    (blocks.get(k) || blocks.set(k, []).get(k)).push(a);
  });
  const list = [...blocks.values()].sort((x, y) => m.title(x[0]).localeCompare(m.title(y[0]), undefined, { numeric: true }) || (x[0].section || "").localeCompare(y[0].section || "", undefined, { numeric: true }));
  const PER_ROW = 7, WIDTHS = [8, 28.5, 13, 17, 21.5], GAP = 6;
  ws.getColumn(1).width = GAP;
  for (let b = 0; b < PER_ROW; b++) {
    WIDTHS.forEach((w, i) => (ws.getColumn(2 + b * 6 + i).width = w));
    ws.getColumn(2 + b * 6 + 5).width = GAP;
  }
  let top = 2;
  for (let i = 0; i < list.length; i += PER_ROW) {
    const band = list.slice(i, i + PER_ROW);
    band.forEach((sessions, b) => {
      const c0 = 2 + b * 6, a0 = sessions[0];
      const course = m.courseById.get(a0.courseId);
      const sec = sectionsOf(course).find(x => x.id === a0.sectionId);
      const instrIds = [...new Set(sessions.map(a => a.instructorId).filter(Boolean))];
      const instr = instrIds.map(id => m.instrById.get(id)?.name).filter(Boolean).join(", ");
      const groups = [...new Set(sessions.flatMap(a => a.groupIds || []))].map(id => m.groupById.get(id)?.name).filter(Boolean).join(", ");
      const color = m.colorOf(a0) || XLSX_FILLS.cyan;
      const head = (r, value) => { ws.mergeCells(r, c0, r, c0 + 4); Object.assign(ws.getCell(r, c0), { value, font: font(11, true), fill: fill(color), border: box, alignment: { vertical: "middle", wrapText: true } }); };
      head(top, m.title(a0) + (sec?.name || a0.section ? ` — ${sec?.name || a0.section}` : ""));
      head(top + 1, `Instructor : ${instr || "TBD"}`);
      const tas = [...new Set(sessions.map(a => splitNotes(a).ta).filter(Boolean))].join(", ");
      head(top + 2, tas ? `TA: ${tas}` : `Groups: ${groups}`);
      ["Session", "Date", "Time", "Room", "Remark"].forEach((h, k) => Object.assign(ws.getCell(top + 3, c0 + k), { value: h, font: font(11, true), border: box, alignment: { horizontal: "center" } }));
      sessions.forEach((a, k) => {
        const r = top + 4 + k;
        const label = Number(a.num) > 0 ? (isExtra(a) ? `E${a.num}` : a.num) : "";
        const remark = [isExtra(a) ? "Extra class" : "", ...splitNotes(a).rest].filter(Boolean).join(" · ");
        [label, longDateYear(slotDate(m.s.week1Start, a.weekNum, a.dayIdx)), m.timeText(a), m.roomById.get(a.roomId)?.name || "", remark]
          .forEach((v, j) => Object.assign(ws.getCell(r, c0 + j), { value: v, border: box, alignment: { horizontal: j === 0 ? "center" : "left", vertical: "top", wrapText: j === 4 } }));
      });
    });
    top += 4 + Math.max(...band.map(x => x.length)) + 2;
  }
  if (!list.length) ws.getCell(2, 2).value = "No course sessions scheduled yet.";
}

function addChangeTracker(wb, m) {
  const ws = wb.addWorksheet("Change Tracker");
  [20, 28, 70].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  ws.getCell(1, 1).value = "Changes made to this timetable in Kronos, oldest first.";
  ["Date", "Change", "Details"].forEach((h, i) => Object.assign(ws.getCell(3, i + 1), { value: h, font: font(11, true), fill: fill(HEAD), border: box }));
  (m.s.changelog || []).filter(Boolean).forEach((e, i) => {
    const r = 4 + i;
    const at = Number(e.at) > 0 ? new Date(e.at) : null;
    Object.assign(ws.getCell(r, 1), { value: at, numFmt: "yyyy-mm-dd hh:mm", border: box });
    Object.assign(ws.getCell(r, 2), { value: e.action || "", border: box });
    Object.assign(ws.getCell(r, 3), { value: e.detail || "", border: box, alignment: { wrapText: true } });
  });
  ws.views = [{ state: "frozen", ySplit: 3 }];
}

/** Build the whole workbook. `ExcelJS` is the module (passed in so the app can load it lazily). */
export function buildTimetableWorkbook(ExcelJS, state) {
  const m = exportModel(state);
  const wb = new ExcelJS.Workbook();
  wb.creator = "Kronos";
  wb.created = new Date();
  const MASTER = "Master Timetable", SUMMARY = "Course Date Summary";
  const name = sheetNamer([MASTER, SUMMARY, "Confirmed Dates Instructors", "Change Tracker"]);
  const families = groupFamilies(m.groups);

  // Same order as the sample: group sheets, Course Date Summary, Master Timetable, instructors, changes.
  m.groups.forEach(g => {
    const fam = families.get(String(g.id));
    const appts = m.appts.filter(a => a.groupIds.some(id => fam.has(id)));
    if (!appts.length || isLanguageSplit(g.name)) return; // no tab for a group with nothing on it, or for an English/Thai split
    addTimetableSheet(wb, name(g.name), m, appts, (ws, grid) => courseList(ws, grid.lastCol, g, appts, m));
  });
  const summary = wb.addWorksheet(SUMMARY);
  const master = addTimetableSheet(wb, MASTER, m, m.appts);
  fillCourseDateSummary(summary, m, master.where, MASTER); // links into the master grid, so filled after it
  addInstructorDates(wb, m);
  addChangeTracker(wb, m);
  wb.views = [{ activeTab: wb.worksheets.indexOf(master.ws), firstSheet: 0, visibility: "visible" }];
  return wb;
}

export function xlsxFileName(state) {
  const name = String(state?.settings?.semester || "timetable").trim().replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ");
  return `${name || "timetable"} - Master Timetable.xlsx`;
}

/** Build and download the workbook in the browser. */
export async function downloadTimetableXlsx(state) {
  const mod = await import("exceljs");
  const ExcelJS = mod.default || mod;
  const wb = buildTimetableWorkbook(ExcelJS, state);
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = xlsxFileName(state);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
