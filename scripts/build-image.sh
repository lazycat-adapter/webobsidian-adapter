#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

root=$(cd "$(dirname "$0")/.." && pwd)
mode=${1:-}
case "$mode" in
  --local)
    source_dir=${2:-${LAZYCAT_SOURCE_DIR:?provide a checkout path}}
    tag=${3:-v${LAZYCAT_SOURCE_VERSION:-0.1.1}}
    version=${tag#v}
    ref="refs/tags/$tag"
    revision=$(git -C "$source_dir" rev-parse --verify "$ref^{commit}")
    ;;
  --stage)
    source_dir=${LAZYCAT_SOURCE_DIR:?}
    version=${LAZYCAT_SOURCE_VERSION:?}
    ref=${LAZYCAT_SOURCE_REF:?}
    revision=${LAZYCAT_SOURCE_REVISION:?}
    fingerprint=${LAZYCAT_BUILD_FINGERPRINT:?}
    app_version=${LAZYCAT_APPLICATION_VERSION:?}
    if [[ ! $fingerprint =~ ^sha256:[[:xdigit:]]{64}$ || ! $app_version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      echo "Invalid source fingerprint or application version" >&2
      exit 1
    fi
    staging="ttl.sh/lazycat-webobsidian1-$app_version-${fingerprint:7:12}:24h"
    [[ ${LAZYCAT_OUTPUT_IMAGE:?} == "$staging" ]]
    [[ $(git -C "$source_dir" rev-parse HEAD) == "$revision" ]]
    ;;
  *)
    echo "Usage: $0 --local CHECKOUT [vX.Y.Z] | --stage" >&2
    exit 2
    ;;
esac

if [[ ! $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ || $ref != "refs/tags/v$version" ||
      $(git -C "$source_dir" rev-parse --verify "$ref^{commit}") != "$revision" ||
      ${LAZYCAT_TARGET_PLATFORM:-linux/amd64} != linux/amd64 ]]; then
  echo "Source checkout does not match the selected stable tag, commit or platform" >&2
  exit 1
fi
if [[ $version == 0.1.1 && $revision != c41967a93317b2a0f08511c349ef3dbaf78fc882 ]]; then
  echo "The upstream v0.1.1 tag moved from its verified commit" >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Export only tracked files at the selected commit, even for a local dirty checkout.
git -C "$source_dir" archive "$revision" | tar -x -C "$work"
for patch in "$root"/patches/*.patch; do
  git -C "$work" apply --check "$patch"
  git -C "$work" apply "$patch"
done
candidate="webobsidian-lazycat:$version"
docker buildx build --platform linux/amd64 --load --provenance=false \
  --label "org.opencontainers.image.source=https://github.com/xnohat/webobsidian" \
  --label "org.opencontainers.image.revision=$revision" \
  -t "$candidate" "$work"
image_id=$(docker image inspect --format '{{.Id}}' "$candidate")
docker run --rm --network none --mount "type=bind,src=$root/tests,dst=/qa/tests,readonly" \
  --mount "type=bind,src=$root/content,dst=/qa/content,readonly" \
  -e WEBOBSIDIAN_SOURCE=/app "$image_id" node --test /qa/tests/auth.test.mjs
docker run --rm --network none --mount "type=bind,src=$root/tests,dst=/qa/tests,readonly" \
  "$image_id" node /qa/tests/vault-integration.mjs /app
if [[ $mode == --stage ]]; then
  docker tag "$image_id" "$staging"
  docker push "$staging"
fi
