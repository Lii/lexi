import { tokenize } from "./tokenize";

export type Occur = "should" | "must" | "not";

export interface Clause {
  occur: Occur;
  // One term for a word, several for a phrase.
  terms: string[];
  // Where each term sits relative to the first. A stopword inside a phrase
  // leaves a gap: "state of the art" is [0, 3].
  offsets: number[];
}

// The query language:
//   invoice tax        either word may match; both is better
//   +invoice           must match
//   -draft             must not match
//   "late payment"     the words must appear together, in order
// The prefixes combine with quotes: +"late payment".
export function parseQuery(input: string): Clause[] {
  const clauses: Clause[] = [];
  for (const match of input.matchAll(/([+-]?)(?:"([^"]*)"?|(\S+))/g)) {
    const tokens = tokenize(match[2] ?? match[3] ?? "");
    if (tokens.length === 0) continue;
    const occur: Occur = match[1] === "+" ? "must" : match[1] === "-" ? "not" : "should";
    clauses.push({
      occur,
      terms: tokens.map((token) => token.term),
      offsets: tokens.map((token) => token.position - tokens[0].position),
    });
  }
  return clauses;
}
