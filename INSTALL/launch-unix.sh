#!/bin/bash
set -euo pipefail
folder=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
root=$(CDPATH= cd -- "$folder/.." && pwd -P)
manifest="$folder/node-release.txt"
read_pin() { awk -F= -v key="$1" '$1 == key {print $2; exit}' "$manifest"; }
version=$(read_pin version)
case "$(uname -s)" in
  Darwin) platform=darwin; export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin" ;;
  Linux) platform=linux ;;
  *) printf 'Unsupported operating system. Use Install-Windows.cmd on Windows.\n' >&2; exit 1 ;;
esac
case "$(uname -m)" in
  arm64|aarch64) arch=arm64 ;;
  x86_64|amd64) arch=x64 ;;
  *) printf 'Unsupported processor architecture.\n' >&2; exit 1 ;;
esac
hash=$(read_pin "$platform-$arch")
if [[ ! "$version" =~ ^24\.[0-9]+\.[0-9]+$ || ! "$hash" =~ ^[0-9a-f]{64}$ ]]; then
  printf 'Invalid pinned Node runtime manifest.\n' >&2; exit 1
fi
# An installed Node 24 and npm are preferred. Avoid activating another global Node version.
if command -v node >/dev/null 2>&1 && node -e 'process.exit(process.versions.node.split(".")[0] === "24" ? 0 : 1)' >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 && npm --version >/dev/null 2>&1; then
  exec node "$folder/install.mjs" "$@"
fi
for option in "$@"; do
  if [ "$option" = '--help' ] || [ "$option" = '-h' ]; then
    printf 'Usage: %s [--dry-run] [--no-launch] [--rebuild] [--reinstall] [--fresh-profile]\n' "$0"
    exit 0
  fi
  if [ "$option" = '--dry-run' ]; then
    printf 'Dry run: would download Node v%s (%s-%s), verify SHA-256 %s and run the source installer. No files changed.\n' "$version" "$platform" "$arch" "$hash"
    exit 0
  fi
done
name="node-v$version-$platform-$arch"
cache="$root/.cache/gods-eye-install"
runtime="$cache/$name"
valid_runtime() {
  [ -x "$runtime/bin/node" ] && [ -x "$runtime/bin/npm" ] && [ -f "$runtime/.verified-sha256" ] &&
    [ "$(cat "$runtime/.verified-sha256")" = "$hash" ] && [ "$("$runtime/bin/node" --version)" = "v$version" ];
}
if ! valid_runtime; then
  if [ -e "$runtime" ]; then
    printf 'The cached Node runtime is incomplete or invalid: %s\nRemove only that runtime directory and retry.\n' "$runtime" >&2; exit 1
  fi
  command -v curl >/dev/null 2>&1 || { printf 'curl is required to fetch Node.js.\n' >&2; exit 1; }
  command -v tar >/dev/null 2>&1 || { printf 'tar is required to unpack Node.js.\n' >&2; exit 1; }
  if command -v sha256sum >/dev/null 2>&1; then digest() { sha256sum "$1" | awk '{print $1}'; }
  elif command -v shasum >/dev/null 2>&1; then digest() { shasum -a 256 "$1" | awk '{print $1}'; }
  else printf 'A SHA-256 verification utility is required.\n' >&2; exit 1; fi
  mkdir -p "$cache"
  stage=$(mktemp -d "$cache/unpack.XXXXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  archive="$stage/$name.tar.gz"
  printf 'Downloading the verified Node.js v%s runtime…\n' "$version"
  curl --fail --location --proto '=https' --tlsv1.2 --connect-timeout 15 --max-time 120 --max-filesize 83886080 \
    --output "$archive" "https://nodejs.org/dist/v$version/$name.tar.gz"
  if [ "$(digest "$archive")" != "$hash" ]; then
    printf 'Node archive SHA-256 mismatch. No downloaded code was run.\n' >&2; exit 1
  fi
  tar -xzf "$archive" -C "$stage"
  [ -x "$stage/$name/bin/node" ] && [ -x "$stage/$name/bin/npm" ] || { printf 'Node archive has missing tools.\n' >&2; exit 1; }
  printf '%s\n' "$hash" > "$stage/$name/.verified-sha256"
  # Another launch may have finished bootstrapping while this archive was verified.
  if [ ! -e "$runtime" ]; then
    # Rename by placing the complete directory into its cache parent. A concurrent
    # installer can only publish the identical verified runtime before this one.
    mv "$stage/$name" "$cache/" || valid_runtime
  fi
  valid_runtime || { printf 'The verified Node runtime could not be activated.\n' >&2; exit 1; }
  rm -rf -- "$stage"
  trap - EXIT
fi
export PATH="$runtime/bin:$PATH"
exec "$runtime/bin/node" "$folder/install.mjs" "$@"
