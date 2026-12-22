import { Component } from "react";
import { Btn } from "./kit.jsx";
import { LOCAL_KEY } from "../state.js";

function downloadCopy() {
  let data = "{}";
  try { data = localStorage.getItem(LOCAL_KEY) || "{}"; } catch { /* private mode */ }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  a.download = "kronos-copy.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Shows a message instead of a blank page when something in it breaks. `small`: one view, with the rest of the app still working. */
export default class ErrorBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error("Kronos:", error, info?.componentStack); }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { small } = this.props;
    return (
      <div role="alert" style={{ ...(small ? { height: "100%" } : { position: "fixed", inset: 0 }), overflowY: "auto", display: "grid", placeItems: "center", padding: 20, background: "var(--bg)" }}>
        <div style={{ maxWidth: 460 }}>
          <h2 style={{ font: "400 24px/1.2 var(--serif)", marginBottom: 8 }}>{small ? "This page couldn't be shown" : "Something went wrong"}</h2>
          <p style={{ color: "var(--muted)", fontSize: 14.5, lineHeight: 1.5, marginBottom: 14 }}>
            {small ? "The other pages still work. Try again, or reload Kronos." : "Reload Kronos to carry on. Changes that were already sent are safe in the term."} If it keeps happening, download a copy of the timetable and send it with the message below to whoever looks after Kronos.
          </p>
          <pre style={{ font: "500 12px/1.4 var(--mono)", background: "var(--bg3)", border: "1px solid var(--border2)", borderRadius: "var(--r)", padding: 10, marginBottom: 14, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{String(error?.message || error).slice(0, 400)}</pre>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Btn variant="primary" size="md" onClick={() => window.location.reload()}>Reload Kronos</Btn>
            {small && <Btn variant="outline" size="md" onClick={() => this.setState({ error: null })}>Try again</Btn>}
            <Btn variant="outline" size="md" onClick={downloadCopy}>Download a copy</Btn>
          </div>
        </div>
      </div>
    );
  }
}
