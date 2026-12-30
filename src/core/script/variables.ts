import { ScriptError, tokenize, type Issue, type Token } from "./lexer.js";
import type { Param } from "./script.js";

// Changing a file's variables without touching the rest of it (SPEC.md "Agents over a whole
// strategy", MN-LC-3): only the text of the `param(...)` calls named is written again.

export interface VariableChange {
  readonly value?: number | boolean | undefined;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  readonly step?: number | undefined;
  readonly label?: string | undefined;
}
export type Rewritten = { readonly ok: true; readonly source: string } | { readonly ok: false; readonly issue: Issue };

/** Where each `name = param(...)` keeps its call, as offsets into the source. */
function callsOf(source: string, tokens: readonly Token[]): Map<string, { from: number; to: number; line: number }> {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) if (source[i] === "\n") starts.push(i + 1);
  const offset = (t: Token): number => (starts[t.line - 1] ?? 0) + t.column - 1;
  const calls = new Map<string, { from: number; to: number; line: number }>();
  tokens.forEach((name, i) => {
    const [eq, call, open] = [tokens[i + 1], tokens[i + 2], tokens[i + 3]];
    if (name.kind !== "name" || eq?.text !== "=" || call?.kind !== "name" || call.text !== "param" || open?.text !== "(") return;
    let depth = 0;
    for (let k = i + 3; k < tokens.length; k += 1) {
      const t = tokens[k];
      if (t === undefined || t.kind !== "op") continue;
      if (t.text === "(") depth += 1;
      else if (t.text === ")") depth -= 1;
      if (depth === 0) {
        calls.set(name.text, { from: offset(call), to: offset(t) + 1, line: name.line });
        return;
      }
    }
  });
  return calls;
}

const quoted = (label: string): string => (label.includes('"') ? `'${label.replaceAll("'", "")}'` : `"${label}"`);

/** The file with these variables changed. What is not named in a change keeps what `params` says of it. */
export function rewriteVariables(raw: string, params: readonly Param[], changes: Readonly<Record<string, VariableChange>>): Rewritten {
  const source = raw.replace(/\r\n?/g, "\n");
  const refuse = (line: number, message: string): Rewritten => ({ ok: false, issue: { line, column: 1, message } });
  try {
    const calls = callsOf(source, tokenize(source));
    const edits: { from: number; to: number; text: string }[] = [];
    for (const [name, c] of Object.entries(changes)) {
      const p = params.find((q) => q.name === name);
      const call = calls.get(name);
      if (p === undefined || call === undefined) return refuse(1, `the file has no variable called \`${name.slice(0, 40)}\`: it has ${params.map((q) => q.name).join(", ") || "none"}`);
      const label = (c.label ?? p.label).replace(/\s+/g, " ").trim();
      if (label.includes("\\")) return refuse(call.line, "a label cannot hold a backslash");
      const said = label === "" || label === name.replaceAll("_", " ") ? "" : `, label=${quoted(label)}`;
      const value = c.value ?? p.value;
      if (p.range === null) {
        if (typeof value !== "boolean" || c.min !== undefined || c.max !== undefined || c.step !== undefined) return refuse(call.line, `\`${name}\` is a switch: it is true or false and has no bounds`);
        edits.push({ from: call.from, to: call.to, text: `param(${value ? "True" : "False"}${said})` });
        continue;
      }
      if (typeof value !== "number") return refuse(call.line, `\`${name}\` must be a number`);
      const [min, max, step] = [c.min ?? p.range.min, c.max ?? p.range.max, c.step ?? p.range.step];
      if (![value, min, max, step].every(Number.isFinite)) return refuse(call.line, `\`${name}\` must have finite numbers`);
      edits.push({ from: call.from, to: call.to, text: `param(${String(value)}, min=${String(min)}, max=${String(max)}, step=${String(step)}${said})` });
    }
    // From the end back, so an earlier place is still where it was.
    return { ok: true, source: edits.sort((a, b) => b.from - a.from).reduce((text, e) => text.slice(0, e.from) + e.text + text.slice(e.to), source) };
  } catch (e) {
    if (e instanceof ScriptError) return refuse(e.at.line, e.message);
    throw e;
  }
}
