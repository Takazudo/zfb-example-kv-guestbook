# Cloudflare deployment

- Existing Worker: `zfb-example-kv-guestbook`
- Canonical domain: <https://zfb-example-kv-guestbook.zudolab.dev/>
- Existing KV binding: `GUESTBOOK`, with its namespace ID in
  `cloudflare.config.ts`
- Optional Worker secret: `ADMIN_TOKEN`. A missing secret disables deletion.

In Workers & Pages, attach the canonical custom domain under Settings →
Domains & Routes on the existing Worker, then verify DNS, TLS and the read-only
smoke test before retiring or redirecting the old domain. The dashboard
manages both domains during the cutover; the deployment does not modify them.

Do not recreate the live KV namespace or edit its ID for a hostname change.
For a genuinely new environment, provision a namespace in the dashboard and
set its ID in `bindings.kv({ id: "…" })`. Set optional `ADMIN_TOKEN` only in
the Worker settings, not in Git, build output, or a GitHub repository secret.
Keep requests and validation credentials local to disposable tests.

The main CI uses existing `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` secrets. The token must target the Worker and KV's
account and permit deployments. No DNS or custom-domain permissions are
needed by CI. Credential-free production packaging:

```sh
pnpm build
pnpm package:cloudflare --mode production
pnpm exec cf deploy --prebuilt --mode production --dry-run
```

Use `pnpm preview` for the local Worker or `pnpm test:local` for
disposable KV/auth tests. The deployment workflow uses a live, read-only
smoke test. Roll back to the previous known-good version of the same Worker
if necessary; do not rotate a secret, rebind KV, or change DNS as part of a
Worker rollback.
