import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { getFunctionName } from "convex/server";
import { getRouter } from "@/router";
import "@/styles/app.css";
const router = getRouter();
const client = router.options.context.convexClient;
window.connected = () => client.connectionState().isWebSocketConnected;
window.connections = () => client.connectionState().connectionCount;
const watch = client.watchQuery.bind(client);
client.watchQuery = (query, ...args) => {
  const result = watch(query, ...args);
  if (getFunctionName(query) === "tournaments/player:getMyCurrentMatch") {
    // Observe the page's own subscription and preserve its unsubscribe.
    const subscribe = result.onUpdate;
    result.onUpdate = (notify) =>
      subscribe(() => {
        const value = result.localQueryResult();
        window.live = {
          kind: value?.kind,
          match: value?.match,
          opponent: value?.opponent,
          time: performance.now(),
        };
        notify();
      });
  }
  return result;
};
window.print = () => {
  window.printReady = true;
};
createRoot(document).render(<RouterProvider router={router} />);
