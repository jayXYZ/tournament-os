import { chromium } from "@playwright/test";
import { mount } from "./harness.mjs";

// Main-thread cost of showing each list with 2,048 players, at a quarter of
// this computer's speed. Compare two revisions on the same idle machine.
const views = {
  standings: null,
  matches: null,
  meeting: null,
  draft: null,
  decklists: 'button[aria-haspopup="dialog"]',
  missing: "summary",
  flagged: "summary",
};
const browser = await chromium.launch();

async function measure(view, opener) {
  const page = await mount(browser, { width: 390, height: 844 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const totals = async () => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    const at = (name) => metrics.find((metric) => metric.name === name).value;
    return {
      task: at("TaskDuration"),
      layout: at("LayoutDuration") + at("RecalcStyleDuration"),
    };
  };
  await page.evaluate(() => (window.size = 2048));
  if (opener) await page.evaluate((name) => window.show(name), view);
  await page.waitForTimeout(100);
  const before = await totals();
  const longestFrame = await page.evaluate(
    async ([name, selector]) => {
      let last = performance.now();
      let longest = 0;
      if (selector) document.querySelector(selector).click();
      else window.show(name);
      for (let i = 0; i < 40; i++) {
        await new Promise(requestAnimationFrame);
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
      }
      return longest;
    },
    [view, opener],
  );
  const after = await totals();
  const elements = await page.evaluate(
    () => document.querySelectorAll("body *").length,
  );
  await page.close();
  return {
    elements,
    "task ms": (after.task - before.task) * 1000,
    "layout ms": (after.layout - before.layout) * 1000,
    "longest frame ms": longestFrame,
  };
}

const median = (values) => values.sort((a, b) => a - b)[values.length >> 1];
const table = {};
for (const [view, opener] of Object.entries(views)) {
  await measure(view, opener); // Warm up.
  const runs = [];
  for (let i = 0; i < 5; i++) runs.push(await measure(view, opener));
  table[view] = Object.fromEntries(
    Object.keys(runs[0]).map((key) => [
      key,
      Math.round(median(runs.map((run) => run[key]))),
    ]),
  );
}
console.table(table);
await browser.close();
