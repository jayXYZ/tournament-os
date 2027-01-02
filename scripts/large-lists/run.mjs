import { chromium, expect, webkit } from "@playwright/test";
import { mount } from "./harness.mjs";

// Full-field lists that keep only the rows near the view on the page. Each must
// still scroll to its end, take Tab through every row and keep focus.
const SIZE = 2048;
const VIEWPORT = { width: 390, height: 844 };

async function open(browser, view, press) {
  const page = await mount(browser, VIEWPORT);
  await page.evaluate(([v, size]) => window.show(v, size), [view, SIZE]);
  await press?.(page);
  return page;
}
const tab = (page, back = false) =>
  // WebKit on macOS only tabs to buttons with Option held.
  page.keyboard.press(
    (back ? "Shift+" : "") +
      (page.context().browser().browserType() === webkit &&
      process.platform === "darwin"
        ? "Alt+Tab"
        : "Tab"),
  );

// Rows never overlap, leave a gap or change place as they are measured.
async function expectContiguous(list) {
  await expect
    .poll(() =>
      list.evaluate((ul) => {
        const rows = [...ul.querySelectorAll(":scope > li")].map((li) => ({
          index: Number(li.dataset.index),
          ...li.getBoundingClientRect().toJSON(),
        }));
        return rows.every((row, i) => {
          const above = rows[i - 1];
          return (
            above?.index !== row.index - 1 ||
            Math.abs(above.bottom - row.top) < 1.5
          );
        });
      }),
    )
    .toBe(true);
}

async function checkMatches(browser) {
  const page = await open(browser, "matches");
  const list = page.locator("ul").first();
  const rows = list.locator(":scope > li");
  const row = (name) => rows.filter({ hasText: new RegExp(`${name}(?!\\d)`) });
  await expect(row("Player 1")).toBeInViewport();
  // The first 100 rows show until the windowed list has loaded.
  await expect(rows.last()).toHaveAttribute("aria-posinset", "1024");
  await expect(rows.last()).toHaveAttribute("aria-setsize", "1024");
  expect(await rows.count()).toBeLessThan(60);
  await expectContiguous(list);
  const height = () => page.evaluate(() => document.body.scrollHeight);
  const before = await height();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
  await expectContiguous(list);
  // Long names near the end can add a little height as they are measured.
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(row("Player 2048")).toBeInViewport({ timeout: 300 });
  }).toPass({ timeout: 5000 });
  await expectContiguous(list);
  expect(Math.abs((await height()) / before - 1)).toBeLessThan(0.1);
  expect(await rows.count()).toBeLessThan(60);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    VIEWPORT.width,
  );
  // Search reaches a match that is not on the page, and back.
  await page.getByRole("searchbox").fill("Player 1500");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Player 1500");
  await page.getByRole("searchbox").fill("");
  await expect(rows.last()).toHaveAttribute("aria-setsize", "1024");
  await expectContiguous(list);
  return page;
}

// A list whose rows each hold `stops` buttons, inside its own scroll box.
async function checkTabs(browser, view, press, stops) {
  const page = await open(browser, view, press);
  const list = page.locator("li[data-index]").first().locator("..");
  const rows = list.locator(":scope > li");
  await expect(rows.last()).toHaveAttribute("aria-setsize", String(SIZE));
  expect(await rows.count()).toBeLessThan(60);
  await expectContiguous(list);
  const focused = () =>
    page.evaluate(() => {
      const row = document.activeElement.closest("li[data-index]");
      return row ? Number(row.dataset.index) : null;
    });
  // Further than the rows rendered at first.
  await rows.first().getByRole("button").first().focus();
  for (let press = 1; press <= 40 * stops; press++) {
    await tab(page);
    expect(await focused()).toBe(Math.floor(press / stops));
  }
  await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
  // Scrolling away keeps the focused row, and Tab carries on from it.
  await list.locator("..").evaluate((box) => (box.scrollTop = 50_000));
  await expect.poll(() => rows.count()).toBeLessThan(60);
  await page.waitForTimeout(200);
  expect(await focused()).toBe(40);
  await tab(page);
  expect(await focused()).toBe(stops === 1 ? 41 : 40);
  await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
  // The last row is the first stop on the way back in.
  await rows.last().getByRole("button").last().focus();
  await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
  expect(await focused()).toBe(SIZE - 1);
  await tab(page, true);
  expect(await focused()).toBe(stops === 1 ? SIZE - 2 : SIZE - 1);
  await expectContiguous(list);
  return page;
}

async function checkMeeting(browser) {
  const page = await open(browser, "meeting");
  const rows = page.getByRole("table").locator("tbody tr");
  await expect(rows).toHaveCount(100);
  await expect(page.getByText("Page 1 of 11")).toBeVisible();
  await page.getByRole("searchbox").fill("player 2048");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("1024");
  return page;
}

async function checkDraft(browser) {
  const page = await open(browser, "draft");
  await expect(page.getByRole("heading", { name: /^Pod/ })).toHaveCount(256);
  await expect(page.locator("ol > li")).toHaveCount(SIZE);
  if (browser.browserType() === chromium)
    expect(await page.evaluate(() => window.find("Player 2048"))).toBe(true);
  await page.getByRole("heading", { name: "Pod 256" }).scrollIntoViewIfNeeded();
  const last = page.getByRole("button", { name: /^Player 2048/ });
  await last.focus();
  await expect(last).toBeInViewport({ ratio: 1 });
  return page;
}

const summary = (page) => page.locator("summary").click();
const checks = {
  matches: checkMatches,
  decklists: (b) =>
    checkTabs(
      b,
      "decklists",
      (page) => page.getByRole("button", { name: "Decklists" }).click(),
      1,
    ),
  missing: (b) => checkTabs(b, "missing", summary, 2),
  flagged: (b) => checkTabs(b, "flagged", summary, 2),
  meeting: checkMeeting,
  draft: checkDraft,
};
const started = Date.now();
await Promise.all(
  [chromium, webkit].map(async (engine) => {
    const browser = await engine.launch();
    try {
      await Promise.all(
        Object.entries(checks).map(async ([name, check]) => {
          const page = await check(browser);
          expect(page.errors).toEqual([]);
          await page.close();
          const seconds = ((Date.now() - started) / 1000).toFixed(1);
          console.log(engine.name(), browser.version(), name, seconds + "s");
        }),
      );
    } finally {
      await browser.close();
    }
  }),
);
