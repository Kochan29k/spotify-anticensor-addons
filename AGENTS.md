# Project instructions — AntiCensor

Read [maintainer notes](docs/maintainer.md), [release steps](docs/release-plan.md) and [screenshot checklist](docs/screenshots.md). Record a plan and progress in local docs/work-plan.md before changes and at each milestone. Local editorial drafts in docs/publication/posts.md stay outside Git. Publishing requires separate approval.

Start with [the guide](docs/guide.md) and [the roadmap](ROADMAP.md). AntiCensor ships as v1.3.3 alongside Spotify Track Review v1.2.1. Keep independent release numbers. Keep personal reports and work logs out of public packages.


## Plan first and keep a resumable checkpoint

Before taking action on each task, state the plan to the user and record it in the local docs/work-plan.md (create if missing) after reading the project instructions. Include the goal, scope, ordered steps, verification and the next concrete action. For concurrent work, use separate named sections and do not overwrite another agent's progress. Update the log after each milestone and before any long or disruptive operation. Record the relevant files, commands, observed results, unresolved issues, temporary changes and how to undo them. If a limit interrupts work, the next agent should check the actual state against the log before resuming the first unfinished step. Never put private playlist contents, credentials or temporary access URLs in this log.

Read [`docs/anticensor-context.md`](docs/anticensor-context.md) before making project changes. For the integration workflow, also consult [`docs/spotify-track-review.md`](docs/spotify-track-review.md) and the canonical exchange contract in [`docs/integration-contract.md`](docs/integration-contract.md).

For shared work, read the [joint plan and handoff checklist](docs/joint-work.md). Coordinate file ownership before editing. One agent rebuilds the bundle after the source changes are ready. Record which revision was tested, which checks ran, and what remains open. The plan does not authorize changes to the neighboring checkout, installation or publication.

## Build and verify

`extensions/AntiCensor.js` is generated. Edit the relevant sources first, including `tools/playback.js` for playback and `tools/refresh.ps1` for assembly and embedded UI. See [the working context](docs/anticensor-context.md) for the source map, local release status and known issues.

Run `node --test tests/release.test.cjs` from the repository root to check the bundle offline. To regenerate it with the existing catalog and without installing, use `powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1 -NoInstall -UseExistingIndex`, then rerun the tests. This build fetches the pinned upstream file. Running refresh without flags also updates the catalog, installs the extension and runs Spicetify apply.

## Strict project boundary

Files belonging to the neighboring Spotify Track Review project may be read for format and behavior comparison, but must not be changed without the user's explicit confirmation. Any proposed neighboring-project change must include a detailed description of **what** would change, **why** it is needed, and **why** that approach is appropriate. Do not modify the neighboring Spotify Track Review checkout from this project without that confirmation.

Never automatically promote API-checker candidates to `data/spotify-matches.json`. Verify source ID, Spotify ID, audio URL/version, and conflicts; keep any integration as a separate reviewed candidate until explicitly approved.
