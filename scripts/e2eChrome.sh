#!/bin/sh
# Starts the installed Google Chrome for browser tests, with Chrome's output and error output written to a log file.
#
# F-365 (7 Dec 2026): branded Chrome starts a crash handler (chrome_crashpad_handler) that can outlive the browser and
# keeps Chrome's error output open. Playwright waits for Chrome's output streams to close after Chrome exits, so
# browser.close() never returned: the warm-up stopped a shard before its first test, and a finished shard idled for
# minutes. With only the error output in a file, a close still waited 48 s for another helper, so both streams go to the
# file and no helper process holds Playwright's pipes. The DevTools connection (file descriptors 3 and 4) is not changed.
# tests/e2e/helpers/e2eChrome.ts uses this file on macOS only, when Chrome is at its usual place.
# Playwright clears the results folder before the first launch, so the log's folder is made here.
log="${GE_CHROME_STDERR:-/dev/null}"
if [ "$log" != /dev/null ]; then mkdir -p "$(dirname "$log")" 2>/dev/null || log=/dev/null; fi
exec "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" "$@" >>"$log" 2>&1
