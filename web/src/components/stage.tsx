import type { ReactNode } from "react";
import { Texture } from "./landing/Texture.js";
import { cx } from "./ui.js";

// The top of a workspace screen: the brand's dark, dotted ground, one line set large, what to do
// next, and the screen's own picture or figures beside it.

export function Stage(props: { title: string; seed: number; children?: ReactNode; actions?: ReactNode; aside?: ReactNode }): ReactNode {
  return (
    <header className="stage ink">
      <Texture seed={props.seed} cell={7} className="stage-dots inset-0 h-full w-full text-accent/45" />
      <div className={cx("stage-in", props.aside !== undefined && "has-aside")}>
        <div className="min-w-0">
          <h1 className="display text-[clamp(30px,4.2vw,52px)] leading-none">{props.title}</h1>
          {props.children === undefined ? null : <div className="mt-4 max-w-xl text-[16px] leading-6 text-text-2">{props.children}</div>}
          {props.actions === undefined ? null : <div className="mt-6 flex flex-wrap items-center gap-2.5">{props.actions}</div>}
        </div>
        {props.aside}
      </div>
    </header>
  );
}

/** Two to four figures on a stage, set large. */
export function Figures(props: { items: readonly { label: string; value: ReactNode }[] }): ReactNode {
  return (
    <dl className="stage-figures">
      {props.items.map((i) => (
        <div key={i.label}>
          <dt>{i.label}</dt>
          <dd>{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}
