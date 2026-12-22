# 1. Expectations instead of reproducible comparisons

Accepted, 22 December 2026.

## Context

Models, agents and personal configuration change without notice, so an earlier result cannot be reproduced on demand. Comparing two variants answers "is B worse than A?" and does not notice a change nobody made on purpose.

## Decision

An expectation describes the result of a job, never the steps. It is judged on its own each time it runs, and compared only with its own history. When it breaks, a run without the user's customisations and a record of what changed give a suspect, which is always presented as a suspect.

## Consequences

A new model may work differently and still pass. One run by default is cheap and misses some breaks, which the specification quantifies.
