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

### Trump must be broken (house rule)
You may not lead trump unless trump has been **broken** or your hand is **all trump**.
- Broken = any trump played on an earlier trick this hand (following or trumping in while void).
- Turn-up card and dealer pickup/discard do NOT break trump.
- Left bower counts as trump (leading it is restricted; playing it breaks trump).
- Only restricts leading. Following suit rules are unchanged.

## Open questions
- Look and feel (default: clean felt table, mobile-first).
- Bot difficulty levels (default: one decent bot first).
- Chat/emotes.
