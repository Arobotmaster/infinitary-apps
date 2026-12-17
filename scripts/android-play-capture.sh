#!/usr/bin/env bash
set -euo pipefail

profile="$1"
output="$2"
package=com.getinfinitary.app

android emulator create "$profile"
trap 'android emulator stop "$profile"' EXIT
android emulator start --headless --cold "$profile"
# A locale sweep can outlast the emulator's idle screen timeout between fold postures.
adb shell svc power stayon true
adb install "$RUNNER_TEMP/play-apks/app-debug.apk"
adb install "$RUNNER_TEMP/play-apks/app-debug-androidTest.apk"
adb shell cmd uimode night yes
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
adb shell settings put system fold_lock_behavior_setting stay_awake_on_fold_key

languages="$(node --input-type=module -e '
    import { LISTING_LANGUAGES } from "./scripts/android-release.ts";
    for (const [play, language, catalog] of LISTING_LANGUAGES) console.log(play, language, catalog);
')"

capture() {
    local shape="$1" folder="$2" display_index="${3:-}" display='' result locale language catalog target
    if [[ -n "$display_index" ]]; then
        # SurfaceFlinger lists the inner display before the outer display on the Play profiles.
        display="$(adb shell dumpsys SurfaceFlinger --display-id | awk -v n="$display_index" 'NR==n {print $2}')"
        [[ "$display" =~ ^[0-9]+$ ]]
    fi
    # ADB forwards stdin to the device; keep the remaining locale rows on their own descriptor.
    while IFS=' ' read -r -u 3 locale language catalog; do
        adb shell pm clear "$package"
        adb shell cmd locale set-app-locales "$package" --user 0 --locales "$language"
        # ADB can return success for a failed instrumentation case; the runner's completed case is the receipt.
        result="$(adb shell am instrument -w -r \
            -e class com.getinfinitary.app.store.PlayListingCapture \
            -e listingShape "$shape" -e catalogLanguage "$catalog" -e captureDisplay "${display:-none}" \
            "$package.test/androidx.test.runner.AndroidJUnitRunner")"
        printf '%s %s\n%s\n' "$locale" "$shape" "$result"
        target="$output/listings/$locale/graphics/$folder"
        mkdir -p "$target"
        if adb shell run-as "$package" test -d files/play-listing; then
            adb exec-out run-as "$package" tar -C files/play-listing -cf - . | tar -xf - -C "$target"
        fi
        grep -q '^OK (1 test)' <<< "$result"
    done 3<<< "$languages"
}

rotate() {
    adb shell wm user-rotation lock "$1"
}

case "$profile" in
    medium_phone)
        rotate 0
        capture phone phone-screenshots ;;
    medium_tablet)
        # The medium-tablet profile is landscape at its natural rotation.
        rotate 0
        capture tablet ten-inch-screenshots ;;
    foldable_1_1)
        adb emu unfold
        rotate 0
        capture square-inner foldable-screenshots 1 ;;
    foldable_4_3)
        adb emu unfold
        rotate 0
        capture wide-inner foldable-screenshots 1
        adb emu fold
        adb shell input keyevent KEYCODE_WAKEUP
        adb shell wm dismiss-keyguard
        capture wide-outer foldable-screenshots 2 ;;
    *) echo "Unknown Play screenshot profile: $profile" >&2; exit 1 ;;
esac
