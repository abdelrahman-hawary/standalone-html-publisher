#!/usr/bin/env bash
# Package the committed product. Generated HTML and local settings never enter the archive.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
cd "$root"
if ! git diff --quiet HEAD --; then
  echo "Commit or set aside local changes before packaging." >&2
  exit 1
fi
out=${1:?Pass a new output directory outside the checkout}
version=$(node -p "require('./package.json').version")
name="standalone-html-publisher-$version"
case "$(realpath -m "$out")/" in
  "$PWD/"*) echo "Select a directory outside the checkout." >&2; exit 1 ;;
esac
mkdir -- "$out"
git archive --format=tar.gz --prefix="$name/" -o "$out/$name.tar.gz" HEAD -- \
  LICENSE README.md CHANGELOG.md package.json package-lock.json fonts licenses src docs test scripts \
  examples/example.config.json examples/content/field-reference.md examples/content/measurement-exercises.md \
  examples/content/figures/length-scale.svg
(
  cd "$out"
  sha256sum "$name.tar.gz" > SHA256SUMS
  sha256sum --check SHA256SUMS
  tar -tzf "$name.tar.gz" | grep -Fx "$name/src/cli.mjs"
)
