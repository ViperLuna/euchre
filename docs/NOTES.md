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
