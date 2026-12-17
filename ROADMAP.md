# Roadmap

## Done
- Rules engine (bidding, bowers, follow suit, going alone, stick the dealer, scoring, trump-must-be-broken house rule), 34 tests.
- Bots (easy/normal/hard) with soak tests (300 games, no illegal moves).
- Table UI: felt table, seats, hand fan with sort (suit/rank/mine), drag to reorder (only switches to "Mine" if the card lands in a new slot),
  tap-twice or drag-up to play, card flight with slow 360 spin and seeded landing, trick sweep, bidding controls, banners.
- Sounds: Brummy card sfx, synthesized turn ding, stitched narration queue (silent until clips exist).
- Autosave every action (local game), auto-resume on reload.
- Settings: opponent cards (auto/on/off), speed, sound.

- Fixed: cards already on the table no longer re-pose when the 4th card lands (pose seeded by a display-side trick counter). Last card auto-plays.
- Fixed: watch mode with hands hidden drew the bottom seat's card backs on top of Player 3's; hide/show now flips cards in place.

## Next
1. [built, needs a real two-device test] Online multiplayer: PeerJS + Metered TURN, host = Player 4 / Team 2, room codes, lobby, bots fill seats, disconnect/rejoin, host resume, separate save slots + export/import files.
2. [built, same test] Spectators (cap 3), seat requests with host approval or auto-seat option; watch-bots mode (done locally).
3. [done, awaiting Viper test] Score keeper as cards (5/7/10/11) + barn card; Settings → Score display.
4. ~~Chat~~ done (see docs/NOTES.md, "Chat").
5. House rules: farmer's hand, no-ace redeal, defend alone.
6. Last-trick peek, narration clips (see docs/NARRATION.md), PWA icons/manifest.

- [x] House rules: Farmer's hand, Ace no face (3 variants), Partner's Best (ace-no-face 'offsuit' wording to confirm).
- [x] Last-trick peek: ↶ button in the top bar (appears once a trick has been taken), shows the previous trick from your seat's view (you at the bottom), winner highlighted, leader marked.
- [x] Online turn timer (host option, default 45 s): computer plays for a timed-out player; after a whole hand idle the player is marked away (8 s clock) and the host can replace them with a bot. Needs a real multi-device test.
