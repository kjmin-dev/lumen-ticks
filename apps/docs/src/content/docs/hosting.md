---
title: Hosting this site
description: How to build and deploy the Lumen Ticks documentation site to Cloudflare Workers as static assets.
---

This site is an [Astro Starlight](https://starlight.astro.build) project in `apps/docs`. It is a private workspace package and is not published to npm.

| Site          | Address                             | Source      | Workflow                     |
| ------------- | ----------------------------------- | ----------- | ---------------------------- |
| Documentation | `https://lumen-ticks.studiocyf.app` | `apps/docs` | `.github/workflows/docs.yml` |

## Build locally

```sh
pnpm docs:dev      # http://localhost:4321
pnpm docs:build    # writes apps/docs/dist
pnpm docs:preview  # preview the built static site locally
pnpm docs:test     # verify generated pages and build output
```

Before `dev` or `build` runs, `apps/docs/scripts/generate.ts` generates pages from source files elsewhere in the repository so the docs stay in sync with the code:

| Pages                      | Source                                                        |
| -------------------------- | ------------------------------------------------------------- |
| Guides (`/guides/*`)       | `docs/guide/*.md` (build fails if any guide file is unmapped) |
| Releasing (`/releasing/`)  | `docs/releasing.md`                                           |
| Reference (`/reference/*`) | `packages/core/src/*` and `packages/engine/src/*`             |

The build also outputs:

- `/llms.txt`, `/llms-full.txt`, and `/llms-small.txt` via `starlight-llms-txt`
- Plain-Markdown versions of every English page at `<path>.md` (for example, `/guides/indicators.md` and `/reference/palettes-and-themes.md`)
- Inlined `srcdoc` demo frames (`apps/docs/scripts/demo-frames.ts`) whose scripts and worker files are preloaded right at the top of the page, so live charts start loading immediately alongside the HTML

## Deploy to Cloudflare Workers

`apps/docs/wrangler.jsonc` deploys `apps/docs/dist` to Cloudflare Workers as **static assets**. Because no Worker script runs, asset requests do not count against the free plan's daily Worker request limit.

To deploy manually from your machine, build with `DOCS_SITE` set and run `pnpm deploy:docs` using your `wrangler login` session:

```sh
DOCS_SITE=https://lumen-ticks.studiocyf.app pnpm docs:build
pnpm deploy:docs
```

The GitHub Actions workflow in `.github/workflows/docs.yml` stays inactive until you configure it:

1. Create a Cloudflare API token with the permissions in [The API token](#the-api-token).
2. In your GitHub repository settings, create an environment named `cloudflare` restricted to the `main` branch. Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as environment secrets (not repository secrets) so only runs on `main` can read them.
3. Optionally set the repository variable `DOCS_SITE` to your site's public URL (defaults to `https://lumen-ticks.studiocyf.app`). Canonical links, the sitemap, and `llms.txt` use this value.
4. Run the **Docs** workflow once manually (`workflow_dispatch`) from the Actions tab to confirm it deploys cleanly.
5. Set the repository variable `DOCS_DEPLOY` to `true` to deploy automatically on every push to `main` that changes docs or library sources.

### The API token

Cloudflare tokens cannot be scoped to a single Worker. Grant only the two permissions needed for static-asset deploys and custom-domain routing:

| Scope   | Permission            | Resources                                             |
| ------- | --------------------- | ----------------------------------------------------- |
| Account | Workers Scripts: Edit | Only the account that holds the site                  |
| Zone    | Workers Routes: Edit  | Only the zone of `studiocyf.app` (or your own domain) |

Avoid the broad "Edit Cloudflare Workers" template, which also includes KV, R2, and Pages permissions this deploy does not need. Set an expiration date and rotate the token before it expires.

### How the workflow protects the token

Because this repository is public, `.github/workflows/docs.yml` isolates credentials from untrusted code:

- **No deploys on pull requests.** The workflow only runs on `workflow_dispatch` and pushes to `main`. Fork pull requests never see secrets.
- **Branch-restricted environment.** Secrets live in the `cloudflare` environment, limited to `main`.
- **Separate build and deploy jobs.** The `build` job runs Astro, Vite, and workspace code with **no secrets** and uploads `apps/docs/dist` as an artifact. The `deploy` job holds the Cloudflare credentials and only runs Wrangler against that artifact.
- **Lockfile-pinned Wrangler without install scripts or shared cache.** Wrangler lives in `tools/deploy` (`@lumen-ticks/deploy`), pinned in `pnpm-lock.yaml`, with `esbuild` and `workerd` install scripts disabled in `pnpm-workspace.yaml`. The deploy job installs it with `--frozen-lockfile --ignore-scripts --filter @lumen-ticks/deploy` and skips caches so build-job caches cannot cross into the deploy job.
- **Commit-pinned actions.** Every GitHub Action in `docs.yml` is pinned to a full commit SHA and updated monthly with a 14-day cooldown via `.github/dependabot.yml`.
- **No account ID in git.** `wrangler.jsonc` omits `account_id`; Wrangler reads `CLOUDFLARE_ACCOUNT_ID` from the environment instead.

Never commit `.wrangler/` or `.dev.vars`. Both are ignored in `.gitignore`.

## Use a custom domain

`apps/docs/wrangler.jsonc` binds the Worker to `lumen-ticks.studiocyf.app` as a Workers Custom Domain (`custom_domain: true`). Cloudflare creates the DNS record and TLS certificate on deploy:

- The domain's zone must be in the same Cloudflare account, and the hostname must not already have a manual CNAME record.
- `workers_dev` and `preview_urls` are set to `false` so the site is only served on its custom domain, never on a `*.workers.dev` subdomain.

In a fork, change `pattern` in `apps/docs/wrangler.jsonc` to your hostname and update the `DOCS_SITE` repository variable to match. To deploy to a `workers.dev` subdomain instead, remove `routes` and set `workers_dev` to `true`.

## GitHub Pages alternative

You can also host `apps/docs/dist` on GitHub Pages without Cloudflare: build with `DOCS_SITE=https://<your-domain> pnpm docs:build`, upload `apps/docs/dist` with `actions/upload-pages-artifact`, and deploy with `actions/deploy-pages`. Note that GitHub Pages ignores `public/_headers`, so immutable caching for `/_astro/*` and explicit `text/markdown` headers for `/*.md` only apply on Cloudflare Workers.
