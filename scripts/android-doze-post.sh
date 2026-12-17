#!/system/bin/sh
# Posts an empty JSON body to the test home's control, from the shell user, which Doze's network block does not reach.
# usage: sh /data/local/tmp/doze-post.sh <control port> <control command>
# The Phase 2 gate's journey runs it while the emulator is held idle, if the app's own socket is refused there
# (docs/android.md, "The Phase 2 gate"); android-journeys.ts pushes it beside the other live-relay inputs.
printf 'POST /%s HTTP/1.0\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}' "$2" | nc -w 20 127.0.0.1 "$1"
