// House rules: refuse specific code with our own explanation.
// Loaded by oxlint as a JS plugin (ESLint-compatible rule format).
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
