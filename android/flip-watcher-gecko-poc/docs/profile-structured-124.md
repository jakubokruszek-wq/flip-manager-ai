# Profile text without DOM post anchors — 0.5.124

The 6 December 0.5.123 phone reports show PROFILE_IDENTITY_NOT_CONFIRMED (reason4) for both configured profiles, despite one structured root and one independently matching numeric root-author proof. Both reports have zero recognized DOM post links. Rendering is present; absent anchors prevent the existing author/post DOM join.

This revision accepts an exact structured root author/post pair when the feed has no recognized DOM post links. Numeric author ID must match the configured profile, the root permalink must match the same post, all owner aliases must be independently associated with that actor, current document/head restrictions remain, and a vanity document must also match the actor's explicit profile URL. Conflicting authors, comments, shares, unrelated URLs and foreign head owners stay rejected. Existing mismatched DOM-link checks remain strict.

Exact numeric-author structured messages may now become text-only rows even without a painted post card. Legacy URL-only structured records cannot use this path. Photos retain the existing DOM binding, geometry and native capture checks; no screenshot is inferred from the structured text. A text-only result remains honest about missing pictures.

Regression covers the missing-anchor path, both configured numeric profile IDs in a real Gecko fixture, a foreign author, zero unbound pixel capture, multiline price hydration, and existing photo/OCR behavior. Collector-core and the group reader are unchanged. Real private-profile success still requires a phone report from this version after installation as an update.
