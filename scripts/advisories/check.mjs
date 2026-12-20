import { readFileSync } from "node:fs";
import { audit } from "./inputs.mjs";
import { evaluate, exceptions } from "./policy.mjs";

try {
  const lock = readFileSync(new URL("../../pnpm-lock.yaml", import.meta.url));
  if (process.argv.length === 3 && process.argv[2] === "--offline") {
    await audit(lock, true);
    console.log("Public audit inputs verified offline.");
  } else {
    if (process.argv.length !== 2)
      throw new Error("Only --offline is supported.");
    const allowed = exceptions(
      JSON.parse(readFileSync(new URL("exceptions.json", import.meta.url))),
    );
    const result = evaluate(await audit(lock), allowed);
    console.log("Locked package versions:", result.total, result.counts);
    for (const line of result.lines) console.log(line);
    process.exitCode = result.failed ? 1 : 0;
  }
} catch (error) {
  console.error(
    "Audit incomplete.",
    error instanceof SyntaxError ? "Invalid exceptions JSON." : error.message,
  );
  process.exitCode = 2;
}
