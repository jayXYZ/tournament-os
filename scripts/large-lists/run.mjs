import { chromium, expect, webkit } from "@playwright/test";
import { mount } from "./harness.mjs";

// Full-field lists that skip the rows outside the view. Every row must still be
// on the page, reachable by Find, scrolling and Tab, and keep focus.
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

// Rows never overlap or leave a gap as they are drawn.
async function expectContiguous(list) {
  await expect
    .poll(() =>
      list.getByRole("listitem").evaluateAll((rows) => {
        // A skipped row can report a place it is not drawn in.
        const near = rows
          .filter((row) => row.checkVisibility({ contentVisibilityAuto: true }))
          .map((row) => row.getBoundingClientRect())
          .filter((box) => box.bottom > 0 && box.top < innerHeight);
        return near.every(
          (box, i) => !i || Math.abs(near[i - 1].bottom - box.top) < 1.5,
        );
      }),
    )
    .toBe(true);
}
// A group that can be skipped clips whatever a long name pushes past its edge.
async function expectUnclipped(page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const groups = [...document.querySelectorAll("*")].filter(
          (el) =>
            getComputedStyle(el).contentVisibility === "auto" &&
            el.firstElementChild?.checkVisibility({
              contentVisibilityAuto: true,
            }),
        );
        return {
          drawn: groups.length > 0,
          clipped: groups.filter((el) => el.scrollWidth > el.clientWidth)
            .length,
        };
      }),
    )
    .toEqual({ drawn: true, clipped: 0 });
}
const skipsRows = (list) =>
  list.evaluate((el) =>
    [...el.children].some(
      (group) =>
        !group.lastElementChild.checkVisibility({
          contentVisibilityAuto: true,
        }),
    ),
  );

// A screen reader walks the rows in Chromium's accessibility tree and brings
// each into view. Reading on from the first row must reach the last with every
// next row offered before it is needed.
async function readToEnd(page, size) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  const { nodes } = await cdp.send("DOM.getFlattenedDocument", { depth: -1 });
  const ids = [];
  for (const { attributes = [], backendNodeId } of nodes) {
    const at = attributes.indexOf("aria-posinset");
    if (at >= 0) ids[attributes[at + 1]] = backendNodeId;
  }
  let read = 0;
  while (read < size) {
    const from = read;
    await expect(async () => {
      const tree = await cdp.send("Accessibility.getFullAXTree");
      const offered = new Set(
        tree.nodes
          .filter((node) => !node.ignored && node.role.value === "listitem")
          .map((node) => node.backendDOMNodeId),
      );
      while (read < size && offered.has(ids[read + 1])) read++;
      expect(read).toBeGreaterThan(from);
    }).toPass({ timeout: 5000 });
    await cdp.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: ids[read] });
  }
  await cdp.detach();
}

async function checkMatches(browser) {
  const page = await open(browser, "matches");
  const list = page.getByRole("list");
  const rows = list.getByRole("listitem");
  const row = (name) => rows.filter({ hasText: new RegExp(`${name}(?!\\d)`) });
  await expect(row("Player 1")).toBeInViewport();
  await expect(rows).toHaveCount(SIZE / 2);
  await expect.poll(() => skipsRows(list)).toBe(true);
  await expectContiguous(list);
  await expectUnclipped(page);
  const height = () => page.evaluate(() => document.body.scrollHeight);
  const before = await height();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
  await expectContiguous(list);
  // Long names near the end can add a little height as they are drawn.
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(row("Player 2048")).toBeInViewport({ timeout: 300 });
  }).toPass({ timeout: 5000 });
  await expectContiguous(list);
  expect(Math.abs((await height()) / before - 1)).toBeLessThan(0.1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    VIEWPORT.width,
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  if (browser.browserType() === chromium) {
    await readToEnd(page, SIZE / 2);
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await page.evaluate(() => window.find("Player 1999"))).toBe(true);
  }
  await page.getByRole("searchbox").fill("Player 1500");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Player 1500");
  await page.getByRole("searchbox").fill("");
  await expect(rows).toHaveCount(SIZE / 2);
  await page.evaluate(() => window.scrollTo(0, 0));
  // Past the width where the result moves up beside the names.
  await page.setViewportSize({ ...VIEWPORT, width: 660 });
  await expectUnclipped(page);
  return page;
}

// A list whose rows each hold `stops` buttons, inside its own scroll box.
async function checkTabs(browser, view, press, stops) {
  const page = await open(browser, view, press);
  const list = page.locator("[role=list]");
  const rows = list.getByRole("listitem");
  await expect(rows).toHaveCount(SIZE);
  await expect.poll(() => skipsRows(list)).toBe(true);
  const focused = () =>
    page.evaluate(
      () =>
        document.activeElement
          .closest("[role=listitem]")
          ?.getAttribute("aria-posinset") - 1,
    );
  await expectUnclipped(page);
  // Past the end of the first group.
  await rows.nth(20).getByRole("button").first().focus();
  for (let press = 1; press <= 40 * stops; press++) {
    await tab(page);
    expect(await focused()).toBe(20 + Math.floor(press / stops));
  }
  await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
  await expectContiguous(list);
  // Scrolling away keeps focus, and Tab carries on from it.
  await page.evaluate(() => {
    let box = document.activeElement;
    while (getComputedStyle(box).overflowY !== "auto") box = box.parentElement;
    box.scrollTop = 30_000;
  });
  await page.waitForTimeout(200);
  expect(await focused()).toBe(60);
  await tab(page);
  await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
  // The last row is the first stop on the way back in.
  await rows.last().getByRole("button").last().focus();
  await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
  await tab(page, true);
  expect(await focused()).toBe(stops === 1 ? SIZE - 2 : SIZE - 1);
  await expect(page.locator(":focus")).toBeInViewport({ ratio: 1 });
  return page;
}

// Flagged lists arrive a few at a time, sorted, so a row that has focus moves
// between groups and the list grows past the size worth skipping.
async function checkFlagged(browser) {
  const growing = await mount(browser, VIEWPORT);
  await growing.evaluate(() => window.show("flagged", 60));
  await summary(growing);
  const row = growing
    .locator("[role=listitem]")
    .filter({ hasText: /^Player 2(?!\d)/ });
  const grow = async (size) => {
    await growing.evaluate((n) => window.show("flagged", n), size);
    await expect(growing.locator("[role=listitem]")).toHaveCount(size);
  };
  const review = row.getByRole("button", { name: "Review" });
  await review.focus();
  for (const size of [96, 104, 160, SIZE, 96]) {
    await grow(size);
    await expect(review).toBeFocused();
  }
  // A dialog returns focus to its row even if the row moved meanwhile.
  const player = row.getByRole("button", { name: /^Player 2/ });
  await player.click();
  await expect(growing.getByRole("dialog")).toBeVisible();
  await grow(SIZE);
  await growing.keyboard.press("Escape");
  await expect(player).toBeFocused();
  await expect(player).toBeInViewport({ ratio: 1 });
  const keyboard = async () => {
    await review.focus();
    await growing.keyboard.press("Enter");
  };
  for (const openReview of [keyboard, () => review.click()]) {
    await openReview();
    await expect(growing.getByRole("dialog")).toBeVisible();
    await grow(160);
    await growing.keyboard.press("Escape");
    await expect(review).toBeFocused();
    await expect(review).toBeInViewport({ ratio: 1 });
    await grow(SIZE);
  }
  expect(growing.errors).toEqual([]);
  await growing.close();
  return checkTabs(browser, "flagged", summary, 2);
}

async function checkMeeting(browser) {
  const page = await open(browser, "meeting");
  const rows = page.getByRole("table").locator("tbody tr");
  await expect(rows).toHaveCount(100);
  await expect(page.getByText("Page 1 of 11")).toBeVisible();
  // A new page is read from its top, by Tab and by eye.
  await page.getByRole("button", { name: "Next" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Page 2 of 11")).toBeVisible();
  await expect(rows.first()).toBeInViewport();
  await tab(page);
  await expect(page.locator(":focus")).toHaveText(/^Player 201(?!\d)/);
  await page.getByRole("button", { name: "Previous" }).focus();
  await page.keyboard.press("Enter");
  await expect(rows.first()).toBeInViewport();
  await tab(page);
  await expect(page.locator(":focus")).toHaveText(/^Player 1(?!\d)/);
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
  await expectUnclipped(page);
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
  flagged: checkFlagged,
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
