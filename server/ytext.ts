import * as Y from "yjs";

/**
 * Walk a Yjs BlockNote document and collect human-readable text.
 * Used for full-text search, exports and version summaries.
 */
function walk(node: any, out: string[]): void {
  if (!node) return;
  if (node instanceof Y.XmlText) {
    // toDelta() yields the actual text for each run; XmlText.toString() may include formatting
    // tags such as <bold>…</bold>, which do not belong in the searchable plain text.
    let s = "";
    for (const op of node.toDelta() as { insert?: unknown }[]) {
      if (typeof op.insert === "string") s += op.insert;
    }
    if (s) out.push(s);
    return;
  }
  if (node instanceof Y.XmlElement) {
    const attrs = (node.getAttributes?.() || {}) as Record<string, unknown>;
    for (const key of ["question", "title", "label"]) {
      const v = attrs[key];
      if (typeof v === "string" && v.trim()) out.push(v);
    }
    for (const key of ["options", "data", "items"]) {
      const raw = attrs[key];
      if (typeof raw !== "string") continue;
      try {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (!item) continue;
            const label = typeof item.label === "string" ? item.label : typeof item.text === "string" ? item.text : "";
            if (label.trim()) out.push(label);
          }
        }
      } catch {
        /* not JSON — ignore */
      }
    }
  }
  if (typeof node.toArray === "function") {
    for (const child of node.toArray()) walk(child, out);
  }
}

export function normalizeDocumentText(text: string): string {
  // Common case: paragraphs separated only by ASCII spaces and no zero-width markers.
  // Avoid the two full-document regex passes; only collapse repeated spaces when present.
  const trimmed = text.trim();
  if (trimmed && !/[\u200b\u2060\ufeff]|[^\S ]/.test(trimmed)) {
    return trimmed.includes("  ") ? trimmed.replace(/ {2,}/g, " ") : trimmed;
  }
  return text
    .replace(/[\u200b\u2060\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractPlainTextFromDoc(doc: Y.Doc): string {
  try {
    const frag = doc.getXmlFragment("document-store");
    const out: string[] = [];
    walk(frag, out);
    return normalizeDocumentText(out.join(" "));
  } catch {
    return "";
  }
}

export function extractPlainTextFromState(state: Uint8Array | Buffer): string {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, new Uint8Array(state));
    return extractPlainTextFromDoc(doc);
  } catch {
    return "";
  } finally {
    doc.destroy();
  }
}

/** Deep-clone a Yjs XML tree node so it can be inserted into a different Y.Doc. */
function cloneXmlNode(node: any): any {
  if (!node) return null;
  if (node instanceof Y.XmlText) {
    const out = new Y.XmlText();
    try {
      const delta = node.toDelta() as { insert: any; attributes?: Record<string, any> }[];
      let pos = 0;
      for (const op of delta) {
        if (typeof op.insert === "string") {
          out.insert(pos, op.insert, op.attributes as any);
          pos += op.insert.length;
        } else if (op.insert && typeof (out as any).insertEmbed === "function") {
          (out as any).insertEmbed(pos, op.insert, op.attributes);
          pos += 1;
        }
      }
    } catch {
      /* best-effort clone */
    }
    return out;
  }
  if (node instanceof Y.XmlElement) {
    const out = new Y.XmlElement(node.nodeName);
    const attrs = (node.getAttributes?.() || {}) as Record<string, string>;
    for (const [key, value] of Object.entries(attrs)) {
      if (value !== undefined && value !== null) out.setAttribute(key, String(value));
    }
    const children = node
      .toArray()
      .map(cloneXmlNode)
      .filter((c: any) => c !== null);
    if (children.length) out.insert(0, children);
    return out;
  }
  return null;
}

/**
 * Replace the BlockNote document fragment inside a live Y.Doc with a historical snapshot.
 * Old top-level blocks are deleted and cloned snapshot blocks are inserted as fresh CRDT items,
 * so every connected client converges to the restored content without stale state being merged back.
 */
export function replaceDocFromState(liveDoc: Y.Doc, snapshotState: Uint8Array | Buffer): void {
  const snapshotDoc = new Y.Doc();
  try {
    Y.applyUpdate(snapshotDoc, new Uint8Array(snapshotState));
    const snapshotFrag = snapshotDoc.getXmlFragment("document-store");
    const liveFrag = liveDoc.getXmlFragment("document-store");
    const clones = snapshotFrag
      .toArray()
      .map(cloneXmlNode)
      .filter((n: any) => n !== null);
    liveDoc.transact(() => {
      if (liveFrag.length > 0) liveFrag.delete(0, liveFrag.length);
      if (clones.length > 0) liveFrag.insert(0, clones);
    });
  } finally {
    snapshotDoc.destroy();
  }
}
