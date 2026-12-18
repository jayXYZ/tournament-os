import { createRoot } from "react-dom/client";
import { TournamentPublicResults } from "@/components/tournament-public-results";
import { StandingsList } from "@/components/player-controller/standings-list";
import "@/styles/app.css";

const root = createRoot(document.getElementById("root"));
window.renderField = (size, roundNumber = 1) => {
  window.roundNumber = roundNumber;
  window.size = size;
  root.render(
    <>
      {window.playerView ? (
        <StandingsList tournamentId="test" />
      ) : (
        <TournamentPublicResults
          publicCode="test"
          lifecycle="in_progress"
          publication={{ pairings: true, standings: true }}
        />
      )}
      <a href="#root">After results</a>
    </>,
  );
};
window.renderField(window.size);
