// Conflicts tab: clashes grouped into weekly series, rule checks for the term, filters, and fixes that can move
// a whole series at once. The logic lives in conflictReport.js.
import { useMemo, useState } from "react";
import { Badge, Btn } from "../ui/kit.jsx";
import Icon from "../ui/Icon.jsx";
import { DAYS, DAYS_FULL, termWeeks, getPalette } from "../constants.js";
import { timeLabel } from "../timeslots.js";
import { groupClashes, ruleIssues, suggestSeriesFixes, termRules, rulesSummary, weeksLabel, matchesFilter } from "../conflictReport.js";

const SECTIONS = [
  { id: "group", title: "Student group clashes", color: "var(--danger)" },
  { id: "instructor", title: "Instructor clashes", color: "var(--danger)" },
  { id: "room", title: "Room clashes", color: "var(--warn)" },
  { id: "outside", title: "After the term's last week", color: "var(--danger)", rule: true },
  { id: "capacity", title: "Room too small", color: "var(--warn)", rule: true },
  { id: "holiday", title: "On a holiday", color: "var(--warn)", rule: true },
  { id: "offday", title: "Not a teaching day", color: "var(--warn)", rule: true },
  { id: "offhours", title: "Outside teaching times", color: "var(--warn)", rule: true },
  { id: "availability", title: "Instructor not available", color: "var(--accent2)", rule: true },
  { id: "count", title: "Wrong number of lectures", color: "var(--accent2)", rule: true },
];
const NO_FILTER = { type: "", week: "", groupId: "", courseId: "", instructorId: "" };
const byName = (x, y) => String(x.name || x.code || "").localeCompare(String(y.name || y.code || ""), undefined, { numeric: true });

function RulesPanel({ state, onRules }) {
  const r = termRules(state);
  const slots = state.slots || [];
  const toggle = (list, v) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v].sort());
  const save = next => {
    if (!next.days.length || !next.slotIds.length) return; // at least one day and one time
    onRules({ days: next.days, slotIds: next.slotIds });
  };
  return (
    <div style={{ padding: 10, border: "1px solid var(--border2)", borderRadius: "var(--r)", background: "var(--bg3)", marginBottom: 12, fontSize: 13 }}>
      <div style={{ marginBottom: 6, color: "var(--muted)" }}>Teaching days</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        {DAYS.map((d, i) => (
          <button key={d} type="button" className={`btn xs ${r.days.includes(i) ? "accent" : "outline"}`} disabled={!onRules}
            aria-pressed={r.days.includes(i)} onClick={() => save({ ...r, days: toggle(r.days, i) })}>{d}</button>
        ))}
      </div>
      <div style={{ marginBottom: 6, color: "var(--muted)" }}>Teaching times</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {slots.map(s => (
          <button key={s.id} type="button" className={`btn xs ${r.slotIds.includes(s.id) ? "accent" : "outline"}`} disabled={!onRules}
            aria-pressed={r.slotIds.includes(s.id)} onClick={() => save({ ...r, slotIds: toggle(r.slotIds, s.id) })}>{s.short || s.label} <span style={{ opacity: .7 }}>{s.label}</span></button>
        ))}
      </div>
      <div style={{ marginTop: 8, color: "var(--muted)", fontSize: 12 }}>
        Sessions outside these show below, and "Suggest a fix" only offers these days and times.{!onRules && " Only editors can change them."}
      </div>
    </div>
  );
}

function SessionBox({ appt, courses, slots, onClick, count }) {
  const pal = getPalette(appt.courseId, courses);
  return (
    <div onClick={onClick} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter") onClick(); }}
      style={{ flex: 1, minWidth: 140, background: pal.bg, border: `1px solid ${pal.border}`, borderRadius: "var(--r)", padding: "7px 10px", cursor: "pointer" }}>
      <div style={{ fontSize: 11, fontFamily: "var(--mono)", color: pal.accent, fontWeight: 600, marginBottom: 2 }}>
        {appt.courseCode}{appt.section ? ` §${appt.section}` : ""}{count > 1 ? ` · ${count} sessions` : ""}
      </div>
      <div style={{ fontSize: 12.5, color: pal.accent }}>{appt.courseName}</div>
      <div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--mono)", marginTop: 2 }}>{timeLabel(appt, slots)}</div>
    </div>
  );
}

function FixPanel({ state, card, onFix }) {
  const apps = state.appointments || {};
  const sides = card.clash ? [card.sideA, card.sideB] : [card.ids];
  const [side, setSide] = useState(0);
  const [week, setWeek] = useState("all");
  const ids = sides[side] || [];
  const inWeek = week === "all" ? ids : ids.filter(id => apps[id]?.weekNum === Number(week));
  const fixes = useMemo(() => suggestSeriesFixes(state, inWeek), [state, inWeek.join(",")]);
  const roomFirst = card.type === "room" || card.type === "capacity";
  const list = roomFirst ? [...fixes.rooms, ...fixes.moves] : fixes.moves;
  const weeks = [...new Set(ids.map(id => apps[id]?.weekNum).filter(w => w != null))].sort((a, b) => a - b);
  const what = id => { const a = apps[id]; return a ? `${a.courseCode || a.courseName}${a.section ? ` §${a.section}` : ""}` : ""; };
  return (
    <div style={{ marginTop: 8, padding: 10, border: "1px solid var(--border2)", borderRadius: "var(--r)", background: "var(--bg3)" }}>
      {sides.length > 1 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8, alignItems: "center", fontSize: 13 }}>
          <span style={{ color: "var(--muted)" }}>Move</span>
          {sides.map((s, k) => <button key={k} type="button" className={`btn xs ${side === k ? "accent" : "outline"}`} onClick={() => { setSide(k); setWeek("all"); }}>{what(s[0])}</button>)}
        </div>
      )}
      {weeks.length > 1 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8, alignItems: "center", fontSize: 13 }}>
          <span style={{ color: "var(--muted)" }}>Which weeks</span>
          <select value={week} onChange={e => setWeek(e.target.value)} style={{ width: "auto" }}>
            <option value="all">All {weeks.length} weeks ({weeksLabel(weeks)})</option>
            {weeks.map(w => <option key={w} value={w}>Only {weeksLabel([w])}</option>)}
          </select>
        </div>
      )}
      {list.length === 0 && <div style={{ fontSize: 13, color: "var(--muted)" }}>
        {week === "all" && weeks.length > 1 ? "No single day and time is free in all these weeks. Try one week at a time, or the other course." : "Nothing fits without breaking a rule or making a new clash. Try the other course, or move it from the session editor."}
      </div>}
      {list.map((f, k) => (
        <div key={k} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 0", borderTop: k ? "1px solid var(--border)" : "none" }}>
          <span style={{ fontSize: 13, flex: 1 }}>{f.kind === "room" ? "Use room " : "Move to "}<b>{f.label}</b>{inWeek.length > 1 ? ` (all ${inWeek.length})` : ""}</span>
          <Btn variant="primary" size="xs" onClick={() => onFix(inWeek, f.changes, f.kind === "room" ? `room ${f.label}` : f.label)}>Apply</Btn>
        </div>
      ))}
    </div>
  );
}

export default function ConflictsTab({ conflicts, state, onApptClick, onFix, onShow, onRules, onOpenPlan }) {
  const { courses = [], slots = [], groups = [], instructors = [] } = state;
  const apps = state.appointments || {};
  const [filter, setFilter] = useState(NO_FILTER);
  const [openFix, setOpenFix] = useState(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const clashes = useMemo(() => groupClashes(conflicts, state), [conflicts, state]);
  const issues = useMemo(() => ruleIssues(state), [state]);

  const cards = useMemo(() => {
    const out = {};
    SECTIONS.forEach(s => { out[s.id] = []; });
    clashes.filter(c => !c.overridden).forEach(c => out[c.type]?.push({ ...c, clash: true, ids: [...c.sideA, ...c.sideB] }));
    Object.entries(issues).forEach(([t, list]) => { out[t] = list; });
    return out;
  }, [clashes, issues]);
  const overridden = clashes.filter(c => c.overridden).map(c => ({ ...c, clash: true, ids: [...c.sideA, ...c.sideB] }));

  const visible = card => {
    if (filter.type && filter.type !== card.type) return false;
    const sessions = card.ids.map(id => apps[id]);
    if (card.type === "count") {
      if (filter.courseId && card.course.id !== filter.courseId) return false;
      if (filter.groupId && !(card.course.defaultGroupIds || []).includes(filter.groupId) && !matchesFilter(sessions, { groupId: filter.groupId })) return false;
      return matchesFilter(sessions, { ...filter, courseId: "", groupId: "" }) || (filter.week === "" && !filter.instructorId);
    }
    return matchesFilter(sessions, filter);
  };

  const clashCount = SECTIONS.filter(s => !s.rule).reduce((n, s) => n + cards[s.id].length, 0);
  const ruleCount = SECTIONS.filter(s => s.rule).reduce((n, s) => n + cards[s.id].length, 0);
  const filtered = Object.values(filter).some(Boolean);

  const renderCard = card => {
    const a = card.a;
    const slot = a && slots.find(x => x.id === a.timeId);
    const head = card.type === "count"
      ? (card.weeks.length ? `Lectures in ${weeksLabel(card.weeks)}` : "No lectures yet")
      : card.away ? `${card.ids.length} session${card.ids.length === 1 ? "" : "s"} · ${weeksLabel(card.weeks)}`
      : `${DAYS_FULL[a.dayIdx] || ""} · ${slot?.short || a.timeId} · ${weeksLabel(card.weeks)}${card.weeks.length > 1 ? ` (${card.weeks.length} weeks)` : ""}`;
    const pick = list => { const w = filter.week !== "" ? list.find(id => apps[id]?.weekNum === Number(filter.week)) : null; return apps[w || list[0]]; };
    const boxes = card.clash ? [[pick(card.sideA), card.sideA.length], [pick(card.sideB), card.sideB.length]] : card.type === "count" ? [] : [[pick(card.ids), card.ids.length]];
    const isOpen = openFix === card.key;
    const shownWeek = filter.week !== "" && card.weeks.includes(Number(filter.week)) ? Number(filter.week) : card.weeks[0];
    return (
      <div key={card.key} style={{ background: "var(--bg2)", border: `1px solid ${card.overridden ? "var(--border2)" : "var(--danger-line)"}`, opacity: card.overridden ? .85 : 1, borderRadius: "var(--r2)", padding: "10px 12px", marginBottom: 8 }}>
        <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 4, fontFamily: "var(--mono)" }}>
          {head}
          {card.overridden && <span style={{ marginLeft: 8, color: "var(--accent)", fontWeight: 700 }}>✓ Overridden · {card.type} clash accepted</span>}
        </div>
        <div style={{ fontSize: 13, marginBottom: boxes.length ? 8 : 0 }}>{card.text}</div>
        {boxes.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {boxes.filter(([x]) => x).map(([x, n], j) => <SessionBox key={j} appt={x} courses={courses} slots={slots} count={n} onClick={() => onApptClick(x)} />)}
          </div>
        )}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
          {!card.overridden && onFix && (card.clash || card.fix) && (
            <Btn variant="outline" size="xs" onClick={() => setOpenFix(isOpen ? null : card.key)} aria-expanded={isOpen}>{isOpen ? "Hide suggestions" : "Suggest a fix"}</Btn>
          )}
          {onShow && shownWeek != null && card.ids.length > 0 && (
            <Btn variant="ghost" size="xs" onClick={() => onShow(shownWeek, card.ids)}>Show in Schedule ({weeksLabel([shownWeek])})</Btn>
          )}
          {card.type === "count" && onOpenPlan && <Btn variant="ghost" size="xs" onClick={onOpenPlan}>Open course plan</Btn>}
        </div>
        {isOpen && <FixPanel key={card.key} state={state} card={card} onFix={(ids, changes, label) => { onFix(ids, changes, label); setOpenFix(null); }} />}
      </div>
    );
  };

  const set = k => e => setFilter(f => ({ ...f, [k]: e.target.value }));
  const selStyle = { width: "auto", maxWidth: 220 };

  return (
    <div style={{ padding: 16, overflowY: "auto", minHeight: 0, WebkitOverflowScrolling: "touch", overscrollBehavior: "contain", height: "100%" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
        <div style={{ fontSize: 14, fontWeight: 700 }}>Conflicts</div>
        {clashCount > 0 ? <Badge color="red">{clashCount} clash{clashCount === 1 ? "" : "es"}</Badge> : <Badge color="green">No clashes</Badge>}
        {ruleCount > 0 && <Badge color="yellow">{ruleCount} rule issue{ruleCount === 1 ? "" : "s"}</Badge>}
        {overridden.length > 0 && <Badge color="muted">{overridden.length} overridden</Badge>}
        <span style={{ flex: 1 }} />
        <Btn variant="ghost" size="xs" onClick={() => setRulesOpen(o => !o)} aria-expanded={rulesOpen}>Term rules: {rulesSummary(state)}</Btn>
      </div>
      {rulesOpen && <RulesPanel state={state} onRules={onRules} />}

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14, alignItems: "center" }}>
        <select value={filter.type} onChange={set("type")} style={selStyle} aria-label="Kind of problem">
          <option value="">All problems</option>
          {SECTIONS.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
        </select>
        <select value={filter.week} onChange={set("week")} style={selStyle} aria-label="Week">
          <option value="">All weeks</option>
          {termWeeks(state).map(w => <option key={w.n} value={w.n}>{w.label}</option>)}
        </select>
        <select value={filter.groupId} onChange={set("groupId")} style={selStyle} aria-label="Group">
          <option value="">All groups</option>
          {[...groups].sort(byName).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <select value={filter.courseId} onChange={set("courseId")} style={selStyle} aria-label="Course">
          <option value="">All courses</option>
          {[...courses].sort((x, y) => String(x.code).localeCompare(String(y.code), undefined, { numeric: true })).map(c => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}
        </select>
        {instructors.length > 0 && (
          <select value={filter.instructorId} onChange={set("instructorId")} style={selStyle} aria-label="Instructor">
            <option value="">All instructors</option>
            {[...instructors].sort(byName).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        )}
        {filtered && <Btn variant="ghost" size="xs" onClick={() => setFilter(NO_FILTER)}>Clear filters</Btn>}
      </div>

      {clashCount + ruleCount + overridden.length === 0 && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: "40px 0" }}>
          <div style={{ color: "var(--accent)" }}><Icon name="check" size={32} /></div>
          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--accent)" }}>No conflicts detected</div>
          <div style={{ fontSize: 12.5, color: "var(--muted)" }}>No clashes, and every session keeps to the term's rules</div>
        </div>
      )}

      {SECTIONS.map(s => {
        const items = cards[s.id].filter(visible);
        if (!items.length) return null;
        return (
          <div key={s.id} style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: s.color, marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: s.color, display: "inline-block" }} />
              {s.title} ({items.length}{items.length !== cards[s.id].length ? ` of ${cards[s.id].length}` : ""})
            </div>
            {items.map(renderCard)}
          </div>
        );
      })}
      {overridden.filter(visible).length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--accent)", marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
            <Icon name="check" size={14} />Resolved by override ({overridden.filter(visible).length})
          </div>
          {overridden.filter(visible).map(renderCard)}
        </div>
      )}
      {filtered && clashCount + ruleCount > 0 && SECTIONS.every(s => !cards[s.id].some(visible)) && (
        <div style={{ fontSize: 13, color: "var(--muted)" }}>Nothing matches these filters.</div>
      )}
    </div>
  );
}
