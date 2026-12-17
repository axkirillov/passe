#!/bin/sh
set -eu

repository_url=${1:?usage: release-notes.sh <repository-url>}
head=$(git rev-parse HEAD)

while IFS= read -r tag; do
  base=$(git rev-parse --verify "refs/tags/$tag^{commit}")
  if [ "$base" = "$head" ] || ! git merge-base --is-ancestor "$base" "$head"; then
    continue
  fi
  changes=$(git log --no-merges --format='- %s' "$base..$head")
  printf '## Changes since %s\n\n%s\n\n[Full diff](%s/compare/%s...%s)\n' \
    "$tag" "${changes:-No non-merge commits in this build.}" "$repository_url" "$base" "$head"
  exit 0
done

printf 'No earlier published build in this commit history. [Browse commits](%s/commits/%s)\n' "$repository_url" "$head"
