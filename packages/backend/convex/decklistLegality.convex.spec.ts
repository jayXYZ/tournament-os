import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  standardExpiry,
  standardVersion,
} from "@paper-pairings/shared/decklist-legality";
import { nativeDecklistActions } from "../../../apps/native/src/lib/decklist";
import { api } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  registerPlayers,
  seedOrganizer,
} from "./specHelpers";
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
    now: Date.parse("2026-12-13T00:00:00Z"),
    toFake: ["Date"],
  }),
);
afterEach(() => vi.useRealTimers());

async function event() {
  const t = createConvexTest(true);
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
        if (enforced && status !== "legal") {
          await expect(save).rejects.toMatchObject({
            data: {
              code: "DECKLIST_REFUSED",
              status,
              format: "standard",
              revision: expectedRevision + 1,
              dataVersion: standardVersion,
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
            dataVersion: standardVersion,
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
    await t.run((ctx) => ctx.db.patch(membership, { status: "inactive" }));
    await expect(
      other.query(lists.listDecklistsForReview, queueArgs),
    ).rejects.toThrow("Unauthorized");
    await expect(other.mutation(setup, disable)).rejects.toThrow(
      "Unauthorized",
    );
  },
);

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
    check: { status: "unverified", format: "modern" },
  });
  expect((await review()).page[0].status).toBe("unverified");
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
  vi.setSystemTime(standardExpiry);
  expect((await review()).page[0]).toMatchObject({
    status: "unverified",
    acceptedStatus: "legal",
  });
  expect(await view()).toMatchObject({
    decklist: { verdict: { status: "legal", revision: 3 } },
    check: { revision: 3, issues: [{ rule: "expired" }] },
  });
  await expect(
    player.mutation(lists.submitMyDecklist, {
      ...legal,
      tournamentId,
      expectedRevision: 3,
    }),
  ).rejects.toMatchObject({
    data: { status: "unverified", rules: ["expired"] },
  });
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
      );
    const before = await actions();
    expect(before.preview.status).toBe("illegal");
    expect(await before.submit()).toMatchObject({
      ok: false,
      refusal: { status: "illegal", rules: ["banned"] },
    });
    expect(draft).toEqual(original);
    vi.setSystemTime(standardExpiry);
    expect(await (await actions()).submit()).toMatchObject({
      ok: false,
      refusal: { status: "unverified" },
    });
    vi.setSystemTime(Date.parse("2026-12-13T00:00:00Z"));
    await owner.mutation(setup, {
      tournamentId,
      enforceDecklistLegality: false,
    });
    expect(await (await actions()).submit()).toMatchObject({ ok: true });
    expect((await view())?.check?.status).toBe("illegal");
  },
);

test("a clean first page does not hide a later flagged submission", async () => {
  const { owner, tournamentId, player, other } = await event();
  await owner.mutation(setup, { tournamentId, enforceDecklistLegality: false });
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
  const page = (cursor: string | null) =>
    owner.query(lists.listDecklistsForReview, {
      tournamentId,
      now: Date.now(),
      paginationOpts: { numItems: 1, cursor },
    });
  const first = await page(null);
  expect(first).toMatchObject({ isDone: false, page: [] });
  expect((await page(first.continueCursor)).page).toMatchObject([
    { playerName: "Player 2", status: "illegal" },
  ]);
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

test("creation guidance and organizer setup use the same release window", async () => {
  const { t, owner, tournamentId } = await event();
  const publicWindow = await t.query(
    api.tournaments.lifecycle.getStandardWindow,
    {},
  );
  const managed = await owner.query(
    api.tournaments.lifecycle.getTournamentSetup,
    { tournamentId },
  );
  expect(publicWindow).toEqual(managed.standardWindow);
  expect(publicWindow.expires).toBe(standardExpiry);
  expect(publicWindow.from % 60000).toBe(0);
  expect(publicWindow.expires % 60000).toBe(0);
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
    check: { status: "unverified" },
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
          dataVersion: standardVersion,
          format: "standard",
        },
      },
    },
  ]);
  expect(JSON.stringify(saved)).not.toContain("Badgermole Cub");
});
