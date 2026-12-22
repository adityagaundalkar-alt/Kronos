// Source of truth for database.rules.json. Edit here, then run:  node scripts/rules.mjs
// (a test fails if the committed JSON does not match this file).
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const S = k => `root.child('rooms/'+$rid+'/secrets/${k}')`;
const has = k => `${S(k)}.exists() && root.child('rooms/'+$rid+'/access/'+${S(k)}.val()+'/'+auth.uid).exists()`;

// The super admin (see src/superAdmin.js): a verified Google account that may read and manage every term.
const SUPER_EMAILS = ["aditya.gaundalkar@gmail.com"];
const isSuper = `(auth != null && auth.token.email_verified === true && (${SUPER_EMAILS.map(e => `auth.token.email === '${e}'`).join(" || ")}))`;

const validRid = `$rid.matches(/^[A-Za-z0-9]{6,24}$/)`;
// Old rooms: no roles, everyone with the code edits. The room has to exist already, so nothing can be stored in made-up ones.
const legacyOpen = `(root.child('rooms/'+$rid).exists() && !root.child('rooms/'+$rid+'/secrets').exists())`;
const isAdmin = `(${isSuper} || ${has("admin")})`;
// Editors sign in with Google, so every change has a real account behind it. Someone who has the editor code but hasn't
// signed in can view and comment. (A Google account linked to an earlier anonymous identity counts through its address.)
const signedIn = "(auth.token.firebase.sign_in_provider === 'google.com' || auth.token.email_verified === true)";
const hasEditorCode = `(${has("editor")})`;
const isEditor = `(${hasEditorCode} && ${signedIn})`;
const isViewer = `(${has("viewer")})`;
const canEdit = `(${legacyOpen} || ${isAdmin} || ${isEditor})`;
const isMember = `(${legacyOpen} || ${isAdmin} || ${hasEditorCode} || ${isViewer})`;
const notArchived = `root.child('rooms/'+$rid+'/meta/archived').val() !== true`; // an archived term is read-only for everyone
const authed = `auth != null && ${validRid}`;

const read = cond => `${authed} && ${cond}`;
// A role someone shows next to their name has to be the one they hold.
const realRole = `(newData.val() === 'viewer' || (newData.val() === 'editor' && (${legacyOpen} || ${isEditor} || ${isAdmin})) || (newData.val() === 'admin' && ${isAdmin}))`;
const adminOfRid = r => `root.child('rooms/'+${r}+'/secrets/admin').exists() && root.child('rooms/'+${r}+'/access/'+root.child('rooms/'+${r}+'/secrets/admin').val()+'/'+auth.uid).exists()`;

// ── The shape of the data. A wrong value is refused here, so one bad record can't break the app for everybody. ──
const text = n => `newData.isString() && newData.val().length <= ${n}`;
const id = "(newData.isString() || newData.isNumber())";
const v = rule => ({ ".validate": rule });
const between = (a, b) => `newData.isNumber() && newData.val() >= ${a} && newData.val() <= ${b}`;
const writeItems = read(`${canEdit} && ${notArchived}`);
const memberRead = read(isMember), editorRead = read(canEdit);

/** One collection of the timetable: written item by item, never emptied or replaced as a whole. */
const collection = (readRule, needs, fields) => ({
  ".read": readRule,
  $id: { ".write": writeItems, ".validate": `newData.hasChildren([${needs.map(k => `'${k}'`).join(",")}])`, ...fields },
});
const timetable = {
  appointments: collection(memberRead, ["id", "weekNum", "dayIdx", "timeId"], {
    id: v(id), weekNum: v(between(0, 200)), dayIdx: v(between(0, 6)), timeId: v(id),
    courseId: v(id), instructorId: v(id), roomId: v(id), sectionId: v(id),
    courseName: v(text(500)), courseCode: v(text(200)), section: v(text(200)), notes: v(text(10000)), ta: v(text(500)),
    kind: v(text(20)), start: v(text(10)), end: v(text(10)), groupIds: { $i: v(id) },
  }),
  courses: collection(memberRead, ["id"], { id: v(id), name: v(text(500)), code: v(text(200)), category: v(text(200)) }),
  instructors: collection(memberRead, ["id"], { id: v(id), name: v(text(500)), dept: v(text(500)) }),
  rooms: collection(memberRead, ["id"], { id: v(id), name: v(text(500)), building: v(text(500)), type: v(text(100)) }),
  groups: collection(memberRead, ["id"], { id: v(id), name: v(text(500)) }),
  holidays: collection(memberRead, ["id"], { id: v(id), name: v(text(500)), date: v(text(10)) }),
  slots: collection(memberRead, ["id"], { id: v(id), label: v(text(200)), short: v(text(200)) }),
  // Instructors' email addresses, kept apart because people with view-only access must not get them.
  contacts: collection(editorRead, ["email"], { email: v(text(300)) }),
  // History: entries can be added (or sent again unchanged), never changed or removed.
  changelog: {
    ".read": editorRead,
    $key: {
      ".write": read(`${canEdit} && ${notArchived} && newData.exists() && (!data.exists() || (${["at", "action", "detail", "by"].map(k => `newData.child('${k}').val() === data.child('${k}').val()`).join(" && ")}))`),
      ".validate": "newData.hasChildren(['at','action'])",
      at: v("newData.isNumber()"), action: v(text(300)), detail: v(text(10000)), by: v(text(100)),
    },
  },
  config: {
    ".read": memberRead,
    ".write": writeItems,
    ".validate": "newData.hasChildren()",
    week1Start: v(text(10)),
    settings: { institution: v(text(500)), semester: v(text(500)), logo: v(text(3000000)) },
  },
};

export function buildRules() {
  return {
    rules: {
      ".read": false,
      ".write": false,

      users: {
        $uid: {
          ".read": "auth != null && auth.uid === $uid && auth.token.firebase.sign_in_provider !== 'anonymous'",
          ".write": "auth != null && auth.uid === $uid && auth.token.firebase.sign_in_provider !== 'anonymous'",
        },
      },

      // Who has used the app: one record per identity, written by that person; only the super admin can list them.
      logins: {
        ".read": isSuper,
        $uid: {
          ".read": "auth != null && auth.uid === $uid",
          ".write": `auth != null && (auth.uid === $uid || ${isSuper})`,
          name: v(text(100)),
          // the address and account type must be the person's own, so nobody can pose as someone else in the super admin's list
          email: v("newData.val() === auth.token.email"),
          provider: v("newData.val() === 'code' || (newData.val() === 'google' && auth.token.firebase.sign_in_provider !== 'anonymous')"),
        },
      },

      // code -> room lookup. Anyone signed in can look up a code they were given (there is no way to list codes);
      // only that room's admin can create or remove them.
      codes: {
        ".read": isSuper,
        $code: {
          ".read": "auth != null && $code.matches(/^[A-Z0-9]{6,12}$/)",
          ".write": `auth != null && $code.matches(/^[A-Z0-9]{6,12}$/) && ((!data.exists() && newData.child('rid').isString() && (${adminOfRid("newData.child('rid').val()")})) || (data.exists() && (${adminOfRid("data.child('rid').val()")})) || ${isSuper})`,
          ".validate": "newData.hasChildren(['rid','role']) && newData.child('rid').isString() && (newData.child('role').val() === 'admin' || newData.child('role').val() === 'editor' || newData.child('role').val() === 'viewer')",
        },
      },

      rooms: {
        $rid: {
          ".write": `${authed} && ${isSuper} && !newData.exists()`, // deleting a whole term
          // Room details and timetable data.
          meta: {
            ".read": read(isMember),
            ".write": read(`(${legacyOpen} || ${isAdmin})`),
            name: v(text(300)),
          },
          // The timetable. The whole of it can be written once, when the term is made; after that only item by item.
          // People who can edit may read all of it; everybody else reads the collections that aren't private.
          v2: {
            ".read": editorRead,
            ".write": read(`${canEdit} && ${notArchived} && !data.exists() && newData.exists()`),
            ...timetable,
          },
          state: { ".read": editorRead }, // the old format, only ever read (to convert it)
          // Activity: each person adds their own entries; nobody changes or removes them.
          ops: {
            ".read": editorRead,
            $oid: {
              ".write": read(`${canEdit} && ${notArchived} && !data.exists() && newData.child('uid').val() === auth.uid`),
              ".validate": "newData.hasChildren(['at','type','uid'])",
              at: v("newData.isNumber()"), type: v(text(300)), detail: v(text(10000)), userName: v(text(100)), userId: v(text(100)), id: v(text(100)),
            },
          },
          // Saved versions of the timetable (a snapshot as one JSON string). Editors and admins can read
          // and save them. Only admins delete them, except that automatic copies older than 14 days can be tidied away by
          // editors too. Nobody can change a saved version or write to an archived term.
          versions: {
            ".read": editorRead,
            $vid: {
              ".write": read(`${notArchived} && ((!data.exists() && ${canEdit}) || (!newData.exists() && (${legacyOpen} || ${isAdmin} || (${isEditor} && data.child('kind').val() === 'auto' && data.child('at').val() < now - ${14 * 86400000}))))`),
              ".validate": "newData.hasChildren(['name','at','data']) && newData.child('name').isString() && newData.child('name').val().length <= 120 && newData.child('data').isString() && newData.child('data').val().length <= 1500000",
            },
          },

          // Who is online. Each person writes and removes only their own entries, with the role they really have.
          presence: {
            ".read": memberRead,
            $pid: {
              ".write": read(`${isMember} && (!data.exists() || !data.child('uid').exists() || data.child('uid').val() === auth.uid) && (!newData.exists() || newData.child('uid').val() === auth.uid)`),
              name: v(text(100)), color: v(text(30)), tab: v(text(50)), editing: v(text(100)), role: v(realRole),
            },
          },

          // Comments: any member may add their own; authors may change or delete them, editors and admins may resolve or delete any.
          comments: {
            ".read": read(isMember),
            $cid: {
              ".write": read(`${isMember} && ${notArchived} && (!data.exists() ? newData.child('uid').val() === auth.uid : (data.child('uid').val() === auth.uid || (${canEdit} && (!newData.exists() || (newData.child('text').val() === data.child('text').val() && newData.child('name').val() === data.child('name').val())))))`),
              ".validate": "newData.hasChildren(['apptId','uid','name','text','at']) && newData.child('text').isString() && newData.child('text').val().length > 0 && newData.child('text').val().length <= 2000 && (!data.exists() || newData.child('uid').val() === data.child('uid').val())",
              name: v(text(100)), at: v("newData.isNumber()"), apptId: v(id), resolved: v("newData.isBoolean()"),
              // the Admin / Editor badge must be true when the comment is written; it can't be changed later
              role: v(`(data.exists() && newData.val() === data.val()) || (!data.exists() && ${realRole})`),
            },
          },

          // The codes themselves. Each role can read only its own code and those below it.
          secrets: {
            ".write": read(`((!data.exists() && (!root.child('rooms/'+$rid+'/meta').exists() || root.child('rooms/'+$rid+'/meta/ownerId').val() === auth.uid)) || ${isAdmin})`),
            admin: { ".read": read(isAdmin) },
            editor: { ".read": read(`(${isAdmin} || ${isEditor})`) },
            viewer: { ".read": read(`(${isAdmin} || ${hasEditorCode} || ${isViewer})`) },
          },

          // "This person joined with this code". People may only add themselves, and only with a real code.
          access: {
            ".read": read(isSuper),
            $code: {
              ".write": read(isAdmin),
              $uid: {
                ".read": "auth != null && auth.uid === $uid",
                ".write": read(`$uid === auth.uid && ((newData.val() === true && $code.matches(/^[A-Z0-9]{6,12}$/) && (${S("admin")}.val() === $code || ${S("editor")}.val() === $code || ${S("viewer")}.val() === $code)) || !newData.exists())`),
              },
            },
          },
        },
      },
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(new URL("../database.rules.json", import.meta.url), JSON.stringify(buildRules(), null, 2) + "\n");
  console.log("wrote database.rules.json");
}
