# Critical call stacks

## Checking a repository

The library entry `check` returns findings. The CLI calls `checkReport` directly to retain model, call stack and proof results. Both use the same [verification stages](architecture.md#verification-stages).

```callstack
stack CheckRepository
  depends D2
  depends D7
  depends D8
  architecture architecture.md#verification-stages
  entry src/check.ts "check"
    call src/check.ts "checkReport"
      call src/claim.ts "checkClaims"
        call src/claim.ts "parseClaims"
        call src/claim.ts "checkAnchors"
        call src/claim.ts "runLean"
      call src/algorithm.ts "collectAlgorithms"
      call src/callstack.ts "checkAlgorithms"
        call src/callstack.ts "checkStack"
          call src/claim.ts "runLean"
        call src/math.ts "checkMath"
  require check -> checkAnchors via checkClaims
  require checkReport -> checkMath via checkAlgorithms
  forbid parseClaims -> runLean
```

The two routes to `runLean` carry different inputs. A requirement that every route to that function pass through `checkClaims` would reject the graph check.

## Mapping code coverage

`docMap` counts files with direct pointers. An [algorithm proof](proofs.md#file-coverage) anchors to that entry even though `collectItems` finds the pointers across multiple modules.

```callstack
stack CodeCoverage
  depends D7
  architecture architecture.md#layout
  entry src/map.ts "docMap"
    call src/map.ts "collectItems"
      call src/algorithm.ts "collectAlgorithms"
      call src/flow.ts "collectFlows"
      call src/claim.ts "parseClaims"
    call src/map.ts "collectRefs"
  require docMap -> collectAlgorithms via collectItems
  forbid collectItems -> docMap
```

## Writing a stack

Run `agentdoc add doc callstacks` and link the page from a routed document. Keep live fences in the primary language. Use `text` for examples.

- Start a `callstack` fence with a unique `stack` name and an `architecture` link to a Markdown heading. Use one `depends` line per design decision.
- Use one `entry` and indent each direct `call` two spaces below its caller. Siblings describe separate edges. Their order says nothing about execution order. A frame names a source file and a function, variable holding a function, or qualified method such as `Store.save`.
- `require a -> b` needs a path with at least one call. Adding `via c` requires every such path to pass through `c`. `forbid a -> b` rejects any path. These checks include helpers missing from the diagram. Refer to declared frames by name, or use `path#name` for ambiguity.
- `agentdoc check` resolves JavaScript and TypeScript declarations and calls, including relative imports. Lean checks the extracted graph. The result covers statically resolved calls. It cannot tell which branches execute or recover arbitrary runtime dispatch, external dependencies or path aliases from a TypeScript configuration.
- For other languages, quote text unique to one line of the file. Use the same selector in a linked proof. These stacks get a `callstack-unchecked` warning because the source graph is unavailable. Use `agentdoc map` to locate the files and `agentdoc check --json` to inspect each stack's result.
