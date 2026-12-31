#!/bin/bash
# Double-click in Finder, or run with the same options as Install-Linux.sh.
set -u
folder=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
/bin/bash "$folder/launch-unix.sh" "$@"
status=$?
if [ "$status" -ne 0 ] && [ -t 0 ]; then
  printf '\nInstall did not complete. Press Return to close.\n'
  read -r _
fi
exit "$status"
