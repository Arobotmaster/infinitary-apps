#!/bin/bash
# apt-next-mirror.sh - runs one apt-get download in a Linux package check's
# Ubuntu container, moving on to the next mirror when the one in use is slow
# and waiting for the network when no mirror answers (docs/linux-packages.md,
# "The checks"). scripts/linux-store-case.sh runs it.
#
# usage: apt-next-mirror.sh <apt folder> <apt-get argument>...
#
# <apt folder> holds mirrors.txt, the mirror list the container's sources
# name, and archives/ and lists/, where apt keeps what it downloads.
#
# apt's mirror method moves to the next mirror only when one fails, so a
# mirror that keeps answering slowly stays in use: alpha.102's Ubuntu 26.04
# check fetched from its runner's own EC2 mirror at 72-145 kB/s for two
# hours. So every $window seconds this reads how much apt has kept in the
# folder, and a window that brought less than $floor KiB a second ends
# apt-get, drops the mirror in use - the first the list names - and runs it
# again; apt keeps the files it finished and picks up its part-downloaded
# ones. The last mirror is never dropped, since there is nothing to move to.
# A mirror in the runner's own cloud serves more than 10 MB/s, so a healthy
# one finishes any of the check's downloads long before a window shows it
# slow.
#
# A hosted runner can also lose the network for minutes: alpha.193's Ubuntu
# 24.04 check could resolve no mirror's name for more than five minutes, and
# the runner's own artifact upload timed out in the same minutes. A window
# then brings nothing from any mirror, and dropping the one in use would only
# leave the later downloads the list's last mirror once the network is back.
# So a slow window drops the mirror only while some mirror the list names
# takes a connection; a window in which none does keeps it and apt-get
# running, and so does the window after, since part of it passed with the
# network lost. When apt-get fails after a window in which no mirror took a
# connection, or while none does, this waits for one to take a connection and
# runs apt-get again, waiting $network seconds at most over the whole
# download, short enough that a network that never comes back still fails the
# check well within its step's 30 minutes. Any other failure is apt's own and
# ends the download with apt's status.
#
# Run only a command that downloads and unpacks nothing, `update` or
# `install --download-only`: an unpack downloads nothing and would read as a
# slow mirror.
#
# APT_MIRROR_WINDOW_SECONDS, APT_MIRROR_FLOOR_KIB and
# APT_MIRROR_NETWORK_SECONDS change the window, the floor and the wait for
# the network, for tests/apt-next-mirror.test.ts.
set -euo pipefail

folder="$1"
shift
window="${APT_MIRROR_WINDOW_SECONDS:-60}"
floor="${APT_MIRROR_FLOOR_KIB:-1024}"
network="${APT_MIRROR_NETWORK_SECONDS:-600}"
list="$folder/mirrors.txt"

kept() { du -sk "$folder/archives" "$folder/lists" | awk '{ total += $1 } END { print total + 0 }'; }
mirrors() { if [[ -f "$list" ]]; then grep -c . "$list" || true; else echo 0; fi; }

# Whether any mirror the list names takes a connection on its address's port.
# A lookup that hangs while the network is lost ends at the five seconds.
# Without a list, as in a container that keeps Ubuntu Ports' own sources,
# there is nothing to try, so every failure stays apt's own.
answers() {
  local url address port named=""
  [[ -f "$list" ]] || return 0
  while IFS=$'\t' read -r url _; do
    named=1
    address="${url#*://}"
    address="${address%%/*}"
    port=80
    if [[ "$address" == *:* ]]; then port="${address##*:}"; fi
    if timeout 5 bash -c 'exec 3<>"/dev/tcp/$0/$1"' "${address%:*}" "$port" 2>/dev/null; then
      return 0
    fi
  done < "$list"
  [[ -z "$named" ]]
}

waited_for_network=0
while :; do
  apt-get "$@" &
  pid=$!
  slow=""
  lost=""
  lost_in_run=""
  before="$(kept)"
  waited=0
  while kill -0 "$pid" 2>/dev/null; do
    sleep 1
    waited=$((waited + 1))
    ((waited >= window)) || continue
    now="$(kept)"
    if ((now - before < floor * window)); then
      if ! answers; then
        if [[ -z "$lost" ]]; then
          echo "apt-next-mirror: no mirror takes a connection, so the network is lost, not $(head -n 1 "$list" | cut -f 1) slow; keeping it" >&2
        fi
        lost=1
        lost_in_run=1
      elif [[ -n "$lost" ]]; then
        echo "apt-next-mirror: a mirror takes a connection again, so the next ${window}s judge $(head -n 1 "$list" | cut -f 1) afresh" >&2
        lost=""
      elif (($(mirrors) > 1)); then
        slow=1
        kill -TERM "$pid" 2>/dev/null || true
        break
      fi
    else
      lost=""
    fi
    before="$now"
    waited=0
  done
  status=0
  wait "$pid" || status=$?
  if [[ -n "$slow" ]]; then
    rest="$(tail -n +2 "$list")"
    echo "apt-next-mirror: $(head -n 1 "$list" | cut -f 1) sent $(((now - before) / window)) KiB/s for ${window}s, below ${floor} KiB/s; moving to the next mirror" >&2
    printf '%s\n' "$rest" > "$list"
    continue
  fi
  ((status != 0)) || exit 0
  if [[ -z "$lost_in_run" ]] && answers; then exit "$status"; fi
  echo "apt-next-mirror: apt-get exited with status $status with the network lost; waiting for a mirror to take a connection" >&2
  start=$SECONDS
  until answers; do
    if ((waited_for_network + SECONDS - start >= network)); then
      echo "apt-next-mirror: no mirror took a connection in ${network}s, so giving up with apt-get's status $status" >&2
      exit "$status"
    fi
    sleep 1
  done
  waited_for_network=$((waited_for_network + SECONDS - start))
  echo "apt-next-mirror: a mirror takes a connection; running apt-get again" >&2
done
