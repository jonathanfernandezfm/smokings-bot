# Development Environment

This repository runs on a shared VPS (`dashboard-server`) that also hosts
production infrastructure: Coolify, Traefik, WordPress sites, PostgreSQL and
MariaDB databases, an Ollama API, and deployed applications.

You run as the unprivileged user `dev`. You have no sudo and no Docker access.
This is intentional. Do not try to work around it.

## Safety

NEVER:

- modify /data/coolify
- modify host Docker configuration
- run docker system prune
- stop unrelated processes
- inspect production secrets
- modify system firewall rules
- modify SSH configuration
- install system-wide packages without approval
- use sudo unless explicitly instructed

Production workloads always take priority over development workloads.
The host has 4 cores, 7.5 GB RAM and NO SWAP. Do not run more than one heavy
build (tsc, vite, next build) at a time, and never run builds in parallel
across multiple worktrees.

## Package Management

Use the package manager specified by the repository (this repo uses npm —
there is a package-lock.json; do not switch to pnpm/yarn/bun).

Do not upgrade dependencies unless required by the task.

## Git

Never push directly to main.

Create branches using:

agent/<task-name>

Before committing:

1. Run lint.
2. Run typecheck.
3. Run tests.
4. Run build when appropriate.

Commit only files relevant to the task.

## Environment

Development files belong under:

/home/dev/projects
/home/dev/worktrees

Do not modify anything outside /home/dev without explicit authorization.

Never copy production .env files into this environment. Derive local config
from .env.example into .env.development using development-only values.

## Deployment

Do not deploy production manually.

Deployment is handled by GitHub + Coolify.

Push a branch or create a PR and allow the existing deployment pipeline to
handle deployment.
