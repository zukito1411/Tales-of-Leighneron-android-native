#!/usr/bin/env bash
set -euo pipefail

fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

directory=${1:?Provide the verified release assets directory.}
: "${GITHUB_REPOSITORY:?Set the target repository.}" "${GITHUB_SHA:?Set the source commit.}"
tag="android-v${VERSION_NAME:?Set the release version name.}-build.${VERSION_CODE:?Set the release version code.}"
title="Tales of Leighneron Android $VERSION_NAME (build $VERSION_CODE)"
apk=Tales-of-Leighneron-Native-Android.apk
checksum="$apk.sha256"
commit_note="Commit: $GITHUB_SHA"
signer_note="Signer SHA-256: ${SIGNER_SHA256:?Verify the signed APK first.}"
read -r digest _ < "$directory/$checksum"
checksum_digest=$(sha256sum "$directory/$checksum" | cut -d' ' -f1)
(cd "$directory" && sha256sum --check "$checksum")

get_release() {
    gh api --paginate --slurp "repos/$GITHUB_REPOSITORY/releases?per_page=100" |
        jq -c --arg tag "$tag" '.[][] | select(.tag_name == $tag)'
}

# A rerun for an earlier commit must not supersede a newer release.
head=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)
if [[ "$head" != "$GITHUB_SHA" ]]; then
    printf 'Release skipped because main advanced to %s\n' "$head"
    exit 0
fi

release=$(get_release)
if [[ -n "$release" ]]; then
    jq -e --arg commit "$commit_note" --arg signer "$signer_note" '
        (.body // "" | split("\n")) | index($commit) != null and index($signer) != null
    ' <<< "$release" >/dev/null || fail 'The release tag belongs to a different build.'
    if [[ $(jq -r .draft <<< "$release") == false ]]; then
        jq -er --arg apk "$apk" --arg checksum "$checksum" '
            select(any(.assets[]; .name == $apk and .state == "uploaded"))
            | select(any(.assets[]; .name == $checksum and .state == "uploaded")) | .html_url
        ' <<< "$release" || fail 'The published release is missing an APK or checksum.'
        exit 0
    fi
else
    printf '%s\n' 'Standalone native Android build signed with the permanent Leighneron native release key.' '' \
        'Install the APK, then choose **Download game files** on first launch. The game verifies the [separately hosted asset packs](https://github.com/zukito1411/tales-of-leighneron-2-5d/releases/tag/leighneron-assets-v1) and supports offline play after downloading them.' '' \
        'If you have an older Leighneron APK signed with a different key, use **Export Save Backup** before uninstalling it and **Import Save Backup** after installing this build.' '' \
        "$commit_note" "$signer_note" > "$directory/release-notes.md"
    gh release create "$tag" --repo "$GITHUB_REPOSITORY" --draft --target "$GITHUB_SHA" \
        --title "$title" --notes-file "$directory/release-notes.md"
fi

gh release upload "$tag" --repo "$GITHUB_REPOSITORY" --clobber "$directory/$apk" "$directory/$checksum"
get_release | jq -e --arg apk "$apk" --arg sha "sha256:$digest" \
    --arg checksum "$checksum" --arg checksum_sha "sha256:$checksum_digest" '
    .draft and any(.assets[]; .name == $apk and .state == "uploaded" and .digest == $sha)
    and any(.assets[]; .name == $checksum and .state == "uploaded" and .digest == $checksum_sha)
' >/dev/null || fail 'The draft release assets failed GitHub checksum verification.'
gh release edit "$tag" --repo "$GITHUB_REPOSITORY" --draft=false --latest
get_release | jq -er --arg apk "$apk" --arg sha "sha256:$digest" '
    select(.draft == false) | .assets[] | select(.name == $apk and .digest == $sha) | .browser_download_url
'
