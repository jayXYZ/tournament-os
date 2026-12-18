import assert from "node:assert/strict";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { preview, table } from "./event.mjs";

// Replay retained tables only. The source rolls back two round-two draws.
// The corrected no-show still needs its separate participation decision.
export async function recover(fixture, { records, dq }) {
  const {
    owner,
    event,
    ids,
    first,
    book,
    seats,
    swap,
    admit,
    next,
    publish,
    absent,
    score,
    complete,
    drop,
  } = fixture;
  await swap();
  await admit();
  assert.equal(records.length, 8);
  for (const [i, round] of records.entries()) {
    const id = i === 0 ? first : await next();
    const draw = await seats(id);
    assert.equal(draw.length, round.length);
    if (i > 0 && i < 5) book.review(draw, i === 1 ? [16] : [15, 16]);
    for (const [t, a, b] of round)
      assert.deepEqual(
        book.pair(table(draw, t || undefined).players),
        b ? [a, b] : [a],
      );
    await publish(id);
    for (const [t, a, b, x, y, d] of round) {
      if (!t) continue;
      let row = table(draw, t);
      if (i === 0 && b === 16) {
        await absent(row, [16], true);
        row = table(await seats(id), t);
      }
      if (i === 5 && [a, b].includes(dq)) {
        await owner.mutation(
          api.tournaments.adjudication.record,
          await preview(owner, {
            kind: "dq",
            registrationId: ids[dq - 1],
            reason: "Replay",
          }),
        );
      } else if (x + y + d === 0) await absent(row, [a, b], false);
      else await score(row, x, y, d);
    }
    await complete(id);
    await book.save(id, await seats(id), i >= 5 ? dq : undefined);
    assert.deepEqual(book.records[i], round);
    if (i === 1) await drop();
  }
  await owner.mutation(api.tournaments.lifecycle.completeTournament, event);
  for (const id of book.roundIds) await book.check(id, dq);
  console.log("recovered", records.flat().length, "matches");
}
