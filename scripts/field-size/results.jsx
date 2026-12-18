import { createRoot } from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { TournamentPublicResults } from "../../apps/web/src/components/tournament-public-results";
import "../../apps/web/src/styles/app.css";

const { url, publicCode } = window.field;
createRoot(document.getElementById("root")).render(
  <ConvexProvider client={new ConvexReactClient(url)}>
    <TournamentPublicResults
      lifecycle="in_progress"
      publicCode={publicCode}
      publication={{ pairings: true, standings: true }}
    />
  </ConvexProvider>,
);
