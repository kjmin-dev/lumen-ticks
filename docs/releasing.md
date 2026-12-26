# Releasing

How Lumen Ticks packages are versioned and published to npm. The pipeline is designed for:

- a single maintainer
- a protected `main` branch
- no long-lived npm tokens

## Published packages

| Package               | Contents                     |
| --------------------- | ---------------------------- |
| `@lumen-ticks/core`   | Chart engine and renderer    |
| `@lumen-ticks/engine` | Data engine and worker entry |
| `@lumen-ticks/react`  | React binding                |
| `@lumen-ticks/vue`    | Vue binding                  |
| `@lumen-ticks/svelte` | Svelte binding               |
| `@lumen-ticks/solid`  | Solid binding                |

- **Versioning:** All six packages share a single version via a Changesets `fixed` group.
- **Private packages:** The examples, docs site, and benchmark harness are not published.
- **Included files:** `dist/` (JavaScript, type declarations, source maps), `src/` (so source and declaration maps resolve), `README.md`, `LICENSE` (MIT), and `CHANGELOG.md`.

## Release flow

```text
feature PR + changeset ──► main ──► (changesets accumulate)
                                         │
             pnpm version-packages ◄─────┘   run on a branch by the maintainer
                     │
             "version packages" PR ──► main ──► Release workflow
                                                  plan: check which versions are missing on npm
                                                  publish: approve ► build, test, check,
                                                           npm publish (OIDC, provenance),
                                                           tag vX.Y.Z, GitHub release
```

1. **Add a changeset.** Every PR that modifies a published package adds a changeset with `pnpm changeset` (bump level and changelog summary).
2. **Bump versions.** When ready to release, run `pnpm version-packages` on a new branch. It consumes pending changesets, bumps all packages together, updates changelogs, and formats the files. Open a PR with the changes (it must pass the `verify` check like any other PR).
3. **Merge the version PR.** Pushing to `main` triggers `.github/workflows/release.yml`. Its `plan` job runs `node scripts/release.ts plan` and checks the npm registry. A release runs only when all three conditions are met:
   - the version is not yet on npm,
   - the version is not `0.0.0`,
   - no pending changesets remain on `main`.
4. **Approve and publish.** When a release is due, the `publish` job waits for manual approval in the `npm` GitHub environment. Once approved, it runs:
   - build, tests, and `pnpm release:check`
   - `npm publish` in dependency order (`engine`, `core`, then the framework bindings)
   - a `vX.Y.Z` git tag
   - a GitHub release using that version's changelog entries

**Retrying a partial publish:** Fix the issue and trigger the Release workflow manually (`workflow_dispatch`). Packages already published at that version are skipped.

## Why not `changesets/action`

Standard Changesets setups use `changesets/action` to open version PRs automatically. We run `pnpm version-packages` locally instead for two reasons:

- **PRs opened with `GITHUB_TOKEN` do not trigger CI workflows.** The required `verify` check would never run, blocking merges into protected `main` unless you add a GitHub App or personal token.
- **Fewer repository permissions.** Actions does not need permission to create pull requests.

Running one command locally is simple, while actual publishing still happens in CI with OIDC provenance.

## Security

- **No npm tokens.** Publishing uses npm [trusted publishing](https://docs.npmjs.com/trusted-publishers). GitHub issues a short-lived OIDC token bound to this repository, `release.yml`, and the `npm` environment, and npm attaches a provenance attestation to every published version.
- **Manual approval.** The `npm` environment only deploys from protected branches (`main`) and requires reviewer approval.
- **Least privilege.** `plan` is read-only; `publish` only gets `contents: write` (for tags and releases) and `id-token: write` (for OIDC); the CI workflow token is read-only.
- **Opt-in toggle.** Publishing stays disabled until the repository variable `NPM_PUBLISH` is set to `true`. Until then, `plan` prints the ready version in the job summary.
- **Pre-publish verification on every PR.** `pnpm release:check` packs every package as npm will receive it and fails if:
  - `LICENSE` or `README.md` is missing or out of sync
  - unexpected files outside `dist/`, `src/`, and docs are included
  - any export target is missing
  - Node cannot import the package by name (which also catches webpack/Rspack resolution issues)
  - source maps point to files missing from the package
  - `workspace:` protocol ranges remain in `package.json`
  - package versions do not match across the six packages

## One-time setup

### On npm

1. **Create the organization.** Create the `lumen-ticks` npm organization (free for public packages) to own the `@lumen-ticks` scope, and enable two-factor authentication.
2. **Publish the first version locally.** Trusted publishers can only be configured on existing packages:

   ```sh
   pnpm version-packages              # in a PR: bump 0.0.0 to the first version and merge
   git switch main && git pull
   npm login                          # with two-factor authentication
   pnpm build && pnpm release:check
   pnpm release:publish               # publishes every package not yet on npm
   git tag v0.1.0 && git push origin v0.1.0
   ```

   Only this initial local publish lacks provenance.

3. **Configure trusted publishing.** For each of the six packages, go to _Publishing access_ → _Trusted publisher_ → GitHub Actions and set:
   - Organization or user: `kjmin-dev`
   - Repository: `lumen-ticks`
   - Workflow file: `release.yml`
   - Environment: `npm`

   With npm 11.15+, you can configure this from the CLI using `npm trust`.

4. **Disable token publishing.** In the same settings, select _Require two-factor authentication and disallow tokens_. Trusted publishing continues to work, while stolen tokens cannot publish.

### On GitHub

- Ensure the `npm` environment allows deployments only from protected branches with approval required by `kjmin-dev`.
- Set the repository variable `NPM_PUBLISH` to `true` (Settings → Secrets and variables → Actions → Variables) once all trusted publishers are configured.

## Commands

| Command                             | Purpose                                                             |
| ----------------------------------- | ------------------------------------------------------------------- |
| `pnpm changeset`                    | Add a changeset to the current branch                               |
| `pnpm version-packages`             | Consume pending changesets, bump versions, and update changelogs    |
| `pnpm release:check`                | Pack all packages and verify their published contents (after build) |
| `pnpm release:plan`                 | Check which versions are missing on npm and whether a release runs  |
| `pnpm release:publish`              | Publish missing versions (pass `-- --dry-run` to preview)           |
| `node scripts/release.ts notes <v>` | Extract release notes for version `v` from the changelogs           |

**Prereleases:** Versions with a prerelease tag (such as `0.2.0-beta.1` from `changeset pre enter beta`) publish under the `next` dist-tag instead of `latest` and are marked as prereleases on GitHub.
