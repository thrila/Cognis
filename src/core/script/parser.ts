import { ScriptError, tokenize, type Token } from "./lexer.js";

// Tokens to a tree. A strict part of Python: what is left out is refused with the reason, so a
// file that is accepted means what it says (MN-SF-1).

export interface At {
  readonly line: number;
  readonly column: number;
}
export type Expr = At &
  (
    | { readonly kind: "number"; readonly value: number }
    | { readonly kind: "text"; readonly value: string }
    | { readonly kind: "flag"; readonly value: boolean }
    | { readonly kind: "none" }
    | { readonly kind: "name"; readonly name: string }
    | { readonly kind: "list"; readonly items: readonly Expr[] }
    | { readonly kind: "unary"; readonly op: "-" | "+" | "not"; readonly value: Expr }
    | { readonly kind: "binary"; readonly op: Arith; readonly left: Expr; readonly right: Expr }
    | { readonly kind: "compare"; readonly first: Expr; readonly rest: readonly { readonly op: Compare; readonly value: Expr }[] }
    | { readonly kind: "logic"; readonly op: "and" | "or"; readonly left: Expr; readonly right: Expr }
    | { readonly kind: "choose"; readonly test: Expr; readonly yes: Expr; readonly no: Expr }
    | { readonly kind: "call"; readonly name: string; readonly args: readonly Expr[]; readonly named: readonly { readonly name: string; readonly value: Expr }[] }
    | { readonly kind: "index"; readonly base: Expr; readonly back: Expr }
    | { readonly kind: "field"; readonly base: string; readonly name: string }
  );
export type Arith = "+" | "-" | "*" | "/" | "//" | "%" | "**";
export type Compare = "<" | ">" | "<=" | ">=" | "==" | "!=";

export type Stmt = At &
  (
    | { readonly kind: "set"; readonly name: string; readonly op: Arith | null; readonly value: Expr }
    | { readonly kind: "do"; readonly value: Expr }
    | { readonly kind: "if"; readonly test: Expr; readonly yes: readonly Stmt[]; readonly no: readonly Stmt[] }
    | { readonly kind: "for"; readonly name: string; readonly range: readonly Expr[]; readonly body: readonly Stmt[] }
    | { readonly kind: "return"; readonly value: Expr | null }
    | { readonly kind: "pass" }
    | { readonly kind: "def"; readonly name: string; readonly args: readonly string[]; readonly body: readonly Stmt[] }
  );

const MAX_DEPTH = 40;
const COMPARE: ReadonlyMap<string, Compare> = new Map([["<", "<"], [">", ">"], ["<=", "<="], [">=", ">="], ["==", "=="], ["!=", "!="]] as const);
const SUM: ReadonlyMap<string, Arith> = new Map([["+", "+"], ["-", "-"]] as const);
const TERM: ReadonlyMap<string, Arith> = new Map([["*", "*"], ["/", "/"], ["//", "//"], ["%", "%"]] as const);
const SETS: ReadonlyMap<string, Arith | null> = new Map([["=", null], ["+=", "+"], ["-=", "-"], ["*=", "*"], ["/=", "/"], ["//=", "//"], ["%=", "%"], ["**=", "**"]] as const);

/** Python words with no place here, and what to do instead. */
const REFUSED: ReadonlyMap<string, string> = new Map(
  Object.entries({
    import: "a strategy file imports nothing: every indicator it can use is built in",
    from: "a strategy file imports nothing: every indicator it can use is built in",
    class: "classes are not used here: write settings at the top and an on_bar() function",
    while: "`while` could run for ever: use `for i in range(...)`",
    lambda: "write a named function with `def`",
    try: "errors cannot be caught here: a bar that cannot be worked out gives no trade",
    global: "nothing is kept between bars: work it out from past bars instead",
    nonlocal: "nothing is kept between bars: work it out from past bars instead",
    break: "`break` is not used here: put the test in an `if`",
    continue: "`continue` is not used here: put the test in an `if`",
    is: "use == to compare",
    in: "`in` is only used in `for i in range(...)`",
    ...Object.fromEntries(["with", "async", "await", "yield", "raise", "assert", "del", "except", "finally"].map((w) => [w, `\`${w}\` is not used in a strategy file`])),
  }),
);
const RESERVED = new Set([...REFUSED.keys(), "if", "elif", "else", "for", "def", "return", "pass", "and", "or", "not", "True", "False", "None"]);

class Parser {
  private i = 0;
  private depth = 0;
  constructor(private readonly tokens: readonly Token[]) {}

  private get now(): Token {
    return this.tokens[this.i] ?? { kind: "end", text: "", line: 1, column: 1 };
  }
  private next(): Token {
    const t = this.now;
    this.i += 1;
    return t;
  }
  private is(text: string): boolean {
    return (this.now.kind === "op" || this.now.kind === "name") && this.now.text === text;
  }
  private accept(text: string): boolean {
    if (!this.is(text)) return false;
    this.i += 1;
    return true;
  }
  private said(t: Token): string {
    return t.kind === "newline" || t.kind === "end" ? "the line ends" : t.kind === "indent" ? "this line is indented" : t.kind === "dedent" ? "the block ends" : `there is \`${t.text}\``;
  }
  private expect(text: string, why: string): Token {
    if (this.is(text)) return this.next();
    throw new ScriptError(this.now, `expected \`${text}\` ${why}, but ${this.said(this.now)}`);
  }
  private name(why: string): Token {
    const t = this.now;
    if (t.kind !== "name") throw new ScriptError(t, `expected ${why}, but ${this.said(t)}`);
    if (RESERVED.has(t.text)) throw new ScriptError(t, REFUSED.get(t.text) ?? `\`${t.text}\` cannot be used as a name`);
    return this.next();
  }
  /** Every way down passes here, so nesting is bounded (MN-SF-2). */
  private deeper<T>(read: () => T): T {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) throw new ScriptError(this.now, "this is nested too deeply: split it into steps");
    const r = read();
    this.depth -= 1;
    return r;
  }

  file(): Stmt[] {
    const out: Stmt[] = [];
    while (this.now.kind !== "end") out.push(this.statement(true));
    return out;
  }

  private endLine(): void {
    if (this.now.kind !== "newline") throw new ScriptError(this.now, `expected the line to end here, but ${this.said(this.now)}`);
    this.i += 1;
  }

  private block(): Stmt[] {
    this.expect(":", "before the block");
    const first = this.now;
    if (first.kind !== "newline") return [this.simple()];
    this.endLine();
    const inner = this.next();
    if (inner.kind !== "indent") throw new ScriptError(inner, "expected an indented block after `:`");
    const out: Stmt[] = [];
    while (this.now.kind !== "dedent") out.push(this.statement(false));
    this.i += 1;
    return out;
  }

  private statement(top: boolean): Stmt {
    return this.deeper(() => {
      const t = this.now;
      const at = { line: t.line, column: t.column };
      if (t.kind === "indent") throw new ScriptError(t, "this line is indented for no reason");
      if (this.is("def")) {
        if (!top) throw new ScriptError(t, "write functions at the top level of the file");
        return this.def(at);
      }
      if (this.accept("if")) return this.branch(at);
      if (this.is("elif") || this.is("else")) throw new ScriptError(t, `this \`${t.text}\` has no \`if\` above it`);
      if (this.accept("for")) {
        const name = this.name("a name after `for`").text;
        this.expect("in", "after the name");
        if (!this.accept("range")) throw new ScriptError(this.now, "a `for` goes over `range(...)`");
        this.expect("(", "after `range`");
        const { args, named } = this.args();
        if (named.length > 0 || args.length < 1 || args.length > 3) throw new ScriptError(at, "range takes one to three numbers");
        return { ...at, kind: "for", name, range: args, body: this.block() };
      }
      return this.simple();
    });
  }

  private branch(at: At): Stmt {
    const test = this.expression();
    const yes = this.block();
    const n = this.now;
    const on = { line: n.line, column: n.column };
    if (this.accept("elif")) return { ...at, kind: "if", test, yes, no: [this.deeper(() => this.branch(on))] };
    return { ...at, kind: "if", test, yes, no: this.accept("else") ? this.block() : [] };
  }

  private def(at: At): Stmt {
    this.i += 1;
    const name = this.name("the function's name").text;
    this.expect("(", "after the function's name");
    const args: string[] = [];
    while (!this.accept(")")) {
      const arg = this.name("an argument's name");
      if (args.includes(arg.text)) throw new ScriptError(arg, `\`${arg.text}\` is there twice`);
      args.push(arg.text);
      if (!this.is(")")) this.expect(",", "between arguments");
    }
    return { ...at, kind: "def", name, args, body: this.block() };
  }

  private simple(): Stmt {
    const t = this.now;
    const at = { line: t.line, column: t.column };
    const done = (s: Stmt): Stmt => {
      this.endLine();
      return s;
    };
    if (t.kind === "name") {
      const why = REFUSED.get(t.text);
      if (why !== undefined) throw new ScriptError(t, why);
      if (this.accept("pass")) return done({ ...at, kind: "pass" });
      if (this.accept("return")) return done({ ...at, kind: "return", value: this.now.kind === "newline" ? null : this.expression() });
      const sets = this.tokens[this.i + 1];
      const op = sets?.kind === "op" ? SETS.get(sets.text) : undefined;
      if (op !== undefined) {
        const name = this.name("a name").text;
        this.i += 1;
        return done({ ...at, kind: "set", name, op, value: this.expression() });
      }
    }
    return done({ ...at, kind: "do", value: this.expression() });
  }

  private args(): { args: Expr[]; named: { name: string; value: Expr }[] } {
    const args: Expr[] = [];
    const named: { name: string; value: Expr }[] = [];
    while (!this.accept(")")) {
      const t = this.now;
      const after = this.tokens[this.i + 1];
      if (t.kind === "name" && after?.kind === "op" && after.text === "=") {
        const name = this.name("a name").text;
        this.i += 1;
        if (named.some((n) => n.name === name)) throw new ScriptError(t, `\`${name}\` is given twice`);
        named.push({ name, value: this.expression() });
      } else {
        if (named.length > 0) throw new ScriptError(t, "values without a name come first");
        args.push(this.expression());
      }
      if (!this.is(")")) this.expect(",", "between values");
    }
    return { args, named };
  }

  private expression(): Expr {
    return this.deeper(() => {
      const yes = this.either();
      if (!this.accept("if")) return yes;
      const test = this.either();
      this.expect("else", "after the test");
      return { line: yes.line, column: yes.column, kind: "choose", test, yes, no: this.expression() };
    });
  }
  private either(): Expr {
    let left = this.both();
    while (this.accept("or")) left = { line: left.line, column: left.column, kind: "logic", op: "or", left, right: this.both() };
    return left;
  }
  private both(): Expr {
    let left = this.not();
    while (this.accept("and")) left = { line: left.line, column: left.column, kind: "logic", op: "and", left, right: this.not() };
    return left;
  }
  private not(): Expr {
    const { line, column } = this.now;
    return this.accept("not") ? this.deeper(() => ({ line, column, kind: "unary", op: "not", value: this.not() })) : this.comparison();
  }
  private comparison(): Expr {
    const first = this.sum();
    const rest: { op: Compare; value: Expr }[] = [];
    for (;;) {
      const op = this.now.kind === "op" ? COMPARE.get(this.now.text) : undefined;
      if (op === undefined) break;
      this.i += 1;
      rest.push({ op, value: this.sum() });
    }
    return rest.length === 0 ? first : { line: first.line, column: first.column, kind: "compare", first, rest };
  }
  private chain(ops: ReadonlyMap<string, Arith>, read: () => Expr): Expr {
    let left = read();
    for (;;) {
      const { line, column } = this.now;
      const op = this.now.kind === "op" ? ops.get(this.now.text) : undefined;
      if (op === undefined) return left;
      this.i += 1;
      left = { line, column, kind: "binary", op, left, right: read() };
    }
  }
  private sum = (): Expr => this.chain(SUM, () => this.chain(TERM, () => this.signed()));
  private signed(): Expr {
    const { line, column } = this.now;
    const op = this.is("-") ? "-" : this.is("+") ? "+" : null;
    if (op === null) return this.power();
    this.i += 1;
    return this.deeper(() => ({ line, column, kind: "unary", op, value: this.signed() }));
  }
  private power(): Expr {
    const base = this.atom();
    const { line, column } = this.now;
    return this.accept("**") ? this.deeper(() => ({ line, column, kind: "binary", op: "**", left: base, right: this.signed() })) : base;
  }

  private atom(): Expr {
    const t = this.next();
    const at = { line: t.line, column: t.column };
    let e: Expr;
    if (t.kind === "number") {
      const value = Number(t.text);
      if (!Number.isFinite(value)) throw new ScriptError(t, "this number is too large");
      e = { ...at, kind: "number", value };
    } else if (t.kind === "text") e = { ...at, kind: "text", value: t.text };
    else if (t.kind === "op" && t.text === "(") {
      e = this.expression();
      this.expect(")", "to close the bracket");
    } else if (t.kind === "op" && t.text === "[") {
      const items: Expr[] = [];
      while (!this.accept("]")) {
        items.push(this.expression());
        if (!this.is("]")) this.expect(",", "between values");
      }
      e = { ...at, kind: "list", items };
    } else if (t.kind === "name") e = this.named(t, at);
    else throw new ScriptError(t, `expected a value, but ${this.said(t)}`);
    while (this.accept("[")) {
      const back = this.expression();
      this.expect("]", "to close the bracket");
      e = { line: e.line, column: e.column, kind: "index", base: e, back };
    }
    return e;
  }

  private named(t: Token, at: At): Expr {
    if (t.text === "True" || t.text === "False") return { ...at, kind: "flag", value: t.text === "True" };
    if (t.text === "None") return { ...at, kind: "none" };
    if (RESERVED.has(t.text)) throw new ScriptError(t, REFUSED.get(t.text) ?? `expected a value, but there is \`${t.text}\``);
    if (this.accept("(")) return { ...at, kind: "call", name: t.text, ...this.args() };
    if (this.accept(".")) {
      const field = this.name("a name after the dot");
      if (this.is("(")) throw new ScriptError(field, `\`${t.text}.${field.text}()\` is not something a strategy file can call`);
      return { ...at, kind: "field", base: t.text, name: field.text };
    }
    return { ...at, kind: "name", name: t.text };
  }
}

export const parse = (source: string): Stmt[] => new Parser(tokenize(source)).file();
