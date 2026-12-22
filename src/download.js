/** Escape text for HTML, inside elements and quoted attributes. */
export const esc = v => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export const toCSV = rows => rows.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");

export function downloadText(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([type.startsWith("text/csv") ? "\ufeff" + text : text], { type })); // the mark makes Excel read Thai names correctly
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const fileName = s => String(s || "").trim().replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 80) || "kronos";
