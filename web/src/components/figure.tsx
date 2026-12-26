import type { ReactNode } from "react";

/** A headline number: the part after the point and the unit are quieter. */
export function Figure(props: { value: string; unit?: string }): ReactNode {
  const [whole, rest] = props.value.split(".");
  return (
    <span className="hero-figure">
      {whole}
      {rest === undefined ? null : <small>.{rest}</small>}
      {props.unit === undefined ? null : <small> {props.unit}</small>}
    </span>
  );
}
