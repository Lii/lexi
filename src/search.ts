import { parseQuery, type Clause } from "./query";
import { tokenize } from "./tokenize";

export interface IndexOptions {
  // Field name to weight. A match in a field with weight 2 counts double.
  fields: Record<string, number>;
  // Term frequency saturation: how quickly repeats of a word stop adding score.
  k1?: number;
  // Length normalisation, 0 (off) to 1 (full): how much long documents are discounted.
  b?: number;
}

export interface Hit {
  id: string;
  score: number;
  // The query clauses this document matched, for display.
  matched: string[];
}

// For one term in one document: the word positions where it occurs, per field.
type Posting = number[][];

interface Doc {
  // Number of indexed terms in each field.
  lengths: number[];
  // Every distinct term in the document, so it can be removed again.
  terms: string[];
}

export interface Snapshot {
  version: 1;
  fields: Record<string, number>;
  k1: number;
  b: number;
  docs: [string, Doc][];
  postings: [string, [string, Posting][]][];
}

// An inverted index with BM25 ranking.
//
// The index maps each term to the documents that contain it (a "posting list").
// A search only touches the posting lists of the query terms, so its cost follows
// the number of matching documents, not the size of the collection.
export class SearchIndex {
  private readonly fields: string[];
  private readonly weights: number[];
  private readonly k1: number;
  private readonly b: number;
  private readonly docs = new Map<string, Doc>();
  private readonly postings = new Map<string, Map<string, Posting>>();
  // Total indexed terms per field, kept up to date so average length is O(1).
  private readonly totals: number[];

  constructor(private readonly options: IndexOptions) {
    this.fields = Object.keys(options.fields);
    if (this.fields.length === 0) throw new RangeError("at least one field is required");
    this.weights = this.fields.map((field) => options.fields[field]);
    this.k1 = options.k1 ?? 1.2;
    this.b = options.b ?? 0.75;
    this.totals = this.fields.map(() => 0);
  }

  get size(): number {
    return this.docs.size;
  }

  // Add a document, replacing any earlier one with the same id.
  add(id: string, document: Record<string, string | undefined>): void {
    this.remove(id);
    const lengths = this.fields.map(() => 0);
    const seen = new Map<string, Posting>();
    this.fields.forEach((field, f) => {
      const tokens = tokenize(document[field] ?? "");
      lengths[f] = tokens.length;
      for (const token of tokens) {
        let posting = seen.get(token.term);
        if (!posting) {
          posting = this.fields.map(() => []);
          seen.set(token.term, posting);
        }
        posting[f].push(token.position);
      }
    });
    for (const [term, posting] of seen) {
      let byDoc = this.postings.get(term);
      if (!byDoc) {
        byDoc = new Map();
        this.postings.set(term, byDoc);
      }
      byDoc.set(id, posting);
    }
    lengths.forEach((length, f) => {
      this.totals[f] += length;
    });
    this.docs.set(id, { lengths, terms: [...seen.keys()] });
  }

  remove(id: string): boolean {
    const doc = this.docs.get(id);
    if (!doc) return false;
    for (const term of doc.terms) {
      const byDoc = this.postings.get(term);
      byDoc?.delete(id);
      if (byDoc?.size === 0) this.postings.delete(term);
    }
    doc.lengths.forEach((length, f) => {
      this.totals[f] -= length;
    });
    this.docs.delete(id);
    return true;
  }

  // For one clause: every document that matches it, with how often per field.
  private matches(clause: Clause): Map<string, number[]> {
    const lists = clause.terms.map((term) => this.postings.get(term));
    const found = new Map<string, number[]>();
    const first = lists[0];
    if (!first || lists.some((list) => !list)) return found;
    for (const [id, posting] of first) {
      const others = lists.slice(1).map((list) => list?.get(id));
      if (others.some((other) => !other)) continue;
      // A single word matches at every position. A phrase matches at a position
      // only when each following word sits at exactly the right distance.
      const counts = posting.map((positions, f) => {
        if (others.length === 0) return positions.length;
        return positions.filter((start) =>
          others.every((other, i) => other?.[f].includes(start + clause.offsets[i + 1])),
        ).length;
      });
      if (counts.some((count) => count > 0)) found.set(id, counts);
    }
    return found;
  }

  // BM25 for one clause in one document, summed over fields.
  //   idf           rarer terms are worth more
  //   tf saturation the tenth occurrence adds far less than the first
  //   length norm   a match in a short field beats the same match in a long one
  private score(counts: number[], doc: Doc, idf: number): number {
    let total = 0;
    counts.forEach((tf, f) => {
      if (tf === 0) return;
      const average = this.totals[f] / this.docs.size || 1;
      const norm = 1 - this.b + (this.b * doc.lengths[f]) / average;
      total += this.weights[f] * idf * ((tf * (this.k1 + 1)) / (tf + this.k1 * norm));
    });
    return total;
  }

  search(query: string, options: { limit?: number } = {}): Hit[] {
    const clauses = parseQuery(query);
    const scores = new Map<string, Hit>();
    const required: Map<string, number[]>[] = [];
    const excluded = new Set<string>();

    for (const clause of clauses) {
      const found = this.matches(clause);
      if (clause.occur === "not") {
        for (const id of found.keys()) excluded.add(id);
        continue;
      }
      if (clause.occur === "must") required.push(found);
      const idf = Math.log(1 + (this.docs.size - found.size + 0.5) / (found.size + 0.5));
      const label = clause.terms.join(" ");
      for (const [id, counts] of found) {
        const doc = this.docs.get(id);
        if (!doc) continue;
        const hit = scores.get(id) ?? { id, score: 0, matched: [] };
        hit.score += this.score(counts, doc, idf);
        hit.matched.push(label);
        scores.set(id, hit);
      }
    }

    return [...scores.values()]
      .filter((hit) => !excluded.has(hit.id) && required.every((found) => found.has(hit.id)))
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, options.limit ?? 10);
  }

  // A plain object that survives JSON.stringify, so an index can be built once and loaded later.
  toJSON(): Snapshot {
    return {
      version: 1,
      fields: { ...this.options.fields },
      k1: this.k1,
      b: this.b,
      docs: [...this.docs],
      postings: [...this.postings].map(([term, byDoc]) => [term, [...byDoc]]),
    };
  }

  static fromJSON(snapshot: Snapshot): SearchIndex {
    if (snapshot.version !== 1) throw new RangeError("unsupported snapshot version");
    const index = new SearchIndex({ fields: snapshot.fields, k1: snapshot.k1, b: snapshot.b });
    for (const [id, doc] of snapshot.docs) {
      index.docs.set(id, doc);
      doc.lengths.forEach((length, f) => {
        index.totals[f] += length;
      });
    }
    for (const [term, byDoc] of snapshot.postings) index.postings.set(term, new Map(byDoc));
    return index;
  }
}
