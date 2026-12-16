# Stage Tracker

A web app for tracking each job opportunity from first screen to offer (or close-out).
Specification and mockups live in Jira epic [ST-1](https://chrisjmitroka.atlassian.net/browse/ST-1).

## Stack

| Layer | Choice |
| --- | --- |
| API | ASP.NET Core minimal APIs, Dapper, `Microsoft.Data.Sqlite` |
| Contract | Built-in OpenAPI → generated TypeScript client (`openapi-typescript`) |
| Client | Vite + React + TypeScript, TanStack Query, React Router, React Hook Form + Zod, Tailwind CSS v4 |

## Run it

Two terminals:

```bash
# 1. API on http://localhost:5080 (creates and seeds server/StageTracker.Api/stagetracker.db on first run)
dotnet run --project server/StageTracker.Api --no-launch-profile --urls http://localhost:5080

# 2. Web on http://localhost:5173 (proxies /api to :5080)
cd web
npm install
npm run dev
```

Open http://localhost:5173.

## Regenerate the API client

With the API running:

```bash
cd web
npm run gen:api     # writes src/api/schema.d.ts from /openapi/v1.json
```

## Tests / checks

```bash
dotnet build server/StageTracker.Api                              # API compiles
dotnet test server/StageTracker.Api.Tests                         # ST-24 Last Event/timeline rules + integration
cd web && npm run build                                           # type-checks and bundles the client
cd web && npm run test:visual                                     # ST-27 grid screenshot check (API :5080 + web :5173 must be running; uses system Edge/Chrome, screenshots in web/test-results/)
```

## Layout

```
server/StageTracker.Api/
  Database.cs      # schema (spec §10), PRAGMA foreign_keys, v_grid, seed data
  Endpoints.cs     # /api/settings, /api/opportunities
  Rounds.cs        # /api/opportunities/{id}/rounds, /api/rounds/{id} (soft-cancel: ST-24)
  ContactEvents.cs # ST-24 contact events CRUD + GET /api/opportunities/{id}/timeline
  LastEvent.cs     # ST-24 pure Last Event / days-waiting / timeline rules
  Program.cs       # CORS, OpenAPI, route wiring
web/src/
  api/client.ts    # typed fetch wrappers over the generated schema
  lib/grid.ts      # sorting, filtering, thresholds, date maths (spec §3)
  pages/           # GridPage (main), JobPage (detail)
  components/      # grids, chips, stage/days cells, add-opportunity dialog
```

## Status

Walking skeleton complete: add an opportunity, see it in the Active grid with derived
Days Waiting, filter chips and sorting. See epic ST-1 for the remaining stories
(Log event, status transitions, Closed grid actions, round cards, Offer section).
