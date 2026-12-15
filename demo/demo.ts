// Run with: npm run demo -- "late payment"
import { mark, SearchIndex, snippet } from "../src/index";

const ARTICLES = [
  { id: "invoices", title: "Creating an invoice", body: "An invoice lists line items, a tax rate and a total. Send the invoice to your client as soon as the work is done, and set a due date so everyone knows when payment is expected." },
  { id: "reminders", title: "Late payment reminders", body: "When an invoice passes its due date, send a polite reminder. Mention the invoice number and the amount. A late payment fee can be added if your terms allow it." },
  { id: "tax", title: "Setting tax rates", body: "Tax is applied to the subtotal after all line items are added. Set the rate per invoice, because different clients and services can be taxed differently." },
  { id: "bookings", title: "Taking bookings online", body: "Clients pick a service and a free time. Double bookings are prevented, and cancelling an appointment puts the time back on offer." },
  { id: "status", title: "Publishing a status page", body: "Show customers which services are up. Each check records a response time, and the page shows uptime for the last 24 hours." },
];

const index = new SearchIndex({ fields: { title: 2, body: 1 } });
for (const { id, title, body } of ARTICLES) index.add(id, { title, body });

const query = process.argv.slice(2).join(" ") || "late payment";
const hits = index.search(query);

console.log(`${hits.length} result${hits.length === 1 ? "" : "s"} for: ${query}\n`);
for (const hit of hits) {
  const article = ARTICLES.find((candidate) => candidate.id === hit.id);
  if (!article) continue;
  console.log(`${hit.score.toFixed(2)}  ${mark(snippet(article.title, query))}`);
  console.log(`      ${mark(snippet(article.body, query, 100))}\n`);
}
