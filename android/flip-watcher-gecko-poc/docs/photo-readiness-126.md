# Photo detail readiness — 0.5.126

Phone125's Dec8 scan has27 optional photo-detail attempts, all stopped at DOM_TIMEOUT before attempting own-post/image reading. Ports and frames exist. The worker allowed8s for readiness and15s for the entire detail operation.

The worker now uses a count-free readiness request instead of a full page probe/DOM census every750ms. Its fresh native-port/nonce response contains only loading/interactive/complete and a login/verification blocker boolean. Interactive or complete remains mandatory: loading never authorizes post/image reads, and all exact-document/post, visibility, owner and capture checks remain unchanged.

Readiness has14s and one cold detail at most25s. The shared40s source cap and15s save reserve are unchanged. A remaining15s slot may still run with its timeout clamped to the remaining shared budget. There are still at most3 candidates, no unbounded retry and no mutation of original feed facts. Existing17-field diagnostics stay within the160-field report cap. New reason36 identifies a document still loading,37 identifies no valid lightweight readiness response; legacy12 retains its meaning for older reports.

Tests cover loading vs ready/blockers, stale/malformed replies, no DOM enumeration or page-text/input-value reads, long detail allocation without exceeding the shared cap, and actual own-image capture on a Gecko page whose parser stays loading beyond the former8s cutoff. Existing foreign-root, text-only, cancellation, binding and update tests remain required. Real Facebook photo recovery still requires a subsequent phone report; passing synthetic tests is not a real-photo claim.
