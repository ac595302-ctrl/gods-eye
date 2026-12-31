#!/bin/bash
set -eu
folder=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
exec /bin/bash "$folder/launch-unix.sh" "$@"
