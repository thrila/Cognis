// House rules: refuse specific code with our own explanation.
// Loaded by oxlint as a JS plugin (ESLint-compatible rule format).
// Layer graph (docs/CHECKLIST.md section 2, victorique-architecture). A file's layer is the
// first folder under src/. Each layer may import only the layers listed for it.
const LAYERS = {
  model: ["model"],
  core: ["model", "core"],
  platform: ["model", "platform"],
  dao: ["model", "dao"],
  repository: ["model", "dao", "repository"],
  service: ["model", "core", "repository", "platform", "service"],
  controller: ["model", "service", "controller"],
  do: ["model", "core", "repository", "platform", "service", "do"],
  recorder: ["model", "core", "platform", "repository", "recorder"],
  cli: ["model", "core", "platform", "cli"],
  // The single composition root may build anything.
  wiring: ["model", "core", "platform", "dao", "repository", "service", "controller", "do", "recorder", "wiring"],
};

// The web app (web/src) has its own layers (victorique-architecture, frontend): render
// (components, pages) never reaches the API; orchestration (hooks) is the only bridge to it;
// pure code (domain) and the adapters (api, platform) import nothing above themselves.
const WEB_LAYERS = {
  domain: ["domain"],
  api: ["api"],
  platform: ["platform"],
  hooks: ["hooks", "api", "domain", "platform"],
  components: ["components", "domain", "platform"],
  pages: ["pages", "components", "hooks", "domain", "platform"],
};

const isWeb = (path) => /[\\/]web[\\/]src[\\/]/.test(path);

// A type is not a dependency: `import type` (or an import whose every name is a type) is
// erased at build time, so wire types may be shared across layers.
const typeOnly = (node) =>
  node.importKind === "type" ||
  node.exportKind === "type" ||
  (Array.isArray(node.specifiers) && node.specifiers.length > 0 && node.specifiers.every((s) => s.importKind === "type" || s.exportKind === "type"));

const layerOf = (path) => {
  const m = /[\\/]src[\\/]([^\\/]+)[\\/]/.exec(path);
  return m ? m[1] : null;
};

const resolve = (from, spec) => {
  const parts = from.replace(/\\/g, "/").split("/");
  parts.pop();
  for (const seg of spec.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  return parts.join("/");
};

const rule = (selector, message) => ({
  meta: { type: "problem", schema: [] },
  create(context) {
    return { [selector](node) { context.report({ node, message }); } };
  },
});

export default {
  meta: { name: "house" },
  rules: {
    "no-bang": rule("TSNonNullExpression",
      "`!` is a crash you have hidden. Narrow the type with a check, or return an error."),
    "no-dynamic-import": rule("ImportExpression",
      "Dynamic import() loads code chosen at runtime. Strategies are data and must never run as code (SPEC.md MN-ST-1)."),
    layers: {
      meta: { type: "problem", schema: [] },
      create(context) {
        const file = context.filename ?? context.getFilename();
        const from = layerOf(file);
        const table = isWeb(file) ? WEB_LAYERS : LAYERS;
        if (from === null || !(from in table) || /\.test\.tsx?$/.test(file)) return {};
        const check = (node, source) => {
          if (typeof source !== "string" || !source.startsWith(".") || typeOnly(node)) return;
          const to = layerOf(resolve(file, source) + "/x");
          if (to === null || table[from].includes(to)) return;
          context.report({ node, message: `Layer "${from}" may not import "${to}". Allowed: ${table[from].join(", ")}. See docs/CHECKLIST.md section 2.` });
        };
        return {
          ImportDeclaration(node) { check(node, node.source.value); },
          ExportNamedDeclaration(node) { if (node.source) check(node, node.source.value); },
          ExportAllDeclaration(node) { check(node, node.source.value); },
        };
      },
    },
    "no-as": {
      meta: { type: "problem", schema: [] },
      create(context) {
        return {
          TSAsExpression(node) {
            const t = node.typeAnnotation;
            const isConst = t && t.type === "TSTypeReference" && t.typeName && t.typeName.name === "const";
            if (!isConst) context.report({ node,
              message: "`as` is an unchecked claim about a value. Parse it with a schema (e.g. zod) instead. `as const` is allowed." });
          },
        };
      },
    },
  },
};
