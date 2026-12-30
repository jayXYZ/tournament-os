/// <reference types="vite/client" />

import { expect, test } from "vitest";

import { api, internal } from "./_generated/api";
import { UserError } from "./model/errors";
import { nameKey, requireAllowedName } from "./model/nameChecks";
import {
  approveOrganization,
  organizerIdentity,
  playerIdentity,
  rejection,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

test.each([
  "Vintage Faggots",
  "n1gger night",
  "Nïggers",
  "n.i.g.g.e.r",
  "F A G G O T",
  "Tranny Tuesday",
  "N\u200bigger Night", // zero-width space
  "Fa\u00adggot Fest", // soft hyphen
  "fa\u0301ggot",
  "𝓃𝒾𝑔𝑔𝑒𝓇",
  "Retard_Games",
  "Fag™",
])("the slur filter refuses %j", (name) => {
  expect(() => requireAllowedName(name, "Name")).toThrow(UserError);
});

// A wrong refusal leaves an organizer stuck, so these matter as much.
test.each([
  "Spice Rack Games",
  "Raccoon City Commander",
  "Conspicuous Consumption",
  "Fire Retardant League",
  "Niger Open",
  "Nigeria Championship",
  "Rio Negro Games",
  "Scunthorpe Modern",
  "Fagin's Tavern",
  "Van Dyke Cards",
  "Chink in the Armor",
  "Pakistan Nationals",
  "Kill the Dickens",
  "Damnation Sealed",
  "Kike's Cards",
  "Spic & Span Sealed",
  "Spic-and-Span Sealed",
  "Fun I.G.G.E.R.",
  "Pokémon Night",
  "日本ゲーム",
])("the slur filter allows %j", (name) => {
  expect(() => requireAllowedName(name, "Name")).not.toThrow();
});

test("lookalike names share a key and different names do not", () => {
  const key = nameKey("Wizards of the Coast");
  for (const lookalike of [
    "WIZARDS  OF THE COAST!",
    "W1zards of the C0ast",
    "Wіzаrds of the Cоast", // Cyrillic і, а and о
    "Wizzards of the Coast",
    "Wízards-of-the-Coast",
    "Wizards of the Coast™",
  ])
    expect(nameKey(lookalike)).toBe(key);
  expect(nameKey("Wizards of the Post")).not.toBe(key);
  expect(nameKey("日本ゲーム")).not.toBe(nameKey("日本カード"));
});

test("every name an organizer publishes goes through the slur filter", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const name = "Faggot Fest";
  const startDate = Date.now() + 86_400_000;
  const refused = async (call: Promise<unknown>) =>
    expect(((await rejection(call)) as UserError).data).toMatch(/not allowed/);

  await refused(
    owner.mutation(api.organizations.createOrganizerOrganization, { name }),
  );
  await refused(
    owner.mutation(api.organizations.updateProfile, { organizationId, name }),
  );
  const tournament = {
    organizationId,
    name: "Friday Night",
    startDate,
    playerCapacity: 8,
    format: "standard" as const,
    phases: [
      { phaseOrder: 1, phaseRoundMode: "fixed" as const, phaseTotalRounds: 3 },
    ],
  };
  await refused(
    owner.mutation(api.tournaments.lifecycle.createTournamentWithPhases, {
      ...tournament,
      name,
    }),
  );
  const tournamentId = await owner.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    tournament,
  );
  await refused(
    owner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
      tournamentId,
      name,
    }),
  );
  await refused(
    owner.mutation(api.conventions.lifecycle.createConvention, {
      organizationId,
      name,
      startDate,
      endDate: startDate + 86_400_000,
      playerCapacity: 100,
    }),
  );
  const conventionId = await owner.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Winter Con",
      startDate,
      endDate: startDate + 86_400_000,
      playerCapacity: 100,
    },
  );
  await refused(
    owner.mutation(api.conventions.lifecycle.updateConventionSetup, {
      conventionId,
      name,
    }),
  );
  await refused(
    owner.mutation(api.conventions.ticketTypes.createTicketType, {
      conventionId,
      name,
      priceCents: 0,
    }),
  );
  const [{ _id: ticketTypeId }] = await owner.query(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId, now: Date.now() },
  );
  await refused(
    owner.mutation(api.conventions.ticketTypes.updateTicketType, {
      ticketTypeId,
      name,
      priceCents: 0,
    }),
  );
});

test("the review queue warns about known brands and approved lookalikes", async () => {
  const t = createConvexTest();
  const create = async (number: number, name: string) =>
    (
      await t
        .withIdentity(playerIdentity(number))
        .mutation(api.organizations.createOrganizerOrganization, { name })
    ).organizationId;
  const warnings = async () =>
    (await t.query(internal.organizationReviews.listPending, {})).map(
      (request) => [request.name, request.warnings],
    );

  const first = await create(1, "Main Street Games");
  await create(2, "Official W1zards of the Coast");
  await create(3, "MTG Night");
  await create(4, "Smtgames");
  await create(6, "Kike's Cards");
  await create(7, "M.T.G. at P@X");
  await create(8, "K1ke Cards");
  await create(9, "Magic Is Fun");
  expect(await warnings()).toEqual([
    ["Main Street Games", []],
    ["Official W1zards of the Coast", ["Resembles Wizards of the Coast"]],
    ["MTG Night", ["Contains MTG"]],
    ["Smtgames", []],
    ["Kike's Cards", ["Contains a word that can be a slur: Kike"]],
    ["M.T.G. at P@X", ["Contains MTG", "Contains PAX"]],
    ["K1ke Cards", ["Contains a word that can be a slur: Kike"]],
    ["Magic Is Fun", []],
  ]);

  const [, brand] = await t.query(internal.organizationReviews.listPending, {});
  expect(
    await t.query(internal.organizationReviews.requestText, {
      organizationId: brand.organizationId,
      request: brand.request,
    }),
  ).toContain("\nCheck: Resembles Wizards of the Coast\n");

  await approveOrganization(t, first);
  await create(5, "Maín Street Game5");
  expect((await warnings()).at(-1)).toEqual([
    "Maín Street Game5",
    ["Looks the same as an approved organization"],
  ]);

  // Its own approved name is not a lookalike of itself.
  await t
    .withIdentity(playerIdentity(1))
    .mutation(api.organizations.updateProfile, {
      organizationId: first,
      name: "MAIN STREET GAMES",
    });
  expect((await warnings()).at(-1)).toEqual(["MAIN STREET GAMES", []]);
});
