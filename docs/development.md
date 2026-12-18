# Install, update and develop

## Install a release

Download the versioned source archive and `SHA256SUMS` from the [same release](https://github.com/abdelrahman-hawary/standalone-html-publisher/releases). Work in an empty download directory. The following example uses Linux, Node 24+, npm, tar and util-linux. Browser installation needs network access. Reading a built document does not.

```sh
sha256sum --ignore-missing --check SHA256SUMS &&
  tar -xzf standalone-html-publisher-2026.12.11.tar.gz &&
  cd standalone-html-publisher-2026.12.11 &&
  npm ci --ignore-scripts &&
  npx --no-install playwright-core install chromium firefox webkit &&
  node src/cli.mjs --version
```

Keep the program, your private configuration and your collection in separate directories. Use the [example workflow](../README.md#quick-start) with the installed program, skipping the clone and dependency steps. The [publishing guide](publishing.md) covers authoring and recovery.

## Upgrade and recovery

Finish or recover an interrupted publication with its original program before switching versions. Install the next archive alongside the current one and check the version. Use the same private configuration and a fresh stage for a complete build. Run each required browser check again, rebuild the optional library, then publish. Existing HTML remains readable independently of the installation. A published library only recognizes its matching edition. To revert, use the previous tagged publisher to rebuild and verify the corresponding sources.

## Development checks

Use a Git clone for development and packaging. No global npm installation is needed. Run the example workflow in a disposable checkout with no personal files. The final step installs the examples under `examples/`.

```sh
set -eu
npm ci --ignore-scripts
npm ls --all
npm audit --audit-level=high
npx --no-install playwright-core install chromium firefox webkit
npm test
export PUBLISHER_CONFIG=examples/example.config.json
export PUBLISHER_STAGE="$(mktemp -d)"
npm run build
for engine in chromium firefox webkit; do
  npm run verify -- --engine "$engine"
done
npm run library -- --all-engines
npm run publish
diff -r "$PUBLISHER_STAGE/output" examples/output
cmp "$PUBLISHER_STAGE/Library.html" examples/Library.html
```

Review the generated examples under both themes at phone, tablet and desktop widths. Check keyboard focus, screen zoom, navigation, image inspection, code copying and the direct-file workflow. Have a second reviewer inspect visual changes.

## Distribution

Update both package version entries in the lockfile, the package version, the monotonically increasing build number, changelog and example screenshots. Run `npm run dist -- /absolute/path/to/new-directory` from a clean, committed Git checkout. It uses `git archive` to package tracked program files and named public examples, then writes the SHA-256 checksum. CI also installs the archive and checks its output against the original build.

Only tag the tested revision after its CI run succeeds. Publish the source archive, both verified public readers, the matching `Library.html`, a ZIP of those three examples and a checksum list covering all assets. Verify the downloaded bytes and the latest release pointer. Never include user configurations, stages, logs or private content in release assets.
