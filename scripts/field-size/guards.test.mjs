import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { diskUsage, retrySetup } from "./guards.mjs";

const failure = (code) => Object.assign(Error(code), { code });

function directory(t) {
  const root = fs.mkdtempSync(join(tmpdir(), "guards-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(join(root, "nested"));
  fs.writeFileSync(join(root, "nested", "kept"), Buffer.alloc(64 * 1024, 1));
  fs.writeFileSync(join(root, "doomed"), Buffer.alloc(64 * 1024, 1));
  return root;
}

// Fails one call the way the kernel would if the path had just changed.
function intercept(t, method, path, code) {
  const original = fs[method];
  t.mock.method(fs, method, (target, ...rest) => {
    if (target === path) throw failure(code);
    return original(target, ...rest);
  });
}

test("adds up every root, including nested files", (t) => {
  const root = directory(t);
  const size = diskUsage(root);
  assert(size >= 128, `${size} KiB`);
  assert.equal(diskUsage(root, root), size * 2);
});

test("skips a file deleted between the listing and the stat", (t) => {
  const root = directory(t);
  intercept(t, "lstatSync", join(root, "doomed"), "ENOENT");
  const size = diskUsage(root);
  assert(size >= 64 && size < 128, `${size} KiB`);
});

test("skips a directory deleted before it is listed", (t) => {
  const root = directory(t);
  intercept(t, "readdirSync", join(root, "nested"), "ENOENT");
  const size = diskUsage(root);
  assert(size >= 64 && size < 128, `${size} KiB`);
});

test("throws when usage is unknown", (t) => {
  const root = directory(t);
  assert.throws(() => diskUsage(join(root, "missing")), { code: "ENOENT" });
  intercept(t, "lstatSync", join(root, "doomed"), "EACCES");
  assert.throws(() => diskUsage(root), { code: "EACCES" });
});

test("retries a setup timeout once", async (t) => {
  t.mock.method(console, "error", () => {});
  let attempts = 0;
  const result = await retrySetup(
    async (run) => {
      if (++attempts === 1) throw failure("ETIMEDOUT");
      return await run("env");
    },
    async (env) => env + " ran",
  );
  assert.equal(result, "env ran");
  assert.equal(attempts, 2);

  attempts = 0;
  await assert.rejects(
    retrySetup(async () => {
      attempts++;
      throw failure("ETIMEDOUT");
    }),
    { code: "ETIMEDOUT" },
  );
  assert.equal(attempts, 2);
});

test("never retries other failures or a run that started", async () => {
  let attempts = 0;
  await assert.rejects(
    retrySetup(async () => {
      attempts++;
      throw failure("EACCES");
    }),
    { code: "EACCES" },
  );
  await assert.rejects(
    retrySetup(
      async (run) => {
        attempts++;
        await run();
      },
      async () => {
        throw failure("ETIMEDOUT");
      },
    ),
    { code: "ETIMEDOUT" },
  );
  assert.equal(attempts, 2);
});

test("never retries after a stop signal", async () => {
  let attempts = 0;
  const before = process.exitCode;
  try {
    await assert.rejects(
      retrySetup(async () => {
        attempts++;
        process.exitCode = 130;
        throw failure("ETIMEDOUT");
      }),
      { code: "ETIMEDOUT" },
    );
  } finally {
    process.exitCode = before;
  }
  assert.equal(attempts, 1);
});
