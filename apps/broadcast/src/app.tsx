import { Component, useEffect, useState } from "react";

import { BracketOverlay } from "./bracket-overlay";
import { CardOverlay } from "./card-overlay";
import { CommentaryOverlay } from "./commentary-overlay";
import { DeckOverlay } from "./deck-overlay";
import { MatchOverlay } from "./match-overlay";
import { openOutput } from "./output";
import { reportError } from "./report-error";
import { StandingsOverlay } from "./standings-overlay";
import { TimerOverlay } from "./timer-overlay";
import type {
  BracketData,
  CardData,
  CommentaryData,
  DeckData,
  MatchData,
  OutputData,
  StandingsData,
  TimerData,
} from "./output";
import type { ReactNode } from "react";
import type { OutputRoute } from "./route";
import type { ConvexClient } from "convex/browser";

// Paints nothing until there is data, and never prints a message on air.
// ?guides=1 is the one place that explains an empty page.
export function App({
  client,
  guides,
  route,
}: {
  client: ConvexClient;
  guides: boolean;
  route: OutputRoute;
}) {
  const [data, setData] = useState<OutputData | null>();
  useEffect(() => openOutput(client, route, setData), [client, route]);
  if (!data)
    return guides ? (
      <Notice>
        {data === null
          ? "This link was replaced or belongs to another output. Copy it again from the broadcast page."
          : "Connecting…"}
      </Notice>
    ) : null;
  return (
    <Blank data={data}>
      {route.kind === "match" ? (
        <MatchOverlay data={data as MatchData} guides={guides} />
      ) : route.kind === "timer" ? (
        <TimerOverlay data={data as TimerData} />
      ) : route.kind === "commentary" ? (
        <CommentaryOverlay data={data as CommentaryData} />
      ) : route.kind === "standings" ? (
        <StandingsOverlay data={data as StandingsData} />
      ) : route.kind === "bracket" ? (
        <BracketOverlay data={data as BracketData} />
      ) : route.kind === "deck" ? (
        <DeckOverlay data={data as DeckData} />
      ) : (
        <CardOverlay data={data as CardData} />
      )}
      {guides && route.kind === "timer" && !(data as TimerData).clock && (
        <Notice>Connected. The clock appears when the event starts it.</Notice>
      )}
      {guides && route.kind === "card" && !(data as CardData).card && (
        <Notice>Connected. A card appears when the desk shows one.</Notice>
      )}
    </Blank>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <p
      style={{
        margin: 0,
        padding: 24,
        background: "#000",
        color: "#fff",
        font: "500 24px/1.4 sans-serif",
      }}
    >
      {children}
    </p>
  );
}

// A layout that fails goes blank rather than showing an error on stream, and
// tries again with the next update.
class Blank extends Component<
  { children: ReactNode; data: OutputData },
  { data: OutputData | null; failed: boolean }
> {
  state = { data: null, failed: false };
  static getDerivedStateFromProps(
    { data }: { data: OutputData },
    state: { data: OutputData | null },
  ) {
    return data === state.data ? null : { data, failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    reportError(error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
