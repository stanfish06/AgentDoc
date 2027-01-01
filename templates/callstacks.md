# Critical call stacks

{{fill}} Describe what the entry does. Replace the example with a `callstack` fence in the primary document. Link this page from the architecture section.

```text
stack SubmitOrder
  depends D1
  architecture architecture.md#flows
  entry src/orders.ts "submit"
    call src/store.ts "save"
      call src/db.ts "insert"
  require submit -> insert via save
  forbid insert -> submit
```
