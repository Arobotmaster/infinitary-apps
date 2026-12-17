#!/bin/bash
# pull.sh <image> - puts the Docker Hub image a Linux package check runs its
# system in on this runner, under its Docker Hub name, so the check's own
# docker run finds it here and asks no registry (docs/linux-packages.md,
# "The checks").
#
# Docker Hub can refuse every runner at once: alpha.211's container checks
# failed in four regions of two clouds within a minute, the first with
# "unauthorized: incorrect username or password" and the rest with
# "toomanyrequests: too many failed login attempts for username or IP
# address", while GitHub reported a Docker outage on Actions runners. Other
# registries serve the same image under their own names:
#   public.ecr.aws/docker/library  Amazon's copy of Docker's official images
#   ghcr.io/menci                  the publisher of menci/archlinuxarm
#   mirror.gcr.io                  Google's cache of Docker Hub, last: its
#                                  copy can lag, as its menci/archlinuxarm
#                                  did
# So after Docker Hub refuses, this pulls from each in turn and tags what
# came with the Docker Hub name.
#
# A runner can also lose the network for minutes, so while no source serves
# the image it tries every source again, 30 seconds apart, for IMAGE_PULL_WAIT
# seconds (ten minutes unless a test names fewer), and then fails naming
# each. A pull that stalls ends after two minutes, so one source cannot use
# the whole wait.
set -euo pipefail

image="${1:?usage: pull.sh <image>}"
name="${image%:*}"
tag="${image##*:}"
if [[ "$name" == "$image" || "$tag" == */* ]]; then
  name="$image"
  tag=latest
fi

sources=("$image")
case "$name" in
  */*) ;;
  *) sources+=("public.ecr.aws/docker/library/$name:$tag") ;;
esac
case "$name" in
  menci/*) sources+=("ghcr.io/$name:$tag") ;;
esac
case "$name" in
  */*) sources+=("mirror.gcr.io/$name:$tag") ;;
  *) sources+=("mirror.gcr.io/library/$name:$tag") ;;
esac

wait="${IMAGE_PULL_WAIT:-600}"
end=$((SECONDS + wait))
while :; do
  for source in "${sources[@]}"; do
    if timeout --kill-after=10s 2m docker pull "$source"; then
      if [[ "$source" != "$image" ]]; then
        docker tag "$source" "$image"
        echo "::notice title=$image from another registry::Docker Hub did not serve $image, so the check runs in $source, which serves the same image."
      fi
      echo "pull.sh: $image from $source"
      exit 0
    fi
  done
  left=$((end - SECONDS))
  if ((left <= 0)); then
    echo "::error title=No source served $image::tried ${sources[*]} for $wait seconds" >&2
    exit 1
  fi
  sleep $((left < 30 ? left : 30))
done
