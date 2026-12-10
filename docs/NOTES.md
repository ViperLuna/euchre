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
`src/sounds.ts` + `src/audio.ts` + splash tap-to-start (audio unlock), sfx files (lift/down/shuffle), chat, turn timer, PWA files,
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
