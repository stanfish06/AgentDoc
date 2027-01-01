# Task entry point. `make help` lists targets.
export PATH := $(HOME)/.elan/bin:$(PATH)
SHELL := bash
.SHELLFLAGS := -eu -o pipefail -c
.DEFAULT_GOAL := help

.PHONY: help docs check check-mathlib pack

help: ## List targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-z-]+:.*## / {printf "  %-14s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

docs: ## Build the Lean checker, then check docs and walk the module routes
	lake build
	bun src/cli.ts check --walk --math

check: docs ## Docs, tests, types, lint, format
	bun test
	bun run typecheck
	bun run lint
	bun run fmt:check

check-mathlib: ## Build the optional Mathlib example and check its proof
	lake build agentdoc-check
	cd test/fixtures/mathlib && MATHLIB_NO_CACHE_ON_UPDATE=1 lake build Mathlib.Data.Nat.Init
	bun src/cli.ts check test/fixtures/mathlib --math

pack: ## Build the npm package, install it in a temp folder and run it under node
	scripts/pack-smoke.sh
