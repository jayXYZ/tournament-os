# Tournament timeline model

The Overview page and its timeline are gone. What remains is the model behind
the advance control.

Completed: the phases' slot layout (`phaseSlots`), the between-rounds target
(`betweenRoundTarget`), and the advance control's label, title, and selection
reset (`advanceAction`) live in the pure
`apps/web/src/components/organizer-workspace/tournament-manager/progression-timeline.ts`
module, covered by `progression-timeline.test.ts` (plain vitest, no
rendering).

`tournament-progress-bar.tsx` renders those answers and wires the advance
action's icon and mutation. Conventions for further timeline work:

- Round numbering and progression readiness stay with the backend
  (`model/phases.ts` `phaseTimelines`, `model/nextStep.ts`). The module only
  shapes the board's projection into nodes; do not re-derive either rule
  client-side.
- The advance control's copy comes from `describeNextStep` (`next-step.ts`)
  through `advanceAction`. A second advance surface should call
  `advanceAction` rather than re-implement it. A round that can't end yet is
  labeled by `waitingOnTables`, which the Pairings filter shares.

Several views subscribe to `getPairingsBoard`. Consolidating them
through a context hook is optional; Convex already deduplicates identical
subscriptions.
