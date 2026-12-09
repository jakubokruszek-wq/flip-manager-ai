# 0.5.130 — cookie-path aware session writes

The phone still reported SESSION_SCANNER_APPLY_FAILED on 129. Its snapshot reached the scanner, but the extension rejected the apply operation; the old error omitted the precise cookie API substage. This screen alone does not identify which cookie failed.

A deterministic defect was reproduced against Gecko's documented implementation: cookies.set returns cookies.get(details). The previous bridge always used https://domain/ as details.url, even for a cookie with path /login/checkpoint/. Gecko can store that cookie successfully and then return null because the lookup URL does not match the cookie's path. The bridge incorrectly rejected the entire session. A regression modelling the engine lookup failed with SESSION_APPLY_FAILED before the fix and passed afterward.

130 uses the actual cookie path in both scanner replacement and UI merge. A null result is verified against the actual jar with all canonical security attributes before acceptance; matching values alone are insufficient. Expired auxiliary cookies in an overnight cached snapshot are skipped. Expired c_user/xs credentials are not used to start scanning. No login reset, profile deletion or fallback to anonymous reads is introduced.

Only fixed, allowlisted cookie read/remove/write/validation error codes may cross the private bridge. Original API exceptions can include cookie values and are never forwarded or logged. Foreground preparation logs only a changed fixed failure code, without cookie names, values, URL or the snapshot. Cookies remain confined to the same-UID IPC/private Gecko profiles and encrypted no-backup vault introduced in 129.

The native remote-process fixture now transfers authenticated synthetic session cookies alongside non-root paths, host-only cookies, a secure __Host- cookie, SameSite variants and an expired cached auxiliary cookie. It asserts the restored attributes in the real scanner engine before running the existing hidden/reopened/hidden offer/photo pipeline. Existing revision/account precedence, encryption/tamper rejection, Stop, upgrade and regression checks remain required.

The defect is reproduced in tests; whether it is the only cause on the phone requires a new 130 scan. No real Facebook credentials or network requests are used in tests.
