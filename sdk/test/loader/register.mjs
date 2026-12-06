// Loaded with `node --import` before the tests. Lets Node run the TypeScript
// sources in place. They import each other as "./name.js", the file tsc writes
// next to them in dist, so a relative ".js" import loads the ".ts" file beside
// it when there is no ".js" file there.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.\.?\//.test(specifier) && specifier.endsWith(".js") && context.parentURL?.startsWith("file:")) {
      const source = new URL(`${specifier.slice(0, -3)}.ts`, context.parentURL);
      if (!existsSync(new URL(specifier, context.parentURL)) && existsSync(source)) {
        return nextResolve(source.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});
