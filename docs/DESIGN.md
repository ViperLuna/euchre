# Euchre: Design

## Goals
Browser Euchre (4 players, 2 partnerships) playable vs bots and other humans. Hosted on GitHub Pages.

## Architecture
- **Engine**: pure deterministic TypeScript (deal, bid, trump, legal plays, tricks, scoring). No UI or network. Unit tested.
- **Multiplayer**: host-authoritative over WebRTC data channels. The host's browser runs the engine and sends each player their own view.
- **Signaling**: PeerJS public broker; room code = host peer id. Behind a `Transport` interface so it is swappable.
- **ICE**: Metered STUN/TURN (see NOTES.md). Credentials come from env / Actions secrets, never the repo.
- **Bots**: same Player interface as humans. Fill empty seats and take over for dropped players.
- **Stack**: Vite + TypeScript, Pages deploy via GitHub Actions.

## Rules (all in one `RuleSet`, chosen by the host in the lobby, locked at game start)
| Rule | Default |
|---|---|
| Points to win (5/7/10/11) | 10 |
| Going alone | on |
| Stick the dealer | on (off = redeal if all pass) |
| Euchred = 2 points to defenders | on |
| Alone and all 5 tricks = 4 points | on |
| Trump must be broken before it can be led | off (house rule) |
| Farmer's hand redeal | off |
| No-ace redeal | off |
| Defenders may go alone | off |

Deck: 24 cards (9-A). Left bower is trump. Presets: "Classic"; last-used rules remembered in the browser.

### Redeal and swap house rules (all off by default, host-set, locked at start)
- Farmer's hand: a hand of only 9s and 10s. Automatic redeal by the same dealer; the hand is turned up so everyone sees it.
- Ace no face (select): `any` = at least one ace and no K/Q/J; `one` = exactly one ace, rest 9s/10s; `offsuit` = like `one` and nothing in the turned-up card's suit (interpretation of "one ace, no trump face"; to be confirmed with Viper). Automatic redeal, hand turned up.
- Partner's Best: when a lone maker's partner sits out, maker hands partner one card, partner returns one (maker moves first, partner's card stays private).

### Trump must be broken (house rule)
You may not lead trump unless trump has been **broken** or your hand is **all trump**.
- Broken = any trump played on an earlier trick this hand (following or trumping in while void).
- Turn-up card and dealer pickup/discard do NOT break trump.
- Left bower counts as trump (leading it is restricted; playing it breaks trump).
- Only restricts leading. Following suit rules are unchanged.

## Table and UX decisions (from Viper)
- Targets: desktop and mobile equally. Felt-table look.
- Seats 1-4 clockwise. Host is always seat 4 on Team 2 (guests are invited). Team 1 = seats 1+3, Team 2 = seats 2+4.
- Each player sees themselves at the bottom of their own screen (table rotates per player).
- Starting dealer is random; deal rotates clockwise.
- Hand at the bottom: draggable, sortable by suit, rank, or "mine" (set automatically when a card is dragged).
- Audio: card movement sounds, narration, and a "ding" when it is your turn.
- Mobile: use Pointer Events (one path for mouse/touch). Reorder vs play gesture TBD (proposal: drag sideways = reorder,
  tap = select, tap again or flick up = play). Audio unlock needs a user tap (use the lobby Join button).
- Sort-mode rule (learned from Rummy): dragging a card only switches the sort to "mine" if it lands in a DIFFERENT slot.
  Dropped back in place = sort mode unchanged. Plus a small pixel threshold so a tap with finger wobble is not a drag.
- Viper's Rummy game already has working drag-to-reorder; if that repo is attached we reuse its approach.
- Pending Viper details: hand/drag design, narration format, sound assets.

## Layout and visuals (from Viper, collaborative)
- Single table view: felt table on top, your hand fixed at the bottom. No per-player screens.
- Other players shown as card-back fans + counts (name tag, dealer chip, going-alone marker, dimmed sit-out partner).
  Desktop: full fans. Mobile: setting "Show opponents' cards", default compact count badge; revisit after real-device test.
- Card flight: curved path toward center, slow ease-out, 360 (or 180) spin, lands in its own quadrant near center, never stacked.
  Landing offset + final tilt are random-looking but SEEDED (hash of hand/trick/seat) so all clients match; tilt capped ~12deg, always readable.
  Cosmetic only, never in game state. After a trick, cards sweep to the winner. "Last trick" peek button.
- Settings split. Table rules (host, locked at start). Personal (local): score style (numbers or traditional two-card keeper),
  opponent cards, hand sort, volume/mute.
- Card score keeper (personal setting, display only; hand scoring is identical at every target):
  5 pts = a single 5 with another card's BACK sliding to uncover pips; 7 pts = 3 + 4; 10 pts = 6 + 4; 11 pts = 6 + 5.
  Fallback to numbers if a target's keeper is not verified. Exact physical positions NOT yet confirmed:
  build clickable mock-ups (step through every score) and have Viper verify each before shipping.
- 5-point games are for speed rounds (round robins, quick games). Same rules otherwise.

- "In the barn" = a team is exactly 1 point from winning (9/10, 4/5, 6/7, 10/11). Standard feature, display + narration only.
  Each team has its own separate score spot. Numbers mode: a barn icon REPLACES that team's number (score implied = target-1);
  Card mode: small barn badge on that team's keeper (cards stay readable). Both teams can be in the barn at once.
  Card mode refinement (Viper): an extra 'barn card' (barn image instead of a normal face) slides in beside that team's keeper and
  flips face-up when the team enters the barn; it stays until the game ends. Art: Viper's image if supplied, else a drawn SVG placeholder.
  Narration: [team_N] + in_the_barn, played once when a team first enters the barn (optional if repetitive).

## Spectators and saves (from Viper)
- Spectator mode: (a) watch an all-bot game (pause, speed, optional show-all-hands); (b) join a live game by room code as a spectator.
  Live spectators get the same redacted view as players (no hands). Cap 3 spectators (Viper: it won't get big).
  Spectator may take a vacated seat: host prompt by default; host option in game prep 'Seat next spectator when a seat opens'
  (off by default = ask host; on = first spectator in line is seated automatically). Mid-hand takeover inherits that seat's hand.
- Saving: EVERY action autosaves (rules, seats, hands, current trick, scores, turn, shuffle/RNG state so a deal can't be re-rolled).
  Two slots per browser: one local (vs bots) and one online-hosted game. Host resumes on reload (reclaims same room code,
  retries ~40s then new code), holds human seats until they rejoin.
- Guests/spectators store only room code + name + seat token; auto-rejoin and receive a fresh view from the host.
- Host is the server: if the host never returns the game is paused for everyone. Saves are per-browser; add export/import save files.
- Saves are versioned and validated (reject corrupt/old saves gracefully).

## Online turn timer (from Viper)
- Host option in the online setup: Off / 20 / 30 / 45 (default) / 60 / 90 seconds per decision; locked once the room is open, saved with the online save.
- When a seated, connected player's clock runs out, the computer chooses for them (same bot logic as empty seats, host's bot skill). Everyone gets a toast.
- A player who times out and then still hasn't acted for a whole dealt hand (the next hand also times out) is marked "away": their clock drops to 8 s until they act, and the host gets a prompt: Replace with a bot (kicks them, a bot takes the seat) or Keep waiting. The automatic play of a last card doesn't count as acting.
- Seated players see a small countdown (top centre) on their own turn, red in the last 5 s. The host's own seat is never timed. Empty seats and dropped players keep the existing bot / 5 s grace behavior.

## Open questions
- Look and feel (default: clean felt table, mobile-first).
- Bot difficulty levels (default: one decent bot first).
- Chat/emotes.
