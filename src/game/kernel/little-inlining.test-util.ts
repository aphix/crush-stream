import { setFlagsFromString } from "node:v8";

/**
 * Imported first, before any code runs hot: V8 may inline next to nothing in this process (its budgets are 460 and 920 bytes of bytecode), so a number that only stays unboxed because a call happens to
 * be inlined is boxed here at once, and not some day when another line pushes the call out of its caller's budget.
 */
setFlagsFromString("--max-inlined-bytecode-size=100");
setFlagsFromString("--max-inlined-bytecode-size-cumulative=200");
