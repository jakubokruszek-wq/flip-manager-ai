#!/bin/sh
set -eu
# Run from android/flip-watcher-gecko-poc on the disposable CI emulator.
timeout 3m adb install -r ../../../watcher-upgrade-133/android/flip-watcher-gecko-poc/app/build/outputs/apk/debug/app-x86_64-debug.apk
timeout 3m timeout 3m adb install -r -t app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
timeout 5m adb shell am instrument -w -e class pl.jakubokruszek.flipwatcher.geckopoc.RollbackUpgradeInstrumentedTest#a_seedOn133 pl.jakubokruszek.flipwatcher.geckopoc.test/pl.jakubokruszek.flipwatcher.geckopoc.WatcherTestRunner > rollback-seed.txt
cat rollback-seed.txt
if ! grep -q 'OK (1 test)' rollback-seed.txt; then
  adb logcat -d -s AndroidRuntime:E TestRunner:* GeckoCrash:* GeckoThread:* System.err:* > logcat-tests.txt
  cat logcat-tests.txt
  exit 1
fi
timeout 3m adb install -r app/build/outputs/apk/debug/app-x86_64-debug.apk
timeout 5m adb shell am instrument -w -e class pl.jakubokruszek.flipwatcher.geckopoc.RollbackUpgradeInstrumentedTest#b_verifyAfterInPlaceUpdate pl.jakubokruszek.flipwatcher.geckopoc.test/pl.jakubokruszek.flipwatcher.geckopoc.WatcherTestRunner > rollback-verify.txt
cat rollback-verify.txt
if ! grep -q 'OK (1 test)' rollback-verify.txt; then
  adb logcat -d -s AndroidRuntime:E TestRunner:* GeckoCrash:* GeckoThread:* System.err:* > logcat-tests.txt
  cat logcat-tests.txt
  exit 1
fi
