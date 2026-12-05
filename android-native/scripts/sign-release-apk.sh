#!/usr/bin/env bash
set -euo pipefail
umask 077
export LC_ALL=C

fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

unsigned=${1:?Provide the unsigned release APK.}
output=${2:?Provide the release output directory.}
tools="${ANDROID_HOME:?Set ANDROID_HOME.}/build-tools/36.0.0"
repo=${GITHUB_REPOSITORY:?Set the target repository.}
commit=${GITHUB_SHA:?Set the source commit.}
vault_tag=leighneron-private-signing-vault-v1
vault_file=Tales-of-Leighneron-private-signing-vault-v1.tar.gz
pin_tag=leighneron-native-signing-v1
pin_ref="refs/tags/$pin_tag"

badging=$("$tools/aapt2" dump badging "$unsigned")
grep -Fq "package: name='com.mernondna.rpg25d' versionCode='${VERSION_CODE:?Set the release version code.}' versionName='${VERSION_NAME:?Set the release version name.}'" <<< "$badging" ||
    fail 'The APK package or version differs from the expected release.'
if grep -q '^application-debuggable' <<< "$badging"; then
    fail 'A release APK must be non-debuggable.'
fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

list_releases() {
    gh api --paginate --slurp "repos/$repo/releases?per_page=100"
}

select_vault() {
    jq -c --arg tag "$vault_tag" '.[][] | select(.tag_name == $tag)'
}

pin=$(gh api "repos/$repo/git/matching-refs/tags/$pin_tag" |
    jq -c --arg ref "$pin_ref" '.[] | select(.ref == $ref)')
releases=$(list_releases)
vault=$(select_vault <<< "$releases")
expected=
if [[ -n "$pin" ]]; then
    pin_object=$(jq -er 'select(.object.type == "tag") | .object.sha' <<< "$pin") ||
        fail 'The signing certificate tag is invalid.'
    expected=$(gh api "repos/$repo/git/tags/$pin_object" --jq .message)
    [[ "$expected" =~ ^[0-9a-f]{64}$ ]] || fail 'The signing certificate tag has no valid fingerprint.'
else
    jq -e 'all(.[][]; .tag_name | test("^android-v.+-build\\.[0-9]+$") | not)' <<< "$releases" >/dev/null ||
        fail 'Restore the signing certificate tag for the existing native releases.'
fi

if [[ -z "$vault" ]]; then
    [[ -z "$expected" ]] || fail 'Restore the private signing draft and its saved key.'
    gh release create "$vault_tag" --repo "$repo" --draft --target "$commit" \
        --title 'Leighneron private signing vault' \
        --notes 'Permanent Android release signing key. Keep this release as a private draft.'
    vault=$(list_releases | select_vault)
fi
jq -e '.draft == true' <<< "$vault" >/dev/null || fail 'The Leighneron signing vault must be a private draft.'

if [[ -z "$expected" && $(jq '.assets | length' <<< "$vault") == 0 ]]; then
    openssl rand -hex 32 > "$work/store-password"
    cp "$work/store-password" "$work/key-password"
    printf '%s\n' leighneron-release > "$work/key-alias"
    keytool -genkeypair -storetype PKCS12 -keyalg RSA -keysize 3072 -validity 14610 \
        -alias leighneron-release -dname 'CN=Tales of Leighneron Android' -keystore "$work/keystore" \
        -storepass:file "$work/store-password" -keypass:file "$work/key-password" -noprompt
    tar -czf "$work/$vault_file" -C "$work" keystore store-password key-alias key-password
    gh release upload "$vault_tag" --repo "$repo" "$work/$vault_file"
    vault=$(list_releases | select_vault)
else
    gh release download "$vault_tag" --repo "$repo" --pattern "$vault_file" --dir "$work"
fi

vault_digest="sha256:$(sha256sum "$work/$vault_file" | cut -d' ' -f1)"
jq -e --arg file "$vault_file" --arg digest "$vault_digest" '
    .draft and any(.assets[]; .name == $file and .state == "uploaded" and .digest == $digest)
' <<< "$vault" >/dev/null || fail 'The saved signing archive failed GitHub checksum verification.'
for file in keystore store-password key-alias key-password; do
    tar -xOzf "$work/$vault_file" "$file" > "$work/$file" && [[ -s "$work/$file" ]] ||
        fail 'The Leighneron signing vault is incomplete.'
done

alias=$(cat "$work/key-alias")
certificate=$(keytool -exportcert -keystore "$work/keystore" \
    -alias "$alias" -storepass:file "$work/store-password" | sha256sum | cut -d' ' -f1)
if [[ -z "$expected" ]]; then
    pin_object=$(gh api --method POST "repos/$repo/git/tags" --jq .sha \
        -f tag="$pin_tag" -f message="$certificate" -f object="$commit" -f type=commit \
        -f 'tagger[name]=github-actions[bot]' -f 'tagger[email]=41898282+github-actions[bot]@users.noreply.github.com' \
        -f "tagger[date]=$(date -u +%FT%TZ)")
    gh api --method POST "repos/$repo/git/refs" -f ref="$pin_ref" -f sha="$pin_object" >/dev/null
    expected=$certificate
fi
[[ "$certificate" == "$expected" ]] || fail 'The keystore certificate differs from the pinned native signing certificate.'

apk=Tales-of-Leighneron-Native-Android.apk
"$tools/zipalign" -P 16 4 "$unsigned" "$work/aligned.apk"
"$tools/apksigner" sign --ks "$work/keystore" --ks-key-alias "$alias" \
    --ks-pass "file:$work/store-password" --key-pass "file:$work/key-password" \
    --out "$work/$apk" "$work/aligned.apk"
signed_certificate=$("$tools/apksigner" verify --print-certs "$work/$apk" |
    sed -n 's/^Signer #[0-9][0-9]* certificate SHA-256 digest: //p')
[[ "$signed_certificate" == "$expected" ]] || fail 'The signed APK certificate failed verification.'
"$tools/zipalign" -c -P 16 4 "$work/$apk"

mkdir -p "$output"
mv "$work/$apk" "$output/$apk"
(cd "$output" && sha256sum "$apk" > "$apk.sha256")
printf 'Verified release certificate %s\n' "$signed_certificate"
printf 'certificate=%s\n' "$signed_certificate" >> "${GITHUB_OUTPUT:?Set the GitHub Actions output path.}"
