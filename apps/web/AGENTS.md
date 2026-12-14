# apps/web: the web app

Vite and React SPA with TanStack Router (file-based). Screens are built from `@underpin/ui` components. Repo-wide rules are in the root `AGENTS.md`.

## Where a file lives

- `src/routes/` holds the file-based routes. The router plugin writes `src/routeTree.gen.ts` whenever Vite runs; commit it with the route change, because type checks read it.
- `src/components/<area>/` holds the components of one screen area. A component two areas share moves up to `src/components/`.
- `src/components/upstream/` holds generic components `@underpin/ui` lacks. Each carries a comment naming its target in the library and is proposed as a draft PR to `highseat/highseat` touching only `packages/ui`. When the library ships it, the local copy goes.
- `src/lib/` holds everything that is not a component. A component file exports components and types only.
- Import inside the app through the `~/` alias, never a `../` path.

## Routes

- `_public/` holds the signed-out pages (sign-in, account), `_authed/` everything behind the session guard in `_authed.tsx`.
- A workspace's pages live under `_authed/$workspace/`, named by its slug. The workspace route loads it, answers 404 for one that does not exist and moves an id in the URL to the slug.
- A workspace opens on its overview. The sidebar lists a workspace's pages (Overview, Messages, Broadcasts, Contacts, Segments, Suppressions, Blocks), then its settings sections from `WORKSPACE_SETTINGS_SECTIONS` in `src/lib/settings.ts`. A new page adds its row in `components/layout/sidebar-nav.tsx`.
- A page that shows data uses `WorkspacePage` (full width); a settings page uses `SettingsPage` (narrow column).
- A table the API pages is `RouterPagedDataTable` with a `createDataTableSearch` table in `src/lib/`, so the page, the search and every filter live in the URL. The messages log (`src/lib/messages.ts`) is the model.

## Data and forms

- The API client is `orpc` from `src/lib/api.ts`, typed from the API's router through `src/lib/api-contract.ts`. It calls `/rpc` on the app's own origin, where the session cookie counts.
- Forms are TanStack Form through `useAppForm` from `@underpin/ui/app-form`, inside `<Form form={form}>` from `@underpin/ui/form`. The request runs through `submit()` from `src/lib/forms.ts`, which puts an input issue on its field and anything else in a toast, or inline on a form that is the whole page.
- A mutation stales its queries through one helper per entity (`invalidateWorkspaces`, `invalidateApiKeys`) and reports a failure with `toastError`.
- An icon `@underpin/ui/icons` ships is imported from there. Every other icon is named once in `src/lib/icons.ts` with `icon()` from `@underpin/ui/icon`, its glyph imported from its own module (`@hugeicons/core-free-icons/Add01Icon`), never from the package root, which Vite's dev prebundler cannot tree-shake. A component never imports from `@hugeicons`.
- Action labels end in "…" when the click opens a dialog that asks for more ("New API key…"), and one entity keeps one set of words from the trigger to the toast.

## Dev server

Vite listens on `WEB_PORT` (6973 in the plain checkout) and proxies `/api`, `/rpc` and `/healthz` to the API on `API_PORT`. Both read the root `.env`, so a port set there moves both servers. Start it with `devport run` from the repo root, never `bun run dev` in a worktree.
