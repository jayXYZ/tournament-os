import "@fontsource-variable/instrument-sans/index.css";
import { ConvexClient } from "convex/browser";
import { createRoot } from "react-dom/client";

import { App, Notice } from "./app";
import { reportError } from "./report-error";
import { parseRoute } from "./route";

const FONT_WAIT_MS = 3000;

if (import.meta.env.PROD && "serviceWorker" in navigator)
  navigator.serviceWorker.register("/service-worker.js").catch(reportError);

// Text appears in its own font or not yet. The sample covers both font files.
async function font() {
  await Promise.race([
    document.fonts.load("600 48px 'Instrument Sans Variable'", "Ał"),
    new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS)),
  ]).catch(reportError);
}

async function start() {
  const route = parseRoute(location.pathname);
  const guides = new URLSearchParams(location.search).get("guides") === "1";
  // Setup help is read on a laptop or tablet too, where 1920 pixels do not fit.
  if (guides) {
    document.documentElement.style.overflow = "auto";
    document.body.style.overflow = "visible";
  }
  const root = createRoot(document.getElementById("root")!);
  if (!route) {
    if (guides) root.render(<Notice>This is not an output link.</Notice>);
    return;
  }
  const client = new ConvexClient(import.meta.env.VITE_CONVEX_URL, {
    unsavedChangesWarning: false,
  });
  await font();
  root.render(<App client={client} guides={guides} route={route} />);
}

start().catch(reportError);
