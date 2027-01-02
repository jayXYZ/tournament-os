import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  fixtureRelease,
  fixtureCatalog,
  fixtureRows,
} from "../../shared/src/decklist.fixture";
import {
  previewJson,
  reviewAfter,
} from "@paper-pairings/shared/decklist-coverage";
import {
  nativeDecklistActions,
  previewDecklist,
} from "../../../apps/native/src/lib/decklist";
import { api, internal } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  registerPlayers,
  seedOrganizer,
} from "./specHelpers";
import { cardEntries } from "./model/scryfall";
import { createConvexTest } from "./specHelpers.runtime";

const lists = api.tournaments.decklists;
const setup = api.tournaments.lifecycle.updateTournamentSetup;
const legal = { maindeck: [{ name: "Island", quantity: 60 }], sideboard: [] };
const banned = {
  ...legal,
  sideboard: [{ name: "Badgermole Cub", quantity: 1 }],
};
const pasted = {
  ...banned,
  rawText: "Deck\n60 Island\nSideboard\n1 Badgermole Cub (TLA) 167",
};
const unknown = {
  ...legal,
  sideboard: [{ name: "Unknown name", quantity: 1 }],
};
beforeEach(() =>
  vi.useFakeTimers({
    now: Math.ceil(fixtureRelease.updatedAt / 60000) * 60000,
    toFake: ["Date"],
  }),
);
afterEach(() => vi.useRealTimers());

const json = previewJson(fixtureRows);
const release = {
  contentHash: createHash("sha256").update(json).digest("hex"),
  gzip: new Uint8Array(gzipSync(json)).buffer,
  ...fixtureRelease,
  source: "fixture",
  counts: [5459, 23003, 15371, 32427, 32445, 5375],
};
type Backend = ReturnType<typeof createConvexTest>;
// Only Date is fake, so scheduled work runs on real timers.
const settle = (t: Backend) => t.finishAllScheduledFunctions(() => {});
async function publishCards(
  t: Backend,
  rows = fixtureRows,
  next: Partial<typeof release> = {},
) {
  const generation = await t.mutation(internal.cardCatalog.stage, {
    entries: cardEntries(rows),
  });
  await t.mutation(internal.cardCatalog.publish, {
    ...release,
    ...next,
    generation,
  });
  await settle(t);
}
async function event(seed = true) {
  const t = createConvexTest(true);
  if (seed) await publishCards(t);
  const { organizationId } = await seedOrganizer(t, 999);
  const owner = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const other = t.withIdentity(playerIdentity(2));
  async function create() {
    const tournamentId = await owner.mutation(
      api.tournaments.lifecycle.createTournament,
      {
        organizationId,
        name: "Standard",
        startDate: Date.now(),
        playerCapacity: 16,
        format: "standard",
        decklistRequired: true,
      },
    );
    await owner.mutation(api.tournaments.lifecycle.publishTournament, {
      tournamentId,
    });
    const [registrationId] = await registerPlayers(t, tournamentId, 2);
    return { tournamentId, registrationId };
  }
  const { tournamentId, registrationId } = await create();
  const view = () =>
    player.query(lists.getMyDecklist, { tournamentId, now: Date.now() });
  const queueArgs = {
    now: Date.now(),
    tournamentId,
    paginationOpts: { numItems: 8, cursor: null },
  };
  const review = () =>
    owner.query(lists.listDecklistsForReview, {
      ...queueArgs,
      now: Date.now(),
    });
  return {
    t,
    organizationId,
    tournamentId,
    registrationId,
    owner,
    player,
    other,
    create,
    view,
    queueArgs,
    review,
  };
}

for (const enforced of [true, false]) {
  for (const [status, cards] of [
    ["legal", legal],
    ["illegal", pasted],
    ["unverified", unknown],
  ] as const) {
    test(`${status} with enforcement ${enforced} on first and replacement submissions`, async () => {
      const { tournamentId, owner, player, view, review } = await event();
      expect((await view())?.enforceDecklistLegality).toBe(true);
      if (!enforced)
        await owner.mutation(setup, {
          tournamentId,
          enforceDecklistLegality: false,
        });
      for (const expectedRevision of [0, 1]) {
        const before = await view();
        const save = player.mutation(lists.submitMyDecklist, {
          ...cards,
          tournamentId,
          expectedRevision,
        });
        if (enforced && status === "illegal") {
          await expect(save).rejects.toMatchObject({
            data: {
              code: "DECKLIST_REFUSED",
              status,
              format: "standard",
              revision: expectedRevision + 1,
              dataVersion: fixtureRelease.version,
            },
          });
          expect(await view()).toEqual(before);
          if (!expectedRevision)
            await player.mutation(lists.submitMyDecklist, {
              ...legal,
              tournamentId,
              expectedRevision,
            });
        } else {
          await save;
          const stamp = {
            status,
            enforceDecklistLegality: enforced,
            revision: expectedRevision + 1,
            format: "standard",
            dataVersion: fixtureRelease.version,
          };
          expect(await view()).toMatchObject({
            check: stamp,
            decklist: { verdict: stamp },
          });
          expect((await review()).page).toHaveLength(
            status === "legal" ? 0 : 1,
          );
        }
      }
    });
  }
  test(`policy ${enforced} preserves structural, revision, paper and deadline gates`, async () => {
    const { tournamentId, registrationId, owner, player, view } = await event();
    await owner.mutation(setup, {
      tournamentId,
      enforceDecklistLegality: enforced,
    });
    const args = { ...legal, tournamentId, expectedRevision: 0 };
    await expect(
      player.mutation(lists.submitMyDecklist, {
        ...args,
        rawText: "60 Mountain",
      }),
    ).rejects.toThrow("does not match");
    await expect(
      player.mutation(lists.submitMyDecklist, {
        ...args,
        maindeck: [{ name: "Island", quantity: 5001 }],
      }),
    ).rejects.toThrow("5000");
    await owner.mutation(lists.setDecklistException, {
      registrationId,
      expectedRevision: 0,
      exception: "paper",
    });
    await expect(player.mutation(lists.submitMyDecklist, args)).rejects.toThrow(
      "closed",
    );
    await owner.mutation(lists.setDecklistException, {
      registrationId,
      expectedRevision: 1,
      exception: null,
    });
    await expect(player.mutation(lists.submitMyDecklist, args)).rejects.toThrow(
      "changed",
    );
    await owner.mutation(setup, { tournamentId, decklistDeadline: Date.now() });
    await expect(
      player.mutation(lists.submitMyDecklist, { ...args, expectedRevision: 2 }),
    ).rejects.toThrow("closed");
    expect((await view())?.decklist).toBeNull();
  });
}

test.each(["staff", "admin"] as const)(
  "%s can opt out per event, inspect warnings, and loses access on revocation",
  async (role) => {
    const {
      t,
      organizationId,
      tournamentId,
      owner,
      registrationId,
      player,
      other,
      create,
      view,
      queueArgs,
    } = await event();
    const second = await create();
    const submit = { ...banned, tournamentId, expectedRevision: 0 };
    const disable = { tournamentId, enforceDecklistLegality: false };
    await expect(other.mutation(setup, disable)).rejects.toThrow(
      "Unauthorized",
    );
    await expect(
      player.mutation(lists.submitMyDecklist, {
        ...submit,
        ...disable,
      } as typeof submit),
    ).rejects.toThrow();
    await expect(
      player.mutation(lists.submitMyDecklist, submit),
    ).rejects.toMatchObject({ data: { rules: ["banned"] } });
    const membership = await rawSeed(
      t,
      "Grant a role without an invitation exchange",
      async (ctx) => {
        const user = await ctx.db
          .query("users")
          .withIndex("by_tokenIdentifier", (q) =>
            q.eq("tokenIdentifier", playerIdentity(2).tokenIdentifier),
          )
          .unique();
        return ctx.db.insert("organizationMemberships", {
          organizationId,
          userId: user!._id,
          role,
          status: "active",
          updatedAt: Date.now(),
        });
      },
    );
    await other.mutation(setup, disable);
    await player.mutation(lists.submitMyDecklist, submit);
    await expect(
      player.mutation(lists.submitMyDecklist, {
        ...submit,
        tournamentId: second.tournamentId,
      }),
    ).rejects.toMatchObject({ data: { status: "illegal" } });
    expect(
      (
        await other.query(lists.getMyDecklist, {
          tournamentId,
          now: Date.now(),
        })
      )?.decklist,
    ).toBeNull();
    expect((await view())?.check?.issues[0]).toMatchObject({
      rule: "banned",
      card: "Badgermole Cub",
      main: 0,
      side: 1,
    });
    expect(
      (await other.query(lists.listDecklistsForReview, queueArgs)).page,
    ).toEqual([
      {
        registrationId,
        status: "illegal",
        acceptedStatus: "illegal",
        playerName: "Player 1",
      },
    ]);
    expect(
      await owner.query(lists.listMissingDecklists, { tournamentId }),
    ).toMatchObject([{ playerName: "Player 2" }]);
    const audit = await t.run((ctx) =>
      ctx.db
        .query("tournamentAuditEvents")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .take(20),
    );
    expect(
      audit.find((r) => r.event.type === "decklist_policy_changed"),
    ).toMatchObject({
      actorName: "Player 2",
      _creationTime: expect.any(Number),
      event: {
        enforced: false,
        previous: { enforced: true, format: "standard" },
      },
    });
    await t.run((ctx) =>
      ctx.db.patch("organizationMemberships", membership, {
        status: "inactive",
      }),
    );
    await expect(
      other.query(lists.listDecklistsForReview, queueArgs),
    ).rejects.toThrow("Unauthorized");
    await expect(other.mutation(setup, disable)).rejects.toThrow(
      "Unauthorized",
    );
  },
);

test("reuse lists only the caller's other confirmed submissions and checks both seats on direct reads", async () => {
  const { t, player, other, owner, tournamentId, registrationId, create } =
    await event();
  const destination = await create();
  const now = Date.now();
  const destinationId = destination.registrationId;
  const args = {
    destinationId,
    now,
    paginationOpts: { numItems: 25, cursor: null },
  };
  const read = { destinationId, now, sourceId: registrationId };
  await player.mutation(lists.submitMyDecklist, {
    tournamentId,
    expectedRevision: 0,
    deckName: "Private",
    ...legal,
    rawText: "60 Island",
  });
  await player.mutation(lists.submitMyDecklist, {
    tournamentId: destination.tournamentId,
    expectedRevision: 0,
    ...legal,
  });
  await other.mutation(lists.submitMyDecklist, {
    tournamentId,
    expectedRevision: 0,
    deckName: "Someone else's list",
    ...legal,
  });
  for (const viewer of [t, other, owner]) {
    expect(
      (await viewer.query(lists.listMyPreviousDecklists, args)).page,
    ).toEqual([]);
    expect(await viewer.query(lists.getMyPreviousDecklist, read)).toBeNull();
  }
  const otherSeat = await other.query(lists.getMyDecklist, {
    tournamentId: destination.tournamentId,
    now,
  });
  expect(
    await other.query(lists.getMyPreviousDecklist, {
      ...read,
      destinationId: otherSeat!.registrationId,
    }),
  ).toBeNull();
  expect(
    await player.query(lists.getMyPreviousDecklist, {
      ...read,
      sourceId: destinationId,
    }),
  ).toBeNull();
  const page = await player.query(lists.listMyPreviousDecklists, args);
  expect(page.page).toEqual([
    {
      registrationId,
      tournamentName: "Standard",
      deckName: "Private",
      format: "standard",
      startDate: now,
      timeZone: expect.any(String),
    },
  ]);
  // An on-demand event cancelled before it filled has a day but no start.
  const onDemand = { opensAt: now - 1000, closesAt: now + 1000 };
  const source = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!;
  const setSource = (fields: Partial<typeof source>) =>
    rawSeed(t, "the source ended without starting", (ctx) =>
      ctx.db.patch("tournaments", tournamentId, fields),
    );
  await setSource({
    lifecycle: "cancelled",
    onDemand,
    startDate: onDemand.closesAt,
  });
  expect(
    (await player.query(lists.listMyPreviousDecklists, args)).page,
  ).toMatchObject([{ onDemandHours: onDemand }]);
  await setSource({
    lifecycle: source.lifecycle,
    onDemand: undefined,
    startDate: source.startDate,
  });
  expect(await player.query(lists.getMyPreviousDecklist, read)).toEqual({
    deckName: "Private",
    ...legal,
  });
  await expect(
    other.mutation(lists.submitMyDecklist, {
      tournamentId: destination.tournamentId,
      expectedRegistrationId: destinationId,
      expectedRevision: 0,
      ...legal,
    }),
  ).rejects.toThrow("Registration changed");
  await player.mutation(api.tournaments.registrations.cancelMyRegistration, {
    tournamentId,
  });
  expect(await player.query(lists.getMyPreviousDecklist, read)).toBeNull();
  expect(
    (await player.query(lists.listMyPreviousDecklists, args)).page,
  ).toEqual([]);
});

test("a closed private event supplies only current corrected cards and destination rules govern every save", async () => {
  const { t, player, owner, tournamentId, registrationId, create, view } =
    await event();
  const source = await create();
  await owner.mutation(setup, {
    tournamentId: source.tournamentId,
    format: "modern",
    decklistPublication: "private",
  });
  await player.mutation(lists.submitMyDecklist, {
    tournamentId: source.tournamentId,
    expectedRevision: 0,
    ...legal,
    rawText: "60 Island",
  });
  await owner.mutation(lists.correctDecklist, {
    registrationId: source.registrationId,
    expectedRevision: 1,
    ...banned,
    deckName: "Modern list",
    reason: "Private staff note",
  });
  await rawSeed(
    t,
    "Close play without simulating rounds, keeping the corrected submission on file",
    async (ctx) => {
      await ctx.db.patch("tournaments", source.tournamentId, {
        lifecycle: "completed",
      });
    },
  );
  const now = Date.now();
  const inspect = () =>
    owner.query(lists.getDecklistForRegistration, {
      registrationId: source.registrationId,
      now,
    });
  const before = await inspect();
  expect(before).toMatchObject({
    submissionOpen: false,
    correctionReason: "Private staff note",
    original: { rawText: "60 Island" },
    decklist: { verdict: { status: "legal", format: "modern" } },
  });
  const args = {
    destinationId: registrationId,
    now,
    sourceId: source.registrationId,
  };
  const result = await player.query(lists.getMyPreviousDecklist, args);
  expect(result).toEqual({
    deckName: "Modern list",
    corrected: true,
    ...banned,
  });
  expect(await view()).toMatchObject({ revision: 0, decklist: null });
  const { deckName, maindeck, sideboard } = result!;
  const draft = {
    deckName,
    maindeck,
    sideboard,
    tournamentId,
    expectedRevision: 0,
    expectedRegistrationId: registrationId,
  };
  await expect(
    player.mutation(lists.submitMyDecklist, draft),
  ).rejects.toMatchObject({
    data: {
      code: "DECKLIST_REFUSED",
      format: "standard",
      status: "illegal",
      revision: 1,
    },
  });
  expect((await view())?.decklist).toBeNull();
  await owner.mutation(setup, { tournamentId, enforceDecklistLegality: false });
  await player.mutation(lists.submitMyDecklist, draft);
  expect((await view())?.decklist?.verdict).toMatchObject({
    revision: 1,
    status: "illegal",
    enforceDecklistLegality: false,
  });
  await owner.mutation(setup, { tournamentId, enforceDecklistLegality: true });
  const edited = { ...draft, sideboard: [], expectedRevision: 1 };
  await player.mutation(lists.submitMyDecklist, edited);
  expect((await view())?.decklist?.verdict).toMatchObject({
    revision: 2,
    status: "legal",
  });
  await owner.mutation(setup, { tournamentId, decklistDeadline: now });
  expect(await player.query(lists.getMyPreviousDecklist, args)).toBeNull();
  await expect(
    player.mutation(lists.submitMyDecklist, { ...edited, expectedRevision: 2 }),
  ).rejects.toThrow("closed");
  expect(await inspect()).toEqual(before);
});

test("reuse keeps only the current declaration and rechecks the destination after catalog and access changes", async () => {
  const {
    t,
    owner,
    player,
    other,
    tournamentId,
    registrationId,
    create,
    view,
    review,
  } = await event(false);
  const source = await create();
  const original = "Gyruda, Doom of Depths";
  const companion = "Keruga, the Macrosage";
  const sideboard = [
    { name: original, quantity: 1 },
    { name: companion, quantity: 2 },
  ];
  const cards = { ...legal, sideboard };
  const rawText = `Companion
1 ${original}
Deck
60 Island
Sideboard
1 ${original}
2 ${companion}`;
  await owner.mutation(setup, {
    tournamentId: source.tournamentId,
    format: "modern",
    decklistPublication: "private",
  });
  await player.mutation(lists.submitMyDecklist, {
    ...cards,
    tournamentId: source.tournamentId,
    expectedRevision: 0,
    companion: original,
    rawText,
  });
  const args = {
    destinationId: registrationId,
    sourceId: source.registrationId,
    now: Date.now(),
  };
  const read = () => player.query(lists.getMyPreviousDecklist, args);
  expect(await read()).toEqual({ ...cards, companion: original });
  await owner.mutation(lists.correctDecklist, {
    ...cards,
    registrationId: source.registrationId,
    expectedRevision: 1,
    companion,
    reason: "Private declaration correction",
  });
  const copy = await read();
  expect(copy).toEqual({ ...cards, companion, corrected: true });
  expect(await other.query(lists.getMyPreviousDecklist, args)).toBeNull();
  expect((await view())?.decklist).toBeNull();

  // After selection, the destination records a paper exception and a new
  // catalog resolves cards that were unknown when the source was saved.
  await owner.mutation(lists.setDecklistException, {
    registrationId,
    expectedRevision: 0,
    exception: "paper",
  });
  expect(await read()).toBeNull();
  expect(
    (
      await player.query(lists.listMyPreviousDecklists, {
        destinationId: registrationId,
        now: args.now,
        paginationOpts: { numItems: 5, cursor: null },
      })
    ).page,
  ).toEqual([]);
  const draft = {
    tournamentId,
    expectedRegistrationId: registrationId,
    expectedRevision: 0,
    maindeck: copy!.maindeck,
    sideboard: copy!.sideboard,
    companion: copy!.companion,
  };
  await expect(player.mutation(lists.submitMyDecklist, draft)).rejects.toThrow(
    "closed",
  );
  await owner.mutation(lists.setDecklistException, {
    registrationId,
    expectedRevision: 1,
    exception: null,
  });
  await publishCards(t);
  await expect(player.mutation(lists.submitMyDecklist, draft)).rejects.toThrow(
    "changed",
  );
  const retry = { ...draft, expectedRevision: 2 };
  await expect(
    player.mutation(lists.submitMyDecklist, retry),
  ).rejects.toMatchObject({
    data: {
      code: "DECKLIST_REFUSED",
      dataVersion: release.version,
      format: "standard",
      rules: expect.arrayContaining(["ineligible"]),
    },
  });
  expect((await view())?.decklist).toBeNull();
  await owner.mutation(setup, { tournamentId, format: "modern" });
  await player.mutation(lists.submitMyDecklist, retry);
  const destination = await view();
  expect(destination?.decklist).toMatchObject({
    ...cards,
    companion,
    verdict: {
      revision: 3,
      dataVersion: release.version,
      status: "unverified",
    },
  });
  expect(destination?.decklist?.rawText).toBeUndefined();
  expect(destination?.decklist?.corrected).toBeUndefined();
  expect(destination?.check?.issues).toMatchObject([
    { rule: "companion", side: 3, card: companion },
  ]);
  expect((await review()).page).toMatchObject([{ registrationId, companion }]);
  expect(
    await owner.query(lists.getDecklistForRegistration, {
      registrationId: source.registrationId,
      now: args.now,
    }),
  ).toMatchObject({
    revision: 2,
    decklist: { ...cards, companion, verdict: { dataVersion: "unavailable" } },
    original: { companion: original, rawText },
    correctionReason: "Private declaration correction",
  });
});

test("current format and data recheck accepted revisions, including staff corrections", async () => {
  const { owner, player, tournamentId, registrationId, view, review } =
    await event();
  await player.mutation(lists.submitMyDecklist, {
    ...legal,
    rawText: "60 Island",
    tournamentId,
    expectedRevision: 0,
  });
  await owner.mutation(setup, { tournamentId, format: "modern" });
  expect(await view()).toMatchObject({
    revision: 1,
    decklist: { verdict: { status: "legal" } },
    check: { status: "legal", format: "modern" },
  });
  expect((await review()).page).toEqual([]);
  await owner.mutation(setup, { tournamentId, format: "standard" });
  await owner.mutation(lists.correctDecklist, {
    registrationId,
    ...banned,
    reason: "Match paper list",
    expectedRevision: 1,
  });
  expect(
    await owner.query(lists.getDecklistForRegistration, {
      registrationId,
      now: Date.now(),
    }),
  ).toMatchObject({
    correctionReason: "Match paper list",
    original: {
      rawText: "60 Island",
      verdict: { revision: 1, status: "legal" },
    },
    check: { revision: 2, status: "illegal" },
  });
  const own = await view();
  expect(own).not.toHaveProperty("correctionReason");
  expect(own?.decklist).not.toHaveProperty("correctionReason");
  await player.mutation(lists.submitMyDecklist, {
    ...legal,
    tournamentId,
    expectedRevision: 2,
  });
  expect((await review()).page).toEqual([]);
  vi.setSystemTime(release.updatedAt + reviewAfter);
  await player.mutation(lists.submitMyDecklist, {
    ...legal,
    tournamentId,
    expectedRevision: 3,
  });
  expect((await view())?.check?.status).toBe("legal");
  await player.mutation(lists.submitMyDecklist, {
    ...banned,
    tournamentId,
    expectedRevision: 4,
  });
  expect((await review()).page[0]).toMatchObject({
    status: "unverified",
    acceptedStatus: "unverified",
  });
  expect((await view())?.check?.issues[0].rule).toBe("delayed");
});

test("a failed refresh changes current player and staff checks while keeping the accepted revision", async () => {
  const { t, player, tournamentId, owner, registrationId, review, view } =
    await event();
  const delay = (delayed: boolean) =>
    t.mutation(internal.cardCatalog.setDelayed, {
      version: release.version,
      contentHash: release.contentHash,
      delayed,
    });
  await delay(true);
  await player.mutation(lists.submitMyDecklist, {
    ...banned,
    tournamentId,
    expectedRevision: 0,
  });
  const accepted = (await view())!.decklist!.verdict;
  expect(accepted.status).toBe("unverified");
  await delay(false);
  expect((await view())?.check?.status).toBe("illegal");
  expect((await review()).page[0].status).toBe("illegal");
  await expect(
    player.mutation(lists.submitMyDecklist, {
      ...banned,
      tournamentId,
      expectedRevision: 1,
    }),
  ).rejects.toMatchObject({ data: { code: "DECKLIST_REFUSED" } });
  await delay(true);
  expect(
    await owner.query(lists.getDecklistForRegistration, {
      registrationId,
      now: Date.now(),
    }),
  ).toMatchObject({
    revision: 1,
    decklist: { verdict: accepted },
    check: { status: "unverified" },
  });
  expect((await view())?.check?.issues[0].rule).toBe("delayed");
});

test("policy races serialize with the accepted revision and play locks the setting", async () => {
  const { owner, player, tournamentId, view } = await event();
  await owner.mutation(setup, { tournamentId, enforceDecklistLegality: false });
  const [, result] = await Promise.all([
    owner.mutation(setup, { tournamentId, enforceDecklistLegality: true }),
    player
      .mutation(lists.submitMyDecklist, {
        ...banned,
        tournamentId,
        expectedRevision: 0,
      })
      .then(
        () => "accepted",
        () => "refused",
      ),
  ]);
  const saved = await view();
  if (result === "accepted")
    expect(saved).toMatchObject({
      decklist: { verdict: { enforceDecklistLegality: false } },
      check: { status: "illegal", enforceDecklistLegality: true },
    });
  else expect(saved?.revision).toBe(0);
  await owner.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  await expect(
    owner.mutation(setup, { tournamentId, enforceDecklistLegality: false }),
  ).rejects.toThrow("locked");
});

test.each([pasted, banned])(
  "native caller preserves the draft on server refusal and retries after opt-out",
  async (cards) => {
    const { tournamentId, owner, player, view } = await event();
    const draft = { ...cards, tournamentId, expectedRevision: 0 };
    const original = structuredClone(draft);
    const actions = async () =>
      nativeDecklistActions(
        (args) => player.mutation(lists.submitMyDecklist, args),
        draft,
        (await view())!,
        Date.now(),
        fixtureCatalog,
      );
    expect(
      previewDecklist(draft, (await view())!, Date.now(), fixtureCatalog)
        .status,
    ).toBe("illegal");
    const before = await actions();
    expect(await before.submit()).toMatchObject({
      ok: false,
      refusal: { status: "illegal", rules: ["banned"] },
    });
    expect(draft).toEqual(original);
    await owner.mutation(setup, {
      tournamentId,
      enforceDecklistLegality: false,
    });
    expect(await (await actions()).submit()).toMatchObject({ ok: true });
    expect((await view())?.check?.status).toBe("illegal");
  },
);

test("the queue reads only flagged lists, a page at a time", async () => {
  const { t, owner, tournamentId, player, other } = await event();
  await owner.mutation(setup, { tournamentId, enforceDecklistLegality: false });
  const page = (cursor: string | null, numItems = 1) =>
    owner.query(lists.listDecklistsForReview, {
      tournamentId,
      now: Date.now(),
      paginationOpts: { numItems, cursor },
    });
  await player.mutation(lists.submitMyDecklist, {
    ...legal,
    tournamentId,
    expectedRevision: 0,
  });
  await other.mutation(lists.submitMyDecklist, {
    ...banned,
    tournamentId,
    expectedRevision: 0,
  });
  // The legal list submitted first takes no place in the page.
  expect((await page(null)).page).toMatchObject([
    { playerName: "Player 2", status: "illegal" },
  ]);
  await player.mutation(lists.submitMyDecklist, {
    ...unknown,
    tournamentId,
    expectedRevision: 1,
  });
  const first = await page(null);
  expect(first).toMatchObject({
    isDone: false,
    page: [{ playerName: "Player 2", status: "illegal" }],
  });
  expect((await page(first.continueCursor)).page).toMatchObject([
    { playerName: "Player 1", status: "unverified" },
  ]);
  await expect(page(null, 26)).rejects.toThrow("Page size");
  // Dropping the flagged card clears the flag with the save.
  await other.mutation(lists.submitMyDecklist, {
    ...legal,
    tournamentId,
    expectedRevision: 1,
  });
  expect((await page(null, 25)).page).toMatchObject([
    { playerName: "Player 1" },
  ]);
  expect(await flags(t)).toEqual({ legal: 1, unverified: 1 });
});

// Fill an event past one recheck batch without playing out each registration.
async function addLists(
  { t, tournamentId, registrationId }: Awaited<ReturnType<typeof event>>,
  lists: { name: string; quantity: number }[][],
) {
  await rawSeed(t, "a field of saved lists", async (ctx) => {
    const { _id, _creationTime, ...entry } = (await ctx.db.get(
      "tournamentRegistrations",
      registrationId,
    ))!;
    for (const [i, maindeck] of lists.entries())
      await ctx.db.insert("tournamentDecklists", {
        tournamentId,
        registrationId: await ctx.db.insert("tournamentRegistrations", {
          ...entry,
          tiebreakRandom: 100 + i,
        }),
        maindeck,
        sideboard: [],
        verdict: {
          revision: 1,
          format: "standard",
          enforceDecklistLegality: true,
          dataVersion: fixtureRelease.version,
          status: "legal",
        },
        updatedAt: Date.now(),
      });
  });
}
const flags = (t: Backend) =>
  t.run(async (ctx) => {
    const counts: Record<string, number> = {};
    for (const { review } of await ctx.db
      .query("tournamentDecklists")
      .collect())
      counts[review ?? "legal"] = (counts[review ?? "legal"] ?? 0) + 1;
    return counts;
  });

test("a format or card change rechecks every list in an active event", async () => {
  const setupEvent = await event();
  const { t, owner, tournamentId } = setupEvent;
  const bolt = [
    { name: "Island", quantity: 56 },
    { name: "Lightning Bolt", quantity: 4 },
  ];
  await addLists(setupEvent, [
    ...Array.from({ length: 60 }, () => legal.maindeck),
    bolt,
  ]);
  // Staff see that flags may still change until every batch has run.
  const recheck = async () =>
    (
      await owner.query(api.tournaments.lifecycle.getTournamentSetup, {
        tournamentId,
      })
    ).tournament.decklistRecheck ?? null;
  expect(await recheck()).toBeNull();
  await owner.mutation(setup, { tournamentId, format: "pioneer" });
  const first = (await recheck())!;
  expect(first).toBeGreaterThan(0);
  // A later change takes over, and the first recheck stops.
  await owner.mutation(setup, { tournamentId, format: "modern" });
  await owner.mutation(setup, { tournamentId, format: "pioneer" });
  const last = (await recheck())!;
  expect(last).toBeGreaterThan(first);
  await t.mutation(internal.tournaments.decklists.recheckLists, {
    tournamentId,
    recheck: first,
    cursor: null,
  });
  expect(await flags(t)).toEqual({ legal: 61 });
  expect(await recheck()).toBe(last);
  await settle(t);
  expect(await recheck()).toBeNull();
  expect(await flags(t)).toEqual({ legal: 60, cards: 1 });
  await owner.mutation(setup, { tournamentId, format: "modern" });
  await settle(t);
  expect(await flags(t)).toEqual({ legal: 61 });

  // Ban Island in Modern. Only content changes start a recheck.
  const rows = fixtureRows.map((row): typeof row =>
    row[0] === "Island" ? ["Island", "LBLLLL-", 0] : row,
  );
  const next = {
    contentHash: "a".repeat(64),
    version: "test-2",
    updatedAt: release.updatedAt + 1,
  };
  const generation = await t.mutation(internal.cardCatalog.stage, {
    entries: cardEntries(rows),
  });
  await t.mutation(internal.cardCatalog.publish, {
    ...release,
    ...next,
    generation,
  });
  // Before the scan reaches an event, only the release knows.
  const scanning = async () =>
    (await t.query(api.cardCatalog.latest, {}))?.rechecking;
  expect(await recheck()).toBeNull();
  expect(await scanning()).toBe(true);
  // A scan for a replaced release stops without clearing that.
  await t.mutation(internal.tournaments.decklists.recheckActive, {
    lifecycle: "in_progress",
    cursor: null,
    generation: generation - 1,
  });
  expect(await scanning()).toBe(true);
  await settle(t);
  expect(await scanning()).toBeUndefined();
  expect(await flags(t)).toEqual({ cards: 61 });
  for (const lifecycle of ["completed", "in_progress"] as const) {
    await rawSeed(t, "skip playing the event", (ctx) =>
      ctx.db.patch("tournaments", tournamentId, { lifecycle }),
    );
    const at = lifecycle === "completed" ? 2 : 3;
    await publishCards(t, fixtureRows, {
      contentHash: String(at).repeat(64),
      version: `test-${at + 1}`,
      updatedAt: release.updatedAt + at,
    });
    // A finished event keeps the flags it ended with.
    expect(await flags(t)).toEqual(
      lifecycle === "completed" ? { cards: 61 } : { legal: 61 },
    );
  }
});

// A catalog recheck visits upcoming events first, so one that moves back there
// could be missed.
test("undoing the start rechecks an event's lists", async () => {
  const { t, owner, tournamentId, player, other } = await event();
  for (const entrant of [player, other])
    await entrant.mutation(lists.submitMyDecklist, {
      ...legal,
      tournamentId,
      expectedRevision: 0,
    });
  await owner.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  await rawSeed(t, "flags left by replaced card data", async (ctx) => {
    for (const { _id } of await ctx.db.query("tournamentDecklists").collect())
      await ctx.db.patch("tournamentDecklists", _id, { review: "cards" });
  });
  await owner.mutation(api.tournaments.rounds.rewindLatestRound, {
    tournamentId,
  });
  await settle(t);
  expect(await flags(t)).toEqual({ legal: 2 });
});

test("a recheck of the largest lists stays inside one transaction's reads", async () => {
  const setupEvent = await event();
  const { t, owner, tournamentId } = setupEvent;
  // Nine lists of 500 different names would need 4,500 index reads at once.
  await addLists(
    setupEvent,
    Array.from({ length: 9 }, (_, list) =>
      Array.from({ length: 500 }, (_, card) => ({
        name: `Invented ${list}/${card}`,
        quantity: 1,
      })),
    ),
  );
  await owner.mutation(setup, { tournamentId, format: "modern" });
  await settle(t);
  expect(await flags(t)).toEqual({ unverified: 9 });
});

test("an import is invisible until it finishes, and a failed one is cleared by the next", async () => {
  const { t, tournamentId, player, view } = await event();
  await player.mutation(lists.submitMyDecklist, {
    ...legal,
    tournamentId,
    expectedRevision: 0,
  });
  const generations = () =>
    t.run(async (ctx) => [
      ...new Set(
        (await ctx.db.query("cardEntries").collect()).map(
          (row) => row.generation,
        ),
      ),
    ]);
  const banIsland = cardEntries([["Island", "BBBBBB-", 0]]);
  const stage = (generation?: number) =>
    t.mutation(internal.cardCatalog.stage, { generation, entries: banIsland });
  const abandoned = await stage();
  expect(abandoned).toBe(2);
  expect(await generations()).toEqual([1, abandoned]);
  expect((await view())?.check?.status).toBe("legal");

  const slow = await stage();
  await publishCards(t, fixtureRows, {
    contentHash: "b".repeat(64),
    version: "test-2",
    updatedAt: release.updatedAt + 1,
  });
  expect(await generations()).toEqual([slow + 1]);
  expect((await view())?.check).toMatchObject({
    status: "legal",
    dataVersion: "test-2",
  });
  // The slow import's rows are gone, so it must not become current.
  await expect(
    t.mutation(internal.cardCatalog.publish, {
      ...release,
      contentHash: "c".repeat(64),
      updatedAt: release.updatedAt + 2,
      generation: slow,
    }),
  ).rejects.toThrow("Superseded");
  // A price-only export keeps the rows it already has.
  await t.mutation(internal.cardCatalog.publish, {
    ...release,
    contentHash: "b".repeat(64),
    version: "test-3",
    updatedAt: release.updatedAt + 3,
  });
  expect((await view())?.check).toMatchObject({
    status: "legal",
    dataVersion: "test-3",
  });
});

test("review work follows active entries and collection without deleting submissions", async () => {
  const { owner, tournamentId, player, review, view } = await event();
  await owner.mutation(setup, { tournamentId, enforceDecklistLegality: false });
  await player.mutation(lists.submitMyDecklist, {
    ...banned,
    tournamentId,
    expectedRevision: 0,
  });
  expect((await review()).page).toHaveLength(1);
  await owner.mutation(setup, { tournamentId, decklistRequired: false });
  expect((await review()).page).toEqual([]);
  expect((await view())?.decklist?.verdict.status).toBe("illegal");
  await owner.mutation(setup, { tournamentId, decklistRequired: true });
  expect((await review()).page).toHaveLength(1);
  await player.mutation(api.tournaments.registrations.cancelMyRegistration, {
    tournamentId,
  });
  expect((await review()).page).toEqual([]);
  await player.mutation(api.tournaments.registrations.registerSelf, {
    tournamentId,
  });
  expect((await review()).page).toHaveLength(1);
});

test("a cold start accepts lists, then a catalog refresh rechecks without rewriting the saved verdict", async () => {
  const { t, tournamentId, player, view, review } = await event(false);
  await player.mutation(lists.submitMyDecklist, {
    ...legal,
    tournamentId,
    expectedRevision: 0,
  });
  expect((await review()).page[0].status).toBe("unverified");
  await publishCards(t);
  expect(await view()).toMatchObject({
    decklist: { verdict: { status: "unverified" } },
    check: { status: "legal", dataVersion: release.version },
  });
  expect((await review()).page).toEqual([]);
  await expect(
    t.mutation(internal.cardCatalog.publish, {
      ...release,
      version: "bad",
      counts: [],
      updatedAt: Date.now(),
    }),
  ).rejects.toThrow("Incomplete");
  expect(
    await t.mutation(internal.cardCatalog.publish, {
      ...release,
      version: "older",
      updatedAt: 0,
    }),
  ).toBe(release.version);
  expect(
    await t.query(api.cardCatalog.preview, {
      contentHash: release.contentHash,
    }),
  ).toEqual(release.gzip);
});

test("changing format while collection is paused audits the recheck of retained lists", async () => {
  const { t, owner, tournamentId, player, view } = await event();
  await player.mutation(lists.submitMyDecklist, {
    ...legal,
    tournamentId,
    expectedRevision: 0,
  });
  await owner.mutation(setup, { tournamentId, decklistRequired: false });
  await owner.mutation(setup, { tournamentId, format: "modern" });
  expect(await view()).toMatchObject({
    decklist: { verdict: { status: "legal" } },
    check: { status: "legal", format: "modern" },
  });
  const audit = await t.run((ctx) =>
    ctx.db
      .query("tournamentAuditEvents")
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
      .take(20),
  );
  expect(
    audit.find((row) => row.event.type === "decklist_policy_changed"),
  ).toMatchObject({
    actorRole: "organizer",
    event: { format: "modern", previous: { format: "standard" } },
  });
});

test("staff audit keeps earlier verdicts without list contents after resubmission", async () => {
  const { owner, player, tournamentId } = await event();
  await owner.mutation(setup, { tournamentId, enforceDecklistLegality: false });
  await player.mutation(lists.submitMyDecklist, {
    ...pasted,
    tournamentId,
    expectedRevision: 0,
  });
  await player.mutation(lists.submitMyDecklist, {
    ...legal,
    tournamentId,
    expectedRevision: 1,
  });
  const audit = await owner.query(api.tournaments.auditLog.listAuditEvents, {
    tournamentId,
    paginationOpts: { numItems: 20, cursor: null },
  });
  const saved = audit.page.filter(
    (row) => row.event.type === "decklist_submitted",
  );
  expect(saved).toMatchObject([
    { event: { verdict: { revision: 2, status: "legal" } } },
    {
      event: {
        verdict: {
          revision: 1,
          status: "illegal",
          enforceDecklistLegality: false,
          dataVersion: fixtureRelease.version,
          format: "standard",
        },
      },
    },
  ]);
  expect(JSON.stringify(saved)).not.toContain("Badgermole Cub");
});

test("declaration-only revisions route to review and preserve the original across staff changes", async () => {
  const { owner, player, other, tournamentId, registrationId, view, review } =
    await event();
  const companion = "Keruga, the Macrosage";
  const second = "Gyruda, Doom of Depths";
  const boards = {
    ...legal,
    sideboard: [
      { name: companion, quantity: 1 },
      { name: second, quantity: 1 },
    ],
  };
  const submit = { ...boards, tournamentId, expectedRevision: 0 };
  const rawText = `Companion\n1 ${companion}\nDeck\n60 Island\nSideboard\n1 ${companion}\n1 ${second}`;
  await expect(
    player.mutation(lists.submitMyDecklist, { ...submit, companion, rawText }),
  ).rejects.toMatchObject({
    data: {
      code: "DECKLIST_REFUSED",
      rules: expect.arrayContaining(["ineligible"]),
    },
  });
  await owner.mutation(setup, { tournamentId, format: "modern" });
  await expect(
    player.mutation(lists.submitMyDecklist, { ...submit, companion: "Island" }),
  ).rejects.toThrow("sideboard");
  await expect(
    player.mutation(lists.submitMyDecklist, { ...submit, rawText }),
  ).rejects.toThrow("does not match");
  await expect(
    player.mutation(lists.submitMyDecklist, {
      ...submit,
      rawText,
      companion: second,
    }),
  ).rejects.toThrow("does not match");
  await player.mutation(lists.submitMyDecklist, submit);
  expect((await view())?.check?.status).toBe("legal");
  expect((await review()).page).toEqual([]);
  await player.mutation(lists.submitMyDecklist, {
    ...submit,
    expectedRevision: 1,
    companion,
    rawText,
  });
  expect(await view()).toMatchObject({
    decklist: {
      companion,
      rawText,
      verdict: { revision: 2, status: "unverified" },
    },
    check: {
      issues: [
        {
          rule: "companion",
          main: 60,
          side: 2,
          restriction: expect.stringContaining("mana value 3"),
        },
      ],
    },
  });
  expect((await review()).page).toMatchObject([
    { companion, status: "unverified" },
  ]);
  const inspect = { registrationId, now: Date.now() };
  await expect(
    other.query(lists.getDecklistForRegistration, inspect),
  ).rejects.toThrow();
  const correction = {
    ...boards,
    registrationId,
    expectedRevision: 2,
    reason: "Paper declaration",
    companion: second,
  };
  await owner.mutation(lists.correctDecklist, correction);
  await expect(
    player.mutation(lists.submitMyDecklist, { ...submit, expectedRevision: 2 }),
  ).rejects.toThrow("changed");
  expect((await review()).page).toMatchObject([
    { companion: second, status: "unverified" },
  ]);
  expect(await view()).not.toHaveProperty("original");
  await owner.mutation(lists.correctDecklist, {
    ...correction,
    expectedRevision: 3,
    companion: "Unknown name",
    sideboard: unknown.sideboard,
  });
  expect(
    await owner.query(lists.getDecklistForRegistration, inspect),
  ).toMatchObject({
    decklist: { companion: "Unknown name" },
    check: {
      status: "unverified",
      issues: [{ rule: "companion" }, { rule: "unknown" }],
    },
    original: { companion, rawText, verdict: { revision: 2 } },
  });
  await owner.mutation(lists.correctDecklist, {
    ...correction,
    expectedRevision: 4,
    companion: "Island",
    sideboard: [{ name: "Island", quantity: 1 }],
  });
  expect((await view())?.check).toMatchObject({
    status: "illegal",
    issues: [{ rule: "notCompanion" }],
  });
  await player.mutation(lists.submitMyDecklist, {
    ...submit,
    expectedRevision: 5,
  });
  const final = await owner.query(lists.getDecklistForRegistration, inspect);
  expect(final.original).toBeNull();
  expect(final.decklist?.companion).toBeUndefined();
  expect(final.decklist?.rawText).toBeUndefined();
  expect(final.check?.status).toBe("legal");
  const audit = await owner.query(api.tournaments.auditLog.listAuditEvents, {
    tournamentId,
    paginationOpts: { numItems: 20, cursor: null },
  });
  expect(JSON.stringify(audit)).not.toContain(companion);
  expect(audit.page).toContainEqual(
    expect.objectContaining({
      event: expect.objectContaining({
        sideboardCardCount: 2,
        verdict: expect.objectContaining({ revision: 2 }),
      }),
    }),
  );
});

async function startTableCheck({
  owner,
  tournamentId,
}: Awaited<ReturnType<typeof event>>) {
  const { rounds } = api.tournaments;
  const roundId = await owner.mutation(rounds.startTournament, {
    tournamentId,
  });
  await owner.mutation(rounds.publishPairings, { roundId });
  const [{ match, players }] = await owner.query(rounds.listRoundPairings, {
    roundId,
  });
  const pairing = {
    roundId,
    matchId: match._id,
    tableNumber: match.tableNumber!,
    registrationIds: players.map((p) => p.playerId),
  };
  return { pairing, read: () => owner.query(lists.getTableDeckCheck, pairing) };
}

test("table checks follow both declarations and reject time drafts after a declaration-only correction", async () => {
  const setupEvent = await event(false);
  const { t, owner, tournamentId, registrationId, player, other } = setupEvent;
  const keruga = "Keruga, the Macrosage";
  const gyruda = "Gyruda, Doom of Depths";
  const boards = {
    ...legal,
    sideboard: [
      { name: keruga, quantity: 2 },
      { name: gyruda, quantity: 1 },
    ],
  };
  await owner.mutation(setup, { tournamentId, format: "modern" });
  const submit = { ...boards, tournamentId, expectedRevision: 0 };
  await player.mutation(lists.submitMyDecklist, {
    ...submit,
    companion: keruga,
    deckName: "Private title",
  });
  await other.mutation(lists.submitMyDecklist, {
    ...submit,
    companion: gyruda,
  });
  const { pairing, read } = await startTableCheck(setupEvent);
  const before = await read();
  const names = pairing.registrationIds.map((id) =>
    id === registrationId ? keruga : gyruda,
  );
  expect(before?.players.map((p) => p.list?.companion)).toEqual(names);
  for (const { list } of before!.players) {
    expect(list?.companionInfo).toBeUndefined();
    expect(list?.sideboard).toEqual(boards.sideboard);
  }
  const { timer } = api.tournaments;
  const grant = {
    matchId: pairing.matchId,
    minutes: 5,
    expectedRevision: 0,
    expectedDeckCheck: { ...pairing, revisions: [1, 1] },
  };
  for (const denied of [player, other, t.withIdentity(playerIdentity(31))]) {
    expect(await denied.query(lists.getTableDeckCheck, pairing)).toBeNull();
    await expect(
      denied.mutation(timer.setMatchTimeExtension, grant),
    ).rejects.toThrow();
  }
  expect(await t.query(lists.getTableDeckCheck, pairing)).toBeNull();
  await publishCards(t);
  const current = await read();
  const info = current?.players.find((p) => p.registrationId === registrationId)
    ?.list?.companionInfo;
  expect(info?.restriction).toContain("mana value 3");
  expect(
    current?.players.find((p) => p.registrationId !== registrationId)?.list
      ?.companionInfo?.restriction,
  ).toBeUndefined();
  await t.mutation(internal.cardCatalog.setDelayed, {
    version: release.version,
    contentHash: release.contentHash,
    delayed: true,
  });
  const delayed = await read();
  expect(delayed?.players.map((p) => p.list?.companionInfo?.delayed)).toEqual([
    true,
    true,
  ]);
  expect(
    delayed?.players.find((p) => p.registrationId === registrationId)?.list
      ?.companionInfo?.restriction,
  ).toEqual(info?.restriction);
  await owner.mutation(timer.setMatchTimeExtension, grant);
  const correction = {
    ...boards,
    registrationId,
    reason: "Private correction",
  };
  await owner.mutation(lists.correctDecklist, {
    ...correction,
    companion: gyruda,
    expectedRevision: 1,
  });
  const updated = await read();
  expect(updated?.players.map((p) => p.list?.companion)).toEqual([
    gyruda,
    gyruda,
  ]);
  expect(
    updated?.players.find((p) => p.registrationId === registrationId),
  ).toMatchObject({ revision: 2, list: { corrected: true } });
  expect(JSON.stringify(updated)).not.toMatch(
    /original|Private|mana value 3|rawText|correctionReason/,
  );
  const stale = {
    matchId: pairing.matchId,
    expectedDeckCheck: grant.expectedDeckCheck,
    expectedRevision: 1,
  };
  await expect(
    owner.mutation(timer.setMatchTimeExtension, { ...stale, minutes: 6 }),
  ).rejects.toThrow(/decklist changed/);
  await expect(
    owner.mutation(timer.clearMatchTimeExtension, stale),
  ).rejects.toThrow(/decklist changed/);
  await owner.mutation(lists.correctDecklist, {
    ...correction,
    expectedRevision: 2,
  });
  const cleared = (await read())?.players.find(
    (p) => p.registrationId === registrationId,
  )?.list;
  expect(cleared).toEqual({ ...boards, corrected: true });
  const match = await other.query(api.tournaments.player.getMyCurrentMatch, {
    tournamentId,
  });
  expect(JSON.stringify(match)).not.toMatch(
    /Keruga|Gyruda|companion|Private|restriction/,
  );
});

test("a paper exception has no declaration while a corrected non-Companion stays visible for review", async () => {
  const setupEvent = await event();
  const { owner, tournamentId, registrationId, other } = setupEvent;
  await owner.mutation(lists.setDecklistException, {
    registrationId,
    exception: "paper",
    expectedRevision: 0,
  });
  await other.mutation(lists.submitMyDecklist, {
    ...legal,
    tournamentId,
    expectedRevision: 0,
  });
  const { pairing, read } = await startTableCheck(setupEvent);
  const second = pairing.registrationIds.find((id) => id !== registrationId)!;
  await owner.mutation(lists.correctDecklist, {
    registrationId: second,
    expectedRevision: 1,
    reason: "Private correction",
    maindeck: [{ name: "Forest", quantity: 60 }],
    sideboard: [{ name: "Island", quantity: 1 }],
    companion: "Island",
  });
  const view = await read();
  expect(
    view?.players.find((p) => p.registrationId === registrationId),
  ).toMatchObject({ list: null, exception: "paper" });
  expect(
    view?.players.find((p) => p.registrationId === second)?.list,
  ).toMatchObject({
    companion: "Island",
    companionInfo: { lacksAbility: true },
  });
});
