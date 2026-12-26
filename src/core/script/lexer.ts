// Strategy files, SPEC.md "Strategy files": text to tokens. Python's own layout rules (indentation,
// lines joined inside brackets), for the part of Python the language keeps. Nothing here runs.

export interface Issue {
  readonly line: number;
  readonly column: number;
  readonly message: string;
}
/** Stops the reader at the first thing it cannot read. Caught in one place: `readScript`. */
export class ScriptError extends Error {
  constructor(
    readonly at: { readonly line: number; readonly column: number },
    message: string,
  ) {
    super(message);
    this.name = "ScriptError";
  }
}

export type TokenKind = "name" | "number" | "text" | "op" | "newline" | "indent" | "dedent" | "end";
export interface Token {
  readonly kind: TokenKind;
  readonly text: string;
  readonly line: number;
  readonly column: number;
}

export const MAX_SOURCE = 20_000;
export const MAX_LINES = 500;
const MAX_INDENTS = 12;

const NUMBER = /(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const NAME = /[A-Za-z_][A-Za-z0-9_]*/y;
const TEXT = /"""([\s\S]*?)"""|'''([\s\S]*?)'''|"([^"\\\n]*)"|'([^'\\\n]*)'/y;
const OP = /\*\*=?|\/\/=?|->|[-+*/%]=|[<>=!]=|[-+*/%<>=()[\],:.]/y;
const BLANK = /[ \t]*(?:#[^\n]*)?(?:\n|$)/y;
const SPACE = /[ \t]+|#[^\n]*|\\\n/y;
const OPEN = new Set(["(", "["]);
const SHUT = new Set([")", "]"]);

export function tokenize(raw: string): Token[] {
  const source = raw.replace(/\r\n?/g, "\n");
  const start = { line: 1, column: 1 };
  if (source.length > MAX_SOURCE) throw new ScriptError(start, `the file is too long: at most ${String(MAX_SOURCE)} characters`);
  if (source.split("\n").length > MAX_LINES) throw new ScriptError(start, `the file is too long: at most ${String(MAX_LINES)} lines`);
  const out: Token[] = [];
  const indents = [0];
  let at = 0;
  let line = 1;
  let lineStart = 0;
  let depth = 0;
  let fresh = true;

  const here = (): { line: number; column: number } => ({ line, column: at - lineStart + 1 });
  const take = (re: RegExp): RegExpExecArray | null => {
    re.lastIndex = at;
    return re.exec(source);
  };
  /** Moves past `text`, counting its lines. */
  const pass = (text: string): void => {
    for (let i = 0; i < text.length; i += 1)
      if (text[i] === "\n") {
        line += 1;
        lineStart = at + i + 1;
      }
    at += text.length;
  };
  const push = (kind: TokenKind, text: string): void => {
    out.push({ kind, text, ...here() });
  };

  while (at < source.length) {
    if (fresh) {
      const blank = take(BLANK);
      if (blank !== null && blank[0] !== "") {
        pass(blank[0]);
        continue;
      }
      const lead = /[ \t]*/y;
      const indent = take(lead)?.[0] ?? "";
      if (indent.includes("\t")) throw new ScriptError(here(), "indent with spaces, not tabs");
      at += indent.length;
      const now = indents.at(-1) ?? 0;
      if (indent.length > now) {
        if (indents.length > MAX_INDENTS) throw new ScriptError(here(), "too many levels of indentation");
        indents.push(indent.length);
        push("indent", "");
      }
      while (indent.length < (indents.at(-1) ?? 0)) {
        indents.pop();
        push("dedent", "");
      }
      if (indent.length !== (indents.at(-1) ?? 0)) throw new ScriptError(here(), "this line's indentation matches no line above it");
      fresh = false;
      continue;
    }
    const space = take(SPACE);
    if (space !== null) {
      pass(space[0]);
      continue;
    }
    if (source[at] === "\n") {
      if (depth === 0) {
        push("newline", "");
        fresh = true;
      }
      pass("\n");
      continue;
    }
    const text = take(TEXT);
    if (text !== null) {
      push("text", text[1] ?? text[2] ?? text[3] ?? text[4] ?? "");
      pass(text[0]);
      continue;
    }
    const number = take(NUMBER);
    if (number !== null) {
      push("number", number[0].replaceAll("_", ""));
      at += number[0].length;
      continue;
    }
    const name = take(NAME);
    if (name !== null) {
      push("name", name[0]);
      at += name[0].length;
      continue;
    }
    const op = take(OP);
    if (op !== null) {
      push("op", op[0]);
      if (OPEN.has(op[0])) depth += 1;
      if (SHUT.has(op[0])) depth = Math.max(0, depth - 1);
      at += op[0].length;
      continue;
    }
    const c = source[at] ?? "";
    throw new ScriptError(here(), c === '"' || c === "'" ? "this text has no closing quote, or holds a backslash" : `\`${c}\` is not used in a strategy file`);
  }
  if (!fresh) push("newline", "");
  for (; indents.length > 1; indents.pop()) push("dedent", "");
  push("end", "");
  return out;
}
