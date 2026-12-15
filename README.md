# lexi

[![CI](https://github.com/Lii/lexi/actions/workflows/ci.yml/badge.svg)](https://github.com/Lii/lexi/actions/workflows/ci.yml)

A full-text search engine written from scratch in TypeScript: an inverted index, BM25 ranking, phrase queries, weighted fields and highlighted snippets. About 350 lines, no dependencies.

It is the kind of search you would put behind a help centre, a product catalogue or a documentation site, small enough to read in one sitting.

## Usage

```ts
import { mark, SearchIndex, snippet } from "./src/index";

const index = new SearchIndex({ fields: { title: 2, body: 1 } });
index.add("reminders", { title: "Late payment reminders", body: "When an invoice passes its due date, send a polite reminder." });
index.add("invoices", { title: "Creating an invoice", body: "An invoice lists line items, a tax rate and a total." });

index.search("invoice");
// [{ id: "invoices", score: ..., matched: ["invoice"] }, { id: "reminders", ... }]

mark(snippet("Send a late payment reminder.", "late payment"));
// "Send a [late] [payment] reminder."
```

Try it on the sample articles:

```sh
npm install
npm run demo -- '"late payment" invoice'
```

```
3 results for: "late payment" invoice

4.70  [Late] [payment] reminders
      ...reminder. Mention the [invoice] number and the amount. A [late] [payment] fee can be added if your...

1.92  Creating an [invoice]
      An [invoice] lists line items, a tax rate and a total. Send the [invoice] to your client as soon as the...
```

## Query language

| Query | Meaning |
| --- | --- |
| `invoice tax` | Either word may match; documents with both rank higher |
| `+invoice` | Must contain the word |
| `-draft` | Must not contain the word |
| `"late payment"` | The words together, in that order |
| `+"late payment" -fee` | The prefixes combine with phrases |

Matching ignores case and accents, and a simple plural stemmer means `invoice` finds `invoices`.

## How it works

**Tokenising.** Text is split into words, lower-cased, stripped of accents and stemmed. Common words ("the", "of") are skipped, but they still count as a position, so a phrase like "state of the art" keeps its shape. Each token also keeps its character range in the original text, which is what makes highlighting exact.

**The inverted index.** Instead of scanning every document for a word, the index maps each term to the documents that contain it, with the positions where it appears in each field. A search reads only the lists for the query terms, so its cost follows the number of matching documents and not the size of the collection.

**Ranking with BM25.** Each matching term adds to a document's score:

```
score = idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * length / averageLength))
```

- `idf` makes rare terms worth more: a word found in one document says more than a word found in all of them.
- The `tf` part saturates: the second occurrence of a word adds a lot, the tenth adds almost nothing. `k1` sets how fast.
- The length part discounts long documents, which contain more of every word by chance. `b` sets how strongly.

Scores are computed per field and summed with the field weights, so a match in a title can count for more than one in the body.

**Phrases.** A phrase is matched using the stored positions: the first word at position `p`, the next at `p + 1`, and so on, within the same field. A matched phrase is then scored as if it were a single rare term.

**Snippets.** To show why a result matched, `snippet` slides a window over the document, keeps the one that contains the most query terms, and trims its edges to whole words.

## Design notes

- **Documents and queries share one tokeniser.** If they were normalised differently, "Invoices" in a document would never meet "invoice" in a query. One function for both makes that class of bug impossible.
- **Removal is exact.** Each document remembers its own terms, so `remove` deletes its entries from precisely those lists and keeps the length totals right. The tests check that statistics after a removal match an index that never had the document.
- **Averages are maintained, not recomputed.** Total field lengths are updated on every add and remove, so the average length BM25 needs is a division, not a pass over the collection.
- **Results are deterministic.** Ties in score are broken by id, so the same query always returns the same order.
- **The index is serialisable.** `toJSON` and `fromJSON` round-trip the whole structure, so it can be built once at deploy time and loaded at start-up.

## Development

```sh
npm run typecheck
npm test
```

The tests cover the ranking properties directly: title beats body, rare beats common, repeats saturate, shorter beats longer, and phrases need order and adjacency.

## Limits

The index lives in memory, which suits thousands of documents, not millions. The stemmer only handles English plurals. There is no fuzzy matching, so a misspelled query finds nothing, and no prefix search. Phrase matching checks positions with a linear scan, which is fine for normal documents and slow for very long ones.
