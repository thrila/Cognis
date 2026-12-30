import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";

/** What is far down a page: its script and its data are asked for only when the reader gets close. */
export function Near(props: { wait: ReactNode; children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el === null) return undefined;
    const seen = new IntersectionObserver(
      (all) => {
        if (all.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: "800px 0px" },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return <div ref={ref}>{near ? <Suspense fallback={props.wait}>{props.children}</Suspense> : props.wait}</div>;
}
