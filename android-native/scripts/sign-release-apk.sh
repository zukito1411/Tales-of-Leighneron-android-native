#!/usr/bin/env bash
set -euo pipefail
umask 077
export LC_ALL=C

fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

unsigned=${1:?Provide the unsigned release APK.}
output=${2:?Provide the release output directory.}
tools="${ANDROID_HOME:?Set ANDROID_HOME.}/build-tools/36.0.0"
expected=8d4fa69a8a10b95605d173694278d84f97b6cf98a456564417ec61b552f5b2c7

if [[ -n ${ANDROID_KEYSTORE_BASE64:-} ]]; then
    keystore_data=$ANDROID_KEYSTORE_BASE64
    : "${ANDROID_STORE_PASSWORD:?Set the existing keystore password.}"
    : "${ANDROID_KEY_PASSWORD:?Set the existing key password.}"
    : "${ANDROID_KEY_ALIAS:?Set the existing key alias.}"
elif [[ -n ${ANDROID_DEBUG_KEYSTORE_BASE64:-} ]]; then
    keystore_data=$ANDROID_DEBUG_KEYSTORE_BASE64
    ANDROID_STORE_PASSWORD=${ANDROID_STORE_PASSWORD:-android}
    ANDROID_KEY_PASSWORD=${ANDROID_KEY_PASSWORD:-android}
    ANDROID_KEY_ALIAS=${ANDROID_KEY_ALIAS:-androiddebugkey}
else
    fail 'Add the existing Leighneron signing keystore as the ANDROID_DEBUG_KEYSTORE_BASE64 GitHub Actions secret.'
fi
export ANDROID_STORE_PASSWORD ANDROID_KEY_PASSWORD

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
printf '%s' "$keystore_data" | base64 --decode > "$work/leighneron.keystore"
unset keystore_data ANDROID_DEBUG_KEYSTORE_BASE64 ANDROID_KEYSTORE_BASE64
certificate=$(keytool -exportcert -keystore "$work/leighneron.keystore" \
    -alias "$ANDROID_KEY_ALIAS" -storepass:env ANDROID_STORE_PASSWORD | sha256sum | cut -d' ' -f1)
[[ "$certificate" == "$expected" ]] || fail 'The keystore certificate differs from the existing Leighneron APK.'

badging=$("$tools/aapt2" dump badging "$unsigned")
grep -Fq "package: name='com.mernondna.rpg25d' versionCode='${VERSION_CODE:?Set the release version code.}' versionName='${VERSION_NAME:?Set the release version name.}'" <<< "$badging" ||
    fail 'The APK package or version differs from the expected release.'
if grep -q '^application-debuggable' <<< "$badging"; then
    fail 'A release APK must be non-debuggable.'
fi

apk=Tales-of-Leighneron-Native-Android.apk
"$tools/zipalign" -P 16 4 "$unsigned" "$work/aligned.apk"
"$tools/apksigner" sign --ks "$work/leighneron.keystore" --ks-key-alias "$ANDROID_KEY_ALIAS" \
    --ks-pass env:ANDROID_STORE_PASSWORD --key-pass env:ANDROID_KEY_PASSWORD \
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
