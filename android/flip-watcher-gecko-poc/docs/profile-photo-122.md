# Profile and missing-photo evidence (0.5.122)

The 0.5.121 phone reports prove that both profiles failed independent ownership and that all detail attempts returned false. They do not prove which post/photo condition failed. Rendering frames alone do not prove that a feed has hydrated.

This revision repairs two compatibility gaps: profile ownership split across sections of the same root Story, and directly opened posts using a complete FeedUnit instead of article. Profiles may perform at most two short DOM scrolls on the same candidate document to reveal a lazy feed before independent ownership can be proved. This does not grant extraction or capture. A detail worker retries hydration on the same document/port within the existing per-post and source budgets. It never uses the requested URL as sufficient ownership proof.

## Profile failure evidence

`profileIdReason`: 4 = no independent author/post proof; 5 = conflicting head owner; 8 = document changed; 9 = visible password/login form; 10 = visible dialog. Other existing reasons retain their previous values.

The bounded numeric counters distinguish root cards, post links, independent author proofs, script blocks, parsed JSON, structured posts, conflicts, skipped oversized blocks, root heading authors, visible dialogs, password inputs, login forms and pre-identity warmup steps. No raw HTML, account names, input values or cookies are reported. Do not infer a login failure merely from zero cards or metadata.

## Detail outcome

`photoDetailReason1` through `3` describe each attempted post, in queue order. Zero means no attempt at that position, not success. The report includes total attempts/completions, frames, readiness duration, reader stage, image inventory and retry counts.

| Code | Evidence |
| --- | --- |
| 1 | Own image committed and copied |
| 2–8 | Invalid input, stopped context, navigation/load/crash/kill/port loss |
| 9–13 | Location/port/frame/DOM readiness timeout or login input |
| 14–17 | Reply timeout, invalid protocol, rejected context or reader error |
| 18–21 | Own post missing, mismatched row, image context or protocol rejected |
| 22–26 | No qualifying image, unloaded image, occlusion, missing capture acknowledgement or ambiguous ownership |
| 27–30 | No exact media data, no rendition, ownership filter rejection or failed copy |
| 32 | Optional worker exception (message is not exported) |
| 34–35 | Reader document hidden or unfocused |
| 81–85 | Per-post timeout at attach/readiness/post-read/image-read/copy stage |

A text-only post stays a valid text-only offer. A rejected or timed-out optional detail read does not erase the feed's text, fields or already captured photos. Cancellation still stops further work. The complete regular group report, including queue and capture timestamps, stays within the backend's 160-field contract.

Tests use local synthetic pages. Successful emulator tests do not establish that the private Facebook profiles are fixed; that requires the next real phone capture report after installing this version as an update.
