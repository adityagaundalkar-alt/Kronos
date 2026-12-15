// Cohort courses: which cohorts (and the groups inside them) take which courses this term.
// Groups are sorted into cohorts by name ("Cohort 3A CS" → Cohort 3), or by their top parent when the term uses
// parent groups. "Part B …" majors draw students from several cohorts, so they get a card of their own.
import { runningCourses, isExtra } from "./plan.js";
import { sectionsOf } from "./sections.js";

const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });

/** → { key, label, order, sub } for a group name. */
export function cohortOfName(name) {
  const n = String(name || "").trim();
  const m = n.match(/^cohort\s+(\d+)/i);
  if (m) return { key: "c" + Number(m[1]), label: `Cohort ${Number(m[1])}`, order: Number(m[1]) * 10 };
  if (/^part\s*b\b/i.test(n)) return { key: "partb", label: "Part B majors", order: 35, sub: "Students from Cohorts 1–3, by major" };
  return { key: "other", label: "Other groups", order: 100000 };
}

/** The short column label inside a cohort card: "Cohort 3A CS" → "3A CS", "Cohort 7 FE" → "FE", "Cohort 7" → "Whole cohort". */
export function trackLabel(name) {
  const n = String(name || "").trim();
  const m = n.match(/^cohort\s+(\d+)([a-z]?)\b\s*(.*)$/i);
  if (m) {
    const rest = m[3].trim();
    if (m[2]) return `${m[1]}${m[2].toUpperCase()}${rest ? " " + rest : ""}`;
    return rest || "Whole cohort";
  }
  const p = n.match(/^part\s*b\b\s*(.*)$/i);
  if (p && p[1].trim()) return p[1].trim();
  return n;
}

const isUmbrella = name => /^cohort\s+\d+$/i.test(String(name || "").trim());

/**
 * Build the cohort → course matrix for a term.
 * → {
 *   cohorts: [{ key, label, sub, groups: [{ id, name, label, size, umbrella }], rows: [{ course, cells: { [groupId]: cell }, others: [cohort label] }] }],
 *   courses: [{ course, byCohort: [{ key, label, groups: [label] }], sessions }],
 * }
 * A cell is { direct, inherited, sections: [name], sessions } — direct when the course (or a section of it) lists the
 * group or a session on the timetable has it; inherited when only the whole-cohort group (or a parent) is listed.
 */
export function buildCohortCourses(state) {
  const groups = (state.groups || []).filter(g => g && g.id);
  const byId = new Map(groups.map(g => [g.id, g]));
  const rootOf = g => { const seen = new Set(); let x = g; while (x.parentId && byId.has(x.parentId) && !seen.has(x.parentId)) { seen.add(x.id); x = byId.get(x.parentId); } return x; };
  const cohortOf = new Map(groups.map(g => [g.id, cohortOfName(rootOf(g).name)]));
  // Ancestors a group inherits courses from: its parents, and the whole-cohort group ("Cohort 7") of its cohort.
  const umbrellaOf = new Map();
  groups.forEach(g => { if (isUmbrella(g.name)) umbrellaOf.set(cohortOf.get(g.id).key, g.id); });
  const ancestors = g => {
    const out = []; const seen = new Set([g.id]); let x = g;
    while (x.parentId && byId.has(x.parentId) && !seen.has(x.parentId)) { x = byId.get(x.parentId); seen.add(x.id); out.push(x.id); }
    const u = umbrellaOf.get(cohortOf.get(g.id).key);
    if (u && !seen.has(u)) out.push(u);
    return out;
  };

  const courses = runningCourses(state.courses).filter(c => c && c.id);
  const courseIds = new Set(courses.map(c => c.id));
  // course id → group id → { sections:Set, sessions, planned }
  const links = new Map();
  const link = (cid, gid) => {
    if (!byId.has(gid)) return null;
    const m = links.get(cid) || links.set(cid, new Map()).get(cid);
    return m.get(gid) || m.set(gid, { sections: new Set(), sessions: 0, planned: false }).get(gid);
  };
  courses.forEach(c => {
    (c.defaultGroupIds || []).forEach(gid => { const l = link(c.id, gid); if (l) l.planned = true; });
    sectionsOf(c).forEach(s => (s.groupIds || []).forEach(gid => { const l = link(c.id, gid); if (l) { l.planned = true; if (s.name) l.sections.add(s.name); } }));
  });
  const sessionsOf = new Map();
  Object.values(state.appointments || {}).forEach(a => {
    if (!a || !courseIds.has(a.courseId) || isExtra(a)) return;
    sessionsOf.set(a.courseId, (sessionsOf.get(a.courseId) || 0) + 1);
    (a.groupIds || []).forEach(gid => { const l = link(a.courseId, gid); if (l) { l.sessions++; if (a.section) l.sections.add(a.section); } });
  });

  // Cohort cards with their group columns.
  const cards = new Map();
  groups.forEach(g => {
    const co = cohortOf.get(g.id);
    const card = cards.get(co.key) || cards.set(co.key, { ...co, groups: [], rows: [] }).get(co.key);
    card.groups.push({ id: g.id, name: g.name, label: co.key === "other" ? g.name : trackLabel(g.name), size: Number(g.size) || 0, umbrella: isUmbrella(g.name) });
  });
  cards.forEach(card => card.groups.sort((a, b) => (b.umbrella - a.umbrella) || natural(a.label, b.label)));

  const courseRows = [];
  const byCode = (a, b) => natural(a.code || a.name, b.code || b.name);
  [...courses].sort(byCode).forEach(c => {
    const m = links.get(c.id) || new Map();
    const touched = new Map(); // cohort key → Set(label)
    cards.forEach(card => {
      const cells = {};
      let any = false;
      card.groups.forEach(g => {
        const l = m.get(g.id);
        const inherited = !l && ancestors(byId.get(g.id)).some(a => m.has(a));
        if (l || inherited) {
          cells[g.id] = { direct: !!l, inherited, sections: l ? [...l.sections].sort(natural) : [], sessions: l ? l.sessions : 0 };
          any = true;
          if (l) (touched.get(card.key) || touched.set(card.key, new Set()).get(card.key)).add(g.label);
        }
      });
      if (any) card.rows.push({ course: c, cells });
    });
    courseRows.push({
      course: c,
      sessions: sessionsOf.get(c.id) || 0,
      byCohort: [...cards.values()].filter(k => touched.has(k.key)).sort((a, b) => a.order - b.order)
        .map(k => ({ key: k.key, label: k.label, groups: k.groups.filter(g => touched.get(k.key).has(g.label)).map(g => g.label) })),
    });
  });

  const cohorts = [...cards.values()].sort((a, b) => a.order - b.order || natural(a.label, b.label));
  cohorts.forEach(card => card.rows.forEach(r => {
    r.others = courseRows.find(x => x.course.id === r.course.id).byCohort.filter(k => k.key !== card.key).map(k => k.label);
  }));
  return { cohorts, courses: courseRows };
}
