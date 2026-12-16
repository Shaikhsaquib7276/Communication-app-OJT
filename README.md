# Huddle — real-time communication OJT

A four-person meeting app with a device lobby, private invitations, camera and microphone toggles, screen presentation, raised hands, participant list, text chat, file attachments, collaborative drawing, undo, host clear and PNG export.

## Run on Windows

Install Node.js 22.13 or newer and MongoDB Community Server. Start the MongoDB Windows service. Compass alone is a database viewer. From PowerShell in the project root run

```powershell
npm ci
npm start
```

Open http://localhost:3000 in Chrome or Edge. No cloud credentials or bundler are required. The server uses mongodb://127.0.0.1:27017/huddle by default. If you change the port, use that port in the browser too.

1. Register with a name, email and password of 10 or more characters.
2. Create a meeting, check devices and copy the invite. Joining with devices off is supported.
3. Open the link in an InPrivate or Incognito window on this computer. Register a different account and click **Join with code**. One account can have one live connection per room.
4. Join both participants. Use headphones or mute one mic to avoid echo. Select the pen to draw and open the whiteboard on both clients. Strokes sync when released. The host can clear the board.
5. Select the monitor to replace your video with your screen. Stop sharing to restore the previous camera state. System audio is excluded. Files up to 5 MB are sent through the server and downloaded as attachments.
6. Leave and open a recent room to see its saved history. Sign out on the meeting hub.

## Configuration and Atlas

Copy .env.example to .env for overrides. Keep .env and .huddle-key private. Local startup generates .huddle-key once. Back up this file separately from the database. Losing the key makes encrypted history unreadable.

For a new Atlas database, create a database user, allow access from the backend IP, and set MONGODB_URI in .env to your Atlas driver URI with the database name. Percent-encode credentials. Restart the server.

```dotenv
MONGODB_URI=mongodb+srv://USER:PASSWORD@CLUSTER/huddle?retryWrites=true&w=majority
```

Changing the connection string connects to a different database. To retain existing data, migrate the local huddle database separately and use the original key. Set DATA_KEY to the 64 hexadecimal characters from .huddle-key when moving the server.

## Design and privacy

- The approved design uses HTML, CSS and browser JavaScript served by Express. Socket.IO over WebSocket carries signaling, presence and collaboration events. A direct WebRTC mesh with fixed audio/video transceivers avoids a separate media service for these small rooms.
- MongoDB stores users, sessions, rooms and events. Passwords use scrypt with a random salt. The browser receives an HttpOnly cookie. Session tokens are hashed in MongoDB and expire after seven days.
- The server encrypts message bodies, drawings, file names and file bytes with AES-256-GCM. Account details, membership, room titles and event metadata remain readable. WebRTC encrypts media in transit. Collaboration data is readable by the application server. Local HTTP is for loopback development only.
- A room code is an invitation. Every signed-in account that redeems it becomes a member and can read the history, including when four people are already on the call. Leaving keeps membership. There is no link revocation or waiting room. Create a new room when the audience changes.
- The client restores the latest 100 messages, 100 files and 300 strokes on join. Older records remain stored until deleted. No automatic archival, malware scanning or storage quota is included. Use trusted test files.

## Remote meetings

Localhost links work only on the same machine. Atlas does not host the app. For remote access run one persistent Node instance behind HTTPS with WebSocket upgrades, NODE_ENV=production, PUBLIC_ORIGIN set to the exact HTTPS origin without a path, MONGODB_URI and a stable DATA_KEY. Use an HTTPS reverse proxy that enforces request limits. The client uses Google STUN by default. Some networks require a TURN relay. Set TURN_URL, TURN_USERNAME and TURN_PASSWORD together. TURN credentials are sent to participants, so use scoped credentials and rotate them. For wider deployment add short-lived TURN credentials, invitation revocation, storage quotas and file scanning. Consider an SFU for larger rooms.

## Testing

Run npm test with local MongoDB running and port 39185 free. The test creates and removes a uniquely named database on localhost. TEST_MONGODB_URI can override the local host and port, without a database or trailing slash. The tests cover authentication, room authorization, cross-account file access, chat, drawing, host controls, encrypted records, history and session logout.

For media QA try two independent browsers on different networks with headphones. Confirm both cameras, mute, screen sharing, leaving and reconnecting. A fifth participant should see a capacity message.
