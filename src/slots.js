// Removing a time slot that classes still use: each removed slot names the slot its classes move to.
/** How many sessions sit in this slot. */
export const slotUse = (appointments, id) => Object.values(appointments || {}).filter(a => a && a.timeId === id).length;

/** Follow the choices (am → pm, then pm → ev) to a slot that is still there, or "" when there is none. */
export function destination(id, moves, slots) {
  const kept = new Set(slots.map(s => s.id)), seen = new Set();
  let cur = id;
  while (!kept.has(cur)) { if (seen.has(cur) || !moves[cur]) return ""; seen.add(cur); cur = moves[cur]; }
  return cur;
}

/** The term with its slots replaced. Sessions, instructor availability and the teaching times follow. `stuck` counts sessions with nowhere to go. */
export function replaceSlots(state, slots, moves = {}) {
  const kept = new Set(slots.map(s => s.id));
  const removed = (state.slots || []).filter(s => !kept.has(s.id)).map(s => s.id);
  let stuck = 0, moved = 0;
  if (!removed.length) return { state: { ...state, slots }, moved, stuck };
  const appointments = Object.fromEntries(Object.entries(state.appointments || {}).map(([k, a]) => {
    if (!a || !removed.includes(a.timeId)) return [k, a];
    const to = destination(a.timeId, moves, slots);
    if (!to) { stuck++; return [k, a]; }
    moved++;
    const { start: _s, end: _e, ...rest } = a; // a custom time belongs to its slot
    return [k, { ...rest, timeId: to }];
  }));
  const instructors = (state.instructors || []).map(i => {
    if (!i.availability || !Object.values(i.availability).some(v => Array.isArray(v) && v.some(x => removed.includes(x)))) return i;
    return { ...i, availability: Object.fromEntries(Object.entries(i.availability).map(([d, v]) => [d, Array.isArray(v) ? v.filter(x => !removed.includes(x)) : v])) };
  });
  const rules = state.settings?.rules, ids = rules?.slotIds && Object.values(rules.slotIds).filter(x => kept.has(x));
  const settings = ids ? { ...state.settings, rules: { ...rules, slotIds: ids } } : state.settings;
  return { state: { ...state, slots, appointments, instructors, settings }, moved, stuck };
}
