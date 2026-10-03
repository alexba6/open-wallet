# @open-wallet/ui

Shared design system: [shadcn/ui](https://ui.shadcn.com) primitives on top of
[Base UI](https://base-ui.com), used by `apps/web`.

Preset: `base-nova`, neutral base, Lucide icons — code `b2fA`, readable with
`shadcn info`. `apps/web/components.json` points its `ui` aliases to this
package, so a component added from the application still lands here.

## Adding or updating a component

```bash
pnpm dlx shadcn@latest add <component> -c packages/ui           # add
pnpm dlx shadcn@latest add <component> -c packages/ui --diff    # gap with the registry
pnpm dlx shadcn@latest add <component> -c packages/ui --overwrite
```

`-c packages/ui` is required: run from the root, the CLI refuses to choose
between `apps/web` and `packages/ui`.

## These files are not ours

`src/components/**` is *vendored* code: it comes from the registry and is not
edited here. `biome.json` therefore turns off the formatter, the assistant and
the linter for it. Otherwise, reformatting would drown the output of
`shadcn add --diff`, the only tool able to tell that a component changed
upstream.

The rules stay active everywhere else, including on the screens that use these
primitives.

## Fonts

`globals.css` declares `--font-sans` and `--font-mono` in `@theme`, which
Tailwind emits in the `theme` layer as `--font-sans: var(--font-sans)`. This
self-reference is not a mistake: it expects an *unlayered* declaration — the
class produced by `next/font` and set on `<html>` — to provide the value.

Consequently, `apps/web/src/app/layout.tsx` must name its variables
`--font-sans` and `--font-mono`, and nothing else. Any other name leaves the
cycle unresolved, and the whole application falls back to the browser's default
font.
