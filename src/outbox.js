// Changes made while the connection was down. Firebase only keeps unsent changes in memory, so closing the tab would
// lose them. Each one is also kept here, in the browser, until the database confirms it; whatever is left is sent
// the next time the term is opened (see roomClient.js).
//   [{ id, at, changes: [{ path, before, after }], log: [history entries], type, detail }]
const KEY = "kronos_unsent_";
const MAX_AGE = 30 * 86400000;

export function createOutbox(storage) {
  const read = rid => { try { const l = JSON.parse(storage.getItem(KEY + rid) || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };
  const write = (rid, list) => {
    try { if (list.length) storage.setItem(KEY + rid, JSON.stringify(list)); else storage.removeItem(KEY + rid); return true; }
    catch { return false; } // storage full or blocked: the change is still sent if the tab stays open
  };
  return {
    list: (rid, now = Date.now()) => read(rid).filter(b => b && Array.isArray(b.changes) && now - b.at < MAX_AGE),
    add: (rid, batch) => write(rid, [...read(rid), batch]),
    remove: (rid, ids) => { const drop = new Set([].concat(ids)); const l = read(rid); if (l.some(b => drop.has(b.id))) write(rid, l.filter(b => !drop.has(b.id))); },
  };
}

export const browserOutbox = () => { try { return createOutbox(window.localStorage); } catch { return null; } };
