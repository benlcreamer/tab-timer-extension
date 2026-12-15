# Final Third

A browser football game with PES-style controls: gauge passing, through balls, charged shots and a broadcast camera. You can play the CPU, or send a friend a link and play them online.

All clubs, players and leagues are fictional. See [CHARTER.md](CHARTER.md) for the project's goals, scope, licensing approach, architecture and roadmap.

## Run it

Requires Node 18 or newer.

```bash
cd final-third
npm install
npm start          # http://localhost:3000
```

`PORT=8080 npm start` changes the port. `npm run dev` restarts the server when files change.

## Play a friend online

1. Click **Play a friend online**. A match link appears (`…/?room=ABC123`).
2. Send the link. Your friend opens it, you both pick a club and press **Ready**.
3. If either of you reloads or drops, opening the same tab again reclaims your seat. The match waits up to 90 seconds.

Your friend has to be able to reach the server, so `localhost` only works on your own machine. Options:

- **Same Wi-Fi:** share `http://<your-computer's-LAN-IP>:3000`.
- **Tunnel from your machine:** install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) and run `cloudflared tunnel --url http://localhost:3000` (or use `ngrok http 3000`). It prints a public HTTPS address. Open the game from that address so the links you share use it too.
- **Host it:** any Node host that supports WebSockets (Render, Railway, Fly.io…). Set the root directory to `final-third`, build command `npm install`, start command `npm start`. The server reads `PORT` from the environment.

The vs-CPU game also works on a static host: copy `shared/` into `public/shared/` and serve `public/`. Online play needs the Node server.

## Controls

| Action | PlayStation pad | Keyboard (WASD layout) | Keyboard (Arrows layout) |
|---|---|---|---|
| Move | Left stick / d-pad | W A S D | Arrow keys |
| Short pass · *defending: press / tackle* | ✕ | K | S |
| Lob / cross · *defending: slide tackle* | ○ | L | D |
| Shoot · *defending: teammate pressure* | □ | J | A |
| Through ball · *defending: keeper rush* | △ | I | W |
| Switch player | L1 | U or Q | Q |
| Sprint | R1 / R2 | O, Left Shift or Space | Left Shift or E |
| Pause | Options | Esc or P | Esc or P |

Hold a kick button to fill the gauge: it sets distance for passes and power and height for shots. Pressing before the ball reaches you plays it first time. Crosses go to the near post, the penalty spot or the far post depending on the gauge. Xbox and other standard-mapped pads use the same positions (A = ✕, B = ○, X = □, Y = △).

## Develop

```bash
npm test             # simulation rules, determinism, input fuzzing, server rooms and reconnects
npm run simulate     # 10 CPU-vs-CPU matches with balance stats (goals, pass %, shots, set pieces)
```

- `shared/`: the match simulation. It is the same code in the browser (vs CPU) and on the server (online).
- `server/`: static file server and WebSocket rooms.
- `public/`: canvas renderer, input, audio and menus.

There is no build step: edit a file and reload.
