// History entries: who did what. Every change people make gets one, and existing entries are never dropped or rewritten.
export const MAX_LOG = 200; // how many the app keeps at hand; a shared term keeps all of them in the database
const cap = s => (s ? s[0].toUpperCase() + s.slice(1) : "");

/**
 * The history after a change from `prev` to `next`: earlier entries stay as they were, new ones get the person's name.
 * A change that named itself (`opType`) without writing an entry gets one.
 */
export function withHistory(prev, next, { opType, opDetail, by, at = Date.now() } = {}) {
  const old = prev.changelog || [], had = new Set(old);
  let fresh = (next.changelog || []).filter(e => e && !had.has(e));
  if (!fresh.length && opType) fresh = [{ at, action: cap(opType), detail: opDetail || "" }];
  if (!fresh.length) return next.changelog === old ? next : { ...next, changelog: old };
  const name = String(by || "").slice(0, 80);
  return { ...next, changelog: [...old, ...fresh.map(e => ({ at: e.at || at, action: String(e.action || "Change").slice(0, 200), detail: String(e.detail || "").slice(0, 500), ...(name ? { by: name } : {}) }))].slice(-MAX_LOG) };
}

/** Entries newest first, grouped by day → [{ day: "Mon 22 Dec 2026", items: [...] }] */
export function byDay(log) {
  const out = [];
  [...(log || [])].filter(e => e && e.at).sort((a, b) => b.at - a.at).forEach(e => {
    const day = new Date(e.at).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    if (out[out.length - 1]?.day !== day) out.push({ day, items: [] });
    out[out.length - 1].items.push(e);
  });
  return out;
}
