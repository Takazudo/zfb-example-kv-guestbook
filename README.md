# zfb-example-kv-guestbook

A compact zfb + Cloudflare Workers KV guestbook recipe. The homepage is a
server-rendered `prerender = false` route with a plain HTML form, and the same
KV helpers power JSON API endpoints.

## How it's built

- **zfb 10** (`@takazudo/zfb`, `@takazudo/zfb-runtime` and
  `@takazudo/zfb-adapter-cloudflare`, pinned to the same exact version). Pages
  are TSX compiled against zfb's owned JSX runtime,
  `jsxImportSource: "@takazudo/zfb/zudo-react"`. There is no Preact or React
  dependency. This example pins Node.js 26.13.1 and pnpm 12.26.0 via
  `mise.toml`, matching `zudo-front-builder`.
- **HTML spellings in JSX.** zudo-react uses the HTML attribute names:
  `class`, `for`, `charset`, `datetime`, `maxlength`. The React-style
  `className` / `charSet` / `dateTime` are rejected at render time.
- **No client JavaScript.** The home page is Worker SSR with plain `<form>`
  posts and 303 redirects, so it works identically with JavaScript disabled.
  Page components return a `Response` for redirects and for the controlled
  `503`/`405` cases.
- **Styling is inline critical CSS.** `layouts/default.tsx` inlines it with
  `<style rawHtml={CRITICAL_CSS} />`. zudo-react requires `rawHtml` for
  `<style>` content; it is emitted verbatim, which is only safe because the
  CSS is a trusted module constant. The Worker-SSR home page links no
  stylesheet. zfb inserts every built stylesheet into managed SSR HTML, so
  `pages/index.tsx` exports `injectHeadAssets = false` and the production
  router leaves that head alone. The stable-to-final asset URL rewrite still
  applies; this page authors no asset URL. zfb 10 writes static output under
  decoded UTF-8 paths; this demo's routes are ASCII, so the on-disk names stay
  the same.
- **zudo-wind reset.** `wind: { spec: 1, reset: "owned-v1" }` in
  `zfb.config.ts` provides the base reset for the prerendered `404.html`. That
  page is the only one linking `styles/global.css`. No utility classes are
  used; every class is authored CSS.

## Local run

```bash
# Node.js 26.13.1 and pnpm 12.26.0, as in mise.toml, engines and packageManager.
mise install
pnpm install
pnpm dev
pnpm build
pnpm preview
```

`pnpm dev` is useful for normal zfb authoring, but Cloudflare bindings are not
available there. Binding-backed routes return a controlled `503` instead of
crashing. Use `pnpm build` followed by `pnpm preview` for the local Worker and
KV simulation.

Local preview uses Workerd and packages assets separately from Worker code.
To run the isolated write/delete regression suite, build and run
`pnpm test:local`. Tests use disposable namespaces and never contact production.

## Cloudflare resources

The existing `GUESTBOOK` KV namespace and optional `ADMIN_TOKEN` Worker
secret are retained. See [Cloudflare setup](docs/cloudflare-setup.md) for
namespace setup, deploy verification and rollbacks.

## Endpoints

- `GET /` renders the guestbook and the no-JS form.
- `POST /` handles the form, queues the KV write, and redirects back to `/`.
- `GET /api/entries` returns the current bounded entry window as JSON.
- `POST /api/entries` accepts JSON, form, or text input with a `message`.
- `DELETE /api/entries/<entry-key>` deletes an entry when the request includes
  `Authorization: Bearer <ADMIN_TOKEN>`. This is the reference pattern — a real
  guestbook gates deletion.
- The **Delete button next to each entry** posts to `/` instead and is
  deliberately **unauthenticated**, so a visitor can exercise the full
  post-and-delete loop on the live demo. That is a demo affordance layered on
  top, not part of the pattern worth copying.

Example JSON write:

```bash
curl -X POST http://localhost:4321/api/entries \
  -H "content-type: application/json" \
  --data '{"message":"hello from curl"}'
```

Example admin delete:

```bash
ENTRY_KEY='entry:2026-07-10T00:00:00.000Z:replace'
ENCODED_KEY=$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$ENTRY_KEY")
curl -X DELETE "http://localhost:4321/api/entries/$ENCODED_KEY" \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

## KV behavior

Writes use keys shaped as `entry:<ISO timestamp>:<random hex>`, so the key name
contains the creation time and remains sortable. Each entry uses
`expirationTtl`, currently 90 days, so the namespace does not grow forever.

`POST /api/entries` and the homepage form pass `KV.put(...)` to
`ctx.waitUntil()` and return before the write settles. That keeps the response
fast, but KV is eventually consistent, so a redirect or immediate
`GET /api/entries` may not show the new entry yet.

The read path calls `KV.list({ prefix, limit })` first, then reads only a capped
number of keys with per-key `KV.get(...)` calls. The cap keeps the recipe under
Workers subrequest budgets and avoids opening an unbounded number of KV
connections for a single request.

If the `GUESTBOOK` binding is missing, routes return a clear `503` JSON or text
response. If `ADMIN_TOKEN` is missing, the delete endpoint returns a clear
`503`; missing or wrong bearer tokens return `401`.

## Continuous deployment (GitHub Actions)

PRs typecheck, build, dry-run the exact production package without credentials
and run local Worker/KV tests. Merges to main upload the prebuilt result through
`cf deploy --prebuilt --mode production`; deployment is skipped on forks
without the existing Cloudflare Actions secrets.

Production is served at <https://zfb-example-kv-guestbook.zudolab.dev/>.
The custom domain is attached to the existing Worker in the dashboard. The
same Worker name, `workers.dev` URL and preview settings are preserved.

### Post-deploy smoke test

`scripts/smoke.mjs` runs after every deploy and asserts, read-only, that the
live site actually works:

```bash
pnpm smoke                              # the production custom domain
pnpm smoke http://localhost:4321        # a local `pnpm preview`
```

It checks that `/` answers `200` over valid TLS with the guestbook HTML, and
that the KV read path completed — `/` is a `prerender = false` route that
returns `503` when the `GUESTBOOK` binding is missing, so a rendered entry list
*or* the "No entries yet." message both count as a pass. It also issues a
real browser-style navigation request (`sec-fetch-mode: navigate`) to `/`,
which guards against the asset-layer 404 shadowing regression — a plain
`fetch()` cannot send that header, since it is a forbidden header name, which
is why the check uses `node:https` instead. It also checks that
`GET /api/entries` returns `200` with a JSON entries array. An empty guestbook
passes; the script never writes an entry, because a post-deploy check must not
mutate production data.

In CI, the deploy workflow sets `SMOKE_REQUIRE_LIVE: "1"` on the smoke step,
so the run requires the site to be live and fails loudly if it is not — the KV
namespace id is committed and the custom domain is attached and serving, so
"not reachable" means an outage. The exit-`0` self-skip — reporting a notice
rather than failing while the domain is not reachable yet — applies only to a
local run, or a fork whose Cloudflare resources are not provisioned, where
`SMOKE_REQUIRE_LIVE` is unset. A domain that *does* respond but returns the
wrong status or content fails the job loudly either way.
