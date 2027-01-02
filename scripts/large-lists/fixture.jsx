import { useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { PublicDecklists } from "@/components/public-decklists";
import { TournamentPublicResults } from "@/components/tournament-public-results";
import { DraftSeatingCard } from "@/components/organizer-workspace/tournament-manager/draft-seating-card";
import {
  DecklistReview,
  FlaggedDecklists,
  MissingDecklists,
} from "@/components/organizer-workspace/tournament-manager/decklist-review";
import { PlayerDialogProvider } from "@/components/organizer-workspace/tournament-manager/player/player-dialog";
import { PlayerMeetingCard } from "@/components/organizer-workspace/tournament-manager/player-meeting-card";
import "@/styles/app.css";

const results = (publication) => (
  <TournamentPublicResults
    publicCode="test"
    lifecycle="in_progress"
    publication={publication}
  />
);
// As the registrations page opens a review from either list.
function Inspected({ list: List, ...props }) {
  const [review, inspect] = useState(null);
  return (
    <>
      <List {...props} inspect={inspect} />
      {review && <DecklistReview {...review} close={() => inspect(null)} />}
    </>
  );
}
const views = {
  standings: () => results({ pairings: false, standings: true }),
  matches: () => results({ pairings: true, standings: false }),
  meeting: () => <PlayerMeetingCard phaseId="p1" meetingStatus="in_progress" />,
  draft: () => (
    <DraftSeatingCard
      phase={{ _id: "p1", phaseStatus: "active", draftStatus: "drafting" }}
      revision={1}
    />
  ),
  decklists: () => <PublicDecklists publicCode="test" />,
  missing: () => (
    <Inspected
      list={MissingDecklists}
      tournament={{ _id: "t1", lifecycle: "upcoming", format: "modern" }}
    />
  ),
  flagged: () => (
    <Inspected list={FlaggedDecklists} tournament={{ _id: "t1" }} />
  ),
};

const root = createRoot(document.getElementById("root"));
window.show = (view, size = window.size) => {
  window.size = size;
  flushSync(() =>
    root.render(
      <PlayerDialogProvider>
        <a href="#root">Before list</a>
        {views[view]()}
        <a href="#root">After list</a>
      </PlayerDialogProvider>,
    ),
  );
};
window.ready = true;
