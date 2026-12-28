# TaskFlow

Collaborative task management: a **REST API** (Express 5, PostgreSQL) and a **Next.js web app**.
Users create tasks, group them in projects shared with members, and invite collaborators on single
tasks with viewer or editor roles. Each user only sees what they own or what was shared with them.

Built as the foundation for a future multi-tenant SaaS platform where organizations and teams will
manage projects with full data isolation.

## Highlights

- **JWT authentication with rotating refresh tokens**: 15-minute access tokens, refresh tokens that
  work only once and are stored as SHA-256 hashes, and reuse detection (a replayed refresh token
  ends the session). Covered by 16 dedicated integration tests. [How it works ↓](#authentication)
- **Tokens never reach the browser**: the Next.js app is a backend for frontend. The tokens live in
  an httpOnly cookie and are renewed on the server, before they expire.
- **Access control in one place**: every task and project operation goes through a policy, and a
  resource the caller can't see answers 404, not 403.
- **252 API tests and a CI** that also runs every migration up, down and up again on a real PostgreSQL.

---

## Features

**API**
- Tasks with a Jira-like workflow (`backlog → todo → in-progress → in-review → done`), priority and due date
- Filtering (status, priority, project, overdue, due date range), sorting and pagination
- Projects shared with members (viewer / editor), and collaborators on single tasks
- Every task returned carries the caller's `role` on it and whether it is overdue
- Authentication with short-lived access tokens and rotating refresh tokens
- Swagger UI at `/api-docs`

**Web app** (`web/`)
- Sign up, sign in, and sessions that renew themselves in the background
- Task views (All tasks, My tasks, Overdue), with filters, sorting and pagination kept in the URL
- Quick add, create / edit form, task detail opened as a dialog over the list (or as a full page from a direct link)
- Status change straight from the list, deletion from the task detail
- Light / dark / system theme, sticky sidebar on desktop and menu on phones

---

## Tech Stack

| | API | Web |
|---|---|---|
| Language | TypeScript 6 (strict) | TypeScript (strict) |
| Framework | Node.js 20 + Express 5 | Next.js 16 (App Router), React 19 |
| Data | Sequelize 6, PostgreSQL 16 (SQLite in tests), Umzug migrations | — (talks to the API from its server) |
| Auth | JWT access tokens (15 min) + refresh tokens (7 days, rotated) | httpOnly session cookie signed with `jose` |
| Validation | express-validator | zod |
| Styling | — | Tailwind CSS 4 |
| Tests | Jest + ts-jest + Supertest | lint + type check |
| Tooling | Docker + Docker Compose, GitHub Actions | ESLint |

---

## Repository Layout

```
.
├── src/                API source (Express, TypeScript)
├── tests/              API tests: unit/ and integration/
├── docs/BACKEND.md     living backend notes (French)
├── web/                Next.js web app (see web/README.md), with its own Dockerfile
├── Dockerfile          production image of the API (compiled JavaScript only)
├── docker-compose.yml  web app + API + PostgreSQL 16
└── .github/workflows/  CI
```

### API architecture

```
src/
├── config/         # DB connection, env variables
├── db/             # Umzug migrator + versioned migrations
├── routes/         # Express routers (+ Swagger annotations)
├── middlewares/    # Auth, validation, rate limiting, error handling
├── validators/     # express-validator rule chains
├── controllers/    # HTTP handlers — parse request, call service, send response
├── services/       # Business logic
├── policies/       # Centralized access control (taskPolicy, projectPolicy)
├── repositories/   # Data access — Sequelize queries only
├── models/         # Sequelize models and their relations
├── utils/          # ApiError, ApiResponse, jwt, hash helpers
├── types/          # Global type declarations (req.user on Express Request)
└── docs/           # Swagger setup
```

Pattern: **Controller → Service → Repository**. Services can call several repositories and the
policies, but never another service. Every operation on an existing task or project goes through a
policy (`assertTaskAccess`, `assertProjectAccess`), so no route can forget the access check.

In development `tsx` runs the `.ts` files directly; `npm run build` compiles `src/` to `dist/`, and
the Docker image only ships the compiled JavaScript.

### Web architecture

Next.js is used as a **backend for frontend**: the browser never talks to the API and never sees a token.

```
browser ──cookie (httpOnly)──▶ Next.js server ──Authorization: Bearer──▶ TaskFlow API
```

Pages read data through `*.service.ts` files, Server Actions handle the forms, and `proxy.ts`
renews the access token before it expires. Details in [web/README.md](web/README.md).

---

## Getting Started

### Prerequisites

- **Node.js 20.19+** (or 22 LTS). The API alone runs on any Node 20, but the web app's Tailwind
  build needs `require()` of ES modules, which Node only allows from 20.19.
- **PostgreSQL 16**, local or in Docker.

### 1. Database

Any PostgreSQL works. With Docker:

```bash
docker run -d --name taskflow-db -p 127.0.0.1:5432:5432 \
  -e POSTGRES_DB=task_manager -e POSTGRES_PASSWORD=change-me \
  -v taskflow_pgdata:/var/lib/postgresql/data postgres:16-alpine
```

### 2. API (port 3000)

```bash
cp .env.example .env    # set DB_PASSWORD (change-me above) and JWT_SECRET
npm ci
npm run dev             # applies pending migrations, then restarts on file change
```

Swagger UI: http://localhost:3000/api-docs · Health check: http://localhost:3000/health

### 3. Web app (port 3001)

```bash
cd web
cp .env.example .env.local   # set API_URL and SESSION_SECRET
npm ci
npm run dev
```

Open http://localhost:3001 and create an account.

> Use `npm ci` rather than `npm install`: on Windows, `npm install` can drop optional
> dependencies of other platforms from `package-lock.json`, which then breaks `npm ci` in CI and Docker.

### Run everything with Docker

Starts the web app (http://localhost:3001), the API (http://localhost:3000) and a PostgreSQL 16
database. `DB_PASSWORD`, `JWT_SECRET` and `SESSION_SECRET` are read from `.env`; `PORT` and
`WEB_PORT` change the host ports.

```bash
docker compose up -d --build
```

The web image is built from Next.js' `standalone` output and runs with `NODE_ENV=production`, so
the session cookie is `Secure`: browsers accept it on `http://localhost`, but on a server the web
app must be served over HTTPS (behind a reverse proxy such as Caddy or nginx) or nobody can log in.
The browser only talks to the web app, so in production the API port does not need to be published.

> On Windows, run `docker compose` from PowerShell or cmd if the build fails in Git Bash with
> `failed to execute bake`.

### Scripts

| API (repo root) | |
|---|---|
| `npm run dev` | Run the TypeScript directly, restart on change |
| `npm run build` / `npm start` | Compile to `dist/` / run the compiled JavaScript |
| `npm run typecheck` | Type check without building |
| `npm run migrate` | Apply pending migrations (also done on startup) |
| `npm run migrate:undo` / `migrate:undo:all` / `migrate:status` | Roll back the last / all migrations, show status |
| `npm test` / `npm run test:coverage` | Run the tests / with a coverage report |

| Web (`web/`) | |
|---|---|
| `npm run dev` | Development server on port 3001 |
| `npm run build` / `npm start` | Production build / serve it |
| `npm run lint` / `npm run typecheck` | ESLint / type check |

---

## Configuration

### API — `.env`

```env
PORT=3000
NODE_ENV=development

DB_HOST=localhost
DB_PORT=5432
DB_NAME=task_manager
DB_USER=postgres
DB_PASSWORD=           # required — the API refuses to start without it
JWT_SECRET=            # required — a long random string
JWT_EXPIRES_IN=15m     # access token lifetime

# Optional
REFRESH_TOKEN_EXPIRES_DAYS=7       # lifetime of a session (refresh token), in days
AUTH_RATE_LIMIT_MAX=10             # login: failed attempts per IP per window; register: attempts
AUTH_RATE_LIMIT_WINDOW_MINUTES=15
TRUST_PROXY=0                      # set to 1 behind a reverse proxy (Render, Fly, nginx...)

# Docker Compose only (web service)
SESSION_SECRET=                    # the web app's SESSION_SECRET: openssl rand -base64 32
WEB_PORT=3001                      # host port of the web app
```

### Web — `web/.env.local`

```env
API_URL=http://localhost:3000   # the API, as seen from the Next.js server
SESSION_SECRET=                 # signs the session cookie: openssl rand -base64 32
```

---

## Authentication

Short-lived **JWT access tokens** and **rotating refresh tokens**, with reuse detection.

| | Access token | Refresh token |
|---|---|---|
| Format | JWT (HS256) holding the user id | 64 random bytes, not a JWT |
| Lifetime | 15 min | 7 days, extended on each refresh |
| Checked by | its signature only, no database read | a lookup of its SHA-256 hash in `refresh_tokens` |
| Sent | `Authorization: Bearer` on every request | only to `/api/auth/refresh` and `/api/auth/logout` |
| Revocable | no, it expires within 15 min | yes: logout, rotation, reuse detection |

```mermaid
sequenceDiagram
    participant C as Client (Next.js server)
    participant A as API
    participant D as refresh_tokens table
    C->>A: POST /api/auth/login
    A->>D: store the SHA-256 hash of refresh token R1
    A-->>C: access token (JWT, 15 min) + R1
    C->>A: GET /api/tasks with Authorization Bearer JWT
    A-->>C: 200 (JWT checked by its signature only)
    Note over C: the JWT expires in less than a minute
    C->>A: POST /api/auth/refresh with R1
    A->>D: revoke R1, store R2 (rotation)
    A-->>C: new JWT + R2
    Note over A,D: R1 replayed later: detected as a copy, the session is revoked
```

**What it protects against**

| Situation | What happens |
|---|---|
| Access token stolen | Usable for 15 minutes at most. In the web app it never reaches the browser |
| Refresh token stolen and replayed | Each token works once: the replay ends the session, or every session of the user if that session had already moved on |
| Database leaked | Only SHA-256 hashes of the refresh tokens are stored, not the tokens |
| Two tabs refreshing at the same time | Both get the same new pair (30 s grace), no duplicate session and no false alarm |
| Logout | The refresh token is revoked on the server, not just forgotten by the client |

How the 30 s grace works: the next refresh token is derived from the current one with a server
secret, so the API can give the same answer again although it only stores hashes. Covered by 16
integration tests in [tests/integration/refreshToken.test.ts](tests/integration/refreshToken.test.ts):
rotation, concurrent refreshes, reuse detection, logout racing with a refresh...

The web app does all of this on its server: the tokens live in an httpOnly cookie, `proxy.ts`
refreshes them in the last minute before they expire, and if a slow page still outlives the access
token, `/session-expired` refreshes it and brings the user back to the same page.

---

## API Reference

All responses share one envelope: `{ status, statusCode, message, data, date }`, plus `meta` on
paginated lists. Full details in Swagger UI (`/api-docs`).

### System

| Method | Route | Description |
|---|---|---|
| GET | `/health` | Health check — returns `{ "status": "ok" }` |
| GET | `/api-docs` | Swagger UI |

### Authentication — `/api/auth`

| Method | Route | Description |
|---|---|---|
| POST | `/api/auth/register` | Register; returns `user`, `token`, `refreshToken`, `refreshTokenExpiresAt` |
| POST | `/api/auth/login` | Log in; same response |
| POST | `/api/auth/refresh` | Trade `refreshToken` for a new `token` and a new `refreshToken` (the old one is revoked) |
| POST | `/api/auth/logout` | Revoke `refreshToken` (204) |

### Tasks — `/api/tasks` *(requires Bearer token)*

| Method | Route | Access | Description |
|---|---|---|---|
| GET | `/api/tasks` | auth | All tasks the caller can see: owned, shared as collaborator, and tasks of the caller's projects. Query: `status`, `priority` (comma-separated), `overdue`, `dueAfter`, `dueBefore`, `projectId`, `sort` (`dueDate`, `-priority`...), `page`, `limit`. Pagination in `meta` |
| GET | `/api/tasks/mine` | auth | Only tasks owned by the caller (same query params) |
| POST | `/api/tasks` | auth | Create a task (`title`, optional `description`, `status`, `priority` low/medium/high, `dueDate` YYYY-MM-DD, `projectId` (needs the editor role in that project)) |
| GET | `/api/tasks/:id` | owner, collaborator or project member | Get task details |
| PUT | `/api/tasks/:id` | owner or editor | Update a task (`dueDate: null` clears it; `userId`/`id` are ignored; changing `projectId` is reserved to the task owner) |
| DELETE | `/api/tasks/:id` | owner only | Delete a task |

Every task in a response also carries two fields computed for the caller: `role` (`owner`, `editor`
or `viewer`: what the caller may do with it) and `isOverdue` (due before today, UTC, and not done:
the same rule as `?overdue=true`).

A task the caller cannot see answers **404**, not 403, so nobody can tell whether a task id exists.

### Collaborators — `/api/tasks/:id/collaborators` *(requires Bearer token)*

| Method | Route | Access | Description |
|---|---|---|---|
| GET | `/api/tasks/:id/collaborators` | anyone who can see the task | List collaborators |
| POST | `/api/tasks/:id/collaborators` | owner only | Add a collaborator (`userId`, `role`) |
| PATCH | `/api/tasks/:id/collaborators/:userId` | owner only | Change collaborator role |
| DELETE | `/api/tasks/:id/collaborators/:userId` | owner only | Remove a collaborator |

**Roles**
- `viewer` — read-only access to the task
- `editor` — can read and update the task

### Projects — `/api/projects` *(requires Bearer token)*

| Method | Route | Access | Description |
|---|---|---|---|
| POST | `/api/projects` | auth | Create a project (`name`, optional `description`); the caller becomes its owner |
| GET | `/api/projects` | auth | Projects the caller owns or is a member of, each with the caller's `role`, its `owner` (`id`, `name`, `email`) and its `members` (each with its `user`) |
| GET | `/api/projects/:id` | any member | Project details + caller's `role` + `owner` (`id`, `name`, `email`) |
| PUT | `/api/projects/:id` | owner only | Rename / describe |
| DELETE | `/api/projects/:id` | owner only | Delete the project; its tasks are kept as personal tasks (`projectId` set to null) |
| GET | `/api/projects/:id/members` | any member | List members, each with its `user` (`id`, `name`, `email`) |
| POST | `/api/projects/:id/members` | owner only | Add a member (`userId`, `role` viewer/editor, default viewer) |
| PATCH | `/api/projects/:id/members/:userId` | owner only | Change a member's role |
| DELETE | `/api/projects/:id/members/:userId` | owner, or the member themself | Remove a member / leave the project |

**Access to project tasks**: a user's role on a task is the highest of the task owner role, their
collaborator role on the task, and the role given by the task's project:
- project owner or `editor`: `editor` on every task of the project (and can create tasks in it)
- project `viewer`: `viewer` on every task of the project

Deleting a task, managing its collaborators and moving it to another project stay reserved to the task owner.

---

## Data Model

```
users
  id, name, email (unique), password (bcrypt hash), createdAt, updatedAt

tasks
  id, title (max 255), description, status (backlog|todo|in-progress|in-review|done)
  priority (low|medium|high), dueDate
  userId (FK → users.id)
  projectId (FK → projects.id, nullable, ON DELETE SET NULL)
  createdAt, updatedAt

task_collaborators
  id, taskId (FK → tasks.id), userId (FK → users.id)
  role (viewer|editor)
  createdAt, updatedAt
  UNIQUE (taskId, userId)

projects
  id, name, description, ownerId (FK → users.id)
  createdAt, updatedAt

project_members
  id, projectId (FK → projects.id), userId (FK → users.id)
  role (viewer|editor)
  createdAt, updatedAt
  UNIQUE (projectId, userId)

refresh_tokens            (one row per session; only the SHA-256 hash of the token is stored)
  id, userId (FK → users.id, ON DELETE CASCADE)
  tokenHash (UNIQUE), expiresAt, revokedAt (nullable)
  replacedById (FK → refresh_tokens.id, nullable, ON DELETE SET NULL)
  createdAt, updatedAt
```

The schema is versioned in `src/db/migrations/` and applied automatically when the API starts.

---

## Security

- Short-lived JWT access tokens (15 min) renewed with refresh tokens (7 days, sliding)
- Refresh tokens stored as SHA-256 hashes only, rotated on every use; a reused (stolen) refresh token revokes every session of its user
- Web app as a backend for frontend: tokens stay on the Next.js server, in an httpOnly, SameSite=Lax cookie
- Bcrypt password hashing
- Rate limiting on login (failed attempts only) and register — 429 after 10 attempts per IP per 15 min
- Centralized access control (`src/policies/`), 404 for resources the caller cannot see, and a whitelist of writable task fields
- Helmet security headers (removes `X-Powered-By`, adds CSP, HSTS, etc.)
- Input validation on all write endpoints via express-validator
- Centralized error handling — consistent error format; stack traces only in development, generic message for 500 errors in production
- Required secrets checked at startup — no hardcoded fallbacks for sensitive values

---

## Tests & CI

```bash
npm test               # API: run all tests
npm run test:coverage  # API: with coverage report
```

**252 API tests**, written in TypeScript and type-checked by ts-jest (a type error fails the run).
They use an in-memory SQLite database built with the real migrations.

```
tests/
├── unit/           # in isolation: taskPolicy, taskService, collaboratorService, errorMiddleware
└── integration/    # HTTP endpoints via Supertest: auth, refresh tokens, tasks, task list filters,
                    # task views (role / isOverdue), collaborators, projects, rate limiting, migrations
```

CI (`.github/workflows/ci.yml`) runs on every push and pull request:
- **Run tests**: the API test suite
- **Migrations on PostgreSQL**: every migration up, down and up again on a real PostgreSQL 16, from the compiled `dist/`
- **Docker build**: checks that the production images of the API and the web app build (the web
  image runs `next build`, which also type checks the web app)

The web app has no automated tests yet: check it with `npm run lint` and `npm run typecheck` in `web/` (lint is not run in CI yet).

---

## Roadmap

- [x] **Projects** — group tasks under projects shared with members (viewer/editor)
- [x] **Web app** — Next.js front: sign in, task views, filters, task detail
- [x] **Refresh tokens** — short-lived access tokens, rotating refresh tokens, logout
- [ ] **Projects and collaborators in the web app** — manage them from the UI (API ready)
- [ ] **Organizations / Teams** — multi-tenant isolation with `organizations` and `memberships` tables
- [ ] **Role-based access at org level** — admin, member, guest
- [ ] **Activity log** — audit trail per task
- [ ] **Notifications** — notify collaborators on task updates
