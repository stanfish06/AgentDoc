# Design decisions

| ID | Decision | Instead of |
| --- | --- | --- |
| D1 | The backend is the only database writer | direct writes from web |
| D2 | PostgreSQL | MySQL |
| D3 | React with TanStack Router | Next.js |

## D1. The backend is the only database writer

Context: one place enforces booking rules.

Decision: only `backend/` writes.

## D2. PostgreSQL

Decision: PostgreSQL 17.

## D3. React with TanStack Router

Decision: a client-rendered app; see D2 for the store it reads through the API.
