import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "../../../app");

/** All global stylesheets in load order, joined — source-contract tests grep this. */
export function readAppStyles(): string {
  const files = ["globals.css", "legacy.css"].map((name) => join(appDir, name)).filter(existsSync);
  const stylesDir = join(appDir, "styles");
  if (existsSync(stylesDir)) {
    for (const name of readdirSync(stylesDir).sort()) {
      if (name.endsWith(".css")) files.push(join(stylesDir, name));
    }
  }
  return files.map((file) => readFileSync(file, "utf8")).join("\n");
}
