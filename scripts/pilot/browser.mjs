import { resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { chromium, expect } from "@playwright/test";
import { build } from "vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
export async function browse({ url, token }, run) {
  const [bundle] = await build({
    root: resolve("apps/web"),
    configFile: false,
    envFile: false,
    logLevel: "error",
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env.VITE_CONVEX_URL": JSON.stringify(url),
    },
    plugins: [tailwindcss(), react()],
    resolve: {
      alias: [
        {
          find: "@/components/account-setup",
          replacement: resolve("scripts/pilot/adapters.js"),
        },
        { find: "@", replacement: resolve("apps/web/src") },
        {
          find: /^@(clerk\/tanstack-react-start|tanstack\/react-start)(\/server)?$/,
          replacement: resolve("scripts/pilot/adapters.js"),
        },
      ],
    },
    build: {
      write: false,
      lib: { entry: resolve("scripts/pilot/entry.jsx"), formats: ["es"] },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const errors = [];
  const browser = await chromium.launch();
  console.log(browser.version());
  const origin = "http://127.0.0.1:49723";
  async function open(userId, path, reconnect = !userId) {
    const page = await browser.newPage({
      baseURL: origin,
      timezoneId: "America/New_York",
      serviceWorkers: "block",
    });
    await page.context().grantPermissions(["local-network-access"], { origin });
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => errors.push(e));
    await page.addInitScript(
      (session) => {
        window.session = session;
        // Chromium's offline emulation can leave an established socket alive.
        // Retain only this page's local sync socket for a forced disconnect.
        if (session.reconnect) {
          window.WebSocket = class extends WebSocket {
            constructor(...args) {
              super(...args);
              if (this.url.endsWith("/sync"))
                window.disconnect = () => this.close();
            }
          };
        }
      },
      { userId, token: token(userId), reconnect },
    );
    await page.route("**/*", (route) => {
      const request = route.request();
      if (request.url().startsWith(url + "/")) return route.continue();
      if (!request.url().startsWith(origin + "/")) return route.abort();
      if (request.url() === origin + "/entry.js")
        return route.fulfill({
          contentType: "text/javascript",
          body: bundle.output.find((o) => o.isEntry).code,
        });
      return route.fulfill({
        contentType: "text/html",
        headers: {
          "Content-Security-Policy": `connect-src ${url} ${url.replace("http:", "ws:")}`,
        },
        body: '<!doctype html><script type="module" src="/entry.js"></script>',
      });
    });
    await page.addInitScript(
      (css) =>
        document.addEventListener("DOMContentLoaded", () => {
          const style = document.createElement("style");
          style.textContent = css;
          document.head.append(style);
        }),
      bundle.output
        .filter((o) => o.fileName.endsWith(".css"))
        .map((o) => o.source)
        .join("\n"),
    );
    if (path) await page.goto(path);
    return page;
  }
  try {
    await run(open);
    if (errors.length)
      throw new AggregateError(errors, "Uncaught errors in the browser");
  } finally {
    await browser.close();
  }
}
// Runs in the page. Keeps each distinct player alert, including ones that
// fade: toasts, and the ones only read out because Match is on screen.
export function watchAlerts() {
  window.announced = [];
  let last = "";
  new MutationObserver(() => {
    const text =
      [
        ...document.querySelectorAll(
          '[data-testid^="player-alert-"][data-removed=false] [data-title], [role=status][aria-atomic=true].sr-only',
        ),
      ]
        .map((node) => node.textContent)
        .find(Boolean) ?? "";
    if (text !== last && text) window.announced.push(text);
    last = text;
  }).observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributeFilter: ["data-removed"],
  });
}
export async function print(page, format, size = "Letter", held = true) {
  const button = (root, name) =>
    root.getByRole("button", { name, exact: true });
  await button(page, "Print").click();
  const modal = page.getByRole("dialog", { name: "Print preview" });
  if (format !== "Standings") {
    // Wait for the query before asserting the absence of the held banner.
    await modal.getByRole("radio", { name: format }).check();
    await expect(modal.getByText(/Pairings are held/)).toBeVisible({
      visible: held,
    });
  }
  await page.evaluate(() => (window.printReady = false));
  await button(modal, "Print").click();
  await page.waitForFunction(() => window.printReady);
  const pdf = await page.pdf({ format: size, printBackground: true });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.keyboard.press("Escape");
  await expect(modal).toBeHidden();
  return execFileSync("pdftotext", ["-layout", "-", "-"], {
    input: pdf,
    encoding: "utf8",
  }).replace(/ +/g, " ");
}
