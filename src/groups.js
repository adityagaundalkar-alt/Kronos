// Student groups can be organised as parent -> child (parentId). When a term has no hierarchy yet
// (a flat list such as "Cohort 3A CS", "Cohort 4 IBM"), we fold them into virtual folders by their last
// word (CS, IBM, ...) so a long list is still easy to pick from.
const natural = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });

/** → [{ key, label, self: group|null, children: group[] (all descendants), virtual }] */
export function buildGroupTree(groups = []) {
  const list = (groups || []).filter(Boolean);
  const byId = new Map(list.map(g => [g.id, g]));
  const hasParents = list.some(g => g.parentId && byId.has(g.parentId));
  if (hasParents) {
    const kids = new Map(); const roots = [];
    list.forEach(g => (g.parentId && byId.has(g.parentId) && g.parentId !== g.id ? (kids.get(g.parentId) || kids.set(g.parentId, []).get(g.parentId)).push(g) : roots.push(g)));
    const descend = (id, seen = new Set()) => (kids.get(id) || []).flatMap(c => (seen.has(c.id) ? [] : (seen.add(c.id), [c, ...descend(c.id, seen)])));
    return roots.sort(natural).map(g => ({ key: g.id, label: g.name, self: g, children: descend(g.id).sort(natural), virtual: false }));
  }
  const folderOf = g => { const w = g.name.trim().split(/\s+/); return w.length > 1 ? w[w.length - 1] : ""; };
  const counts = {};
  list.forEach(g => { const f = folderOf(g); if (f) counts[f] = (counts[f] || 0) + 1; });
  const useFolders = list.length > 8;
  const folders = new Map(); const loose = [];
  list.forEach(g => { const f = folderOf(g); if (useFolders && f && counts[f] > 1) (folders.get(f) || folders.set(f, []).get(f)).push(g); else loose.push(g); });
  const out = [...folders.entries()].map(([f, gs]) => ({ key: "v:" + f, label: f, self: null, children: gs.sort(natural), virtual: true }));
  loose.sort(natural).forEach(g => out.push({ key: g.id, label: g.name, self: g, children: [], virtual: false }));
  return out.sort((a, b) => (a.children.length ? 0 : 1) - (b.children.length ? 0 : 1) || a.label.localeCompare(b.label, undefined, { numeric: true }));
}

/** Toggle many ids on or off together: if all are already in `value`, remove them, otherwise add the missing ones. */
export function toggleMany(value, ids) {
  const all = ids.every(i => value.includes(i));
  return all ? value.filter(v => !ids.includes(v)) : [...value, ...ids.filter(i => !value.includes(i))];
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

/** Ids (as strings) whose sessions belong on the timetable of the selected groups: each one's family, merged. */
export function familyIds(groups, selected) {
  const fam = groupFamilies(groups || []);
  const out = new Set();
  (selected || []).forEach(id => (fam.get(String(id)) || new Set([String(id)])).forEach(x => out.add(x)));
  return out;
}
