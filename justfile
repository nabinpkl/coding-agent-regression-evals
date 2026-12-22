# Everything CI and a contributor need to pass.
check: typecheck lint format-check test

typecheck:
    bunx --no-install tsc

lint:
    bunx --no-install oxlint --report-unused-disable-directives-severity=error src test scripts

format-check:
    bunx --no-install oxfmt --check src test scripts

format:
    bunx --no-install oxfmt src test scripts

test:
    bun test

build:
    bun run build

# Builds and packs the npm package, installs it into an empty folder and runs it there.
# The build is explicit because npm skips `prepack` where scripts are switched off.
package-smoke: build
    #!/usr/bin/env bash
    set -euo pipefail
    mkdir -p dist/package
    npm pack --silent --pack-destination dist/package
    version=$(node -p 'require("./package.json").version')
    folder=$(mktemp -d)
    npm install --silent --prefix "$folder" "./dist/package/coding-agent-regression-evals-$version.tgz"
    cmp dist/care.js "$folder/node_modules/coding-agent-regression-evals/dist/care.js"
    "$folder/node_modules/.bin/care" --help > /dev/null
    "$folder/node_modules/.bin/care" validate --dir examples

# Run the tool from source: just care check --dir examples
care *args:
    bun src/cli.ts {{args}}

# Tries to manipulate a real judge. Costs a few cents. For another model: just judge-attacks sonnet
judge-attacks *model:
    bun scripts/judge-attacks.ts {{model}}
