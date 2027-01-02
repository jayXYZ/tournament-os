import fs from "node:fs";
import { join } from "node:path";

// SQLite, the backend and the CLI delete temporary files while this walks, so
// anything that vanishes below a root counts as empty. Every other error
// throws: the caller must not carry on without knowing how much is there.
function blocks(path) {
  const stat = fs.lstatSync(path);
  if (!stat.isDirectory()) return stat.blocks;
  return fs.readdirSync(path).reduce((sum, name) => {
    try {
      return sum + blocks(join(path, name));
    } catch (error) {
      if (error.code === "ENOENT") return sum;
      throw error;
    }
  }, stat.blocks);
}

// Allocated KiB, like `du -sk`. A missing root throws.
export function diskUsage(...roots) {
  return roots.reduce((sum, root) => sum + blocks(root), 0) / 2;
}

// Runs `attempt(run)`, and once more from scratch if a command timed out
// before `run` started. Once it has started, a second attempt could hide a
// real failure. A stop signal sets the exit code and also rules one out.
export async function retrySetup(attempt, run) {
  let started = false;
  const tracked = (env) => {
    started = true;
    return run(env);
  };
  try {
    return await attempt(tracked);
  } catch (error) {
    if (started || error.code !== "ETIMEDOUT" || process.exitCode) throw error;
    console.error("Setup timed out. Retrying once on a fresh backend.");
    console.error(error.message);
  }
  return await attempt(tracked);
}
