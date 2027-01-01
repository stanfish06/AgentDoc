# Documentation standard

Rules for document naming, structure and style in this repo.

Every document in `docs/` has one file per language: `name.md` in English, plus `name.zh.md`. Each version keeps the same headings, decision records and diagrams.

Name documents in kebab-case. A document about one module starts with the module name, such as `backend-auth.md`; documents about the whole system (`architecture`, `design`, `testing`, `callstacks`) have no prefix. `AGENTS.md` files and skills are written for agents and are English only.

Every module has an `AGENTS.md` with only what an agent needs before editing that module: purpose, the decision records and architecture sections to read, layout and rules. Longer material goes in `docs/`, routed by section: "Read docs/architecture.md (Storage, Flows)" loads two sections, not the whole file.

Decisions live in `docs/design.md`, one record per decision, cited by ID (`D` and a number). To change a decision, edit its record and say what replaced what. `agentdoc add decision` adds a record; `agentdoc index` rebuilds the table from the records.

Use `agentdoc add doc callstacks` for critical paths. Link each stack to an architecture section and anchor every frame. For an algorithm proof, put a `lean math` fence at the relevant section and point it to the entry function. Run `agentdoc check --math` only in a trusted project.

Run `agentdoc add model <Name>` to start a TLA+ model. In the primary architecture doc, replace each pending predicate with a handler or a skip reason. Run `agentdoc check` with Java 11+ to verify the model and its coverage.

A doc that needs graphics, such as a UI design or a diagram with real geometry, is an `.html` file in `docs/` with free-form content. Give each part another doc should cite an `id` and a `data-ref` attribute, and cite it from markdown as `file.html#id`. Every HTML doc is routed from a markdown doc. `agentdoc add doc <module>-<topic> --html` starts one.

Be concise and explicit: say what it does, not how it feels. Use `mermaid` diagrams alongside words for architecture, lifecycles, state and workflows.

Do not add status or date lines such as "Draft, 2026-11-29" or "Last updated"; git history records when a document changed.

`agentdoc check` enforces these rules and `make check` runs it.
