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
    },
  });
  return result.output;
}

export async function browserCheck(url, publicCode, size, rounds) {
  const output = await bundle();
  const browser = await chromium.launch();
  try {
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
      '<!doctype html><html><body><main id="root"></main></body></html>',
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
    await expect(page.getByRole("listitem")).toHaveCount(
      rounds === 4 ? 4 : Math.ceil(size / 2),
    );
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
    await expect(page.getByRole("listitem")).toHaveCount(Math.ceil(size / 2));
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
    for (let i = 1; i < size; i++) await key("Tab");
    await expect(rows.last()).toBeFocused();
    await key("Enter");
    await expect(rows.last()).toHaveAttribute("aria-expanded", "true");
    expect(errors).toEqual([]);
    await fits();
    console.log("keyboard and accessibility tree", browser.version(), size);
  } finally {
    await browser.close();
  }
}
