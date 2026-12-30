import {
  BracketOverlay,
  CardOverlay,
  CommentaryOverlay,
  DeckOverlay,
  MatchOverlay,
  StandingsOverlay,
  TemplateOverlay,
  TimerOverlay,
  palettes,
  themePalette,
  useLook,
} from "@paper-pairings/broadcast-renderer";
import { Component, useEffect, useRef, useState } from "react";

import { openOutput, readSaved } from "./output";
import { reportError } from "./report-error";
import type {
  BracketData,
  CardData,
  CommentaryData,
  DeckData,
  MatchData,
  Palette,
  StandingsData,
  TemplateData,
  TimerData,
} from "@paper-pairings/broadcast-renderer";
import type { ConvexClient } from "convex/browser";
import type { ReactNode } from "react";
import type { Opened } from "./output";
import type { OutputRoute } from "./route";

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
  const [opened, setOpened] = useState<Opened | null>();
  const output = useRef<ReturnType<typeof openOutput>>(null);
  useEffect(() => {
    output.current = openOutput(client, route, setOpened);
    return output.current.close;
  }, [client, route]);
  const [saved] = useState(() => readSaved(route)?.look ?? null);
  const look = useLook(opened?.look ?? null, saved);
  useEffect(() => {
    if (look) output.current?.keepLook(look.value);
  }, [look]);
  if (!opened || !look)
    return guides ? (
      <Notice>
        {opened === null
          ? "This link was replaced or belongs to another output. Copy it again from the broadcast page."
          : "Connecting…"}
      </Notice>
    ) : null;
  const { data } = opened;
  return (
    <Blank look={look} opened={opened}>
      {look.value.kind === "template" ? (
        <TemplateOverlay
          layers={look.value.layers}
          loaded={look.loaded}
          shows={{ kind: route.kind, data } as TemplateData}
        />
      ) : (
        <BuiltIn
          data={data}
          guides={guides}
          kind={route.kind}
          palette={
            look.value.kind === "theme"
              ? themePalette(look.value, look.loaded)
              : palettes[data.palette]
          }
        />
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

function BuiltIn({
  data,
  guides,
  kind,
  palette,
}: {
  data: Opened["data"];
  guides: boolean;
  kind: OutputRoute["kind"];
  palette: Palette;
}) {
  switch (kind) {
    case "match":
      return (
        <MatchOverlay
          data={data as MatchData}
          guides={guides}
          palette={palette}
        />
      );
    case "timer":
      return <TimerOverlay data={data as TimerData} palette={palette} />;
    case "commentary":
      return (
        <CommentaryOverlay data={data as CommentaryData} palette={palette} />
      );
    case "standings":
      return (
        <StandingsOverlay data={data as StandingsData} palette={palette} />
      );
    case "bracket":
      return <BracketOverlay data={data as BracketData} palette={palette} />;
    case "deck":
      return <DeckOverlay data={data as DeckData} palette={palette} />;
    case "card":
      return <CardOverlay data={data as CardData} palette={palette} />;
  }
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
// tries again with the next update or look.
class Blank extends Component<
  { children: ReactNode; look: unknown; opened: Opened },
  { look: unknown; opened: Opened | null; failed: boolean }
> {
  state = { look: null, opened: null, failed: false };
  static getDerivedStateFromProps(
    { look, opened }: { look: unknown; opened: Opened },
    state: { look: unknown; opened: Opened | null },
  ) {
    return opened === state.opened && look === state.look
      ? null
      : { look, opened, failed: false };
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
