import { migrateSections, sectionsOf, cleanSection } from "./sections.js";
import { numberSessions } from "./plan.js";
// App state: seed data, sanitising loaded data, and the browser-local storage helpers.
import { iso, mondayOf } from "./dates.js";
import { DEFAULT_SLOTS } from "./constants.js";

// ═══════════════════════════════════════════════════════════════════
//  LOCAL STORAGE (solo fallback)
// ═══════════════════════════════════════════════════════════════════
export const LOCAL_KEY = "kronos_v6";
const OLD_LOCAL_KEYS = ["kronos_v5"]; // earlier terms' demo data: cleared once, never read again
try { OLD_LOCAL_KEYS.forEach(k => localStorage.removeItem(k)); } catch { /* private mode */ }
export const loadLocal = () => { try{ const s=localStorage.getItem(LOCAL_KEY); return s?JSON.parse(s):null; }catch{ return null; } };
export const saveLocal = s  => { try{ localStorage.setItem(LOCAL_KEY,JSON.stringify(s)); }catch{} };

// ═══════════════════════════════════════════════════════════════════
//  STARTING POINT FOR A NEW TERM
// ═══════════════════════════════════════════════════════════════════
/** A term with nothing in it. `name` is shown as the term's name (e.g. "Term 1 – 2026"). */
export function emptyState(name="", week1Start="") {
  return {
    week1Start:week1Start||iso(mondayOf(new Date())),
    instructors:[],rooms:[],groups:[],courses:[],appointments:{},
    holidays:[],changelog:[],
    settings:{institution:"",semester:name,logo:""},
    slots:DEFAULT_SLOTS.map(s=>({...s})),
  };
}

/** A new term that keeps the people and places of an earlier one (instructors, rooms, student groups, time slots) but none of its classes.
 *  With `classes`, the courses and every class come too, in the same week, day, time and room, for the new dates. */
export function termFrom(earlier, name="", { classes=false, week1Start }={}) {
  const base=emptyState(name), e=earlier||{};
  if(week1Start) base.week1Start=week1Start;
  const pattern=classes?{
    courses:(e.courses||[]).map(c=>({...c})),
    appointments:Object.fromEntries(Object.entries(e.appointments||{}).filter(([,a])=>a).map(([k,{locked:_l,...a}])=>[k,{...a}])),
    settings:{...base.settings,...(e.settings?.weeks?{weeks:e.settings.weeks}:{}),...(e.settings?.rules?{rules:e.settings.rules}:{})},
  }:{};
  return {
    ...base,...pattern,
    instructors:(e.instructors||[]).map(i=>({...i})),
    rooms:(e.rooms||[]).map(r=>({...r})),
    groups:(e.groups||[]).map(g=>({...g})),
    slots:(e.slots&&e.slots.length?e.slots:base.slots).map(s=>({...s})),
    settings:{...(pattern.settings||base.settings),institution:e.settings?.institution||"",logo:e.settings?.logo||""},
  };
}


// ── Sanitize appointment loaded from Firebase (strips undefined array fields) ──
const txt = v => (v===null||v===undefined||typeof v==="object" ? "" : String(v));
const whole = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const obj = v => !!v&&typeof v==="object"&&!Array.isArray(v);
/** Array-like data as a clean array of objects (Firebase can return arrays as objects, and one bad entry must not break the app). */
const items = (v,texts) => (Array.isArray(v)?v:obj(v)?Object.values(v):[]).filter(obj).map(x=>{
  const bad=texts.filter(k=>typeof x[k]!=="string");
  return bad.length?{...x,...Object.fromEntries(bad.map(k=>[k,txt(x[k])]))}:x;
});
export function sanitizeAppt(a) {
  if(!a) return a;
  return {
    ...a,
    ...("weekNum" in a?{weekNum:whole(a.weekNum)}:{}),
    ...("dayIdx" in a?{dayIdx:whole(a.dayIdx)}:{}),
    ...(["ta","start","end"].filter(k=>k in a&&typeof a[k]!=="string").reduce((o,k)=>({...o,[k]:txt(a[k])}),{})),
    groupIds:   Array.isArray(a.groupIds)   ? a.groupIds.filter(g=>g!==null&&typeof g!=="object") : [],
    notes:      txt(a.notes),
    section:    txt(a.section),
    courseCode: txt(a.courseCode),
    courseName: txt(a.courseName),
    instructorId: a.instructorId || "",
    roomId:     a.roomId     || "",
  };
}
export function sanitizeState(s) {
  if(!s) return s;
  const appointments = {};
  Object.entries(s.appointments||{}).forEach(([k,v])=>{
    if(!obj(v)) return;
    appointments[k] = sanitizeAppt(v);
  });
  return numberSessions(migrateSections({
    ...s,
    appointments,
    instructors: items(s.instructors,["name","email","dept"]).map(i=>({...i,availability:i.availability||{}})),
    courses:     items(s.courses,["name","code","category"]).map(c=>({...c,defaultGroupIds:Array.isArray(c.defaultGroupIds)?c.defaultGroupIds:[],sections:sectionsOf(c).map(cleanSection)})),
    groups:      items(s.groups,["name"]),
    rooms:       items(s.rooms,["name","building","type"]),
    holidays:    items(s.holidays,["name","date"]),
    changelog:   items(s.changelog,["action","detail","by"]),
    slots:       s.slots ? items(s.slots,["label","short"]) : [{id:"am",label:"09:00 – 12:00",short:"Morning"},{id:"pm",label:"13:00 – 16:00",short:"Afternoon"},{id:"ev",label:"17:00 – 20:00",short:"Evening"}],
    settings:    obj(s.settings) ? {...s.settings,...Object.fromEntries(["institution","semester","logo"].filter(k=>k in s.settings).map(k=>[k,txt(s.settings[k])]))} : {institution:"",semester:"",logo:""},
  }));
}

// Terms this browser has opened before (kept on this device, and for signed-in people also in their account).
// The code is whatever this person joined with, so reopening a term restores the same role.
const RECENT_ROOMS_KEY="kronos_recent_rooms";
export function loadRecentRooms() {
  try { const r=JSON.parse(localStorage.getItem(RECENT_ROOMS_KEY)||"[]"); return Array.isArray(r)?r:[]; } catch { return []; }
}
export function rememberRoom(code,name,role,archived) {
  try {
    const all=loadRecentRooms(), prev=all.find(r=>r.code===code);
    const rest=all.filter(r=>r.code!==code);
    localStorage.setItem(RECENT_ROOMS_KEY,JSON.stringify([{code,name:name||prev?.name||"",role:role||prev?.role||"",archived:archived??prev?.archived??false,at:Date.now()},...rest].slice(0,40)));
  } catch {}
}
export function forgetRoom(code) {
  try { localStorage.setItem(RECENT_ROOMS_KEY,JSON.stringify(loadRecentRooms().filter(r=>r.code!==code))); } catch {}
}

export const BACKUP_PREFIX = "kronos_backup_";

// Keep a safety copy of local data before it is replaced (joining a room, adopting the cloud copy).
export function backupLocalState(state, reason) {
  try {
    localStorage.setItem(BACKUP_PREFIX + Date.now(), JSON.stringify({ reason, state }));
    Object.keys(localStorage).filter(k => k.startsWith(BACKUP_PREFIX)).sort().slice(0, -3)
      .forEach(k => localStorage.removeItem(k)); // keep the 3 most recent
  } catch {}
}
