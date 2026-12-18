/**
 * Spreadsheet clipboard (Excel / WPS / Google Sheets / LibreOffice) support.
 *
 * These apps put tab-separated text on the clipboard (often alongside HTML). The plain-text TSV is
 * parsed here and converted into BlockNote's native table block, so every cell becomes a real
 * editable table cell in the collaborative document.
 */
export const MAX_PASTED_ROWS = 100;
export const MAX_PASTED_COLS = 30;

export interface SpreadsheetGrid {
  rows: string[][];
  cols: number;
}

/**
 * RFC-4180-style TSV parser: tab delimiters, CRLF/LF/CR row endings, double-quote escaping and
 * quoted cells that contain tabs or line breaks. Empty cells are preserved.
 */
export function parseTsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldStarted = false;
  let i = 0;
  const text = input.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && !fieldStarted && field.length === 0) {
      inQuotes = true;
      fieldStarted = true;
      i += 1;
      continue;
    }
    if (ch === "\t") {
      row.push(field);
      field = "";
      fieldStarted = false;
      i += 1;
      continue;
    }
    if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      fieldStarted = false;
      i += 1;
      continue;
    }
    field += ch;
    fieldStarted = true;
    i += 1;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * Return a normalized rectangular grid when the plain text looks like a spreadsheet range copy;
 * otherwise return null so the normal rich-text/Markdown paste handler keeps ownership.
 */
export function parseSpreadsheetClipboard(plainText: string): SpreadsheetGrid | null {
  if (!plainText || !plainText.includes("\t")) return null;
  // Strip the trailing newline(s) that Excel/WPS add after the copied range.
  const trimmedEnd = plainText.replace(/(?:\r\n|\r|\n)+$/g, "");
  if (!trimmedEnd || !trimmedEnd.includes("\t")) return null;
  let rows = parseTsv(trimmedEnd);
  // Drop fully empty trailing rows (e.g. formatted-but-empty rows at the edge of a selection).
  while (rows.length > 0 && rows[rows.length - 1].every((cell) => cell === "")) rows.pop();
  if (rows.length === 0) return null;

  // Every spreadsheet row carries at least one tab (even a blank row inside a multi-column range
  // is "\t\t"). A line without a tab means this is probably code/prose with stray tabs.
  if (rows.some((r) => r.length < 2)) return null;
  let cols = Math.max(...rows.map((r) => r.length));
  if (cols < 2) return null;
  for (const r of rows) {
    while (r.length < cols) r.push("");
  }
  // Trim only trailing columns that are completely empty (formatted blank columns in Excel).
  while (cols > 2 && rows.every((r) => r[r.length - 1] === "")) {
    for (const r of rows) r.pop();
    cols -= 1;
  }
  return { rows, cols };
}

export function spreadsheetToTableBlock(grid: SpreadsheetGrid): any {
  const rows = grid.rows.map((r) => ({
    cells: r.map((cell) => cell.replace(/\r\n|\r|\n/g, " ")),
  }));
  // BlockNote's PartialBlock table format accepts string cell values; they are normalized into
  // editable table cell nodes when inserted. No header is assumed (Excel data may not have one).
  return {
    type: "table",
    content: {
      type: "tableContent",
      rows,
    },
  };
}
