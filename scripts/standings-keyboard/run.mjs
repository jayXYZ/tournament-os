import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build } from "vite";

// Build in memory without the app config, credentials, or a server.
const queries = resolve("scripts/standings-keyboard/queries.js");
const [bundle] = await build({
  root: resolve("apps/web"),
  configFile: false,
  envFile: false,
  logLevel: "error",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      "@": resolve("apps/web/src"),
      "@paper-pairings/core": queries,
      "convex/react": queries,
    },
  },
  build: {
    write: false,
    lib: {
      entry: resolve("scripts/standings-keyboard/fixture.jsx"),
      formats: ["es"],
    },
    rolldownOptions: { output: { codeSplitting: false } },
  },
});

async function mount(browser, size, playerView, dark, staffReview = false) {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e));
  await page.route("**/*", (route) => route.abort());
  await page.setContent(
    `<!doctype html><html class="${dark ? "dark" : ""}"
      style="--safe-top:24px;--safe-bottom:20px;--sticky-height:72px;--footer-height:80px">
      <body><main id="root" class="px-4 pb-24"></main></body></html>`,
  );
  await page.evaluate(
    (data) => {
      Object.assign(window, data);
    },
    { size, playerView, staffReview },
  );
  await page.addStyleTag({
    content: bundle.output.find((o) => o.fileName.endsWith(".css")).source,
  });
  await page.addScriptTag({
    type: "module",
    content: bundle.output.find((o) => o.isEntry).code,
  });
  return { page, errors, key: (k) => page.keyboard.press(k) };
}

async function checkReview(browser) {
  const { page, errors, key } = await mount(browser, 17, false, false, true);
  const opener = page.getByRole("button", { name: "Review standings" });
  await expect(opener).toBeVisible();
  await key("Tab");
  await expect(opener).toBeFocused();
  await key("Enter");
  const dialog = page.getByRole("dialog");
  const ranked = dialog
    .getByRole("list", { name: "Standings by rank" })
    .getByRole("button");
  const heading = dialog.getByRole("heading", {
    name: "Unranked profile records",
  });
  const last = dialog.getByText("Unranked 24", { exact: true });
  const preview = dialog.getByRole("region", { name: "Standings preview" });
  await expect(preview).toBeFocused();
  await key("Tab");
  await expect(ranked.first()).toBeFocused();
  await key("End");
  await expect(ranked.last()).toBeFocused();
  await expect(last).not.toBeInViewport();
  await key("PageDown");
  await key("Tab");
  await expect(heading).toBeInViewport();
  await expect(heading).toBeFocused();
  await key("End");
  await expect(last).toBeInViewport({ ratio: 1 });
  await key("Tab");
  await expect(
    dialog.getByRole("button", { name: "Close" }).first(),
  ).toBeFocused();
  await key("Escape");
  await expect(opener).toBeFocused();
  expect(errors).toEqual([]);
  console.log(browser.version(), "mixed standings review passed");
  await page.close();
}

async function check(browser, size, playerView, dark) {
  const { page, errors, key } = await mount(browser, size, playerView, dark);
  if (!playerView) {
    const tab = (name) => page.getByRole("tab", { name });
    await expect(tab("Matches")).toBeVisible();
    await key("Tab");
    await expect(tab("Matches")).toBeFocused();
    await key("Tab");
    await expect(page.getByRole("tabpanel")).toBeFocused();
    await key("Tab");
    const search = page.getByRole("searchbox", { name: "Find a player" });
    await expect(search).toBeFocused();
    await page.keyboard.type("Brook");
    await expect(page.getByRole("listitem")).toHaveCount(1);
    await expect(page.getByRole("listitem")).toContainText("Brook");
    await key("Shift+Tab");
    await key("Shift+Tab");
    await expect(tab("Matches")).toBeFocused();
    await key("ArrowRight");
    await expect(tab("Standings")).toBeFocused();
    await key("Tab");
    await expect(page.getByRole("tabpanel")).toBeFocused();
  }
  const list = page.getByRole("list", { name: "Standings by rank" });
  const rows = list.getByRole("button");
  await expect(rows).toHaveCount(size);
  await expect(page.getByText(/Home or End/)).toBeVisible();
  await key("Tab");
  await expect(rows.first()).toBeFocused();
  await expect(rows.first()).toHaveAccessibleDescription(
    /Page Up or Page Down/,
  );
  await key("PageDown");
  await expect(rows.nth(10)).toBeFocused();
  await expect(rows.nth(10)).toHaveAccessibleName(
    /^Rank 11 Player 11 0–0–1 1$/,
  );
  await key("PageUp");
  await expect(rows.first()).toBeFocused();
  await key("PageUp");
  await expect(rows.first()).toBeFocused();
  await key("Space");
  await expect(rows.first()).toHaveAttribute("aria-expanded", "true");
  await key("End");
  await expect(rows.last()).toBeFocused();
  await key("Enter");
  await expect(rows.last()).toHaveAttribute("aria-expanded", "true");
  await expect(rows.last()).toBeInViewport({ ratio: 1 });
  async function expectClearOfBars(row) {
    const box = await row.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(72);
    expect(box.y + box.height).toBeLessThanOrEqual(740 - 80);
  }
  await expectClearOfBars(rows.last());
  await expect(rows.last()).toHaveCSS("outline-width", "2px");
  await expect(list.locator('button[tabindex="0"]')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );

  const session = await page.context().newCDPSession(page);
  const { nodes } = await session.send("Accessibility.getFullAXTree");
  const roles = (role) =>
    nodes.filter((n) => !n.ignored && n.role.value === role);
  expect(roles("listitem")).toHaveLength(size);
  const buttons = roles("button");
  expect(buttons).toHaveLength(size);
  const property = (node, name) =>
    node.properties.find((p) => p.name === name)?.value.value;
  expect(property(buttons[0], "expanded")).toBe(true);
  expect(property(buttons[1], "expanded")).toBe(false);
  expect(buttons[1].name.value).toContain("Still active");
  const last = buttons.at(-1);
  expect(property(last, "focused")).toBe(true);
  expect(property(last, "expanded")).toBe(true);
  expect(last.name.value.includes("(you)")).toBe(playerView);
  expect(last.name.value).toContain(`Rank ${size} Player ${size}`);
  expect(last.name.value).toContain("0–0–1 1 OMW 50.0% · GW 50.0% · OGW 50.0%");
  expect(buttons[1].description.value).toBe("record 0–0–1, 1 match point");
  expect(last.description.value).toContain("Page Up or Page Down");
  expect(last.description.value).toContain("record 0–0–1, 1 match point");
  expect(last.description.value).toContain(
    "OMW, opponents’ match-win percentage 50.0%",
  );
  expect(last.description.value).toContain("GW, game-win percentage 50.0%");
  expect(last.description.value).toContain(
    "OGW, opponents’ game-win percentage 50.0%",
  );

  // Playoff results add labels above the focused rank, changing row heights.
  await page.evaluate(() => window.renderField(window.size, 2));
  await expect(rows.last()).toContainText("· GW 62.5% ·");
  await expect(rows.last()).toBeFocused();
  await expect(rows.last()).toHaveAttribute("aria-expanded", "true");
  await expect(rows.first()).toContainText("· GW 62.5% ·");
  await expect(rows.last()).toContainText("Eliminated");
  await expect(rows.last()).toHaveAccessibleName(
    /Eliminated.*0–0–2 2 OMW 50.0% · GW 62.5% · OGW 50.0%/,
  );
  await expect(rows.last()).toHaveAccessibleDescription(
    /record 0–0–2, 2 match points.*GW, game-win percentage 62.5%/,
  );
  await expectClearOfBars(rows.last());
  await key("ArrowDown");
  await expect(rows.last()).toBeFocused();
  await key("ArrowUp");
  await expect(rows.nth(size - 2)).toBeFocused();
  await expect(rows.nth(size - 2)).toHaveAccessibleName(
    new RegExp(`^Rank ${size - 1} Player ${size - 1} Eliminated`),
  );
  await key("Tab");
  await expect(page.getByRole("link", { name: "After results" })).toBeFocused();
  // Do not pull a reader back to standings when focus has left the list.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    window.renderField(window.size, 1);
  });
  await expect(rows.last()).toContainText("· GW 50.0% ·");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByRole("link")).toBeFocused();
  await key("Shift+Tab");
  await expect(rows.nth(size - 2)).toBeFocused();
  await expect(rows.nth(size - 2)).toHaveAccessibleDescription(/Home or End/);
  await key("PageDown");
  await expect(rows.last()).toBeFocused();
  await key("Space");
  await expect(rows.last()).toHaveAttribute("aria-expanded", "false");
  await key("Home");
  await key("ArrowUp");
  await expect(rows.first()).toBeFocused();
  await expect(rows.first()).toHaveAttribute("aria-expanded", "true");
  await expectClearOfBars(rows.first());
  // Exercise Chromium's text search on a row outside the Tab order.
  expect(await page.evaluate(() => window.find(`Player ${window.size}`))).toBe(
    true,
  );
  await page.evaluate(() => window.getSelection().removeAllRanges());
  await key("End");
  await expect(rows.last()).toBeFocused();
  await page.evaluate(() => window.renderField(3));
  await expect(rows).toHaveCount(3);
  await expect(rows.last()).toBeFocused();
  await key("Tab");
  await page.evaluate(() => window.renderField(1));
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole("link")).toBeFocused();
  await key("Shift+Tab");
  await expect(rows.first()).toBeFocused();
  await page.evaluate(() => window.renderField(0));
  await expect(list).toHaveCount(0);
  const empty = page.getByText("No players hold a placement.");
  await expect(empty).toBeVisible();
  await expect(empty).toBeFocused();
  await key("Tab");
  await expect(page.getByRole("link")).toBeFocused();
  await page.evaluate(() => window.renderField(3));
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole("link")).toBeFocused();
  await key("Shift+Tab");
  await expect(rows.first()).toBeFocused();
  await rows.nth(1).click();
  await expect(rows.nth(1)).toHaveAttribute("aria-expanded", "true");
  await expect(rows.nth(1)).toHaveAttribute("tabindex", "0");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
  await key("ArrowDown");
  await expect(rows.last()).toBeFocused();
  expect(errors).toEqual([]);
  console.log(
    browser.version(),
    size,
    playerView ? "player" : "public",
    dark ? "dark" : "light",
    "passed",
  );
  await page.close();
}

const browser = await chromium.launch();
try {
  await checkReview(browser);
  for (const size of [17, 2048]) {
    for (const playerView of [false, true]) {
      for (const dark of [false, true])
        await check(browser, size, playerView, dark);
    }
  }
} finally {
  await browser.close();
}
