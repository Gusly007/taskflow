# Architecture TaskFlow — Schémas

> Diagrammes Mermaid tirés du code (imports et appels réels).
> À mettre à jour quand on ajoute une route, un module ou une table.
> Dernière mise à jour : **2026-12-22**
>
> **Voir les schémas :** dans VS Code, extension *Markdown Preview Mermaid Support* puis `Ctrl+Shift+V` sur ce fichier. GitHub les affiche directement.

---

## 1. Vue d'ensemble

```mermaid
flowchart LR
  user(["Navigateur"])
  subgraph compose["docker compose"]
    web["web<br/>Next.js 16 · port 3001"]
    api["api<br/>Express 5 · port 3000"]
    db[("db<br/>PostgreSQL 16")]
  end
  user -- "pages HTML + Server Actions<br/>cookie de session httpOnly" --> web
  web -- "REST JSON /api/*<br/>Authorization: Bearer" --> api
  api -- "Sequelize" --> db
```

- **Le navigateur n'appelle jamais l'API.** Seul le serveur Next.js le fait (`lib/api-client.ts` est `server-only`).
- Les tokens de l'API (access token JWT de 15 min et refresh token) sont stockés dans un cookie `httpOnly` signé par Next.js (`SESSION_SECRET`). Le JavaScript du navigateur ne peut pas les lire.
- Dans Docker, le front joint l'API par le réseau compose (`API_URL=http://api:3000`).

---

## 2. Front (Next.js, `web/`)

### De la page à l'API

```mermaid
flowchart TB
  subgraph app["app/ — pages, rendues sur le serveur"]
    pTasks["/tasks"]
    pTask["/tasks/[id]<br/>+ modale @modal"]
    pNew["/tasks/new<br/>+ modale @modal"]
    pAuth["/login · /register"]
  end

  clientComp["Composants client 'use client'<br/>login-form · register-form · task-form<br/>delete-task-button · task-status-menu"]
  loaders["features/tasks/<br/>task-list-page.ts · task-detail.ts<br/>chargent les données d'une page"]
  actions["Server Actions<br/>auth.actions · task.actions<br/>validation Zod"]
  services["Services — un par ressource<br/>auth · task · project .service.ts"]
  client["lib/api-client.ts<br/>apiFetch() + Bearer token"]
  API[["API Express"]]

  pTasks --> loaders
  pTask --> loaders
  pNew -- "listProjects()" --> services
  app -- "affichent" --> clientComp
  clientComp -- "formulaire ou appel direct" --> actions
  loaders --> services
  actions --> services
  services --> client
  client -- "fetch /api/*" --> API
```

- **Lecture** : la page appelle un chargeur ou un service, qui appelle `apiFetch`.
- **Écriture** : un composant client déclenche une Server Action. Elle valide les données avec Zod, appelle le service, puis redirige ou rafraîchit la page.

### Session et tokens

```mermaid
flowchart LR
  req(["Chaque page<br/>ou Server Action"]) --> proxy["proxy.ts"]
  proxy -- "access token expire<br/>dans moins d'1 min" --> refresh["lib/session-refresh.ts"]
  refresh -- "POST /api/auth/refresh" --> API[["API Express"]]
  proxy -- "lit et réécrit" --> cookie[("cookie taskflow_session<br/>lib/session.ts — signé avec jose")]
  page["Page ou Server Action"] --> dal["lib/dal.ts<br/>verifySession()"]
  dal -- "lit" --> cookie
  client["lib/api-client.ts"] -- "401 en cours de page" --> expired["/session-expired<br/>route.ts"]
  expired --> refresh
  expired -- "réécrit" --> cookie
```

Règles du front :

- **Seuls les `*.service.ts` appellent `apiFetch`** (règle ESLint `no-restricted-imports`). Les pages et les Server Actions passent toujours par un service.
- `lib/session-refresh.ts` est la seule exception : `proxy.ts` ne peut pas importer de module `server-only`.
- `proxy.ts` fait seulement une vérification optimiste (il lit le cookie). Le vrai garde est `verifySession()` dans `lib/dal.ts`.
- Si l'API répond 401 en cours de page, `apiFetch` redirige vers `/session-expired`. Cette route renouvelle le token puis ramène l'utilisateur sur sa page. Il faut passer par elle parce que seul un Route Handler peut écrire un cookie.

---

## 3. Back (Express, `src/`)

### Couches

```mermaid
flowchart LR
  req(["Requête /api/*"]) --> global["app.ts<br/>helmet · cors · express.json"]
  global --> routes["routes/"]
  routes --> mw["middlewares/<br/>authMiddleware JWT<br/>rateLimit login/register<br/>validators + validate"]
  mw --> controllers["controllers/"]
  controllers --> services["services/"]
  services --> policies["policies/"]
  services --> repos["repositories/"]
  policies --> repos
  repos --> models["models/<br/>Sequelize"]
  models --> db[("PostgreSQL")]
  controllers -. "next(error)" .-> err["errorMiddleware<br/>enveloppe JSON d'erreur"]
```

| Couche | Rôle |
|---|---|
| `routes/` | URL → chaîne de middlewares → controller (et la doc Swagger en JSDoc) |
| `middlewares/` | JWT (`req.user`), rate limit, rejet des requêtes invalides (400), format des erreurs |
| `controllers/` | Lit la requête, appelle un service, renvoie `ApiResponse` |
| `services/` | Règles métier. N'appellent **jamais** un autre service |
| `policies/` | Source unique de « qui a le droit de faire quoi » (owner / editor / viewer) |
| `repositories/` | Uniquement des requêtes Sequelize |

### Modules (imports réels)

```mermaid
flowchart LR
  subgraph R["routes/"]
    rAuth["authRoutes<br/>/api/auth"]
    rTask["taskRoutes<br/>/api/tasks"]
    rProj["projectRoutes<br/>/api/projects"]
  end
  subgraph C["controllers/"]
    cAuth["authController"]
    cTask["taskController"]
    cCollab["collaboratorController"]
    cProj["projectController"]
  end
  subgraph S["services/"]
    sAuth["authService"]
    sTask["taskService"]
    sCollab["collaboratorService"]
    sProj["projectService"]
  end
  subgraph P["policies/"]
    polTask["taskPolicy"]
    polProj["projectPolicy"]
  end
  subgraph Rep["repositories/"]
    repUser["userRepository"]
    repRT["refreshTokenRepository"]
    repTask["taskRepository"]
    repCollab["collaboratorRepository"]
    repProj["projectRepository"]
  end
  db[("PostgreSQL")]

  rAuth --> cAuth
  rTask --> cTask
  rTask --> cCollab
  rProj --> cProj

  cAuth --> sAuth
  cTask --> sTask
  cCollab --> sCollab
  cProj --> sProj

  sAuth --> repUser
  sAuth --> repRT
  sTask --> polTask
  sTask --> polProj
  sTask --> repTask
  sTask --> repProj
  sCollab --> polTask
  sCollab --> repCollab
  sCollab --> repUser
  sProj --> polProj
  sProj --> repProj
  sProj --> repUser

  polTask --> polProj
  polTask --> repTask
  polTask --> repCollab
  polProj --> repProj

  repUser --> db
  repRT --> db
  repTask --> db
  repCollab --> db
  repProj --> db
```

Le rôle d'un utilisateur sur une tâche est le plus élevé de trois rôles :
- `owner` s'il l'a créée ;
- son rôle de collaborateur sur la tâche ;
- le rôle qu'il a dans le projet de la tâche.

C'est pour ça que `taskPolicy` dépend de `projectPolicy`.

---

## 4. Une requête de bout en bout : changer le statut d'une tâche

```mermaid
sequenceDiagram
  autonumber
  actor U as Utilisateur
  participant B as Navigateur (TaskStatusMenu)
  participant P as proxy.ts
  participant A as task.actions (updateTaskStatus)
  participant S as task.service + apiFetch
  participant API as API Express
  participant DB as PostgreSQL

  U->>B: choisit "in-review"
  B->>P: POST Server Action + cookie
  opt access token expire dans moins d'1 min
    P->>API: POST /api/auth/refresh
    API-->>P: nouveaux tokens
    Note over P: réécrit le cookie
  end
  P->>A: updateTaskStatus(3, "in-review")
  A->>A: validation Zod
  A->>S: updateTask(3, { status })
  S->>API: PUT /api/tasks/3 + Bearer token
  Note over API: authMiddleware → validators<br/>→ taskController.update → taskService.update
  API->>DB: SELECT tâche + rôles (taskPolicy : owner ou editor ?)
  API->>DB: UPDATE tasks
  API-->>S: 200 { status: "success", data }
  S-->>A: Task
  A-->>B: refresh() : la page se ré-affiche avec les données à jour
```

En cas d'erreur, l'API renvoie par exemple un 403 si l'utilisateur est seulement `viewer`. `apiFetch` lance alors une `ApiError`, et l'action renvoie son message, qui s'affiche à côté du menu.

---

## 5. Endpoints : qui appelle quoi

| Endpoint | Back | Appelé par le front |
|---|---|---|
| `POST /api/auth/register` | `authController.register` (rate limit) | action `register` → `auth.service` |
| `POST /api/auth/login` | `authController.login` (rate limit) | action `login` → `auth.service` |
| `POST /api/auth/refresh` | `authController.refresh` | `lib/session-refresh.ts` ← `proxy.ts`, `/session-expired` |
| `POST /api/auth/logout` | `authController.logout` | action `logout` → `auth.service` |
| `GET /api/tasks` · `GET /api/tasks/mine` | `taskController.getAll` · `getMine` | page `/tasks` → `listTasks()` |
| `GET /api/tasks/:id` | `taskController.getById` | page `/tasks/[id]` → `getTask()` |
| `POST /api/tasks` | `taskController.create` | action `createTask` |
| `PUT /api/tasks/:id` | `taskController.update` | actions `updateTask`, `updateTaskStatus` |
| `DELETE /api/tasks/:id` | `taskController.remove` | action `deleteTask` |
| `GET /api/projects` | `projectController.list` | `listProjects()` ← `/tasks`, `/tasks/[id]`, `/tasks/new` |

**Pas encore utilisés par le front :**
- `POST`, `GET /:id`, `PUT` et `DELETE` sur `/api/projects`, ainsi que les 4 routes `/api/projects/:id/members` ;
- les 4 routes `/api/tasks/:id/collaborators`.

---

## 6. Base de données

```mermaid
erDiagram
  users ||--o{ tasks : "possède (userId)"
  users ||--o{ projects : "possède (ownerId)"
  projects |o--o{ tasks : "contient (projectId)"
  tasks ||--o{ task_collaborators : "partagée avec"
  users ||--o{ task_collaborators : "collabore"
  projects ||--o{ project_members : "a pour membres"
  users ||--o{ project_members : "est membre"
  users ||--o{ refresh_tokens : "sessions"

  users {
    int id PK
    string name
    string email UK
    string password "hash bcrypt"
  }
  tasks {
    int id PK
    string title
    text description
    string status "backlog, todo, in-progress, in-review, done"
    string priority "low, medium, high"
    date dueDate "nullable"
    int userId FK "propriétaire"
    int projectId FK "nullable"
  }
  projects {
    int id PK
    string name
    text description
    int ownerId FK
  }
  task_collaborators {
    int id PK
    int taskId FK
    int userId FK
    string role "viewer, editor"
  }
  project_members {
    int id PK
    int projectId FK
    int userId FK
    string role "viewer, editor"
  }
  refresh_tokens {
    int id PK
    int userId FK
    string tokenHash UK
    datetime expiresAt
    datetime revokedAt "nullable"
    int replacedById "rotation"
  }
```

- Supprimer un utilisateur supprime en cascade ses tâches, ses projets et ses refresh tokens.
- Supprimer un projet ne supprime pas ses tâches : leur `projectId` passe à `NULL` et elles redeviennent personnelles.
- Le schéma est versionné dans `src/db/migrations/` (Umzug), voir [BACKEND.md](BACKEND.md).
