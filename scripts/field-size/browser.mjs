import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { build } from "vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";

// Bundle the real public results component and CSS, without the app shell,
// Clerk or any local Vite environment. No dev server or persisted profile.
async function bundle() {
  const [result] = await build({
    root: resolve("apps/web"),
    configFile: false,
    envFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [tailwindcss(), react()],
    resolve: { alias: { "@": resolve("apps/web/src") } },
    build: {
      write: false,
      lib: {
        entry: resolve("scripts/field-size/results.jsx"),
        formats: ["es"],
      },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  return result.output;
}

export async function browserCheck(url, publicCode, size, rounds) {
  const output = await bundle();
  const browser = await chromium.launch();
  try {
    for (const theme of ["light", "dark"]) await checkTheme(theme);
  } finally {
    await browser.close();
  }

  async function checkTheme(theme) {
    const page = await browser.newPage({
      viewport: { width: 360, height: 740 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error));
    const session = await page.context().newCDPSession(page);
    async function accessible(role) {
      const { nodes } = await session.send("Accessibility.getFullAXTree");
      return nodes.filter((node) => !node.ignored && node.role.value === role);
    }
    await page.route("**/*", (route) => route.abort());
    await page.setContent(
      `<!doctype html><html class="${theme}"><body><main id="root"></main><a href="#root">After results</a></body></html>`,
    );
    await page.evaluate(
      (info) => {
        window.field = info;
      },
      { url, publicCode },
    );
    await page.addStyleTag({
      content: output.find((o) => o.fileName.endsWith(".css")).source,
    });
    await page.addScriptTag({
      type: "module",
      content: output.find((o) => o.isEntry).code,
    });
    const key = (k) => page.keyboard.press(k);
    async function tabThroughPanel() {
      await key("Tab");
      if (
        await page
          .getByRole("tabpanel")
          .evaluate((el) => el === document.activeElement)
      )
        await key("Tab");
    }
    const fits = async () =>
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(360);
    const tab = (name) => page.getByRole("tab", { name });
    const search = page.getByRole("searchbox", { name: "Find a player" });
    // Over 100 matches, only those near the view are on the page. Each still
    // gives its place in the whole round.
    const matches = page.getByRole("listitem");
    async function expectMatches(count) {
      if (count <= 100) return expect(matches).toHaveCount(count);
      const total = String(count);
      await expect(matches.last()).toHaveAttribute("aria-posinset", total);
      await expect(matches.last()).toHaveAttribute("aria-setsize", total);
      expect(await matches.count()).toBeLessThan(100);
    }
    await expectMatches(rounds === 4 ? 4 : Math.ceil(size / 2));
    await fits();
    await key("Tab");
    await expect(tab("Matches")).toBeFocused();
    await tabThroughPanel();
    await expect(
      page.getByRole("button", { name: "Previous round" }),
    ).toBeFocused();
    await key("Enter");
    await expect(
      page.getByText(`${rounds - 1} of ${rounds} rounds`),
    ).toBeVisible();
    await expectMatches(Math.ceil(size / 2));
    await fits();
    await key("Tab");
    await expect(
      page.getByRole("button", { name: "Next round" }),
    ).toBeFocused();
    await key("Tab");
    await expect(search).toBeFocused();
    const name = "Player" + String(size).padStart(4, "0");
    await page.keyboard.type(name);
    await expect(page.getByRole("listitem")).toHaveCount(1);
    const [box] = await accessible("searchbox");
    expect(box.name.value).toBe("Find a player");
    expect(box.value.value).toBe(name);
    expect(await page.getByRole("listitem").ariaSnapshot()).toContain(name);
    await fits();
    for (
      let i = 0;
      i < 4 &&
      !(await tab("Matches").evaluate((el) => el === document.activeElement));
      i++
    )
      await key("Shift+Tab");
    await expect(tab("Matches")).toBeFocused();
    await key("ArrowRight");
    await expect(tab("Standings")).toBeFocused();
    const rows = page.getByRole("button");
    await expect(rows).toHaveCount(size);
    await tabThroughPanel();
    await expect(rows.first()).toBeFocused();
    await key("Space");
    await expect(rows.first()).toHaveAttribute("aria-expanded", "true");
    const buttons = await accessible("button");
    expect(buttons).toHaveLength(size);
    expect(buttons[0].name.value).toContain("OMW");
    expect(
      buttons[0].properties.find((p) => p.name === "expanded").value.value,
    ).toBe(true);
    expect(buttons.at(-1).name.value).toContain(String(size) + " Player");
    await expect(page.locator('ol button[tabindex="0"]')).toHaveCount(1);
    await key("End");
    await expect(rows.last()).toBeFocused();
    await key("Enter");
    await expect(rows.last()).toHaveAttribute("aria-expanded", "true");
    await expect(rows.last()).toBeInViewport({ ratio: 1 });
    const last = (await accessible("button")).at(-1);
    for (const state of ["focused", "expanded"]) {
      expect(last.properties.find((p) => p.name === state).value.value).toBe(
        true,
      );
    }
    await key("ArrowUp");
    await expect(rows.nth(size - 2)).toBeFocused();
    await key("Tab");
    await expect(
      page.getByRole("link", { name: "After results" }),
    ).toBeFocused();
    await key("Shift+Tab");
    await expect(rows.nth(size - 2)).toBeFocused();
    await key("Home");
    await expect(rows.first()).toBeFocused();
    await expect(rows.first()).toHaveAttribute("aria-expanded", "true");
    expect(errors).toEqual([]);
    await fits();
    console.log(
      "keyboard and accessibility tree",
      browser.version(),
      size,
      theme,
    );
    await page.close();
  }
}
