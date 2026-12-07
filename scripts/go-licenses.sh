#!/bin/sh
# Writes the license texts of every Go module compiled into agent-pane, for the
# platforms a release builds, to one file:
#
#   sh scripts/go-licenses.sh <file>
#
# The Go standard library comes first. Each module is then listed as
# <path> <version>, followed by its LICENSE, COPYING,
# NOTICE and PATENTS files. Test-only modules are not compiled in and are not
# listed. A module with no license file fails the run, so a new dependency
# cannot ship without its notice.
set -eu

fail() {
	echo "go-licenses: $*" >&2
	exit 1
}

[ $# -eq 1 ] || fail "usage: sh scripts/go-licenses.sh <file>"
out=$1
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
tmp=$(mktemp)
trap 'rm -f "$tmp" "$tmp.sorted"' EXIT

cd "$root"
go mod download
for platform in darwin/amd64 darwin/arm64 linux/amd64 linux/arm64 windows/amd64; do
	GOOS=${platform%/*} GOARCH=${platform#*/} go list -deps \
		-f '{{with .Module}}{{if not .Main}}{{.Path}} {{.Version}} {{.Dir}}{{end}}{{end}}' . >>"$tmp"
done
sort -u "$tmp" >"$tmp.sorted"

mkdir -p "$(dirname "$out")"
{
	echo "Go modules compiled into agent-pane, and their license notices."
	goroot=$(go env GOROOT)
	echo
	echo "================================================================"
	echo "Go standard library and runtime $(go env GOVERSION)"
	echo "================================================================"
	# Homebrew moves Go's LICENSE out of GOROOT, to its parent folder.
	license=$goroot/LICENSE
	[ -f "$license" ] || license=$goroot/../LICENSE
	[ -f "$license" ] || fail "no LICENSE in $goroot"
	for f in "$license" "$goroot/PATENTS"; do
		[ -f "$f" ] || continue
		echo
		echo "--- $(basename "$f")"
		echo
		cat "$f"
	done
	while read -r path version dir; do
		files=$(find "$dir" -maxdepth 1 -type f \( -iname 'LICENSE*' -o -iname 'LICENCE*' -o -iname 'COPYING*' -o -iname 'NOTICE*' -o -iname 'PATENTS*' \) | sort)
		[ -n "$files" ] || fail "$path $version has no license file in $dir"
		echo
		echo "================================================================"
		echo "$path $version"
		echo "================================================================"
		for f in $files; do
			echo
			echo "--- $(basename "$f")"
			echo
			cat "$f"
		done
	done <"$tmp.sorted"
} >"$out"
