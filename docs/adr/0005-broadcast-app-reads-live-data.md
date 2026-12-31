# Broadcast overlays are a separate app that reads live tournament data

Decided 2026-12-29. The [F31 plan](../plans/features/F31-broadcast-overlays.md)
covers delivery, and phase 1 is built.

OBS browser sources load from `apps/broadcast`, a static client-only app on its
own subdomain. The control desk stays in `apps/web`, and the native life tracker
will feed life totals (phase 2). All three share the Convex deployment. A route inside
`apps/web` would have needed exceptions to its Clerk calls, providers, global
styles, printed error pages and bundle budgets. A second Vercel project costs
less than keeping those exceptions working. It never runs `convex deploy`.

A Broadcast belongs to the organization, not the tournament, so OBS scenes and
their URLs carry over between events. Each browser source has its own secret,
replaceable code in a separate table. Tournament documents reach players and the
public, so the codes cannot live there.

Broadcasts ignore a tournament's publication settings. A producer can show
private decklists, held pairings and unreleased standings. The owner accepts the
possible effect on competitive integrity in exchange for a better show. The desk
labels unreleased data but does not block it. The event page, Player View and
public results keep their release rules. Only organization members can operate a
broadcast, and they can already read all of this data. Email-shaped names are
still withheld.

A Live Game (life totals and games won) is never an official result and never
writes one. It is keyed by registration rather than by side of the table, so
swapping sides cannot move a score to the wrong player. Trackers send changes
tied to a match and a game, because a late total could overwrite a new game.

A Broadcast that follows no tournament can show an event typed in at the desk
(added 2026-12-31). The plan first left this to a test event with guest players,
which made someone who runs their event elsewhere build a roster and pairings to
show two names. A typed-in match uses the same Feature Table and Live Game. Its
two players are keyed by the place they were typed in, because they have no
registration. It is only possible without a tournament, so typed and live data
never mix on one Broadcast.

OBS keeps scenes, transitions and the choice of what viewers see. Desk changes
reach their source at once, with no preview and take step.
