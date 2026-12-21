import { createRoot } from "react-dom/client";
import { TournamentPublicResults } from "@/components/tournament-public-results";
import { StandingsList } from "@/components/player-controller/standings-list";
import { StandingsReview } from "@/components/organizer-workspace/tournament-manager/standings-review";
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
if (window.staffReview) {
  window.roundNumber = 1;
  const round = { _id: "r1", roundNumber: 1, roundStatus: "completed" };
  const board = {
    phases: [{ rounds: [round] }],
    tournament: { lifecycle: "completed", standingsAudience: "registered" },
  };
  root.render(<StandingsReview board={board} roundId="r1" />);
} else window.renderField(window.size);
