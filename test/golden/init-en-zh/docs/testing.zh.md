# Testing

TODO(fill): translate this file into zh.

The testing standard for every module. Commands are `Makefile` targets run from the repo root.

## Workflow

```mermaid
flowchart LR
    commit["git commit"] -->|"pre-commit hook"| staged["format and lint staged files"]
    staged --> check["make check: docs, format, lint, types, tests, build"]
    check --> flow{"touches a core flow?"}
    flow -->|"yes"| e2e["end-to-end tests"]
    flow -->|"no"| done["share the change"]
    e2e --> done
```

A core flow is any flow in the end-to-end table below.

## Layers

| Layer | Tool | Covers | Command |
| --- | --- | --- | --- |
| TODO(fill) | | | |

## End-to-end flows

| Flow | Passes when |
| --- | --- |
| TODO(fill) | |

## Environment

TODO(fill): what a test run needs (services, ports, data) and how CI runs the checks.

## Rules

- A bug fix comes with a test that fails before the fix.
- Assertions state what a requirement, contract or domain rule requires, with inputs from fixtures. A test that copies the implementation's current output proves nothing.
- Tests that change state run against throwaway databases and services.
- A flaky test gets fixed or removed in the change that finds it; retries stay at 0.
- Generated code is tested through the code that uses it.
- A UI change is handed over with screenshots of each affected screen.
