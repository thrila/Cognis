// Files wrangler puts in the Worker as they are (wrangler.jsonc "rules").
declare module "*.ttf" {
  const bytes: ArrayBuffer;
  export default bytes;
}
declare module "*.png" {
  const bytes: ArrayBuffer;
  export default bytes;
}
declare module "*.wasm" {
  const program: import("@resvg/resvg-wasm").InitInput;
  export default program;
}
