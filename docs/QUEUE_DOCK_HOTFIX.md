# 2.0.4-rc.1 – Queue Dock

Branch based on 2.0.3 Stable. No release until CI passes and the user verifies real Twitch events and OBS. International update is separate and will need this patch ported.

OBS: Docks → PSSA - Kolejka alertow. Auto resumes automatic playback. Manual pauses after the active alert. Select a pending alert and approve or skip; exactly one approved item plays, respecting the existing gap, overlay connection and acknowledgement. The pause remains active. No new DB schema; no second queue. A rejected or interrupted item can be selected again. Existing rule filtering and settings remain intact. The dock shows the first 25 pending entries, total count and current playback; the application retains the full queue controls. Existing Control Dock unchanged.

Actual Twitch event issue: test events intentionally bypass enabled/minimum/cooldown filters. Added warnings in rule editor and Studio; configuration exposes the most recent normalized Twitch alert and whether it entered the queue. EventSub lists rejected subscription types. This does not establish the cause of the user's actual incident without their live connection state and history. No scopes, credentials, or configured alert enable flags changed.

Regression tests: simulated EventSub notification to queue, filtered rules (existing tests), manual one-shot approval, gap, interruption, skipping stale pending IDs, authenticated pipe commands and background dock pause/resume. Native Qt panel still needs manual OBS verification.

Follow-up: default to docked Qt panels at registration, while preserving later OBS layout restoration and visibility. Added an explicit Save and enable action for disabled rules; never silently re-enable existing rules. Corrected the library smoke selector to use the save result in the footer instead of the earlier disabled-rule warning. Native OBS layout and live Twitch delivery still require manual verification.
