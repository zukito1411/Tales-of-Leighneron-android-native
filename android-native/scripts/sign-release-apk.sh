#!/usr/bin/env bash
set -euo pipefail
umask 077
export LC_ALL=C

fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

unsigned=${1:?Provide the unsigned release APK.}
output=${2:?Provide the release output directory.}
tools="${ANDROID_HOME:?Set ANDROID_HOME.}/build-tools/36.0.0"
expected=8d4fa69a8a10b95605d173694278d84f97b6cf98a456564417ec61b552f5b2c7
vault_tag=leighneron-private-signing-vault-v1
vault_file=Tales-of-Leighneron-private-signing-vault-v1.tar.gz

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

vault=
if [[ -n ${GITHUB_REPOSITORY:-} ]]; then
    vault=$(gh api --paginate --slurp "repos/$GITHUB_REPOSITORY/releases?per_page=100" |
        jq -c --arg tag "$vault_tag" '.[][] | select(.tag_name == $tag)')
fi
if [[ -n "$vault" ]]; then
    jq -e --arg file "$vault_file" '
        .draft and any(.assets[]; .name == $file and .state == "uploaded" and .size > 0)
    ' <<< "$vault" >/dev/null || fail 'The Leighneron signing vault must be an unpublished draft with the original key archive attached.'
    gh release download "$vault_tag" --repo "$GITHUB_REPOSITORY" --pattern "$vault_file" --dir "$work"
    for file in keystore store-password key-alias key-password; do
        tar -xOzf "$work/$vault_file" "$file" > "$work/$file" && [[ -s "$work/$file" ]] ||
            fail 'The Leighneron signing vault is incomplete.'
    done
else
    if [[ -n ${ANDROID_KEYSTORE_BASE64:-} ]]; then
        keystore_data=$ANDROID_KEYSTORE_BASE64
        : "${ANDROID_KEYSTORE_PASSWORD:?Set the existing keystore password.}"
        : "${ANDROID_KEY_PASSWORD:?Set the existing key password.}"
        : "${ANDROID_KEY_ALIAS:?Set the existing key alias.}"
    elif [[ -n ${ANDROID_DEBUG_KEYSTORE_BASE64:-} ]]; then
        keystore_data=$ANDROID_DEBUG_KEYSTORE_BASE64
        ANDROID_KEYSTORE_PASSWORD=${ANDROID_KEYSTORE_PASSWORD:-android}
        ANDROID_KEY_PASSWORD=${ANDROID_KEY_PASSWORD:-android}
        ANDROID_KEY_ALIAS=${ANDROID_KEY_ALIAS:-androiddebugkey}
    else
        if [[ ${GITHUB_ACTIONS:-} == true && -n ${GITHUB_REPOSITORY:-} ]]; then
            gh release create "$vault_tag" --repo "$GITHUB_REPOSITORY" --draft \
                --target "${GITHUB_SHA:?Set the source commit.}" --title 'Leighneron private signing vault' \
                --notes 'Attach the original Leighneron signing archive. Keep this release as a draft so its contents stay private.'
        fi
        fail 'The original Leighneron signing vault is missing. Attach Tales-of-Leighneron-private-signing-vault-v1.tar.gz to the leighneron-private-signing-vault-v1 draft release.'
    fi
    printf '%s' "$keystore_data" | base64 --decode > "$work/keystore"
    printf '%s\n' "$ANDROID_KEYSTORE_PASSWORD" > "$work/store-password"
    printf '%s\n' "$ANDROID_KEY_ALIAS" > "$work/key-alias"
    printf '%s\n' "$ANDROID_KEY_PASSWORD" > "$work/key-password"
fi
unset keystore_data ANDROID_DEBUG_KEYSTORE_BASE64 ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_PASSWORD ANDROID_KEY_ALIAS

alias=$(cat "$work/key-alias")
certificate=$(keytool -exportcert -keystore "$work/keystore" \
    -alias "$alias" -storepass:file "$work/store-password" | sha256sum | cut -d' ' -f1)
[[ "$certificate" == "$expected" ]] || fail 'The keystore certificate differs from the existing Leighneron APK.'

badging=$("$tools/aapt2" dump badging "$unsigned")
grep -Fq "package: name='com.mernondna.rpg25d' versionCode='${VERSION_CODE:?Set the release version code.}' versionName='${VERSION_NAME:?Set the release version name.}'" <<< "$badging" ||
    fail 'The APK package or version differs from the expected release.'
if grep -q '^application-debuggable' <<< "$badging"; then
    fail 'A release APK must be non-debuggable.'
fi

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
