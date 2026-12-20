const levels = ["info", "low", "moderate", "high", "critical"];
const blocks = (severity) => severity === "high" || severity === "critical";
const record = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const nonempty = (value) => typeof value === "string" && value.trim() !== "";

function key({ ghsa, name, version, severity, scope }) {
  if (
    ![ghsa, name, version].every(nonempty) ||
    !/^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(ghsa) ||
    !/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) ||
    !/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(version) ||
    !levels.includes(severity) ||
    !["production", "dev"].includes(scope)
  )
    throw new Error("Invalid finding or exception key.");
  return [scope, severity, name + "@" + version, ghsa].join(" ");
}

export function exceptions(
  entries,
  today = new Date().toISOString().slice(0, 10),
) {
  if (!Array.isArray(entries)) throw new Error("Expected an exception list.");
  const allowed = new Map();
  for (const entry of entries) {
    if (
      !record(entry) ||
      !blocks(entry.severity) ||
      !nonempty(entry.owner) ||
      !nonempty(entry.reason) ||
      !nonempty(entry.expires) ||
      !/^\d{4}-\d\d-\d\d$/.test(entry.expires) ||
      !Number.isFinite(Date.parse(entry.expires)) ||
      new Date(entry.expires).toISOString().slice(0, 10) !== entry.expires
    ) {
      throw new Error(
        "Each exception needs an owner, reason and valid YYYY-MM-DD UTC expiry.",
      );
    }
    const id = key(entry);
    if (today !== null && entry.expires <= today)
      throw new Error("Expired exception for " + id);
    if (allowed.has(id)) throw new Error("Duplicate exception for " + id);
    allowed.set(id, entry.expires);
  }
  return allowed;
}

export function evaluate({ status, stdout, error, signal }, allowed) {
  // pnpm exits 1 both for findings and for some operational failures. Never
  // print raw registry output, stderr, or unvalidated fields in Actions.
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new Error("No JSON report. Check pnpm and registry availability.");
  }
  const { advisories, metadata } = report ?? {};
  if (
    error ||
    signal ||
    !record(advisories) ||
    !record(metadata?.vulnerabilities) ||
    !Number.isSafeInteger(metadata.totalDependencies) ||
    metadata.totalDependencies < 1 ||
    status !== (Object.keys(advisories).length ? 1 : 0)
  ) {
    throw new Error(
      "Incomplete pnpm audit. Check pnpm and registry availability.",
    );
  }
  const counts = Object.fromEntries(levels.map((level) => [level, 0]));
  const lines = [];
  const unused = new Set(allowed.keys());
  let failed = false;
  for (const [id, advisory] of Object.entries(advisories)) {
    const {
      severity,
      module_name: name,
      github_advisory_id: ghsa,
      findings,
    } = advisory ?? {};
    if (
      !Number.isSafeInteger(advisory?.id) ||
      String(advisory.id) !== id ||
      !levels.includes(severity) ||
      !Array.isArray(findings) ||
      findings.length === 0
    ) {
      throw new Error("Invalid pnpm advisory.");
    }
    counts[severity]++;
    for (const finding of findings) {
      if (typeof finding?.dev !== "boolean") {
        throw new Error("Invalid pnpm finding.");
      }
      const scope = finding.dev ? "dev" : "production";
      const match = key({
        scope,
        severity,
        name,
        version: finding.version,
        ghsa,
      });
      if (!blocks(severity)) continue;
      const expiry = allowed.get(match);
      unused.delete(match);
      if (!expiry) failed = true;
      lines.push((expiry ? "Excepted until " + expiry : "Open") + " " + match);
    }
  }
  if (
    levels.some((level) => counts[level] !== metadata.vulnerabilities[level])
  ) {
    throw new Error("Advisory counts disagree with pnpm metadata.");
  }
  for (const id of unused)
    lines.push("Unused exception, review for removal " + id);
  return { failed, lines, counts, total: metadata.totalDependencies };
}
