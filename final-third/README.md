# Final Third

A browser football game with PES-style controls: tap passing, through balls, charged shots, an automatic keeper and a broadcast camera. You can play the CPU, or send a friend a link and play them online.

All clubs, players and leagues are fictional. See [CHARTER.md](CHARTER.md) for the project's goals, scope, licensing approach, architecture and roadmap.

## Play it

### 1. Right now, vs the CPU: one file, nothing to install

Download [`dist/final-third.html`](dist/final-third.html) (on GitHub: open it, then **Download raw file**) and double-click it. It opens in your browser and plays offline. Keyboard, gamepad or touch screen all work. This copy can't play online.

### 2. On your computer, with online play

1. Install [Node.js](https://nodejs.org/en/download) (the LTS version) if you don't have it.
2. Get the code: on GitHub, **Code → Download ZIP**, then unzip it.
3. Open the `final-third` folder and double-click the launcher for your system:
   - **Mac:** `start-mac.command`. The first time, macOS may block it as coming from an unidentified developer: right-click it, choose **Open**, then **Open** again.
   - **Windows:** `start-windows.bat`. If SmartScreen appears, choose **More info → Run anyway**.
   - **Linux:** `./start-linux.sh`
4. The first run installs the server (a few seconds), then the game opens in your browser. Keep the black window open while you play; close it to stop.

From a terminal it's `cd final-third && npm install && npm start`, then open http://localhost:3000. With port 3000 busy, the server moves to the next free port and prints the address. `PORT=8080 npm start` pins a port.

### 3. A permanent link to send friends

Host the server for free on [Render](https://render.com) (sign in with GitHub):

1. **New → Web Service**, pick this repository and the branch with the game.
2. Root directory `final-third`, build command `npm install --omit=dev`, start command `npm start`, instance type **Free**.
3. Deploy. Your game lives at `https://<name>.onrender.com`; online links you create there work for anyone.

The repository also has a `render.yaml`, so **New → Blueprint** sets the same thing up in one step from the default branch. Free Render services sleep after about 15 idle minutes, so the first visit after a break takes up to a minute to load.

## Play a friend online

1. Click **Play a friend online**. A match link appears (`…/?room=ABC123`).
2. Send the link. Your friend opens it, you both pick a club and press **Ready**.
3. If either of you reloads or drops, opening the same tab again reclaims your seat. The match waits up to 90 seconds.

Your friend has to be able to reach the server:

- **Hosted on Render (option 3):** any link works for anyone.
- **Running on your computer (option 2), same Wi-Fi:** the server window prints an address like `http://192.168.1.20:3000`. Your friend opens that, or you create the match from that address so the link uses it.
- **Running on your computer, friend elsewhere:** install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) and run `cloudflared tunnel --url http://localhost:3000` (or use `ngrok http 3000`). It prints a public HTTPS address. Open the game from that address so the links you share use it too.

## Controls

| Action | PlayStation pad | Keyboard (WASD layout) | Keyboard (Arrows layout) |
|---|---|---|---|
| Move | Left stick / d-pad | W A S D | Arrow keys |
| Short pass · *defending: press / tackle* | ✕ | K | S |
| Lob / cross · *defending: slide tackle* | ○ | L | D |
| Shoot · *defending: teammate pressure* | □ | J | A |
| Through ball · *with L1: chipped* · *defending: keeper rush* | △ | I | W |
| Switch player · *on the ball: tap to send the man you face on a run* · *with ✕: one-two* | L1 | U or Q | Q |
| Knock it ahead and run onto it | R stick flick | Arrow keys | I J K L |
| Sprint | R2 | Left Shift or Space | Left Shift |
| Chip shot (hold with shoot) | R1 | O | E |
| Pause | Options | Esc or P | Esc or P |

On a phone or tablet, on-screen controls appear during play: drag anywhere on the left half to move, use ✕ ○ □ △, L1, R2 (sprint), R1 (chip shot) and ⇥ (knock-on) on the right, and ❚❚ to pause. Hold the device sideways.

Tap ✕ to pass to the nearest teammate in the stick's direction; hold it a little longer to pick the next one further out (a marker shows who). The pace is set for you and the receiver comes to meet the ball; while it travels, push the stick the way the ball is going to let it run on, or toward it to come short. Hold ○, □ or △ to fill the gauge: it sets distance for lobs, how far ahead of the runner a through ball goes (it steers round defenders who'd get there first), and power and height for shots. While □ is held the stick aims the shot (a crosshair shows where) and your player keeps running his line. Hold R1 before you press shoot to chip the keeper (modifiers count only if they're already held when the button goes down): it goes over him and drops under the bar (soft for a gentle dink, harder toward the bar, too much and it's over). Pressing before the ball reaches you plays it first time. Through balls go into the runner's path, quicker than a normal pass, and he takes them in his stride; with more than one runner, point the stick at the one you want (a marker shows who). A tap plays it just in front of him; past the white mark on the gauge (80%) it's overhit. Better passers find the spot more precisely and steer it round defenders. Hold L1 before you press △ to chip it over the top. Flick the right stick (arrow keys on the keyboard, ⇥ on a phone) to knock the ball a couple of metres ahead and run onto it: you're quicker without it at your feet for that second, but it's loose and a defender can nip in. A through ball that would beat the runner is held back so it stops short of the touchline rather than running out. Tap L1 on the ball and the teammate you're facing (or pointing the stick at) makes a forward run (hold L1 to see who). Hold L1 before you press pass for a one-two: the passer sprints forward for 2 s for the return, then stops if it doesn't come. From wide near the byline ○ always crosses into the box: a short press for the near post, a long one for the back post, aimed at the teammate there; a reticle on the grass shows where (always at corners). The man a cross or headed pass is meant for runs to where it will drop. No offside is given straight from a corner or throw-in. Better crossers are more accurate. When you defend, switching is semi-manual: control jumps to the defender nearest the man an opponent passes to, and otherwise stays put until you press L1. Hold ✕ to close the carrier down and tackle; when you win it, letting go of ✕ doesn't pass, a fresh press does. The same goes for any button pressed while you didn't have the ball (□ for a third man, a challenge for a loose ball they last touched): it does nothing when let go, even if the ball comes loose near you; only a press for a pass from your own side carries over as a first-time kick. Any loose ball within about 8 m of your player, or one he's your side's nearest man to, he locks onto and runs down whatever the stick says (it only nudges him to the side), without running past it. Point him at an opposition pass going near him and he goes for that too. On an opposition cross, or a long ball to a man near one of yours, your defender runs to where it comes down, goal-side of the attacker, and goes up for it; aerial ability and strength decide who wins the header. Press any button to direct the header; leave it and he takes the ball down, or cushions it to himself if it's high. Nobody on your side heads it away on his own. The CPU closes you down from the front and its keeper comes out and goes down at your feet if you dribble into the box. The keeper is automatic; hold △ to rush him out. Xbox and other standard-mapped pads use the same positions (A = ✕, B = ○, X = □, Y = △, LB = L1, RB = R1, RT = R2).

## Develop

```bash
npm test             # simulation rules, determinism, input fuzzing, server rooms and reconnects
npm run simulate     # 10 CPU-vs-CPU matches with balance stats (goals, pass %, shots, set pieces)
npm run build        # rebuilds dist/final-third.html, the single-file vs-CPU game
```

- `shared/`: the match simulation. It is the same code in the browser (vs CPU) and on the server (online).
- `server/`: static file server and WebSocket rooms.
- `public/`: canvas renderer, input, audio and menus.

There is no build step: edit a file and reload.
