// The teaching assistant of a session: its own field, or (in older timetables) named in the notes, "Session 3 · TA: Ann".
const partsOf = notes => String(notes || "").split(/\s*(?:·|\n|;|\|)\s*/).map(x => x.trim()).filter(Boolean);
const isTA = p => /^TA\s*:/i.test(p);

/** Notes split into { ta, notes }: the TA they name, if any, and the notes without it. Notes with no TA are returned as they are. */
export function splitTA(notes) {
  const parts = partsOf(notes), named = parts.find(isTA);
  if (!named) return { ta: "", notes: notes || "" };
  return { ta: named.replace(/^TA\s*:\s*/i, "").trim(), notes: parts.filter(p => p !== named).join(" · ") };
}
export const taOf = a => String(a?.ta || "").trim() || splitTA(a?.notes).ta;
export { partsOf, isTA };
