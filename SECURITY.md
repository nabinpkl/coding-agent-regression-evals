# Security

`care` runs coding agents with your real setup, and check commands that can execute code the agent wrote. A way for either to get past the limits in the [specification](SPEC.md#6-isolation) is a security problem.

Please report it through [GitHub's private form](https://github.com/nabinpkl/coding-agent-regression-evals/security/advisories/new) and not in a public issue. Include the agent and its version, your operating system and its version, and the steps.

Expectation folders are trusted input, like scripts. Hooks defined in the starting files run outside the sandbox, and that is expected.
