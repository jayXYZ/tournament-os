const { createHash } = require("node:crypto");
const { gzipSync } = require("node:zlib");

const json = JSON.stringify([["Restart Fixture", "LLLLLL", 0]]);

module.exports = {
  name: "Preview restart",
  slug: "preview-restart",
  extra: {
    run: process.env.PREVIEW_RUN,
    hash: createHash("sha256").update(json).digest("hex"),
    gzip: Array.from(gzipSync(json)),
  },
};
