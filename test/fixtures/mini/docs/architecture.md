# Architecture

## Scope

Rooms and bookings.

## Modules

| Module | Stack |
| --- | --- |
| `backend/` | Java |

## Storage

PostgreSQL, written only by `backend/` (D1).

## Flows

### Booking

```mermaid
sequenceDiagram
    web->>backend: POST /bookings
```

## Roles and permissions

Members book; admins cancel.

## Open questions

1. Refund rules.
