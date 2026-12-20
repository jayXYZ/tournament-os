import assert from "node:assert/strict";
import { test } from "node:test";
import { audit, fingerprint } from "./inputs.mjs";
import { evaluate, exceptions } from "./policy.mjs";

const sample = {
  ghsa: "GHSA-2345-6789-cfgh",
  name: "fixture",
  version: "1.0.0",
  severity: "high",
  scope: "dev",
  owner: "Fixture maintainer",
  reason: "Synthetic exception for tests",
  expires: "2030-02-01",
};
const today = "2030-01-01";

function report(severity, dev = true) {
  const vulnerabilities = {
    info: 0,
    low: 0,
    moderate: 0,
    high: 0,
    critical: 0,
  };
  const advisories = {};
  if (severity) {
    vulnerabilities[severity]++;
    advisories[1] = {
      id: 1,
      github_advisory_id: sample.ghsa,
      module_name: sample.name,
      severity,
      findings: [{ version: sample.version, dev }],
    };
  }
  return { advisories, metadata: { totalDependencies: 3, vulnerabilities } };
}

function check(data, entries = []) {
  return evaluate(
    {
      status: Object.keys(data.advisories).length ? 1 : 0,
      stdout: JSON.stringify(data),
    },
    exceptions(entries, today),
  );
}

test("clean and moderate-only reports pass even though pnpm exits 1 for moderate", () => {
  assert.equal(check(report()).failed, false);
  assert.equal(check(report("moderate")).failed, false);
});

test("high and critical findings fail in either graph", () => {
  for (const severity of ["high", "critical"]) {
    for (const dev of [true, false]) {
      const result = check(report(severity, dev));
      assert.equal(result.failed, true);
      assert.deepEqual(result.lines, [
        "Open " +
          (dev ? "dev" : "production") +
          " " +
          severity +
          " fixture@1.0.0 " +
          sample.ghsa,
      ]);
    }
  }
});

test("a live exception remains visible and only covers the exact finding", () => {
  const result = check(report("high"), [sample]);
  assert.equal(result.failed, false);
  assert.match(result.lines[0], /Excepted until 2030-02-01/);
  assert.equal(result.lines.length, 1);
  const unused = check(report(), [sample]);
  assert.equal(unused.failed, false);
  assert.match(unused.lines[0], /Unused exception/);
  for (const change of [
    { name: "other" },
    { ghsa: "GHSA-2345-6789-cfgj" },
    { scope: "production" },
  ]) {
    assert.equal(
      check(report("high"), [{ ...sample, ...change }]).failed,
      true,
    );
  }
  assert.equal(check(report("critical"), [sample]).failed, true);
  const two = report("high");
  two.advisories[1].findings.push({ version: "1.0.1", dev: true });
  assert.equal(check(two, [sample]).failed, true);
});

test("invalid or expired exceptions fail even on a clean graph", () => {
  for (const change of [
    { expires: today },
    { expires: "2029-12-31" },
    { expires: "2030-02-30" },
    { expires: "2030-02-01T12:00Z" },
    { severity: "moderate" },
    { owner: " " },
    { reason: null },
    { ghsa: "*" },
    { version: "1.x" },
    { scope: "*" },
    { name: "*" },
  ]) {
    assert.throws(() => check(report(), [{ ...sample, ...change }]));
  }
  assert.throws(() => check(report(), [sample, sample]));
  assert.throws(() => check(report(), {}));
});

test("offline exception checks enforce the schema without consulting today's date", () => {
  const past = { ...sample, expires: "2001-01-01" };
  assert.equal(exceptions([past], null).size, 1);
  assert.throws(() => exceptions([past, past], null));
  assert.throws(() => exceptions([{ ...past, owner: "" }], null));
  assert.throws(() => exceptions([{ ...past, expires: "2001-02-29" }], null));
});

test("inconsistent counts, exit status and malformed findings cannot pass", () => {
  const data = report("high");
  assert.throws(() =>
    evaluate({ status: 0, stdout: JSON.stringify(data) }, new Map()),
  );
  assert.throws(() => check({ ...data, advisories: {} }));
  for (const change of [
    { findings: [] },
    { findings: [{ version: "1.0.0" }] },
    { severity: "unknown" },
    { github_advisory_id: null },
    { module_name: "bad\nname" },
  ]) {
    const bad = report("high");
    Object.assign(bad.advisories[1], change);
    assert.throws(() => check(bad));
  }
});

test("registry outage, invalid JSON and failed processes are incomplete audits", () => {
  for (const result of [
    { status: 1, stdout: '{"error":{"code":"ERR_PNPM_AUDIT_BAD_RESPONSE"}}' },
    { status: 1, stdout: "unavailable" },
    { status: 0, stdout: "{}" },
    { status: 1, stdout: JSON.stringify(report()) },
    { status: null, signal: "SIGTERM", stdout: JSON.stringify(report()) },
    {
      status: 0,
      error: new Error("timeout"),
      stdout: JSON.stringify(report()),
    },
  ]) {
    assert.throws(() => evaluate(result, new Map()), /registry availability/);
  }
});

test("public input review survives stable updates but covers new names and prereleases", () => {
  const base = fingerprint({ a: ["1.0.1"], b: ["2.0.0", "2.1.0-beta.1"] });
  assert.equal(
    base,
    fingerprint({ b: ["2.1.0-beta.1"], a: ["2.0.0", "1.1.0"] }),
  );
  assert.notEqual(base, fingerprint({ a: ["1.0.1"], b: ["2.1.0-beta.2"] }));
  assert.notEqual(
    base,
    fingerprint({ a: ["1.0.1+local"], b: ["2.1.0-beta.1"] }),
  );
  assert.notEqual(base, fingerprint({ other: ["1.0.1"], b: ["2.1.0-beta.1"] }));
  for (const bad of [{}, null, [], { a: [] }, { a: [1] }])
    assert.throws(() => fingerprint(bad));
});

test("offline pnpm preflight rejects an unreviewed synthetic package", async () => {
  const lock = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      fixture:
        specifier: 1.0.0
        version: 1.0.0
packages:
  fixture@1.0.0:
    resolution: {integrity: sha512-AAAA}
snapshots:
  fixture@1.0.0: {}
`;
  await assert.rejects(audit(lock, true), /Review changed public inputs/);
});
