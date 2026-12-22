# Everything CI and a contributor need to pass.
check: typecheck lint format-check test

typecheck:
    bunx --no-install tsc

lint:
    bunx --no-install oxlint --report-unused-disable-directives-severity=error src test

format-check:
    bunx --no-install oxfmt --check src test

format:
    bunx --no-install oxfmt src test

test:
    bun test

build:
    bun run build

# Run the tool from source: just care check --dir examples
care *args:
    bun src/cli.ts {{args}}
