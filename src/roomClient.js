// Framework-free core of room collaboration. The React hook in App.jsx is a thin
// wrapper around this; keeping it separate lets tests drive two simulated clients
// against an in-memory database.
import { stateToFlat, diffFlat, flatToTree, treeToState, applyRemoteChange, changelogKey, same } from "./sync.js";
import { changesBetween, applyChanges } from "./history.js";

/**
 * api:        { ensureAuth, loadRoom, writeRoomTree, updateRoom, subscribeRoom, pushOp }  (see firebase.js)
 * getState:   () => current app state
 * applyRemote:(fn(prevState) => nextState) => boolean   applies a change WITHOUT pushing it back; true if state changed
 * sanitize:   state => state   fills defaults on state loaded from the room
 * callbacks:  onRemoteChange(), onSyncing(bool), onSynced(), onError(message), backup(state, reason),
 *             onPending(n)   how many changes the database hasn't confirmed yet
 *             onResent({ sent, skipped })   changes left over from an earlier visit were sent (or no longer fit)
 *             onAccessLost()   the database refused us (our code was changed, or the room was locked down)
 *
 * join(code, who, isOwner, { readOnly })  - a read-only member (viewer) never writes the timetable or the activity log.
 */
export function createRoomClient({ api, getState, applyRemote, sanitize, callbacks = {}, outbox = null, flushMs = 30, quietMs = 2000, now = Date.now }) {
  const cb = { onRemoteChange() {}, onSyncing() {}, onSynced() {}, onError() {}, onAccessLost() {}, onPending() {}, onResent() {}, backup() {}, ...callbacks };
  let code = null, unsubscribe = null, queue = [], timer = null, quietUntil = 0, pending = 0;
  let userId = null, userName = "", userUid = null, readOnly = false;
  const inFlight = new Set(); // changes this tab is still sending, so a rejoin does not send them twice
  const newId = () => Math.random().toString(36).slice(2, 11);

  function enqueue(col, id, value) {
    queue.push([col, id, value]);
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const events = queue; queue = [];
      const changed = applyRemote(s => events.reduce((acc, [c, i, v]) => applyRemoteChange(acc, c, i, v), s));
      if (changed) { cb.onSynced(); if (now() > quietUntil) cb.onRemoteChange(); }
    }, flushMs);
  }

  async function join(roomCode, who, isOwner, opts = {}) {
    readOnly = !!opts.readOnly;
    let base = null, resend = null;
    await api.ensureAuth();
    cb.onSyncing(true);
    try {
      if (isOwner && !readOnly) {
        await api.writeRoomTree(roomCode, flatToTree(stateToFlat(getState())));
      } else {
        const found = await api.loadRoom(roomCode);
        if (!found) throw new Error("Room not found");
        let remote;
        if (found.tree) {
          remote = treeToState(found.tree);
          if (!readOnly && !opts.archived) await separateEmails(roomCode, found.tree);
        } else {
          // Old-style room (one blob): adopt it and convert it to per-item storage.
          remote = found.legacy;
          if (!readOnly) await api.writeRoomTree(roomCode, flatToTree(stateToFlat(sanitize(remote))));
        }
        cb.backup(getState(), "before joining room " + roomCode);
        base = sanitize(remote);
        if (!readOnly && !opts.archived) resend = replay(roomCode, base);
        applyRemote(() => resend?.state || base);
      }
    } finally { cb.onSyncing(false); }
    code = roomCode; userId = who.userId; userName = who.userName; userUid = who.uid || null;
    quietUntil = now() + quietMs; // the initial replay of existing items is not news
    unsubscribe = api.subscribeRoom(roomCode, enqueue, err => {
      if (!code) return; // already left
      cb.onAccessLost(err);
      cb.onError("You no longer have access to this room");
    }, { viewer: readOnly });
    if (resend) {
      if (resend.sent) pushDiff(base, resend.state, "sent changes made offline", `${resend.sent} item${resend.sent === 1 ? "" : "s"}`);
      outbox.remove(roomCode, resend.ids);
      if (resend.sent || resend.skipped) cb.onResent({ sent: resend.sent, skipped: resend.skipped });
    }
  }

  /** Terms made before emails were kept apart: move each instructor's address to where view-only members can't read it. */
  async function separateEmails(room, tree) {
    const upd = {};
    Object.entries(tree.instructors || {}).forEach(([id, i]) => {
      if (typeof i?.email !== "string") return;
      upd[`instructors/${id}/email`] = null;
      if (i.email && !tree.contacts?.[id]?.email) upd[`contacts/${id}`] = { email: i.email };
    });
    if (Object.keys(upd).length) { try { await api.updateRoom(room, upd); } catch { /* the next editor to open the term will do it */ } }
  }

  /** Put changes that never reached the database on top of its current data. Items a teammate has changed since are left alone. */
  function replay(room, start) {
    const batches = (outbox?.list(room) || []).filter(b => !inFlight.has(b.id));
    if (!batches.length) return null;
    let state = start, sent = 0, skipped = 0;
    batches.forEach(b => {
      const flat = stateToFlat(state);
      const res = applyChanges(state, b.changes.filter(c => !same(flat[c.path] ?? null, c.after))); // some may have arrived after all
      sent += res.applied; skipped += res.skipped; state = res.state;
      const known = new Set((state.changelog || []).map(changelogKey));
      const log = (b.log || []).filter(e => !known.has(changelogKey(e)));
      if (log.length && res.applied) state = { ...state, changelog: [...(state.changelog || []), ...log].sort((x, y) => x.at - y.at) };
    });
    return { state: sanitize(state), sent, skipped, ids: batches.map(b => b.id) };
  }

  function leave() {
    try { unsubscribe && unsubscribe(); } catch { /* already detached */ }
    unsubscribe = null; code = null;
    clearTimeout(timer); timer = null; queue = [];
  }

  /** Call after every local change with the state before and after it. */
  function pushDiff(prev, next, opType, opDetail) {
    if (!code || readOnly) return;
    const updates = diffFlat(stateToFlat(prev), stateToFlat(next));
    if (!Object.keys(updates).length) return;
    const room = code, id = newId();
    if (outbox) {
      const had = new Set((prev.changelog || []).map(changelogKey));
      outbox.add(room, { id, at: now(), changes: changesBetween(prev, next), log: (next.changelog || []).filter(e => !had.has(changelogKey(e))), type: opType || "", detail: String(opDetail || "").slice(0, 500) });
    }
    const settled = () => { inFlight.delete(id); outbox?.remove(room, id); };
    inFlight.add(id);
    pending++; cb.onSyncing(true); cb.onPending(pending);
    api.updateRoom(room, updates)
      .then(() => { settled(); cb.onSynced(); })
      .catch(err => {
        inFlight.delete(id);
        if (/permission[_ ]denied/i.test(`${err?.code || ""} ${err?.message || ""}`)) { settled(); cb.onAccessLost(err); cb.onError("You no longer have permission to edit this room. Your last change is saved on this device only."); }
        else cb.onError("Couldn't sync your last change (" + (err?.code || "network") + "). It is saved on this device.");
      })
      .finally(() => { if (--pending <= 0) { pending = 0; cb.onSyncing(false); } cb.onPending(pending); });
    if (opType) {
      Promise.resolve(api.pushOp(room, { id: Math.random().toString(36).slice(2, 9), userId, userName, ...(userUid ? { uid: userUid } : {}), at: now(), type: opType, detail: String(opDetail || "").slice(0, 2000) })).catch(() => {});
    }
  }

  /** Stop (or resume) writing, e.g. when an admin archives the term while we have it open. */
  function setReadOnly(v) { readOnly = !!v; }

  return { join, leave, pushDiff, setReadOnly, get active() { return !!code; }, get readOnly() { return readOnly; } };
}
