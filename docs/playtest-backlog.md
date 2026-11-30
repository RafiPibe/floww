# Floww playtest backlog

Small items from the frontend reviews that were left for the playtest pass. Each line names the task where it was found. The live site is https://floww-taupe.vercel.app.

- Task 1: review approved. minor (deferred): JSON-safe test vacuous; no Deeds Unbound / play-limit-reached hints tests; no staged-card-not-in-resolving test; toPlayerView doc comment
- Task 2: review approved. minor (deferred): duplicate react plugin in vitest web project (warning); styles.css duplicates theme hexes; add engines/.nvmrc Node >=22 (Task 12 Vercel); 
- Task 4: minor (deferred): lobby re-select race overwrites newer event; setup failures only reach console; findCurrentRoom throws offline; config error shows as server-error; messages: stale-version wording, wrong-status wording, drop "Please"; hidden-tab heartbeat throttle comment; redundant token listener
- Task 3: minor (deferred): duplicate title+aria-describedby on disabled card; tooltip not dismissable by Escape; Creeper word color near ink; shared action glyphs; badge overlaps icon on small cards; "a player" vs "another player"; Royal Favor/Alms tie wording; card data art field (design 9.4); art box 1.9:1 not 4:3
- Task 3: minor (deferred): Curse face omits "Potion stays"; long effect text 11px bold 4 lines tight; chariot least distinct icon; Plague "else the Plague" slightly ambiguous
- Task 4: minor (deferred): leave answered 'error' leaves channel in leaving state, later subscribe dead (harden release: teardown on non-ok); fake models only ok leave reply; "unsubscribing before setup" test vacuous (assert length 0)
- Task 5: minor (deferred): ErrorLine comment wrong (no live region kept); fieldset redundant radiogroup role; Lobby has no h1, no focus move on phase change; Enter in name field does nothing; stuck "Lighting the candles" when room row gone; store reset before old subscription cleanup; tests: no code-change/StrictMode cleanup test, Leave test does not assert stops, misleading test name
- Task 5: minor (deferred): "Offline" word may need dot layout check
- Task 6: minor (deferred): zoom focuses Play first; zoom repeats Keeper text; small felt cards clip text (Task 10); success clears unrelated notices; End turn tooltip guesses reason; log name matching on short names; no rematch subscription test; Enter test lacks no-dialog assert; redundant setGame
- Task 6: minor (deferred): stale release from timed-out reload can free busy during next move (check token); timer after unmount not cleared; focus effect clears played on unrelated view; End turn disables while focused; callFunction never settling keeps busy
- Task 7: minor (deferred): choose-cards headings generic (Royal Bounty order, Double Quest replace); Remove has no confirm; no hint when Remove refused because I am away; clock getSnapshot dev warning, claimed set unpruned, missing room id skips claim; assign pill overlaps flavour text, 0.7 opacity contrast; tests: Remove in-flight disable, claims across game change
- Task 7: minor (deferred): getSnapshot fresh serverNow before subscribe (dev warning); offline retry repeats setNotice every 2 s
- Task 8: minor (deferred): input-not-blocked test weak; tests for localStorage throw and game change during overlay; WinRise status announce may be skipped (use live region); :has() fallback; Double Quest raises both goals (winningGoal field?)
- Task 8: minor (deferred): liveStep.ts comment gives wrong reason for step 2 (real reason: one missed realtime event); nested A grows from 0.7 instead of sliding
- Task 9: minor (deferred): app smoke test accepts room-join or room-unreachable (mock findRoomByCode null)
- Task 9: minor (deferred): readEnvelopeError accepts any {error} body (require ok===false); in-flight beat reports after stop; prompt with no enabled buttons focuses Leave game first; online event clears banner while server down
- Task 10: minor (deferred): measure.ts covered check skips below-fold lines (note for Task 11); big hand starts with right card cut when scrolling; phone landscape scrolls (accepted)
- Task 10: minor (deferred): six fixture hand cards look cut at bottom edge (check at playtest); six fixture has zero headroom; opponents fill rows (less centred)
- Task 11: minor (deferred): turn count undercounted on fast changes; cleanup race; rematch data-game check
- Task 11: minor (deferred): undismissable notice with same text costs 20 s per stall
- Final review: minor (deferred to playtest): parallel off-turn answers false 409; callFunction no timeout; End turn disables while focused; other heading cases; duplicate react plugin warning; all other deferred minors per triage
- Final: parked: End Leave flash of removed message: Ruling: real and deferred to the playtest plan; lasts until the leave response (under a second), ends Home correctly, nothing downstream builds on it; no second fix wave by process
- Final: parked: reload wording "removed after being away" for a player who left on their own: Ruling: real and deferred to the playtest plan; proposed text "You are no longer in this game."
- Final: minor (deferred): Double Quest new Goal pops in without flight; Remove dialog stays open if target returns; auth 429 sign-in limit sentence
- E2E fix f8cfbae: review approved. minor (deferred): no committed DELETE-during-reselect test; text fallback in isChangesReady; comment why postgres_changes wait option not used
