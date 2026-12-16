# Huddle • Communication OJT

Design phase. Open index.html directly in Chrome or Edge. The participant photos are synthetic. No device capture, network calls, real uploads or account creation occur in the demo.

## Proposed build

- React + Vite + TypeScript for the lobby, call and shared canvas. Start with four participants and test on two real networks before raising the cap.
- Express verifies Supabase Auth sessions and room membership before issuing scoped, short-lived LiveKit tokens. Keep provider secrets on the server.
- LiveKit WebRTC SFU for audio, video and screen tracks with TURN fallback. Use Socket.IO rooms for chat, hand raises and board strokes. Check permissions on every event, limit payloads and rate, acknowledge writes and resync on reconnect.
- PostgreSQL on Supabase for profiles, rooms, membership (room, user, role), messages, attachments and versioned board snapshots. Enforce row-level policies. Store file bytes in private Storage with size and type restrictions and time-limited download URLs.
- Require HTTPS/WSS and encrypted media transport. Verify at-rest encryption and retention settings before deployment. Media E2EE requires explicit key distribution and rotation. Server-readable chat, files and boards are outside that guarantee.

## Acceptance walkthrough

Check sign-in and lobby, mute before joining, invite a teammate, pin a speaker, chat, attach a file, sketch and undo, preview presentation mode and leave. For the live build also verify denied permissions, expired invitations, isolation between rooms and reconnection after network loss.
