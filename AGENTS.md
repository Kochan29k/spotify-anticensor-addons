# Project instructions — AntiCensor

Read [`docs/anticensor-context.md`](docs/anticensor-context.md) before making project changes. For the integration workflow, also consult [`docs/spotify-track-review.md`](docs/spotify-track-review.md) and the canonical exchange contract in [`docs/integration-contract.md`](docs/integration-contract.md).

## Strict project boundary

Files belonging to the neighboring Spotify Track Review project may be read for format and behavior comparison, but must not be changed without the user's explicit confirmation. Any proposed neighboring-project change must include a detailed description of **what** would change, **why** it is needed, and **why** that approach is appropriate. Do not modify the neighboring Spotify Track Review checkout from this project without that confirmation.

Never automatically promote API-checker candidates to `data/spotify-matches.json`. Verify source ID, Spotify ID, audio URL/version, and conflicts; keep any integration as a separate reviewed candidate until explicitly approved.
