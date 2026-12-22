# Repository conventions

[README.md](README.md) introduces the tool, [SPEC.md](SPEC.md) defines its behaviour, [PRD.md](PRD.md) has scope and next steps, and [docs/adr/](docs/adr/) records decisions. Update the one that owns a fact when that fact changes.

## Commands

- `just check` runs everything: types, lint, formatting and tests. It calls no model and costs nothing.
- `just judge-attacks` tries to manipulate a real judge. Run it after changing the judge's prompt. It costs a few cents.
- `just care check --dir examples` runs the tool from source. It makes real model calls.
- Runtimes are pinned in `mise.toml`. Use Bun for packages, never npm or pnpm.

## Rules

- This is a general tool. Nothing in the repository may depend on one person's rules, plugins, paths or tasks. Personal expectations go in `expectations/`, which git ignores.
- CI runs on Linux, with a smaller macOS job for the sandboxes. A change to `src/confined-command.ts` needs both.
- `src/` must run on Node.js as well as Bun, so use `node:` modules and no Bun APIs.
- Only `src/agents/` may know about a specific agent.
- Never run git, or any other program, in a workspace after an agent has worked there, unless it goes through `runConfinedCommand`. Its files and git settings are untrusted.
- Protection must hold in stock runs too, where the agent's hooks are off.
- What a judge gets leaves the machine. Never add file contents from outside the workspace to it.
- Import with `@/` paths. A second runtime dependency needs a decision record.

## Releases

1. Change `version` in `package.json` and commit it.
2. Tag that commit `v<version>` and push the tag. The release workflow checks, packs and publishes to npm through trusted publishing. No token exists.

`just package-smoke` builds, packs, installs and runs the package locally. Always publish the package it creates, `./dist/package/*.tgz`. A plain `npm publish` packs an old build where npm scripts are switched off. A manual run of the release workflow does the same in CI and publishes nothing.
