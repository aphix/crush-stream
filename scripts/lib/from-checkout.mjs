/** Loaded with `--import` by `fit.mjs --against`: every `src/` module comes from the checkout in FIT_ROOT where it has it, bar the measure and its table, so both checkouts are read by one measure. */
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const own = new URL("../../", import.meta.url).href;
const other = pathToFileURL(`${process.env.FIT_ROOT}/`).href;
const MEASURE = /\/(surface-(faces|fit|view)|fit-(read|states|table)|lamp-cover)\.test-util\.ts$/;

registerHooks({
  resolve(specifier, context, next) {
    // The other checkout's own files take their packages from this one: it may have none installed, and two copies of three share no classes.
    if (context.parentURL?.startsWith(`${other}src/`) && !/^(\.|\/|file:|node:|data:)/.test(specifier)) return next(specifier, { ...context, parentURL: `${own}package.json` });
    const found = next(specifier, context);
    if (!found.url.startsWith(`${own}src/`) || MEASURE.test(found.url)) return found;
    const there = `${other}${found.url.slice(own.length)}`;
    return existsSync(fileURLToPath(there)) ? { ...found, url: there } : found;
  },
});
