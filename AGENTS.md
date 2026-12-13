# HackTrack releases

Publish a GitHub release after completing and verifying HackTrack app changes unless the user asks to hold the release. Use the next available patch version by default.

Keep the version in package.json, the Tauri config, Cargo.toml, Cargo.lock, and Settings in sync. Push the release commit to main and its matching vX.Y.Z tag together. Monitor the Release HackTrack workflow and verify that the latest release includes the Windows installer, its signature, and latest.json.
