# AGENTS.md — aurum-alpha/cache

Instructions for humans and coding agents working in this repository.
Aurum Alpha's fork of [`actions/cache`](https://github.com/actions/cache). It
adds an S3 backend, the LAN store the runner controller names, and the
`github-save` input. Every catalog cache step in `aurum-alpha/workflows` runs it.

This repository follows the Aurum Alpha agent standard:
https://github.com/aurum-alpha/workflows/blob/main/AGENTS.md
Rules below are additional to it, or state where this repository differs.
Nothing below restates it: a paragraph that could be pasted unchanged into
another repository belongs in the standard, not here.

## Source of truth

| What | Where |
|---|---|
| What the fork adds, and how it behaves | The note at the top of `README.md` |
| The fork's code | `src/backend.ts` and `src/s3/`; upstream's files change only where they call `backend` |
| The rules a fork's CI follows | [`standards/010-ci.md`](https://github.com/aurum-alpha/workflows/blob/main/standards/010-ci.md), Forks |
| Everything else | Upstream's, as upstream wrote it |

## Work queue

**GitHub Issues on this repository:**
<https://github.com/aurum-alpha/cache/issues>. A change to the fork is filed
there, worked there and closed there. A catalog change that the fork's
release feeds is tracked in `aurum-alpha/workflows` as well, and links its
issue here.

Linear is not in use, and neither is upstream's tracker, `actions/cache`.

**Every pull request title starts with the issue identifier**, then says in one
short sentence what the change does: `#NN Short sentence`.

## Commands

Upstream's commands, verbatim. The toolchain is upstream's: npm and Node 24.

```sh
npm ci
npm run format-check           # prettier
npm run lint                   # eslint
npm test                       # tsc --noEmit, then jest, with coverage
npm run build                  # dist/, which is committed
scripts/garage-dev.sh          # start a local Garage; prints the store's variables
scripts/s3-roundtrip.sh        # the built action against it, as ci.yml's round-trip runs it
scripts/garage-dev.sh stop
```

## Quality gates

`format-check`, `lint` and `test` pass before a commit and again before a
push. A change to `src/` commits the `dist/` that `npm run build` writes, which
`check-dist` holds. A change to the S3 path runs the round trip.

## Approval

The standard's gate applies unchanged. A release is a pre-release, tagged by
a person. A full release would run upstream's release workflows, which move
the `v6` tag and publish an action.

## Conventions

- **Upstream's files are not edited.** That includes its workflow files,
  `package.json`'s toolchain and its tests. A change to upstream's behaviour
  goes in `src/backend.ts` or `src/s3/`. A new upstream release is merged into
  `main`, then `npm ci && npm run build`, and `dist/` committed.
- **The fork's CI is `ci.yml`, and it repeats nothing upstream runs.** It holds
  `freshness-gate`, `ci-conformance` and the S3 round trip. Upstream's
  workflows are named in `upstream_workflows`. The ones that act are disabled
  in the repository's settings, and the ones that test what ships are required
  by the fork's ruleset.
- **A test of GitHub's cache sets `github-save: always`.** Saving to GitHub is
  off by default. The fleet's runners name the S3 store, and
  `jest.setup.cjs` clears it before every suite.
