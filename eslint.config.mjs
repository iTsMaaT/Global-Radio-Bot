import globals from "globals";
import pluginJs from "@eslint/js";
import tseslint from "typescript-eslint";


export default tseslint.config(
    { ignores: ["dist/", ".commandkit/", "commandkit-env.d.ts", "tinker*.js"] },
    { languageOptions: { globals: globals.node, sourceType: "module" } },
    pluginJs.configs.recommended,
    tseslint.configs.recommended,
    {
        rules: {
            indent: ["error", 4, {
                SwitchCase: 1,
            }],

            semi: "error",
            "prefer-const": "error",
            "no-undef": "off",
            "no-unused-vars": "off",
            "@typescript-eslint/no-unused-vars": "off",
            "@typescript-eslint/no-explicit-any": "off",

            "arrow-spacing": ["warn", {
                before: true,
                after: true,
            }],

            "comma-dangle": ["error", "always-multiline"],
            "comma-spacing": "error",
            "comma-style": "error",
            curly: ["error", "multi-or-nest", "consistent"],
            "dot-location": ["error", "property"],
            "handle-callback-err": "off",
            "keyword-spacing": "error",

            "max-nested-callbacks": ["error", {
                max: 3,
            }],

            "max-statements-per-line": ["error", {
                max: 3,
            }],

            "no-console": "off",
            "no-empty-function": "error",
            "no-floating-decimal": "error",
            "no-lonely-if": "error",

            "no-multiple-empty-lines": ["error", {
                max: 2,
                maxEOF: 1,
                maxBOF: 0,
            }],

            "no-shadow": "off",
            "@typescript-eslint/no-shadow": ["error", {
                allow: ["err", "error", "e", "resolve", "reject", "buffer"],
            }],

            "no-var": "error",
            "object-curly-spacing": ["error", "always"],
            quotes: ["error", "double"],
            "space-before-blocks": "error",

            "space-before-function-paren": ["error", {
                anonymous: "never",
                named: "never",
                asyncArrow: "always",
            }],

            "space-in-parens": "error",
            "space-infix-ops": "error",
            "spaced-comment": ["error", "always", { markers: ["/"] }],
            yoda: "error",
        },
    },
    // YangonKit: "$: SlashCommand()" labels, and empty entry handlers for commands with subcommands
    {
        files: ["src/app/commands/**/*.ts"],
        rules: {
            "no-labels": "off",
            "no-unused-labels": "off",
            "no-empty-function": "off",
            "@typescript-eslint/no-empty-function": "off",
        },
    },
);
