#!/usr/bin/env bash
# Isolation guard of the GeckoView POC (run from the repo root in CI):
#  1. changes stay in Watcher, its workflow and the explicit mobile import boundary;
#     no Radar, OLX or OFFLINE_TEST changes; only the explicit private diagnostics schema;
#  2. only WatcherLink/WatcherUpload make bounded fixed-origin paired requests;
#  3. collector-core.js is byte-identical to the base branch (reused, not forked).
set -euo pipefail
base="${1:-origin/main}"
poc="android/flip-watcher-gecko-poc"

changed="$(git diff --name-only "$base"...HEAD)"
echo "Changed files vs $base:"; echo "$changed" | sed 's/^/  /'
outside="$(echo "$changed" | grep -v -E "^($poc/|\.github/workflows/(android-gecko-poc|mobile-discovery-contract)\.yml$|app/api/collector/facebook/mobile/(scan/|groups/discover/)?route\.ts$|features/collector/facebook-((mobile(-(scan|discovery))?|groups-feed)(\.test)?|import(\.test)?)\.ts$|supabase/migrations/20261104201506_collector_mobile_scan_reports\.sql$)" || true)"
if [ -n "$outside" ]; then echo "FAIL: files outside the POC were changed:"; echo "$outside"; exit 1; fi

src="$poc/app/src/main"
if grep -R -n -i -E "okhttp|HttpURLConnection|URLConnection|retrofit|supabase|onrender\.com|vercel\.app|fetch\(" "$src" --include='*.kt' --include='*.js' --include='*.json' --exclude='main-transport.js' --exclude='main-bootstrap.js' --exclude='WatcherLink.kt' --exclude='WatcherUpload.kt' --exclude='WatcherDiscoveryUpload.kt'; then
  echo "FAIL: network client or backend reference in POC sources"; exit 1
fi
# WatcherLink.kt is the explicit device-token boundary for read-only group synchronization.
# Its origin and paths are fixed; it never receives Facebook cookies or post contents.
# The MAIN wrappers never originate requests.
# Case-sensitive: the webRequest type name "xmlhttprequest" is a filter, not a client.
if grep -R -n -E "XMLHttpRequest|sendBeacon|WebSocket" "$src" --include='*.kt' --include='*.js' --include='*.json' --exclude='main-transport.js' --exclude='main-bootstrap.js'; then
  echo "FAIL: network client in POC sources"; exit 1
fi
# Legacy measurements remain count-only. Body access is confined to the separate opt-in module.
if grep -n -E "filterResponseData\(|\[\"blocking\"\]|TextDecoder" "$src/extension/poc-background.js"; then
  echo "FAIL: background script can read or block responses"; exit 1
fi
# 0.2.9: the official MV2 StreamFilter needs webRequestBlocking. No additional
# host/storage/header permissions. Session handoff alone has the cookies permission.
node - "$src/extension/manifest.json" <<'NODE'
const m=require(require('node:path').resolve(process.argv[2]));
const expected=["cookies","nativeMessaging","nativeMessagingFromContent","geckoViewAddons","scripting","webRequest","webRequestBlocking","https://*.facebook.com/*","https://facebook.com/*","https://*.fbcdn.net/*","http://127.0.0.1/*"];
if (m.permissions.length!==expected.length || expected.some(p=>!m.permissions.includes(p)) || (!m.background.scripts.includes("response-diagnosis.js") || !m.background.scripts.includes("main-transport.js"))) process.exit(1);
NODE
# MAIN may wrap existing page APIs only; it must never originate/replay requests or expose a page bridge.
node - "$src/extension/main-transport.js" "$src/extension/main-bootstrap.js" <<'NODE'
const fs=require('node:fs'),s=fs.readFileSync(process.argv[2],'utf8');
if (/new\s+(?:XMLHttpRequest|WebSocket)|sendBeacon|fetch\s*\(|postMessage|requestHeaders|responseHeaders|browser\.cookies|browser\.storage|supabase|onrender\.com|vercel\.app/.test(s)) process.exit(1);
const b=fs.readFileSync(process.argv[3],'utf8');
if (!s.includes("world:'MAIN'") || !s.includes('relay.subscribe') || !b.includes('originalFetch.apply') || !b.includes('originalSend.apply')) process.exit(1);
if (/\.clone\s*\(|\.responseText|postMessage|TextDecoder|requestHeaders|responseHeaders|browser\.|localStorage|extractStructuredRecords/.test(b)) process.exit(1);
NODE
if grep -R -n -E 'filterResponseData|responseHeaders|requestHeaders|browser\.cookies|browser\.storage' "$src/extension" --include='*.js' --exclude='response-diagnosis.js' --exclude='session-sync.js'; then
  echo "FAIL: response access outside the explicit opt-in module"; exit 1
fi
# Session material is confined to a native-app background module, without network/page/storage APIs.
node - "$src/extension/manifest.json" "$src/extension/session-sync.js" <<'NODE'
const fs=require('node:fs'),m=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),s=fs.readFileSync(process.argv[3],'utf8');
if(!m.background.scripts.includes('session-sync.js')||m.content_scripts.some(c=>c.js.includes('session-sync.js')))process.exit(1);
if(/fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|filterResponseData|requestHeaders|responseHeaders|postMessage|document\.|localStorage|browser\.storage/.test(s))process.exit(1);
if(!s.includes("getAll({domain:'facebook.com'})"))process.exit(1);
NODE
# The background talks to the app (0.2.4 load measurement) only through its
# counters: it must not touch documents, storage or cookies.
if grep -n -E "document\.|cookies|localStorage|browser\.storage|getAll\(" "$src/extension/poc-background.js" | grep -v -E "^[0-9]+:[[:space:]]*//"; then
  echo "FAIL: background script reaches page content, cookies or storage"; exit 1
fi
if grep -R -n -E "OFFLINE_TEST|LIVE_COLLECTION_ENABLED\s*=\s*true|BUY_ENABLED" "$poc/app"; then
  echo "FAIL: POC references production switches"; exit 1
fi
if grep -R -n -i -E "(api[_-]?key|secret|password|token)\s*[:=]\s*\"[^\"]{8,}" "$poc/app" --include='*.kt' --include='*.kts' --include='*.js' --include='*.json'; then
  echo "FAIL: something that looks like a secret"; exit 1
fi
if grep -R -n -E "Log\.[dviwe]\(" "$src" --include='*.kt'; then
  echo "FAIL: logging in app sources (URLs or page data could leak to logcat)"; exit 1
fi
if grep -R -n -E "userAgentOverride" "$src" --include='*.kt'; then
  echo "FAIL: a fabricated browser identity must not be supplied"; exit 1
fi

# Only the two freshly consented local runners may select Gecko's official desktop mode.
if grep -R -n -E "USER_AGENT_MODE_DESKTOP|userAgentMode[[:space:]]*=" "$src" --include='*.kt' --exclude='DesktopSessionPreview.kt' --exclude='ReviewDataRunner.kt'; then
  echo "FAIL: desktop mode outside the explicit local trial"; exit 1
fi
node - "$src/java/pl/jakubokruszek/flipwatcher/geckopoc/DesktopSessionPreview.kt" <<'NODE'
const s=require('node:fs').readFileSync(process.argv[2],'utf8');
const assignments=s.match(/session\.settings\.userAgentMode\s*=(?!=)[^\n]+/g)||[];
if(assignments.length!==1 || assignments[0]!=="session.settings.userAgentMode=GeckoSessionSettings.USER_AGENT_MODE_DESKTOP")process.exit(1);
if(!s.includes('channel.armDesktop(nonce,true,group,windowMs)') || !s.includes('VIEWPORT_MODE_DESKTOP'))process.exit(1);
NODE

# Exact-post review is a separate explicit grant and may not modify the original session.
node - "$src/java/pl/jakubokruszek/flipwatcher/geckopoc/ReviewDataRunner.kt" <<'NODE'
const s=require('node:fs').readFileSync(process.argv[2],'utf8');
const setting='val settings=GeckoSessionSettings.Builder().userAgentMode(GeckoSessionSettings.USER_AGENT_MODE_DESKTOP).viewportMode(GeckoSessionSettings.VIEWPORT_MODE_DESKTOP).build()';
const consent=s.indexOf('if(!consent||queue.isEmpty()');
if(consent<0 || s.indexOf(setting)<consent || (s.match(/USER_AGENT_MODE_DESKTOP/g)||[]).length!==1 || /original\.settings\.[A-Za-z]+\s*=/.test(s))process.exit(1);
if(!s.includes('ReviewDataGate.matches(target,group,previous.postId,fixture)') || !s.includes('gate.request(target)'))process.exit(1);
NODE

git diff --quiet "$base"...HEAD -- extensions/facebook-collector/collector-core.js || { echo "FAIL: collector-core.js changed"; exit 1; }
echo "OK: Watcher scope checked, paired clients bounded, collector-core.js unchanged"

# New paired-device boundary: group metadata only, never browser/session/offer data.
node - "$src/java/pl/jakubokruszek/flipwatcher/geckopoc/WatcherLink.kt" <<'NODE'
const s=require('node:fs').readFileSync(process.argv[2],'utf8');
if(!s.includes('const val ORIGIN="https://flip-manager-ai.vercel.app"')||!s.includes('connection.instanceFollowRedirects=false'))process.exit(1);
if(!s.includes('path in setOf("/api/collector/devices/current","/api/collector/facebook/groups")'))process.exit(1);
if(/requestMethod|outputStream|doOutput|CollectorChannel|GeckoSession|DesktopRow|SavedPhoto|Bitmap|CookieManager|setRequestProperty\("Cookie"/.test(s))process.exit(1);
if((s.match(/openConnection\(/g)||[]).length!==1||!s.includes('AndroidKeyStore')||!s.includes('AES/GCM/NoPadding'))process.exit(1);
NODE

# Opted-in automatic transfers are separate from read-only pairing and never use browser credentials.
node - "$src/java/pl/jakubokruszek/flipwatcher/geckopoc/WatcherUpload.kt" <<'NODE'
const s=require('node:fs').readFileSync(process.argv[2],'utf8');
if(!s.includes('URL(WatcherLink.ORIGIN+"/api/collector/facebook/mobile")')||!s.includes('connection.instanceFollowRedirects=false'))process.exit(1);
if(!s.includes('"Idempotency-Key",item.id')||!s.includes('response.getString("idempotencyKey")==item.id')||!s.includes('bytes.size<=512*1024'))process.exit(1);
if(/CookieManager|GeckoSession|setRequestProperty\("Cookie"/.test(s))process.exit(1);
NODE

# Joined-directory handoff is paired metadata only; it cannot write group configuration.
node - "$src/java/pl/jakubokruszek/flipwatcher/geckopoc/WatcherDiscoveryUpload.kt" <<'NODE'
const s=require('node:fs').readFileSync(process.argv[2],'utf8');
if(!s.includes('URL(WatcherLink.ORIGIN+"/api/collector/facebook/mobile/groups/discover")')||!s.includes('connection.instanceFollowRedirects=false')||!s.includes('bytes.size<=128*1024'))process.exit(1);
if(/CookieManager|GeckoSession|Bitmap|SavedPhoto|DesktopRow|setRequestProperty\("Cookie"/.test(s))process.exit(1);
if((s.match(/openConnection\(/g)||[]).length!==1||!s.includes('#group-discovery='))process.exit(1);
NODE
