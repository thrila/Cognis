// One answer for everyone who asks at the same moment.

export interface Together<T> {
  /** `who` is whose answer it is: another person's is never given. */
  ask(who: string, load: () => Promise<T>): Promise<T>;
  /** Something changed: the next to ask gets a new answer. */
  forget(): void;
}

export function together<T>(lastsMs: number, now: () => number): Together<T> {
  let kept: { readonly who: string; readonly at: number; readonly answer: Promise<T> } | null = null;
  return {
    ask(who, load) {
      const at = now();
      if (kept !== null && kept.who === who && at >= kept.at && at - kept.at < lastsMs) return kept.answer;
      const answer = load();
      kept = { who, at, answer };
      return answer;
    },
    forget() {
      kept = null;
    },
  };
}
