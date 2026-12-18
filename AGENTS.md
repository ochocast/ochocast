# Agent instructions

## Skills

Reusable procedures live in `.agents/skills/<name>/SKILL.md` (open Agent Skills format). If your tool does not load skills automatically, read the file and follow it.

- `fix-deps`: resolve Dependabot alerts and dependency updates across the monorepo, fix breakages, open a PR. See `.agents/skills/fix-deps/SKILL.md`.

## Infrastructure contract

Anyone deploys Ochocast with [ochocast/ochocast-deploy](https://github.com/ochocast/ochocast-deploy),
which follows this repository's `main` through an infrastructure contract
(`contract/ochocast.toml` there). The `infra-contract` check runs it on every pull request.

A change that adds or renames an environment variable, a Dockerfile, a service the application
calls, a queue, a bucket, a worker mode or a PostgreSQL extension changes that contract. Open the
pull request on `ochocast/ochocast-deploy` first (its `docs/versions.md`, "When the application
needs something new"); `infra-contract` stays red here until it is merged. Never hard-code a cloud
provider: anything a deployment provides is a setting.

Migrations must replay on an empty database in timestamp order: a fresh install runs them all.
Never alter a table or column in a migration older than the one that creates it.
