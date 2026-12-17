# Notes (shared scratchpad: Viper + Chloe)

## Networking
- Game traffic: WebRTC data channels, host-authoritative (host browser runs the engine, bots fill empty seats).
- Signaling: PeerJS public broker; room code = host peer id. Behind a `Transport` interface so it can be swapped.
- TURN/STUN fallback: **Metered** (free tier, 500 MB/month). Fixes the same-network multi-Chrome WebRTC failures.
  - Servers: stun.relay.metered.ca:80, global.relay.metered.ca on 80 / 80?tcp / 443 / turns 443?tcp.
  - Credentials are NOT stored in this public repo. Local: `.env.local` (gitignored). CI: GitHub Actions secrets
    `VITE_TURN_USERNAME` and `VITE_TURN_CREDENTIAL`.
  - Note: they still end up visible in the built JS (static site). Worst case someone burns the monthly quota.
    Rotate in the Metered dashboard if that ever happens, and set a usage alert there.

## Status
See DESIGN.md for rules and architecture. Waiting on: look and feel, bot difficulty, chat.

## Brummy reference (ViperLuna/Brummy, read-only reference; all work happens in this repo)
Reusable ideas: `src/net/` (PeerJS transport, host-authoritative session, per-seat private views, disconnect/rejoin, host resume),
`src/sounds.ts` + `src/audio.ts` + splash tap-to-start (audio unlock), sfx files (lift/down/shuffle), chat, PWA files,
deploy workflow, and its CLAUDE.md/ROADMAP.md habit of keeping notes in the repo.
- Brummy's drag code switches sort to "mine" after an 8px move. Euchre must only switch if the card lands in a DIFFERENT slot.
- Same Metered credential is already in Brummy's public repo; if quota is ever abused, rotate it and update both projects.
- Some home routers (e.g. Spectrum Security Shield) block WebRTC entirely; relay can't fix it. Players there may need mobile data.
- Narration is recorded mp3s keyed by id (Viper supplies files; we wire them).
- DECIDED (Viper): reuse Brummy's card sfx (lift_1-3, down_1-3, shuffle_1-4) copied into public/audio/sfx/. The turn 'ding' is synthesized in WebAudio (no asset).

## Narration scheme (decided with Viper)
- Stitched clips: [player_N] + [predicate] (+ optional suit/team clip). Seat numbers, not nicknames (names can't be spoken).
- NO "you" clip: TTS "You" came out with finished intonation and didn't stitch to predicates. Everyone is "Player N".
- Your own turn = the synthesized ding (+ highlighted seat). If a spoken "your turn" is ever wanted, record it as one full clip.
- Voice clips queue in order; trim silence tightly and add a small gap/overlap in code if sentences sound choppy.
- Exact clip list (ids + sentences) to be written once rules/events are final.

## Card keeper (in progress)
- `src/ui/keeper.ts` + `keeperData.ts` (solver-generated cover poses, tilt needed). Set 1: big card face-up bottom, small card face-down cover; set 2: cards square up, flip, big card face-up covers small. Preview: Settings → Preview card keeper.
- In the barn (target-1): both cards square up, flip face-down together, merge into one barn card (replaces the separate third card).
- Live: keepers sit in the top corners when Settings → Score display = Card keeper (Team 1 ♠ left, Team 2 ♥ right); HUD shows team labels only. Barn art = plain SVG barn.
- HUD scores now change only after hand-over narration finishes (`shownScores`, `whenQuiet()`), before the Next hand window.

## Multiplayer (built, needs a real two-device test)
- `src/net/transport.ts` (PeerJS `euchre-<CODE>` rooms + same-browser BroadcastChannel transport for tests, `?net=local`), `src/net/session.ts` (HostSession / GuestSession), `src/net/turnConfig.ts` (Metered creds from env only).
- Host browser runs the engine and is Player 4 (seat 3, Team 2). Guests sit at Player 2, 1, 3 (in that order, or tap "Sit here" in the lobby). Empty seats are bots. A dropped player gets 5 s grace, then a bot plays their turns until they return (same token, or same name from a new browser).
- Each person gets `publicView(state, seat)` + the events (the dealer's discard card is blanked for everyone else). Spectators get the null-viewer view. Guests rebuild a display-only GameState from the view (`stateFromView`), only their own hand is real.
- Spectators: cap 3. They ask for a seat; host approves/declines (floating prompt) or the host's "seat next spectator automatically" option seats the first in line (also fills a seat that opens when someone leaves on purpose).
- Saves (separate slots): `euchre.save.local` (solo), `euchre.save.online` (host: members+tokens+state, reopens the same room code on reload, newest of host/join save wins at boot), `euchre.join` (guest/spectator: code+name+token, auto-rejoin, 20 retries every 3 s).
- Export files: `{app:'euchre', format:1, kind:'solo'|'online', state, cfg | online:{hostName, level, guests:[{name,seat}]}}`. Loading an online file reopens a room; players rejoin by their old name. Wrong kind is refused with a clear message.
- Test helper: `?profile=x` gives a tab its own saves; `?net=local` uses BroadcastChannel instead of PeerJS (works across tabs of one browser).
- NOT verified here: real WebRTC through PeerJS + Metered (the sandbox can't reach them). First real test: host on PC, join on phone with mobile data.
- Not built yet: host-chosen seat swapping after the start, "defend alone"/farmer's hand/no-ace redeal.

## Chat (built)
- Online games only (host, guests, spectators). 200 chars, whitespace collapsed, 1 message per 0.4 s per person (host-enforced). Messages go guest -> host -> everybody (the sender's echo carries `mine`). Not saved; cleared when you leave the room. Seat colors: team 1 blue, team 2 orange, spectators grey.
- Keyboard bug (Brummy): the browser pans the page when the keyboard opens, and the top bar (with the chat button) stayed off-screen afterwards. Fixes, all in `src/ui/viewport.ts` + `src/ui/chat.ts`:
  1. The chat box is outside `#app`, `position: fixed`, anchored above the keyboard using `visualViewport` (`--vv-bottom`, `--vv-h`), and has its own close button.
  2. While the page is panned (`visualViewport.offsetTop > 0`) `#app` is translated down to follow the visible area, so the top bar is always on screen.
  3. When the keyboard goes away (input blur, close, viewport resize, orientation change) the transform is cleared and the scroll is reset to 0,0 several times over ~1 s (iOS reports the final size late).
  4. Input font-size is 16px so iOS doesn't zoom in on focus.
- Tested with a faked `visualViewport` (real keyboards cannot be tested in the sandbox): ask Viper to try it on a real phone.
- Chat bubbles: a speech bubble hangs off the speaker's name tag (lasts 2.8 s + 70 ms per character, max 9 s; tap to dismiss). Spectators have no seat, so they only get a toast.
- Turn glow: a gold glow along the screen edge on the side of whoever's turn it is (cards sit on top of it). On a turn change the old glow shrinks back into its edge and fades (0.5 s) while the new one grows out of its edge (0.65 s), at the same time; gentle pulse; reduced-motion = no pulse, instant.
- Off-turn dimming: any visible hand (yours, or revealed hands when spectating with hands shown) is greyed while it isn't that seat's turn, and stays grey during animations (no bright flashes); on your turn only the cards you can't legally play stay grey.
- Deck choreography: the deck stays in the middle through round 1 and the dealer's pick-up (the upcard flies into the dealer's hand). When the dealer discards, that card flies from the hand onto the deck and the whole deck slides off to the corner between the dealer and the next dealer. If nobody orders it up, the upcard turns face down (engine event `turnDown`) and then the deck slides off to the same corner, before round 2. A lone call with the dealer sitting out: deck leaves right after the order-up.
- Order-up animation: the upcard stays on the deck while "ordered it up" is announced, then (pickup event) flies into the dealer's hand: your own hand slot, an opponent's face-down hand (desktop), or toward the dealer's side of the screen and fading when opponents' cards are hidden (phones).
- Redeal animation (Farmer's hand / Ace no face / everyone passed): every card on the table is pulled into a pile in the middle (face-up cards flip over on the way), the pile then moves to the current dealer, collapses into the deck, and the normal deal starts from it. Done directly on the card elements (`Table.gatherToCenter / gatherToDealer / release`), driven by `App.gatherDeck()`.
- Phones: the picked-up upcard now stays fully visible while it travels to the dealer's side of the screen and only disappears once it arrives (before, it faded on the way).
- Teleporting cards fix: the table's ResizeObserver used to snap every card to its destination on ANY stage resize, including a 3 px change when the top bar's text changed height mid-hand, so the card just played appeared to teleport. Now only real resizes (>= 4 px wide or >= 24 px tall) snap; small shifts animate normally.
- Card keeper: when the score reaches the big card's number (6 of 6 for a 10-point game), the small card (4) flips face-up while swinging out toward the middle of the table (right on the left keeper, left on the right keeper), then slides UNDER the 6. From the next point on the 6 slides off to uncover the 4's pips. A jump past 6 does the flip-under first, then the slide-off.
- Hand sort by suit: trump goes far left, then the other suits alternate colours as far as the hand allows (the suit next to trump is never its own colour while the other colour is in the hand). Before this, trump clubs was followed by spades.
- Online turn timer: `HostSession.turnSecs` (host option, in lobby info and the online save), `Member.idleHand/away`, `noteTimedOut/noteActed`; `App.scheduleClock` (host runs the timeout and plays `botAction`), `renderAway` (host-only replace/keep prompt, `.awaybox`), `updateClock` (countdown pill `#turnclock`, uses `lobby.turnSecs` for guests). Guest auto-play of a last card is ignored as presence. NOTE: the host's own seat is not timed (it's the host's game; they can pause).
