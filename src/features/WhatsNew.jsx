import { useState } from "react";
import { Btn, Modal, Badge } from "../ui/kit.jsx";
import Icon from "../ui/Icon.jsx";
import { summary } from "../whatsNew.js";

const COLOR = { added: "green", removed: "red", changed: "blue" }, WORD = { added: "Added", removed: "Removed", changed: "Changed" };
const when = at => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** "3 sessions changed since you last opened this term". */
export default function WhatsNew({ news, onDismiss, onOpen }) {
  const [open, setOpen] = useState(false);
  if (!news?.list.length) return null;
  return (
    <>
      <div className="callout info no-print" role="status" style={{ margin: "8px 16px 0", display: "flex", gap: 10, alignItems: "center", flexShrink: 0 }}>
        <span style={{ flex: 1, minWidth: 0, fontSize: 14 }}><b>Since you were last here ({when(news.at)}):</b> {summary(news.list)}.</span>
        <Btn variant="outline" onClick={() => setOpen(true)}>See changes</Btn>
        <Btn variant="ghost" icon label="Dismiss" onClick={onDismiss}><Icon name="close" size={16} /></Btn>
      </div>
      {open && (
        <Modal title="What changed" subtitle={`Sessions, since ${when(news.at)}`} onClose={() => setOpen(false)} width={620}>
          <ul style={{ listStyle: "none", padding: "4px 20px 20px", margin: 0 }}>
            {news.list.slice(0, 300).map(x => (
              <li key={x.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "9px 0", borderBottom: "1px solid var(--border)", fontSize: 14 }}>
                <span style={{ width: 76, flexShrink: 0 }}><Badge color={COLOR[x.kind]}>{WORD[x.kind]}</Badge></span>
                <span style={{ flex: 1, minWidth: 0 }}><b>{x.course}</b><span style={{ display: "block", color: "var(--muted)" }}>{x.text}</span></span>
                {x.kind !== "removed" && <Btn variant="ghost" onClick={() => { setOpen(false); onOpen(x.id); }}>Show</Btn>}
              </li>
            ))}
            {news.list.length > 300 && <li style={{ padding: "10px 0", color: "var(--muted)" }}>And {news.list.length - 300} more.</li>}
          </ul>
        </Modal>
      )}
    </>
  );
}
