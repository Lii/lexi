import { parseQuery } from "./query";
import { tokenize } from "./tokenize";

export interface Snippet {
  text: string;
  // Character ranges within `text` to highlight, as [start, end).
  highlights: [number, number][];
}

const ELLIPSIS = "...";

// Cut the part of a document that best shows why it matched: the window of
// `maxLength` characters that contains the most query terms.
export function snippet(text: string, query: string, maxLength = 160): Snippet {
  const wanted = new Set(
    parseQuery(query)
      .filter((clause) => clause.occur !== "not")
      .flatMap((clause) => clause.terms),
  );
  const hits = tokenize(text).filter((token) => wanted.has(token.term));
  if (text.length <= maxLength) {
    return { text, highlights: hits.map((hit) => [hit.start, hit.end]) };
  }

  // Try a window starting at each hit and keep the one that covers the most.
  let first = 0;
  let covered = 0;
  for (let i = 0; i < hits.length; i++) {
    let count = 0;
    while (i + count < hits.length && hits[i + count].end <= hits[i].start + maxLength) count += 1;
    if (count > covered) {
      covered = count;
      first = i;
    }
  }

  // Centre the window on those hits, then pull the edges in to whole words.
  const spanStart = hits.length > 0 ? hits[first].start : 0;
  const spanEnd = hits.length > 0 ? hits[first + covered - 1].end : 0;
  let from = Math.max(0, spanStart - Math.floor((maxLength - (spanEnd - spanStart)) / 2));
  const to = Math.min(text.length, from + maxLength);
  from = Math.max(0, to - maxLength);
  let start = from;
  let end = to;
  if (start > 0) {
    const space = text.indexOf(" ", start);
    if (space !== -1 && space < spanStart) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space >= Math.max(spanEnd, start + 1)) end = space;
  }

  const prefix = start > 0 ? ELLIPSIS : "";
  const suffix = end < text.length ? ELLIPSIS : "";
  return {
    text: prefix + text.slice(start, end) + suffix,
    highlights: hits
      .filter((hit) => hit.start >= start && hit.end <= end)
      .map((hit) => [hit.start - start + prefix.length, hit.end - start + prefix.length]),
  };
}

// Wrap the highlighted ranges, for terminals or plain text.
export function mark(result: Snippet, open = "[", close = "]"): string {
  let out = "";
  let cursor = 0;
  for (const [start, end] of result.highlights) {
    out += result.text.slice(cursor, start) + open + result.text.slice(start, end) + close;
    cursor = end;
  }
  return out + result.text.slice(cursor);
}
