---
sidebar_label: Deployment guide (Scaleway)
---

# Production deployment guide

The full guide to running Ochocast in production on Scaleway lives in the deployment repository,
[ochocast-deploy](https://github.com/ochocast/ochocast-deploy), next to the code it describes:

**[Read the deployment guide](https://github.com/ochocast/ochocast-deploy/blob/main/docs/deployment-guide.md)**

It replaces the page [Déployer en production](./deploiement-en-production), which describes
an older architecture (Minio, RTMP server, WebSocket server).

## What the guide contains

The steps come in the order you follow them:

- **Summary**: the priority levels (Blocking, Strongly recommended, Later) and the minimum path to a
  first deploy.
- **Architecture**: a Talos Kubernetes cluster on Scaleway, the application's 7 images, and the
  Scaleway services (PostgreSQL, Object Storage, Queues, SFU VMs).
- **Roles and rules**: who does what; nobody approves their own change, and a person, never an AI
  agent, runs the sensitive steps.
- **Prerequisites**: what to merge in the template, and the GitHub organisation and Scaleway account
  settings.
- **Install** in 10 steps, then the **7 proofs** to pass before opening to users.
- **Releases**: production runs pinned images, released by a reviewed pull request, and rolls back by
  a revert.
- **Operations**, **troubleshooting**, **migration** of the current production, open items and a
  glossary.

## Why in the deployment repository

The guide changes with the template: every change goes through a reviewed pull request in the same
repository, and Git history keeps each version. This page only points to it, so there are not two
copies to keep up to date.
