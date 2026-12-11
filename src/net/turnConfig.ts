/**
 * Relay (TURN) servers from Metered's free plan, used when two devices can't reach each other directly.
 * The credentials are NEVER committed: they come from `.env.local` (local) or GitHub Actions secrets (CI)
 * as VITE_TURN_USERNAME / VITE_TURN_CREDENTIAL. They do end up in the built JS (a static site can't hide them);
 * if usage ever looks odd, rotate the credential in the Metered dashboard.
 */
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const USER = env.VITE_TURN_USERNAME ?? '';
const PASS = env.VITE_TURN_CREDENTIAL ?? '';

export const RELAY_SERVERS: RTCIceServer[] =
  USER && PASS
    ? [
        { urls: 'stun:stun.relay.metered.ca:80' },
        ...['turn:global.relay.metered.ca:80', 'turn:global.relay.metered.ca:80?transport=tcp', 'turn:global.relay.metered.ca:443', 'turns:global.relay.metered.ca:443?transport=tcp']
          .map((urls) => ({ urls, username: USER, credential: PASS })),
      ]
    : [];
