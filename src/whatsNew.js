// "What changed since you last opened this term": a small copy of where each session was is kept in this browser,
// and compared with the term when it is opened again. Works for view-only members too.
import { DAYS } from "./constants.js";
import { timeLabel } from "./timeslots.js";

const KEY = "kronos_seen_";
const same = (a, b) => (a || "") === (b || "");

/** { id: { c: course, w, d, t: slot, s: custom time, r: room, i: instructor } } */
export function snapshot(state) {
  const out = {};
  Object.values(state?.appointments || {}).forEach(a => {
    if (a?.id) out[a.id] = { c: `${a.courseCode || a.courseName || "Session"}${a.section ? ` §${a.section}` : ""}`, w: a.weekNum, d: a.dayIdx, t: a.timeId, s: a.start && a.end ? `${a.start}–${a.end}` : "", r: a.roomId || "", i: a.instructorId || "" };
  });
  return out;
}

/** What differs between an earlier snapshot and the term now → [{ id, kind: "added"|"removed"|"changed", course, text }] in date order. */
export function changesSince(before, state) {
  const now = snapshot(state), out = [];
  const name = (list, id, none) => (list || []).find(x => x.id === id)?.name || none;
  const when = x => `W${x.w} ${DAYS[x.d] || ""} ${x.s || timeLabel({ timeId: x.t }, state.slots)}`;
  const push = (id, kind, x, text) => out.push({ id, kind, course: x.c, text, at: x.w * 10 + x.d });
  Object.entries(now).forEach(([id, n]) => {
    const b = before[id];
    if (!b) return push(id, "added", n, when(n));
    const parts = [];
    if (b.w !== n.w || b.d !== n.d || b.t !== n.t || !same(b.s, n.s)) parts.push(`${when(b)} → ${when(n)}`);
    if (!same(b.r, n.r)) parts.push(`room ${name(state.rooms, b.r, "none")} → ${name(state.rooms, n.r, "none")}`);
    if (!same(b.i, n.i)) parts.push(`${name(state.instructors, b.i, "no instructor")} → ${name(state.instructors, n.i, "no instructor")}`);
    if (parts.length) push(id, "changed", n, `${b.w === n.w && b.d === n.d && b.t === n.t && same(b.s, n.s) ? `${when(n)}, ` : ""}${parts.join(", ")}`);
  });
  Object.entries(before).forEach(([id, b]) => { if (!now[id]) push(id, "removed", b, when(b)); });
  return out.sort((x, y) => x.at - y.at || x.course.localeCompare(y.course));
}

/** "3 changed, 1 added, 2 removed" */
export const summary = list => ["changed", "added", "removed"].map(k => [list.filter(x => x.kind === k).length, k]).filter(([n]) => n).map(([n, k]) => `${n} ${k}`).join(", ");

export const seen = {
  load(rid) { try { const v = JSON.parse(localStorage.getItem(KEY + rid) || "null"); return v && typeof v.items === "object" ? v : null; } catch { return null; } },
  save(rid, state) { try { localStorage.setItem(KEY + rid, JSON.stringify({ at: Date.now(), items: snapshot(state) })); } catch { /* storage full or blocked */ } },
};
