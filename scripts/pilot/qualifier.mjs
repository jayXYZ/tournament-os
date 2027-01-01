import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { browse } from "./browser.mjs";
import { local } from "./local.mjs";
import {
  button,
  eventName,
  names,
  expected,
  paper,
  picker,
  held,
  release,
  preview,
  download,
  published,
  privateFields,
} from "./prize-sheet.mjs";

const { lifecycle, rounds, registrations, registrationFields, entrantImport } =
  api.tournaments;
const header = "name,email,publisher_id,eligibility\r\n";
const csv =
  header +
  [
    '"Zoë, ""Ace""",ace@field.invalid,000721,yes',
    "=River,,000722,yes",
    "Lou,,000723,yes",
    "lou,,000725,yes",
    "",
  ].join("\r\n");

async function importFile(page, roster) {
  const dialog = page.getByRole("dialog", { name: "Import entrants" });
  const confirm = dialog.getByRole("button", { name: /^Confirm import/ });
  async function preview(contents, summary) {
    await dialog.getByLabel("Entrant CSV").setInputFiles({
      name: "qualifier.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(contents),
    });
    await button(dialog, "Preview CSV").click();
    await expect(dialog).toContainText(summary);
    await expect(dialog).toContainText("Column 3 (publisher_id)");
    await expect(dialog).toContainText("Column 4 (eligibility)");
    await expect(dialog).not.toContainText(/00072/);
  }
  await button(page, "Import CSV").click();
  const template = page.waitForEvent("download");
  await dialog.getByRole("link", { name: /Download .* template/ }).click();
  assert.equal(readFileSync(await (await template).path(), "utf8"), header);
  await preview(
    header +
      [
        "Lou,,000723,yes",
        "lou,,000724,yes",
        "Bad,bad,000725,yes",
        "Missing,,,yes",
        "Other,,000726,",
        "Same,,000723,yes",
      ].join("\r\n"),
    "1 ready · 1 duplicate · 4 errors",
  );
  for (const detail of [
    "Matches line 2",
    "Enter a valid email",
    "Enter the publisher ID",
    "Confirm eligibility",
    "Publisher ID repeats line 2",
  ])
    await expect(dialog).toContainText(detail);
  await expect(confirm).toBeDisabled();
  assert.equal((await roster()).length, 0);
  await preview(csv, "3 ready · 1 duplicate · 0 errors");
  await confirm.click();
  await expect(dialog).toBeHidden();
  await button(page, "Import CSV").click();
  await preview(csv, "0 ready · 4 duplicates · 0 errors");
  await expect(confirm).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const entries = await roster();
  assert.deepEqual(
    entries.map(({ registration }) => registration.playerName).sort(),
    names.slice(0, 3).sort(),
  );
  assert(
    entries.every(
      ({ registration }) => registration.entryStatus === "confirmed",
    ),
  );
  console.log("import and repeat");
}

await local(async (env) => {
  const owner = env.actor("Owner"),
    visitor = env.actor("Visitor");
  const { organizationId } = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Test Club" },
  );
  await env.approve(organizationId);
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: eventName,
      format: "standard",
      playerCapacity: 4,
      startDate: Date.now() + 3600000,
      phases: [
        {
          phaseOrder: 1,
          phaseRoundMode: "fixed",
          phaseTotalRounds: 1,
          phaseCutoff: { kind: "top_X_players", playerCount: 2 },
        },
        {
          phaseOrder: 2,
          phaseType: "single_elimination",
          phaseRoundMode: "dynamic",
        },
      ],
    },
  );
  const event = { tournamentId };
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
    registrationRequiresApproval: true,
    registrationFields: {
      expected: null,
      next: { publisher: "required", eligibility: "required" },
    },
  });
  await owner.mutation(lifecycle.updatePairingsAutoPublish, {
    ...event,
    autoPublishPairings: false,
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const board = () => owner.query(rounds.getPairingsBoard, event);
  const {
    tournament: { publicCode },
  } = await board();
  const path = "/tournaments/" + publicCode,
    base = "/admin" + path;
  const roster = async () =>
    (
      await owner.query(registrations.listRegistrationPage, {
        ...event,
        paginationOpts: { numItems: 10, cursor: null },
      })
    ).page;
  await browse(env, async (open) => {
    const manager = await open("Owner", base + "/registrations");
    await importFile(manager, roster);
    const ace = env.actor("Ace");
    // The Claim lists the account's name, so give it the one in the file.
    await ace.mutation(api.users.savePlayerNames, {
      username: "ace",
      firstName: "Zoë,",
      lastName: '"Ace"',
      listedAs: "realName",
    });
    const checkFiling = async (client, name, publisherId) => {
      const { registration } = (await roster()).find(
        (r) => r.registration.playerName === name,
      );
      const target = { registrationId: registration._id };
      const filing = await client.query(registrationFields.mine, target);
      assert.partialDeepStrictEqual(filing, {
        shared: false,
        answers: { publisherId, eligible: true },
      });
      for (const reader of [owner, visitor])
        assert.equal(
          await reader.query(registrationFields.shared, target),
          null,
        );
    };

    const applicant = await open("Sky", path);
    await applicant
      .getByRole("textbox", { name: /Publisher ID/ })
      .fill("000724");
    await applicant.getByRole("checkbox", { name: /I meet/ }).check();
    await button(applicant, "Request to register").click();
    await expect(
      applicant.getByText("Registration pending organizer approval"),
    ).toBeVisible();
    await button(manager, "Manage Sky").click();
    await manager
      .getByRole("menuitem", { name: "Approve registration" })
      .click();
    await expect(
      applicant.getByText("You're registered", { exact: true }),
    ).toBeVisible();
    // The app files a new account only once setup is done.
    await visitor.mutation(api.users.upsertMe, {});
    const desk = await open("Visitor", "/settings");
    await button(desk, "Create staff code").click();
    await manager.goto(base + "/settings");
    await manager.getByRole("radio", { name: /Scorekeepers/ }).check();
    await manager
      .getByLabel("Staff code")
      .fill(await desk.locator("output").innerText());
    await button(manager, "Assign scorekeeper").click();
    await desk
      .getByRole("link", { name: /Local Qualifier · scorekeeper/ })
      .click();
    await expect(desk.getByText(/Waiting for published/)).toBeVisible();
    await checkFiling(ace, names[0], "000721");
    await checkFiling(env.actor("Sky"), "Sky", "000724");
    await assert.rejects(
      visitor.query(entrantImport.preview, { ...event, csv }),
      /Unauthorized/,
    );
    await expect(
      desk.getByRole("button", {
        name: /Import CSV|Print|Export CSV|Review standings/,
      }),
    ).toHaveCount(0);
    const first = await owner.mutation(rounds.startTournament, event);
    await owner.mutation(rounds.publishPairings, { roundId: first });
    await expect(desk.getByText("Awaiting result")).toHaveCount(2);
    async function score(table, winner, loserGames, draws = 0) {
      const row = desk
        .getByRole("listitem")
        .filter({ hasText: "Table " + table });
      await row.locator("summary").click();
      const fields = row.getByRole("spinbutton");
      const players = await row
        .locator("label")
        .evaluateAll((labels) =>
          labels
            .slice(0, 2)
            .map((l) => l.innerText.trim().replace(/ wins$/, "")),
        );
      assert.equal(players.length, 2);
      const index = winner ? players.indexOf(winner) : 0;
      assert(index >= 0);
      await fields.nth(index).fill("2");
      await fields.nth(1 - index).fill(String(loserGames));
      await row.getByLabel("Drawn games").fill(String(draws));
      await button(row, "Record score").click();
      await expect(row.getByText(draws + " drawn games")).toBeVisible();
      return [players[index], players[1 - index]];
    }
    const { swiss, final } = expected(
      await score(1, null, 1),
      await score(2, null, 0, 3),
    );
    const spectator = await open(null, path);
    const region = spectator.getByRole("region", {
      name: "Pairings and standings",
    });
    await region.getByRole("tab", { name: "Standings" }).click();
    const standings = base + "/standings";
    const complete = (roundId) =>
      owner.mutation(rounds.completeRound, { roundId });
    async function cut() {
      const { advanceTarget } = await board();
      await owner.mutation(rounds.advance, {
        ...event,
        expectedTarget: advanceTarget,
      });
      return (await owner.query(rounds.getCurrentRound, event))._id;
    }
    const publicTable = async () => {
      const result = await env
        .actor()
        .query(api.tournaments.publicResults.getPublicStandings, {
          publicCode,
        });
      assert.doesNotMatch(JSON.stringify(result), privateFields);
      return result.standings;
    };
    async function unavailable(roundId, scope) {
      assert.equal(
        await owner.query(rounds.getStandingsCsv, {
          ...event,
          roundId,
          scope,
          requestKey: crypto.randomUUID(),
        }),
        null,
      );
    }
    await complete(first);
    await unavailable(first, "phase");
    await manager.goto(standings);
    await held(manager, 1);
    await published(region, null);
    await paper(manager, 1, swiss);
    await release(manager);
    await published(region, swiss);
    const approved = await publicTable();
    assert.equal(approved.roundNumber, 1);
    assert(approved.rows.every((r) => !("registrationStatus" in r)));
    const request = { ...event, roundId: first, requestKey: "desk" };
    for (const [query, args] of [
      [rounds.previewStandings, { roundId: first }],
      [rounds.getStandingsCsv, { ...request, scope: "phase" }],
      [rounds.getRoundPrint, { ...request, kind: "standings" }],
    ])
      await assert.rejects(visitor.query(query, args), /Unauthorized/);
    const original = await download(manager, 1, "phase", swiss);
    await download(manager, 1, "round", swiss);
    // Leave two independent previews open across a held cut and rewind.
    const second = await open("Owner", standings);
    const rejectedDownloads = [];
    second.on("download", (file) =>
      rejectedDownloads.push(file.suggestedFilename()),
    );
    const stale = await preview(second, 1, "phase");
    await button(manager, "Print").click();
    const modal = manager.getByRole("dialog", { name: "Print preview" });
    await expect(button(modal, "Print")).toBeEnabled();
    await cut();
    assert.deepEqual(await publicTable(), approved);
    await owner.mutation(rounds.rewindLatestRound, event);
    await expect(modal.getByRole("alert")).toContainText("This round changed");
    await expect(button(modal, "Print")).toHaveCount(0);
    await manager.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    await published(region, null);
    await complete(first);
    await held(manager, 1);
    await release(manager);
    await published(region, swiss);
    // The replay restores the table under a new version, so no place read
    // before the rewind can match it.
    const replayed = await publicTable();
    assert.notEqual(replayed.version, approved.version);
    assert.deepEqual({ ...replayed, version: approved.version }, approved);
    // Even an identical replacement needs a fresh export preview.
    await button(stale, "Download CSV").click();
    await expect(stale.getByRole("alert")).toContainText("Standings changed");
    await second.close();
    assert.deepEqual(rejectedDownloads, []);
    assert.equal(await download(manager, 1, "phase", swiss), original);
    await paper(manager, 1, swiss);
    const last = await cut();
    await owner.mutation(rounds.publishPairings, { roundId: last });
    await expect(desk.getByText("Awaiting result")).toHaveCount(1);
    assert.deepEqual(await score(1, final[0][0], 0), [
      final[0][0],
      final[1][0],
    ]);
    await complete(last);
    await unavailable(last, "round");
    assert.deepEqual(await publicTable(), replayed);
    await manager.goto(standings);
    await held(manager, 2);
    await published(region, swiss);
    assert.equal(await download(manager, 1, "phase", swiss), original);
    await paper(manager, 2, final);
    await release(manager);
    await published(region, final);
    await download(manager, 2, "round", final);
    await owner.mutation(lifecycle.completeTournament, event);
    await expect(desk.getByText(/assignment is unavailable/)).toBeVisible();
    await expect(button(manager, "Review standings")).toBeVisible();
    await unavailable(last, "final");
    assert.equal((await publicTable()).final, false);
    await published(region, final);
    await expect(region.getByText("Final standings")).toHaveCount(0);
    const pending = await picker(manager);
    await expect(
      pending.getByRole("option", {
        name: "Final standings — Final standings not released",
      }),
    ).toHaveJSProperty("disabled", true);
    await manager.keyboard.press("Escape");
    await expect(pending).toBeHidden();
    await release(manager, true);
    await expect(region.getByText("Final standings")).toBeVisible();
    await published(region, final);
    assert.equal((await publicTable()).final, true);
    await download(manager, 2, "final", final);
    await paper(manager, 2, final);
    console.log(
      "Verified Swiss and final held and released PDFs on Letter and A4",
    );
  });
});
