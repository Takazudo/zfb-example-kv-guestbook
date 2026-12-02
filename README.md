# zfb-example-kv-guestbook

A compact zfb + Cloudflare Workers KV guestbook recipe. The homepage is a
server-rendered `prerender = false` route with a plain HTML form, and the same
KV helpers power JSON API endpoints.

## How it's built

- **zfb 8** (`@takazudo/zfb`, `@takazudo/zfb-runtime` and
  `@takazudo/zfb-adapter-cloudflare`, pinned to the same exact version). Pages
  are TSX compiled against zfb's owned JSX runtime,
  `jsxImportSource: "@takazudo/zfb/zudo-react"`. There is no Preact or React
  dependency. Install and build on Node.js 24 or newer; that is the engine
  zfb 5+ declares.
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
  stylesheet. zfb 8 inserts every built stylesheet into managed SSR HTML, so
  `pages/index.tsx` exports `injectHeadAssets = false` and the production
  router leaves that head alone. The stable-to-final asset URL rewrite still
  applies; this page authors no asset URL.
- **zudo-wind reset.** `wind: { spec: 1, reset: "owned-v1" }` in
  `zfb.config.ts` provides the base reset for the prerendered `404.html`. That
  page is the only one linking `styles/global.css`. No utility classes are
  used; every class is authored CSS.

## Local run

```bash
# Node.js 24 or newer (zfb engines). pnpm 10, as in packageManager.
pnpm install
pnpm dev
pnpm build
pnpm preview
```

`pnpm dev` is useful for normal zfb authoring, but Cloudflare bindings are not
available there. Binding-backed routes return a controlled `503` instead of
crashing. Use `pnpm build` followed by `pnpm preview` for the local Worker and
KV simulation.

Wrangler stores local KV state under `.wrangler/`. Delete that directory when
you want a fresh local namespace.

## Provision Cloudflare resources

For the ordered, from-zero walkthrough — token, GitHub secrets, KV namespace,
Worker secret, first deploy — see [docs/cloudflare-setup.md](docs/cloudflare-setup.md).
The sections below stay as per-topic reference.

The KV namespace is already provisioned and its id committed, so this is
reference only — re-run it if the namespace is ever recreated. The
`KV bootstrap (one-time)` workflow does it in CI, where the `CLOUDFLARE_*`
secrets live:

```bash
gh workflow run kv-bootstrap.yml --ref main
gh run download <run-id> -n kv-id
```

Locally (needs your own Cloudflare credentials):

```bash
pnpm exec wrangler kv namespace create zfb-example-kv-guestbook
```

Either way, paste the id into `wrangler.toml`:

```toml
[[kv_namespaces]]
binding = "GUESTBOOK"
id = "<the provisioned namespace id>"
```

Set the admin delete token as a secret:

```bash
pnpm exec wrangler secret put ADMIN_TOKEN
```

For local `pnpm preview`, put a local token in `.dev.vars`:

```dotenv
ADMIN_TOKEN=local-dev-token
```

Deploy after building:

```bash
pnpm build
pnpm exec wrangler deploy
```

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

Setting this up for the first time? Follow
[docs/cloudflare-setup.md](docs/cloudflare-setup.md) in order instead of
assembling the steps from this section.

This repo ships `.github/workflows/deploy.yml`:

- **build** runs on every push and PR — `pnpm install`, `pnpm typecheck`,
  `pnpm build`. It needs no Cloudflare credentials, so CI is green immediately.
- **deploy** runs on push to `main` and calls `wrangler deploy`, then smoke-tests
  the live site. It self-skips until the secrets below are set, so a fresh repo
  never shows a red deploy.

Add these under **Settings → Secrets and variables → Actions**:

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | API token with Account · Workers Scripts: Edit, Workers KV Storage: Edit, and Zone · Workers Routes: Edit |
| `CLOUDFLARE_ACCOUNT_ID` | target Cloudflare account id |

### Custom domain

Production is served at
<https://zfb-example-kv-guestbook.takazudomodular.com>, attached by the
`[[routes]]` block in `wrangler.toml`:

```toml
[[routes]]
pattern = "zfb-example-kv-guestbook.takazudomodular.com"
custom_domain = true
```

`custom_domain = true` has Cloudflare create and manage the DNS record and TLS
certificate for that hostname. The Worker stays reachable on its
`*.workers.dev` subdomain too, because `wrangler.toml` sets `workers_dev = true`
(and `preview_urls = true` alongside it — `preview_urls` defaults to *match*
`workers_dev`, so leaving it out would silently tie per-deploy preview URLs to
the production subdomain setting).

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

The KV namespace is provisioned and its id committed, so the deploy job runs and the site is live. `ADMIN_TOKEN` is a Worker secret set with `wrangler secret put`, not a GitHub secret; without it the admin delete route stays closed while the rest of the guestbook works.

### Cloudflare API token permissions

The `CLOUDFLARE_API_TOKEN` repo secret is an **Account**-scoped custom token
(Cloudflare dashboard → My Profile → API Tokens → Create Custom Token) with
these permissions:

- **Workers Scripts** — Edit
- **Workers KV Storage** — Edit
- **Account Settings** — Read

Set **Account Resources → Include → (your account)**.

This repo also serves a custom domain, which needs one **Zone**-scoped
permission on top of the account ones:

- **Workers Routes** — Edit, on the `takazudomodular.com` zone

Without it `wrangler deploy` uploads the Worker and then fails on the route
step, so the custom domain never attaches. A single token can be shared across
all `zfb-example-*` repos if it carries the union of every repo's permissions.
