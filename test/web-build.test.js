import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { build } from "esbuild";

test("the browser bundles shipped in Docker match their sources", async () => {
  const { outputFiles } = await build({
    entryPoints: ["web/app.js", "web/style.css"],
    bundle: true,
    format: "esm",
    external: ["*.ttf"],
    outdir: "public",
    write: false,
  });
  for (const file of outputFiles) {
    assert.ok((await readFile(file.path)).equals(Buffer.from(file.contents)),
      file.path + " is stale. Run npm run build:web.");
  }
});
