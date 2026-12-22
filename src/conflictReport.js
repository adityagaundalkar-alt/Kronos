// The Conflicts tab's report (pure): clashes grouped into weekly series, checks of the term's own rules
// (teaching days and times, room size, holidays, instructor availability, session counts), and fixes that
// keep to those rules and can move a whole series at once.
import { checkConflicts } from "./conflicts.js";
import { groupDemand } from "./scheduler.js";
import { buildPlan, isExtra } from "./plan.js";
import { slotRange, customRange } from "./timeslots.js";
import { parseISO, iso, slotDate } from "./dates.js";
import { termWeekCount } from "./constants.js";

export const ALL_DAYS = [0, 1, 2, 3, 4, 5];
const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// Firebase stores arrays as objects when they come back, so read both.
const arr = v => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : []);

/** The term's teaching days (0 = Mon … 5 = Sat) and teaching time slots. Unset means every day and every slot. */
export function termRules(state) {
  const r = state?.settings?.rules || {};
  const slotIds = (state?.slots || []).map(s => s.id);
  const days = arr(r.days).map(Number).filter(d => ALL_DAYS.includes(d));
  const sl = arr(r.slotIds).filter(id => slotIds.includes(id));
  return { days: days.length ? [...new Set(days)].sort() : ALL_DAYS, slotIds: sl.length ? sl : slotIds, set: !!(days.length || sl.length) };
}

/** "Tue–Sat · Morning, Afternoon" */
export function rulesSummary(state) {
  const r = termRules(state);
  const contiguous = r.days.every((d, i) => i === 0 || d === r.days[i - 1] + 1);
  const days = r.days.length === 6 ? "Mon–Sat" : contiguous && r.days.length > 2 ? `${DAY_SHORT[r.days[0]]}–${DAY_SHORT[r.days[r.days.length - 1]]}` : r.days.map(d => DAY_SHORT[d]).join(", ");
  const times = (state?.slots || []).filter(s => r.slotIds.includes(s.id)).map(s => s.short || s.label).join(", ");
  return `${days} · ${times}`;
}

/** [1,2,3,5,7,8] → "W1–W3, W5, W7–W8" (week 0 is orientation). */
export function weeksLabel(weeks) {
  const w = [...new Set(weeks)].sort((a, b) => a - b);
  const name = n => (n === 0 ? "ORI" : `W${n}`);
  const out = [];
  for (let i = 0; i < w.length; i++) {
    let j = i;
    while (j + 1 < w.length && w[j + 1] === w[j] + 1) j++;
    out.push(j > i ? `${name(w[i])}–${name(w[j])}` : name(w[i]));
    i = j;
  }
  return out.join(", ");
}

const unitOf = a => (a.courseId ? `${a.courseId}|${a.sectionId || a.section || ""}${isExtra(a) ? "|x" : ""}` : `id:${a.id}`);
const slotKey = a => `${a.dayIdx}|${a.timeId}|${a.start || ""}|${a.end || ""}`;
const byWeek = (x, y) => x.weekNum - y.weekNum;

function holidayChecker(state) {
  const hol = new Map((state.holidays || []).filter(h => h && h.date).map(h => [h.date, h.name || "a holiday"]));
  if (!hol.size || !state.week1Start) return () => "";
  const w1 = parseISO(state.week1Start);
  return (w, d) => hol.get(iso(slotDate(w1, w, d))) || "";
}

const instructorAvailable = (state, instructorId, dayIdx, timeId) => {
  const i = (state.instructors || []).find(x => x.id === instructorId);
  const av = i?.availability || {};
  const any = Object.values(av).some(v => arr(v).length);
  return !i || !any || arr(av[dayIdx]).includes(timeId);
};

const names = (ids, list) => ids.map(id => (list || []).find(x => x.id === id)?.name).filter(Boolean);
const andList = xs => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * One series per clash that repeats: the same two courses (or sections) clashing on the same thing at the same
 * weekly time. → [{ key, type, overridden, weeks, items, a, b, sideA: ids, sideB: ids, shared: ids, text }]
 */
export function groupClashes(conflicts, state) {
  const series = new Map();
  (conflicts || []).forEach(c => {
    let { a, b } = c;
    if (`${unitOf(a)}#${slotKey(a)}` > `${unitOf(b)}#${slotKey(b)}`) [a, b] = [b, a];
    const shared = c.type === "instructor" ? [a.instructorId] : c.type === "room" ? [a.roomId] : (a.groupIds || []).filter(g => (b.groupIds || []).includes(g)).sort();
    const key = [c.type, c.overridden ? "ov" : "open", shared.join(","), unitOf(a), slotKey(a), unitOf(b), slotKey(b)].join("~");
    let s = series.get(key);
    if (!s) series.set(key, (s = { key, type: c.type, label: c.label, overridden: !!c.overridden, items: [], sideA: [], sideB: [], shared }));
    s.items.push({ ...c, a, b });
    if (!s.sideA.includes(a.id)) s.sideA.push(a.id);
    if (!s.sideB.includes(b.id)) s.sideB.push(b.id);
  });
  return [...series.values()].map(s => {
    s.items.sort((x, y) => byWeek(x.a, y.a));
    s.a = s.items[0].a; s.b = s.items[0].b;
    s.weeks = [...new Set(s.items.map(i => i.a.weekNum))].sort((x, y) => x - y);
    s.text = clashText(s, state);
    return s;
  }).sort((x, y) => x.weeks[0] - y.weeks[0] || x.a.dayIdx - y.a.dayIdx);
}

function clashText(s, state) {
  if (s.type === "instructor") return `${names(s.shared, state.instructors)[0] || "The instructor"} is teaching two classes at once.`;
  if (s.type === "room") return `${names(s.shared, state.rooms)[0] || "The room"} is booked for two classes at once.`;
  const g = names(s.shared, state.groups);
  return g.length ? `${andList(g)} ${g.length === 1 ? "has" : "have"} two classes at once.` : "The same students have two classes at once.";
}

const series = (map, key, base, a) => {
  let s = map.get(key);
  if (!s) map.set(key, (s = { key, ...base, sessions: [] }));
  s.sessions.push(a);
};
const finish = map => [...map.values()].map(s => {
  s.sessions.sort(byWeek);
  s.ids = s.sessions.map(a => a.id);
  s.weeks = [...new Set(s.sessions.map(a => a.weekNum))].sort((x, y) => x - y);
  s.a = s.sessions[0];
  return s;
});

/** Sessions that break the term's rules, grouped into series. → { outside, capacity, holiday, offday, offhours, availability, count } */
export function ruleIssues(state) {
  const rules = termRules(state);
  const slots = state.slots || [];
  const holidayOn = holidayChecker(state);
  const rooms = new Map((state.rooms || []).map(r => [r.id, r]));
  const lastWeek = termWeekCount(state);
  const away = new Map((state.instructors || []).filter(i => i && i.available === false).map(i => [i.id, i.name]));
  const m = { outside: new Map(), capacity: new Map(), holiday: new Map(), offday: new Map(), offhours: new Map(), availability: new Map() };
  Object.values(state.appointments || {}).forEach(a => {
    if (!a) return;
    const u = unitOf(a);
    if (a.weekNum > lastWeek)
      series(m.outside, `outside~${u}~${slotKey(a)}`, { type: "outside", text: `This term ends after week ${lastWeek}.`, fix: "move" }, a);
    const room = rooms.get(a.roomId);
    const cap = Number(room?.capacity) || 0;
    const need = groupDemand(arr(a.groupIds), state.groups || []);
    if (room && cap && need > cap)
      series(m.capacity, `capacity~${u}~${a.roomId}`, { type: "capacity", text: `${room.name} seats ${cap}, but ${need} students are booked into it.`, fix: "room" }, a);
    const hol = holidayOn(a.weekNum, a.dayIdx);
    if (hol) series(m.holiday, `holiday~${a.id}`, { type: "holiday", text: `This is on ${hol}.`, fix: "move" }, a);
    if (!rules.days.includes(a.dayIdx))
      series(m.offday, `offday~${u}~${slotKey(a)}`, { type: "offday", text: `${DAY_FULL[a.dayIdx] || "This day"} isn't a teaching day this term.`, fix: "move" }, a);
    const slot = slots.find(s => s.id === a.timeId);
    const sr = slotRange(slot), cr = customRange(a);
    if (!slot || !rules.slotIds.includes(a.timeId))
      series(m.offhours, `offhours~${u}~${slotKey(a)}`, { type: "offhours", text: `${slot ? `${slot.short || slot.label}${sr ? ` (${slot.label})` : ""}` : "This time"} isn't a teaching time this term.`, fix: "move" }, a);
    else if (cr && sr && (cr.start < sr.start || cr.end > sr.end))
      series(m.offhours, `offhours~${u}~${slotKey(a)}`, { type: "offhours", text: `It runs ${a.start}–${a.end}, outside the ${slot.short || slot.label} slot (${slot.label}).`, fix: "move" }, a);
    if (a.instructorId && away.has(a.instructorId)) // one card per person: the answer is another instructor, not another time
      series(m.availability, `away~${a.instructorId}`, { type: "availability", away: true, text: `${away.get(a.instructorId) || "The instructor"} is marked Away but still has these sessions. Give them to someone else, or mark the instructor available again.`, fix: null }, a);
    else if (a.instructorId && !instructorAvailable(state, a.instructorId, a.dayIdx, a.timeId)) {
      const who = names([a.instructorId], state.instructors)[0] || "The instructor";
      series(m.availability, `availability~${u}~${a.instructorId}~${slotKey(a)}`, { type: "availability", text: `${who} isn't available on ${DAY_FULL[a.dayIdx]} ${(slot?.short || "at this time").toLowerCase()}s.`, fix: "move" }, a);
    }
  });
  const out = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, finish(v).sort((x, y) => x.weeks[0] - y.weeks[0])]));
  // Courses with the wrong number of lectures (only those that have some, or that are in the course plan).
  out.count = buildPlan(state).rows
    .filter(r => !r.noSection && (r.missing || r.over) && (r.lectures.length || r.course.running))
    .map(r => ({
      key: `count~${r.key}`, type: "count", fix: null, course: r.course, section: r.section,
      sessions: r.lectures, ids: r.lectures.map(a => a.id), weeks: [...new Set(r.lectures.map(a => a.weekNum))].sort((x, y) => x - y), a: r.lectures[0] || null,
      text: `${r.course.code || r.course.name}${r.section ? ` ${r.section.name}` : ""} has ${r.lectures.length} lecture${r.lectures.length === 1 ? "" : "s"}; it needs ${r.target} (${r.missing ? `${r.missing} missing` : `${r.over} too many`}).`,
    }));
  return out;
}

export const ISSUE_TYPES = ["outside", "capacity", "holiday", "offday", "offhours", "availability", "count"];

/**
 * Where a set of sessions (one series, or one session) could go so that it breaks no rule and clashes with nothing.
 * The whole set moves to the same new day and time, each session staying in its week; a single session may also
 * move up to two weeks. If its room is taken or too small there, the smallest free room that fits is used.
 * → { moves: [{ label, changes }], rooms: [{ label, changes }] } best first.
 */
export function suggestSeriesFixes(state, ids, { limit = 6 } = {}) {
  const apps = state.appointments || {};
  const slots = state.slots || [];
  const list = (ids || []).map(id => apps[id]).filter(Boolean);
  if (!list.length) return { moves: [], rooms: [] };
  const rules = termRules(state);
  const holidayOn = holidayChecker(state);
  const lastWeek = termWeekCount(state);
  const others = { ...apps };
  list.forEach(a => delete others[a.id]);
  const need = Math.max(...list.map(a => groupDemand(arr(a.groupIds), state.groups || [])));
  const fits = r => !need || !(Number(r.capacity) > 0) || Number(r.capacity) >= need;
  const allRooms = (state.rooms || []).filter(fits).sort((x, y) => (Number(x.capacity) || 0) - (Number(y.capacity) || 0));
  const strip = a => { const { start, end, ...rest } = a; return rest; };
  const roomFree = (roomId, placed) => placed.every(p => !checkConflicts(others, { ...p, roomId }, slots).some(c => c.type === "room"));
  const first = list[0];
  const curRoom = (state.rooms || []).find(r => r.id === first.roomId);
  const sameRoom = list.every(a => a.roomId === first.roomId);

  const moves = [];
  const shifts = list.length === 1 ? [0, -1, 1, -2, 2] : [0];
  shifts.forEach(dw => {
    rules.days.forEach(d => rules.slotIds.forEach(t => {
      if (dw === 0 && list.every(a => a.dayIdx === d && a.timeId === t && !a.start)) return;
      const placed = list.map(a => ({ ...strip(a), roomId: "", weekNum: a.weekNum + dw, dayIdx: d, timeId: t }));
      if (placed.some(p => p.weekNum < (dw ? 1 : 0) || p.weekNum > lastWeek || holidayOn(p.weekNum, d))) return;
      if (placed.some(p => !instructorAvailable(state, p.instructorId, d, t))) return;
      if (placed.some(p => checkConflicts(others, p, slots).length)) return;
      let roomId = sameRoom ? first.roomId : "", roomChange = false;
      const taken = roomId && !roomFree(roomId, placed);
      if (taken || (curRoom && !fits(curRoom))) {
        const r = allRooms.find(x => x.id !== roomId && roomFree(x.id, placed));
        if (r) { roomId = r.id; roomChange = true; } else if (taken) return; // its room is busy there and no other room fits
      }
      const slot = slots.find(s => s.id === t);
      const roomName = roomChange ? (state.rooms || []).find(r => r.id === roomId)?.name : "";
      const label = `${DAY_SHORT[d]} ${slot?.short || slot?.label || t}${dw ? ` in W${first.weekNum + dw}` : ""}${roomChange ? `, in ${roomName}` : ""}`;
      const changes = { dayIdx: d, timeId: t, start: undefined, end: undefined, ...(roomChange ? { roomId } : {}), ...(dw ? { weekNum: first.weekNum + dw } : {}) };
      moves.push({ kind: "move", label, changes, score: Math.abs(dw) * 10 + Math.abs(d - first.dayIdx) * 3 + (t === first.timeId ? 0 : 1) + (roomChange ? 2 : 0) });
    }));
  });
  moves.sort((x, y) => x.score - y.score);

  // Another room at the same times.
  const rooms = allRooms
    .filter(r => !(sameRoom && r.id === first.roomId) && roomFree(r.id, list))
    .slice(0, 4)
    .map(r => ({ kind: "room", label: `${r.name} (${r.capacity} seats)`, changes: { roomId: r.id } }));
  return { moves: moves.slice(0, limit), rooms };
}

/** Does a series card match the filters? { week, groupId, courseId, instructorId } ("" = any). */
export function matchesFilter(sessions, f) {
  if (!f) return true;
  const list = sessions.filter(Boolean);
  if (f.week !== "" && f.week != null && !list.some(a => a.weekNum === Number(f.week))) return false;
  if (f.groupId && !list.some(a => arr(a.groupIds).includes(f.groupId))) return false;
  if (f.courseId && !list.some(a => a.courseId === f.courseId)) return false;
  if (f.instructorId && !list.some(a => a.instructorId === f.instructorId)) return false;
  return true;
}

