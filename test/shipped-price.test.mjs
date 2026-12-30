import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { Script } from "node:vm";
import { parseHTML } from "linkedom";

const script = new Script(readFileSync(new URL("../index.js", import.meta.url), "utf8"));
const label = ".aliexpress-show-shipped-price";

// Exercise the script users paste into the console, against a fresh offline
// DOM. No browser account, requests, timers, or shopping cart are involved.
function gallery(rows) {
  const { document } = parseHTML('<html><body><main id="card-list"></main></body></html>');
  const list = document.querySelector("#card-list");
  for (const { id, price, shipping, nested, noPreview } of rows) {
    const card = document.createElement("article");
    card.className = "search-item-card-wrapper-gallery";
    card.innerHTML = '<div class="multi--price--test"></div>';
    card.firstElementChild.textContent = price;
    if (!noPreview) {
      const open = document.createElement("span");
      open.title = "See preview";
      open.addEventListener("click", () => {
        const preview = document.createElement("aside");
        preview.innerHTML = '<div class="dynamic-shipping-line"></div><div class="pdp-comp-price-current"></div><button aria-label="Close"></button>';
        preview.firstElementChild.textContent = shipping;
        preview.querySelector(".pdp-comp-price-current").textContent = price;
        preview.querySelector("button").addEventListener("click", () => preview.remove());
        document.body.appendChild(preview);
      });
      card.appendChild(open);
    }
    const entry = nested ? document.createElement("section") : card;
    if (nested) entry.appendChild(card);
    entry.id = id;
    list.appendChild(entry);
  }

  return {
    async run() {
      // All fixture previews appear synchronously. Give the script a turn to
      // consume its async waits; a missing required selector leaves a missing
      // label and fails the assertions rather than hanging the test runner.
      script.runInNewContext({ document, AbortController, requestAnimationFrame: () => 0,
        console: { log: () => undefined, error: () => undefined } });
      await setImmediate();
    },
    ids: () => [...list.children].map(el => el.id),
    labels: id => [...document.getElementById(id).querySelectorAll(label)].map(el => el.textContent),
  };
}

test("keep the threshold visible; sort direct and nested entries by confirmed total", async () => {
  const page = gallery([
    { id: "conditional", price: "AU$9.00", shipping: "Free shipping over AU$15.00", nested: true },
    { id: "high", price: "AU$12.00", shipping: "Shipping: AU$4.89", nested: true },
    { id: "skipped", price: "AU$1.00", noPreview: true },
    { id: "low", price: "AU$8.00", shipping: "Free shipping" },
  ]);
  // A second paste should replace previous labels, not add another copy.
  for (let i = 0; i < 2; i++) {
    await page.run();
    assert.deepEqual(page.ids(), ["low", "high", "conditional", "skipped"]);
    assert.deepEqual(page.labels("low"), ["Shipped: $8.00"]);
    assert.deepEqual(page.labels("high"), ["Shipped: $16.89"]);
    assert.deepEqual(page.labels("conditional"), ["Shipping cost unknown: Free shipping over AU$15.00"]);
    assert.deepEqual(page.labels("skipped"), []);
  }
});

test("recognize localized fixed fees without extracting numbers from prose", async () => {
  const samples = [
    ["25,00 zł", "Shipped: $26.50"],
    ["25 Kč", "Shipped: $26.50"],
    ["Shipping: €1.234,56", "Shipped: $1236.06"],
    ["Shipping: 2,50", "Shipped: $4.00"],
    ["Free shipping over 25 zł", "Shipping cost unknown: Free shipping over 25 zł"],
    ["2 to 5 Kč", "Shipping cost unknown: 2 to 5 Kč"],
    ["25 days", "Shipping cost unknown: 25 days"],
  ];
  const page = gallery(samples.map(([shipping], i) => ({ id: "p" + i, price: "1,50", shipping })));
  await page.run();
  samples.forEach(([, expected], i) => assert.deepEqual(page.labels("p" + i), [expected]));
});

test("equal displayed prices keep their order, including floating-point sums", async () => {
  const page = gallery([
    { id: "sum", price: "AU$1.10", shipping: "AU$2.20" },
    { id: "free", price: "AU$3.30", shipping: "Free shipping" },
    { id: "cheaper", price: "AU$3.29", shipping: "Free shipping" },
  ]);
  await page.run();
  assert.deepEqual(page.ids(), ["cheaper", "sum", "free"]);
  assert.deepEqual(page.labels("sum"), ["Shipped: $3.30"]);
  assert.deepEqual(page.labels("free"), ["Shipped: $3.30"]);
});

test("unknown totals remain last in incoming order, even for higher-price offers", async () => {
  const page = gallery([
    { id: "first", price: "AU$99.00", shipping: "Free shipping over AU$15.00" },
    { id: "invalid", price: "Price unavailable", shipping: "Free shipping" },
    { id: "second", price: "AU$1.00", shipping: "Calculated at checkout" },
    { id: "confirmed", price: "AU$7.00", shipping: "AU$3" },
  ]);
  await page.run();
  assert.deepEqual(page.ids(), ["confirmed", "first", "invalid", "second"]);
  assert.deepEqual(page.labels("first"), ["Shipping cost unknown: Free shipping over AU$15.00"]);
  assert.deepEqual(page.labels("invalid"), ["Shipped total unknown"]);
  assert.deepEqual(page.labels("second"), ["Shipping cost unknown: Calculated at checkout"]);
});
