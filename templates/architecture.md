# Architecture

How the parts of {{name}} fit together. The reasons behind each choice are records in `docs/design.md`; this file says what exists and how it connects.

## Scope

{{fill}}: what the system does and what it leaves out.

## Deployment

{{fill}}: where each process runs, with a `mermaid` diagram.

## Modules

| Module | Stack | Owns |
| --- | --- | --- |
{{moduleRows}}

## Contracts

{{fill}}: every message that crosses a process boundary and the file that defines it.

## Storage

{{fill}}: each store, the module that writes it and how long data stays.

## Flows

{{fill}}: one subsection per core flow, each with a `mermaid` sequence diagram.

## Security and permissions

{{fill}}: principals, what each may do and where the check runs.

## Observability

{{fill}}: the questions operators ask and the signals that answer them.

## Failure handling

{{fill}}: failure domains and what keeps running when each fails.

## Performance

{{fill}}: budgets and where each is measured.

## Open questions

{{fill}}: numbered list; remove an item once a decision record answers it.
