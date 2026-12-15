import assert from "node:assert/strict";
import { test } from "node:test";
import { mark, parseQuery, SearchIndex, snippet, stem, tokenize } from "../src/index";

const DOCS: Record<string, { title: string; body: string }> = {
  a: { title: "Late payment reminders", body: "How to send a reminder when an invoice is overdue. A late payment fee may apply." },
  b: { title: "Creating an invoice", body: "An invoice lists line items, tax and a total. Send the invoice to your client." },
  c: { title: "Tax rates", body: "Set a tax rate per invoice. Tax is applied to the subtotal after line items are added. Payment is due late in the month." },
  d: { title: "Booking appointments", body: "Clients pick a service and a time. Double bookings are prevented." },
};

function build(): SearchIndex {
  const index = new SearchIndex({ fields: { title: 2, body: 1 } });
  for (const [id, doc] of Object.entries(DOCS)) index.add(id, doc);
  return index;
}

const ids = (index: SearchIndex, query: string): string[] => index.search(query).map((hit) => hit.id);

test("stem folds plurals without mangling other words", () => {
  const pairs: Record<string, string> = {
    invoices: "invoice", boxes: "box", classes: "class", companies: "company", queries: "query",
    searches: "search", databases: "database", cats: "cat", status: "status", analysis: "analysis",
    glass: "glass", bus: "bus", is: "is",
  };
  for (const [word, expected] of Object.entries(pairs)) assert.equal(stem(word), expected, word);
});

test("tokenize normalises, skips stopwords and keeps positions and offsets", () => {
  const text = "The Crème brûlée of the day: 2 invoices!";
  const tokens = tokenize(text);
  assert.deepEqual(tokens.map((token) => token.term), ["creme", "brulee", "day", "2", "invoice"]);
  assert.deepEqual(tokens.map((token) => token.position), [1, 2, 5, 6, 7]);
  assert.equal(text.slice(tokens[0].start, tokens[0].end), "Crème");
  assert.equal(text.slice(tokens[4].start, tokens[4].end), "invoices");
  assert.deepEqual(tokenize("   ...  "), []);
});

test("parseQuery reads required, excluded and phrase clauses", () => {
  assert.deepEqual(parseQuery('+invoice -draft "state of the art" tax'), [
    { occur: "must", terms: ["invoice"], offsets: [0] },
    { occur: "not", terms: ["draft"], offsets: [0] },
    { occur: "should", terms: ["state", "art"], offsets: [0, 3] },
    { occur: "should", terms: ["tax"], offsets: [0] },
  ]);
  assert.deepEqual(parseQuery("e-mail")[0].terms, ["e", "mail"]);
  assert.deepEqual(parseQuery("the of and"), []);
  assert.deepEqual(parseQuery(""), []);
});

test("a match in the title outranks the same word in the body", () => {
  assert.deepEqual(ids(build(), "invoice"), ["b", "a", "c"]);
  assert.deepEqual(ids(build(), "tax"), ["c", "b"]);
});

test("rarer terms count for more", () => {
  const index = build();
  const [common] = index.search("invoice");
  const [rare] = index.search("booking");
  assert.equal(rare.id, "d");
  assert.ok(rare.score > common.score);
});

test("documents matching more of the query rank higher", () => {
  const hits = build().search("invoice tax");
  assert.deepEqual(hits.map((hit) => hit.id), ["c", "b", "a"]);
  assert.deepEqual(hits[0].matched, ["invoice", "tax"]);
  assert.deepEqual(hits[2].matched, ["invoice"]);
});

test("repeating a word has diminishing returns", () => {
  const index = new SearchIndex({ fields: { body: 1 }, b: 0 });
  index.add("one", { body: "tax other words here" });
  index.add("two", { body: "tax tax other words" });
  index.add("ten", { body: "tax tax tax tax tax tax tax tax tax tax" });
  index.add("none", { body: "nothing relevant" });
  const score = Object.fromEntries(index.search("tax").map((hit) => [hit.id, hit.score]));
  assert.ok(score.two > score.one && score.ten > score.two);
  // The second occurrence adds more than each of the next eight does on average.
  assert.ok(score.two - score.one > (score.ten - score.two) / 8);
  assert.ok(score.ten < score.one * 2.2);
});

test("with equal matches, the shorter document wins", () => {
  const index = new SearchIndex({ fields: { body: 1 } });
  index.add("short", { body: "tax guide" });
  index.add("long", { body: "tax guide with a great many additional unrelated words padding it out further" });
  assert.deepEqual(ids(index, "tax"), ["short", "long"]);
});

test("a phrase needs the words together and in order", () => {
  const index = build();
  assert.deepEqual(ids(index, "late payment"), ["a", "c"]);
  assert.deepEqual(ids(index, '"late payment"'), ["a"]);
  assert.deepEqual(ids(index, '"payment late"'), []);
  assert.deepEqual(index.search('"late payment"')[0].matched, ["late payment"]);
});

test("a phrase respects the gap left by stopwords", () => {
  const index = new SearchIndex({ fields: { body: 1 } });
  index.add("exact", { body: "the state of the art in search" });
  index.add("close", { body: "state art museum" });
  assert.deepEqual(ids(index, '"state of the art"'), ["exact"]);
});

test("required and excluded terms filter the results", () => {
  const index = build();
  assert.deepEqual(ids(index, "+invoice -tax"), ["a"]);
  assert.deepEqual(ids(index, "+booking invoice"), ["d"]);
  assert.deepEqual(ids(index, "-tax"), []);
  assert.deepEqual(ids(index, "+zebra invoice"), []);
});

test("search finds plurals, ignores case and accents, and honours the limit", () => {
  const index = build();
  assert.deepEqual(ids(index, "BOOKINGS"), ["d"]);
  assert.deepEqual(ids(index, "Appointment"), ["d"]);
  assert.equal(index.search("invoice", { limit: 2 }).length, 2);
  assert.deepEqual(ids(index, "zebra"), []);
  assert.deepEqual(ids(index, ""), []);
});

test("removing and replacing documents updates the index", () => {
  const index = build();
  assert.equal(index.remove("a"), true);
  assert.equal(index.remove("a"), false);
  assert.equal(index.size, 3);
  assert.deepEqual(ids(index, "reminder"), []);
  assert.deepEqual(ids(index, "late payment"), ["c"]);
  index.add("d", { title: "Refunds", body: "How to refund a payment." });
  assert.equal(index.size, 3);
  assert.deepEqual(ids(index, "booking"), []);
  assert.deepEqual(ids(index, "refund"), ["d"]);
});

test("an index survives a round trip through JSON", () => {
  const index = build();
  const copy = SearchIndex.fromJSON(JSON.parse(JSON.stringify(index)));
  assert.equal(copy.size, index.size);
  for (const query of ["invoice", "late payment", '"late payment"', "+invoice -tax"]) {
    assert.deepEqual(copy.search(query), index.search(query), query);
  }
  copy.add("e", { title: "New", body: "zebra" });
  assert.deepEqual(ids(copy, "zebra"), ["e"]);
  assert.deepEqual(ids(index, "zebra"), []);
});

test("snippet picks the window with the most matches and marks them", () => {
  const text =
    "Invoices are created from the dashboard. Each invoice lists line items with a quantity and a unit price, and the tax rate is applied to the subtotal. When a client pays, mark the invoice as paid so the dashboard totals stay correct, and send a late payment reminder if the due date has passed without payment.";
  const result = snippet(text, "late payment reminder", 90);
  assert.ok(result.text.length <= 96);
  assert.ok(result.text.startsWith("..."));
  assert.equal(mark(result), "...correct, and send a [late] [payment] [reminder] if the due date has passed without [payment].");
  for (const [start, end] of result.highlights) assert.match(result.text.slice(start, end), /^(late|payment|reminder)$/);
});

test("snippet handles short text and text with no match", () => {
  assert.deepEqual(snippet("Short text about tax.", "tax"), { text: "Short text about tax.", highlights: [[17, 20]] });
  assert.equal(mark(snippet("Taxes and TAX.", "tax"), "<b>", "</b>"), "<b>Taxes</b> and <b>TAX</b>.");
  const none = snippet("Invoices are created from the dashboard. Each invoice lists line items.", "zebra", 40);
  assert.deepEqual(none, { text: "Invoices are created from the dashboard....", highlights: [] });
});
