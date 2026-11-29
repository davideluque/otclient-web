# Merge queue recovery, 29 November 2026

This branch stores source patches for the next maintainer. Keep the branch out of main. The live pull requests already contain the changes intended for review. The archived work has mixed test status, recorded in the issue and manifest.

## Restore a patch

1. Fetch the handoff and the relevant pull request from origin.
2. Read `handoff/manifest.json` on this branch. Each entry identifies the original base, content digest and purpose. Verify the file with `sha256sum`.
3. For an independent patch, add a disposable worktree at its listed base and run `git apply --check /absolute/path/to/the.patch`, then `git apply /absolute/path/to/the.patch`. Compare the result with current main before continuing. A cumulative patch can include dependencies. Reconcile those with the already merged implementations.
4. For #486, use the assembled patch only to reproduce the simulation. The feature-only patch assumes the short-tap and ground/queued-turn prerequisites. For #465, the assembled copy similarly includes predecessor work. For #466, the runtime diff is a reference for integration after #460 and #463. For #468, the extra test covers cancelling reconnect around the login queue.
5. Run the full issue-specific checks on the actual implementation branch before pushing. Signed-in developers can fetch the pushed #469 source directly with `git fetch origin feat/creature-markers`. The seven older open feature PRs and the owner's macOS PR remain individually reviewable.

No hardware observation was made during this run. The home-network configuration, private assets, local dependencies and build products are excluded.
