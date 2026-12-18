/**
 * Reverse direction of spreadsheet paste: when the user copies a table or a selected range of
 * table cells, also write tab-separated text (TSV) to the clipboard's `text/plain` flavor.
 * Excel / WPS / Google Sheets then paste the copied range into individual cells, while the rich
 * `text/html` and BlockNote internal flavors keep working for normal browser/document pastes.
 */

/** Convert the first HTML table in a clipboard HTML payload into an Excel-friendly TSV grid. */
export function htmlTableToTsv(html: string): string | null {
  if (!html || !/<table[\s>]/i.test(html)) return null;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(html, "text/html");
  } catch {
    return null;
  }
  const table = doc.querySelector("table");
  if (!table) return null;
  const trs = Array.from(table.querySelectorAll("tr")).filter((tr) => tr.closest("table") === table);
  if (trs.length === 0) return null;
  const rows: string[][] = [];
  for (const tr of trs) {
    const cells = Array.from(tr.children).filter((el) => el.tagName === "TD" || el.tagName === "TH") as HTMLTableCellElement[];
    if (cells.length === 0) continue;
    const row: string[] = [];
    for (const cell of cells) {
      // Clipboard HTML has no CSS layout; convert <br> / block children to whitespace explicitly
      // instead of relying on innerText in a detached DOMParser document.
      const clone = cell.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("br").forEach((br) => br.replaceWith(" "));
      clone.querySelectorAll("p,div,li").forEach((el) => el.append(" "));
      const text = (clone.textContent || "")
        .replace(/\u00a0/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const span = Math.max(1, Number(cell.colSpan) || 1);
      row.push(text);
      for (let i = 1; i < span; i++) row.push("");
    }
    rows.push(row);
  }
  if (rows.length === 0) return null;
  const cols = Math.max(...rows.map((r) => r.length));
  if (cols === 0) return null;
  // A single plain cell does not need TSV; leave BlockNote's normal inline copy untouched.
  if (rows.length === 1 && cols === 1) return null;
  for (const row of rows) while (row.length < cols) row.push("");
  return rows.map((r) => r.join("\t")).join("\r\n") + "\r\n";
}

/** True when the current ProseMirror selection is a cell range or a selected table block node. */
export function isTableCopySelection(selection: any): boolean {
  if (!selection) return false;
  // CellSelection from prosemirror-tables exposes forEachCell (avoid a direct dependency on the package).
  if (typeof selection.forEachCell === "function") return true;
  if (selection.node?.type?.name === "table") return true;
  return false;
}
