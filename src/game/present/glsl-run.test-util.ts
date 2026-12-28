import { must } from "../kernel/must.test-util.ts";
import { type NodeValue, operate, shaderMath } from "./node-graph.test-util.ts";

/**
 * The game's own GLSL run on the CPU, for rows that hold a node graph to it. It reads the part of the language the patches are written in: functions with `out` parameters, one struct, constant arrays,
 * `if`, `for`, swizzles. A vector is never changed in place: a write to one lane makes a new vector, as GLSL copies them.
 */

export type GlslValue = number | boolean | readonly GlslValue[] | { readonly [field: string]: GlslValue };
type Builtin = (...given: GlslValue[]) => GlslValue;

type Expression = (scope: Scope) => GlslValue;
/** What a statement returned; undefined: the next one runs. */
type Returned = { readonly value: GlslValue } | undefined;
type Statement = (scope: Scope) => Returned;
type Parameter = { readonly name: string; readonly writes: boolean };
type Callable = { readonly parameters: readonly Parameter[]; readonly body: Statement };
/** An argument of a call, and the variable it names when it is one (an `out` parameter is written back to it). */
type Argument = { readonly read: Expression; readonly variable: string | null };

const TOKEN = /\d+\.?\d*(?:e[-+]?\d+)?|\.\d+|[A-Za-z_]\w*|<<|>>|<=|>=|==|!=|&&|\|\||\+\+|[-+*/]=|\S/g;
const NOT_CODE = /\/\/.*|\/\*[\s\S]*?\*\/|^\s*#.*$/gm;
const PRECEDENCE: Readonly<Record<string, number>> = { "||": 1, "&&": 2, "|": 3, "&": 4, "==": 5, "!=": 5, "<": 6, ">": 6, "<=": 6, ">=": 6, "<<": 7, ">>": 7, "+": 8, "-": 8, "*": 9, "/": 9, "%": 9 };
/** The types and how many lanes each has. */
const LANES: Readonly<Record<string, number>> = { void: 0, float: 1, int: 1, bool: 1, vec2: 2, vec3: 3, vec4: 4, ivec2: 2, ivec3: 3, ivec4: 4, mat2: 4 };
const QUALIFIERS: Readonly<Record<string, true>> = { const: true, highp: true, flat: true, centroid: true, in: true };
/** What the program is handed: a declaration alone. */
const HANDED: Readonly<Record<string, true>> = { uniform: true, attribute: true, varying: true };

const lanesOf = (value: GlslValue): readonly number[] => (Array.isArray(value) ? (value as readonly number[]) : [Number(value)]);
const laneAt = (name: string): number => Math.max("xyzw".indexOf(name), "rgba".indexOf(name));
const isMatrix = (value: GlslValue): value is readonly (readonly number[])[] => Array.isArray(value) && Array.isArray(value[0]);

/** The variables of one call, over the program's own. */
class Scope {
  private readonly held = new Map<string, GlslValue>();
  private readonly outer: Scope | null;

  constructor(outer: Scope | null) {
    this.outer = outer;
  }

  private homeOf(name: string): Scope {
    return this.outer === null || this.held.has(name) ? this : this.outer;
  }

  declare(name: string, value: GlslValue): void {
    this.held.set(name, value);
  }

  find(name: string): GlslValue | undefined {
    return this.homeOf(name).held.get(name);
  }

  get(name: string): GlslValue {
    const value = this.find(name);
    must(value !== undefined, `the GLSL reads ${name}, which nothing gave it`);
    return value;
  }

  set(name: string, value: GlslValue): void {
    this.homeOf(name).held.set(name, value);
  }
}

/** `held` with `field` (lanes of a vector, or a struct's) replaced by `value`; the whole for no field. */
function written(held: GlslValue, field: string | null, value: GlslValue): GlslValue {
  if (field === null) return value;
  if (!Array.isArray(held)) return { ...(held as Record<string, GlslValue>), [field]: value };
  const [out, lanes] = [[...held], lanesOf(value)];
  for (const [at, name] of Array.from(field).entries()) out[laneAt(name)] = lanes[at] ?? lanes[0]!;
  return out;
}

function fieldOf(held: GlslValue, field: string): GlslValue {
  if (!Array.isArray(held)) return (held as Record<string, GlslValue>)[field]!;
  const picked = Array.from(field, (name) => held[laneAt(name)]!);
  return picked.length === 1 ? picked[0]! : picked;
}

/** `type(...given)`. */
function constructed(type: string, given: readonly GlslValue[]): GlslValue {
  const width = LANES[type]!;
  const lanes = given.flatMap(lanesOf);
  if (type === "mat2") return [lanes.slice(0, 2), lanes.slice(2, 4)];
  if (type === "bool") return lanes[0] !== 0;
  const whole = type.startsWith("i") ? lanes.map(Math.trunc) : lanes;
  if (width === 1) return whole[0]!;
  return whole.length === 1 ? Array.from({ length: width }, () => whole[0]!) : whole.slice(0, width);
}

const zeroOf = (type: string): GlslValue => ((LANES[type] ?? 1) > 1 ? Array.from({ length: LANES[type]! }, () => 0) : 0);

function combined(op: string, a: GlslValue, b: GlslValue): GlslValue {
  if (op === "*" && isMatrix(a)) {
    const [x, y] = lanesOf(b);
    return a[0]!.map((lane, row) => lane * x! + a[1]![row]! * y!);
  }
  return operate(op, a as NodeValue, b as NodeValue);
}

/** Reads GLSL into closures; what it names is looked up when they run. */
class Parser {
  private readonly tokens: readonly string[];
  private at = 0;
  readonly functions = new Map<string, Callable>();
  readonly structs = new Map<string, readonly string[]>();
  /** The program's own variables with a value, made anew for each run. */
  readonly globals: Statement[] = [];
  private readonly builtins: Readonly<Record<string, Builtin>>;

  constructor(source: string, builtins: Readonly<Record<string, Builtin>>) {
    this.tokens = source.replace(NOT_CODE, "").match(TOKEN) ?? [];
    this.builtins = builtins;
    while (this.at < this.tokens.length) this.topLevel();
  }

  private peek(ahead = 0): string {
    return this.tokens[this.at + ahead] ?? "";
  }

  private take(expected?: string): string {
    const token = this.peek();
    must(expected === undefined || token === expected, `GLSL: ${expected} expected before ${this.tokens.slice(this.at, this.at + 8).join(" ")}`);
    this.at++;
    return token;
  }

  private takeIf(token: string): boolean {
    const found = this.peek() === token;
    if (found) this.at++;
    return found;
  }

  private isType(name: string): boolean {
    return LANES[name] !== undefined || this.structs.has(name);
  }

  private topLevel(): void {
    while (QUALIFIERS[this.peek()] === true) this.take();
    if (HANDED[this.peek()] === true) {
      while (this.take() !== ";");
    } else if (this.takeIf("struct")) this.struct();
    else if (this.peek(2) === "(") this.callable();
    else this.globals.push(this.declaration());
  }

  private struct(): void {
    const fields: string[] = [];
    const name = this.take();
    this.take("{");
    while (!this.takeIf("}")) {
      this.take();
      fields.push(this.take());
      this.take(";");
    }
    this.take(";");
    this.structs.set(name, fields);
  }

  private callable(): void {
    this.take();
    const name = this.take();
    const parameters: Parameter[] = [];
    this.take("(");
    while (!this.takeIf(")")) {
      this.takeIf(",");
      const writes = this.takeIf("out") || this.takeIf("inout");
      this.take();
      parameters.push({ name: this.take(), writes });
    }
    this.functions.set(name, { parameters, body: this.statement() });
  }

  /** `type a = x, b;`, or an array's `type a[n] = type[n](...)`. */
  private declaration(): Statement {
    const type = this.take();
    const made: { name: string; value: Expression }[] = [];
    do {
      const name = this.take();
      if (this.takeIf("[")) while (this.take() !== "]");
      made.push({ name, value: this.takeIf("=") ? this.expression() : () => zeroOf(type) });
    } while (this.takeIf(","));
    this.take(";");
    return (scope) => {
      for (const { name, value } of made) scope.declare(name, value(scope));
      return undefined;
    };
  }

  private statement(): Statement {
    while (QUALIFIERS[this.peek()] === true) this.take();
    if (this.takeIf(";")) return () => undefined;
    if (this.takeIf("{")) return this.block();
    if (this.takeIf("if")) return this.branch();
    if (this.takeIf("for")) return this.loop();
    if (this.takeIf("return")) return this.returning();
    if (this.isType(this.peek()) && /^\w+$/.test(this.peek(1))) return this.declaration();
    const change = this.change();
    this.take(";");
    return change;
  }

  private block(): Statement {
    const list: Statement[] = [];
    while (!this.takeIf("}")) list.push(this.statement());
    return (scope) => {
      for (const statement of list) {
        const returned = statement(scope);
        if (returned !== undefined) return returned;
      }
      return undefined;
    };
  }

  private branch(): Statement {
    this.take("(");
    const condition = this.expression();
    this.take(")");
    const then = this.statement();
    const other = this.takeIf("else") ? this.statement() : null;
    return (scope) => (condition(scope) === true ? then(scope) : other?.(scope));
  }

  private loop(): Statement {
    this.take("(");
    const start = this.declaration();
    const condition = this.expression();
    this.take(";");
    const next = this.change();
    this.take(")");
    const body = this.statement();
    return (scope) => {
      for (start(scope); condition(scope) === true; next(scope)) {
        const returned = body(scope);
        if (returned !== undefined) return returned;
      }
      return undefined;
    };
  }

  private returning(): Statement {
    if (this.takeIf(";")) return () => ({ value: 0 });
    const value = this.expression();
    this.take(";");
    return (scope) => ({ value: value(scope) });
  }

  /** An assignment (`a = x`, `a.xz += x`, `a++`) or a call for what it writes. */
  private change(): Statement {
    if (this.peek(1) === "(") {
      const call = this.expression();
      return (scope) => void call(scope);
    }
    const name = this.take();
    const field = this.takeIf(".") ? this.take() : null;
    const op = this.take();
    const value: Expression = op === "++" ? () => 1 : this.expression();
    return (scope) => {
      const held = op === "=" && field === null ? 0 : scope.get(name);
      const next = op === "=" ? value(scope) : combined(op[0]!, field === null ? held : fieldOf(held, field), value(scope));
      scope.set(name, written(held, field, next));
      return undefined;
    };
  }

  private expression(): Expression {
    const value = this.binary(1);
    if (!this.takeIf("?")) return value;
    const then = this.expression();
    this.take(":");
    const other = this.expression();
    return (scope) => (value(scope) === true ? then(scope) : other(scope));
  }

  private binary(least: number): Expression {
    let left = this.unary();
    for (let op = this.peek(); (PRECEDENCE[op] ?? 0) >= least; op = this.peek()) {
      this.take();
      const [a, b] = [left, this.binary(PRECEDENCE[op]! + 1)];
      if (op === "&&") left = (scope) => a(scope) === true && b(scope) === true;
      else if (op === "||") left = (scope) => a(scope) === true || b(scope) === true;
      else left = (scope) => combined(op, a(scope), b(scope));
    }
    return left;
  }

  private unary(): Expression {
    if (this.takeIf("-")) {
      const value = this.unary();
      return (scope) => shaderMath("negate", [value(scope) as NodeValue]);
    }
    if (this.takeIf("~")) {
      const value = this.unary();
      return (scope) => ~Number(value(scope));
    }
    if (this.takeIf("!")) {
      const value = this.unary();
      return (scope) => value(scope) !== true;
    }
    return this.postfix(this.primary());
  }

  private postfix(value: Expression): Expression {
    if (this.takeIf(".")) {
      const field = this.take();
      return this.postfix((scope) => fieldOf(value(scope), field));
    }
    if (!this.takeIf("[")) return value;
    const index = this.expression();
    this.take("]");
    return this.postfix((scope) => (value(scope) as readonly GlslValue[])[Number(index(scope))]!);
  }

  private primary(): Expression {
    const token = this.take();
    if (token === "(") {
      const value = this.expression();
      this.take(")");
      return value;
    }
    if (/^[\d.]/.test(token)) return () => Number(token);
    if (token === "true" || token === "false") return () => token === "true";
    // An array's constructor: `float[9](...)`.
    const isArray = this.isType(token) && this.takeIf("[");
    if (isArray) while (this.take() !== "]");
    if (!this.takeIf("(")) return (scope) => scope.get(token);
    const given = this.listed();
    return isArray ? (scope) => given.map(({ read }) => read(scope)) : this.call(token, given);
  }

  private listed(): Argument[] {
    const given: Argument[] = [];
    while (!this.takeIf(")")) {
      this.takeIf(",");
      const variable = /^[A-Za-z_]\w*$/.test(this.peek()) && /^[,)]$/.test(this.peek(1)) ? this.peek() : null;
      given.push({ read: this.expression(), variable });
    }
    return given;
  }

  private call(name: string, given: readonly Argument[]): Expression {
    const valuesIn = (scope: Scope): GlslValue[] => given.map(({ read }) => read(scope));
    if (LANES[name] !== undefined) return (scope) => constructed(name, valuesIn(scope));
    const fields = this.structs.get(name);
    if (fields !== undefined) return (scope) => Object.fromEntries(valuesIn(scope).map((value, at) => [fields[at]!, value]));
    const builtin = this.builtins[name];
    if (builtin !== undefined) return (scope) => builtin(...valuesIn(scope));
    return (scope) => {
      const callable = this.functions.get(name);
      return callable === undefined ? shaderMath(name, valuesIn(scope) as NodeValue[]) : this.invoked(callable, given, scope);
    };
  }

  private invoked({ parameters, body }: Callable, given: readonly Argument[], scope: Scope): GlslValue {
    const inner = new Scope(this.running);
    for (const [at, { name }] of parameters.entries()) inner.declare(name, given[at]!.read(scope));
    const returned = body(inner);
    for (const [at, { name, writes }] of parameters.entries()) if (writes) scope.set(given[at]!.variable!, inner.get(name));
    return returned?.value ?? 0;
  }

  private running = new Scope(null);

  /** Runs `main` with `handed` for what the program declares and does not make; a reader of any of its variables afterwards, undefined for one the run did not reach. */
  run(handed: Readonly<Record<string, GlslValue>>): (name: string) => GlslValue | undefined {
    this.running = new Scope(null);
    for (const [name, value] of Object.entries(handed)) this.running.declare(name, value);
    for (const made of this.globals) made(this.running);
    const main = this.functions.get("main");
    must(main, "the GLSL has a main");
    const scope = new Scope(this.running);
    main.body(scope);
    return (name) => scope.find(name);
  }
}

/** A runner of `source`'s `main`. `builtins`: what only a GPU has (texture reads, screen derivatives), by name. */
export function glslProgram(source: string, builtins: Readonly<Record<string, Builtin>>): (handed: Readonly<Record<string, GlslValue>>) => (name: string) => GlslValue | undefined {
  const parser = new Parser(source, builtins);
  return (handed) => parser.run(handed);
}
