// Writes public/licenses.txt before each build: the repository's NOTICE, its
// third-party notices and the Apache License 2.0, so that the site serves the
// license texts of the code and fonts it ships.
import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const text = ["NOTICE", "THIRD_PARTY_NOTICES.md", "LICENSE"]
  .map((name) => readFileSync(new URL(name, root), "utf8").trim())
  .join("\n\n\n");
writeFileSync(new URL("../public/licenses.txt", import.meta.url), `${text}\n`);
