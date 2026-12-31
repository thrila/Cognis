import { z } from "zod";

// A drafted file on its way to the editor, in this tab only. It is not saved until the person saves it.

const NAME = "cognis.draft";
const Draft = z.string().max(20_000);
let memory: string | null = null;

export const drafts = {
  put(source: string): void {
    memory = source;
    try {
      window.sessionStorage.setItem(NAME, source);
    } catch {
      // Private windows may refuse: the copy in memory serves.
    }
  },
  get(): string | null {
    if (memory !== null) return memory;
    try {
      const kept = Draft.safeParse(window.sessionStorage.getItem(NAME));
      return kept.success ? kept.data : null;
    } catch {
      return null;
    }
  },
};
