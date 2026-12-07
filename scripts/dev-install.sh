#!/bin/sh
# Builds Agent Pane from this checkout and installs it the way a release is
# installed: it lays the build out like a release archive and runs
# scripts/place.sh on it. Nothing of Agent Pane is downloaded; npm fetches the
# extension's dependencies, and the pinned herdr-core build is downloaded once
# into bin/herdr-core/ (scripts/herdr-core.lock).
#
# The binary reports version "dev". To go back to a release, run the install
# command from the README.
set -eu

root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$root"

# Without VCS stamps, unchanged Go source builds an identical binary, so
# place.sh leaves the binary and the LaunchAgent (and its shells) alone.
go build -buildvcs=false -o bin/agent-pane .
# install, not ci: a no-op when node_modules already matches the lockfile.
npm --prefix extension install
# The WXT build derives the extension version from the checkout’s release tags.
npm --prefix extension run build
platform="$(go env GOOS)_$(go env GOARCH)"
sh scripts/fetch-herdr-core.sh "$platform" "bin/herdr-core/$platform"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp bin/agent-pane scripts/place.sh README.md LICENSE THIRD_PARTY_NOTICES.md "$tmp/"
mkdir -p "$tmp/extensions" "$tmp/skills"
cp -R extension/dist/chrome-mv3 "$tmp/extensions/chrome"
cp -R agents "$tmp/agents"
cp -R skills/agent-pane "$tmp/skills/agent-pane"
cp -R scripts/integrations "$tmp/integrations"
cp -R scripts/shell "$tmp/shell"
cp -R "bin/herdr-core/$platform/." "$tmp/"

AGENT_PANE_DEV_INSTALL=1 sh "$tmp/place.sh"
echo "agent-pane: in Chrome, load the extension with Load unpacked from $root/extension/dist/chrome-mv3 (chrome://extensions, Developer mode); after a rebuild, click its reload button"
