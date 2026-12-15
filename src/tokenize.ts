// Turning text into the terms that get indexed and searched. Documents and
// queries go through the same function, which is what makes them comparable.

export interface Token {
  // The normalised form that is indexed.
  term: string;
  // Word number in the text, counting stopwords, so phrases keep their spacing.
  position: number;
  // Character range in the original text, for highlighting.
  start: number;
  end: number;
}

// Words too common to help ranking. They are skipped but still take up a position.
export const STOPWORDS: ReadonlySet<string> = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in", "is", "it",
  "of", "on", "or", "that", "the", "to", "was", "with",
]);

// Lower-case and strip accents: "Crème" and "creme" become the same term.
export function normalize(word: string): string {
  return word.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

// A deliberately small plural stemmer, so "invoice" finds "invoices". It only
// touches endings, never invents a root, and leaves short words alone.
export function stem(word: string): string {
  if (word.length < 4) return word;
  if (word.endsWith("ies") && !/[ae]ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(ss|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith("s") && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let position = 0;
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = normalize(match[0]);
    if (word !== "" && !STOPWORDS.has(word)) {
      tokens.push({ term: stem(word), position, start: match.index, end: match.index + match[0].length });
    }
    position += 1;
  }
  return tokens;
}
