// How a button looks, once, for the public site and the workspace. The look itself is .btn in
// styles/base.css, built from the tokens; a utility in `extra` wins over it.

export const BUTTON_KIND = { primary: "btn-primary", outline: "btn-outline", quiet: "btn-quiet", ghost: "btn-ghost", danger: "btn-danger" } as const;
export const BUTTON_SIZE = { sm: "btn-sm", app: "btn-app", md: "btn-md", lg: "btn-lg", hero: "btn-hero" } as const;
export type ButtonKind = keyof typeof BUTTON_KIND;
export type ButtonSize = keyof typeof BUTTON_SIZE;

export const button = (kind: ButtonKind, size: ButtonSize, extra?: string): string => ["btn", BUTTON_KIND[kind], BUTTON_SIZE[size], extra].filter(Boolean).join(" ");
