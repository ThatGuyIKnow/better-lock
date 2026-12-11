import { $ } from "./dom.js";
const strunk = "https://www.gutenberg.org/files/37134/37134-h/37134-h.htm";
const franklin = "https://www.gutenberg.org/files/43855/43855-h/43855-h.htm";
const quotes = [
  ["Omit needless words.", "William Strunk Jr.", strunk + "#Rule_13"],
  ["Use the active voice.", "William Strunk Jr.", strunk + "#Rule_10"],
  ["Put statements in positive form.", "William Strunk Jr.", strunk + "#Rule_11"],
  ["Keep related words together.", "William Strunk Jr.", strunk + "#Rule_16"],
  ["Vigorous writing is concise.", "William Strunk Jr.", strunk + "#Rule_13"],
  ["Lost time is never found again.", "Poor Richard", franklin],
  ["Many a little makes a mickle.", "Poor Richard", franklin + "#Page_23"],
  ["A small leak will sink a great ship.", "Poor Richard", franklin + "#Page_23"],
];
const quoteCalendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: $("keeper-panel").dataset.zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
let lastQuoteDate;
export function updateDailyQuote() {
  const date = quoteCalendar.format(new Date());
  if (date === lastQuoteDate) return;
  lastQuoteDate = date;
  const day = Date.parse(date + "T00:00:00Z") / 86400000;
  const order = quotes.slice();
  let seed = Math.floor(day / order.length) + 1;
  for (let i = order.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((seed / 4294967296) * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const [line, author, source] = order[day % order.length];
  $("daily-quote").textContent = "“" + line + "”";
  $("quote-source").textContent = author;
  $("quote-source").href = source;
}
