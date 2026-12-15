# Final Third — Project Charter

## 1. Purpose

A browser football game that plays like the PlayStation-era *Pro Evolution Soccer* games: assisted tap passing, gauge through balls and lobs, charged shots, context-sensitive buttons that change meaning between attack and defence, and a side-on broadcast camera. Two people can play each other by one sending the other a link. Nothing needs installing.

## 2. What "plays like PES" means here

The target is the **feel of the controls and the shape of the match**, not a copy of the game. A literal "plays exactly like PES" cannot be met by this project (see §9, risk R1). The table below says what is matched, what is approximated and what is absent.

| Area | Status | Notes |
|---|---|---|
| Button scheme (✕ pass, ○ lob/cross, □ shoot, △ through, L1 switch, R1 sprint) | **Matched** | Same roles, keyboard and gamepad |
| Defending on the same buttons (✕ press, □ teammate pressure, ○ slide, △ keeper rush) | **Matched** | |
| Short pass has no gauge; gauge on shot, through ball and lob | **Matched** | A tap passes to the nearest teammate in the stick's direction; holding ✕ longer steps out to the next one (at 0.2 s, 0.42 s and 0.65 s), and a marker shows who it will go to. Pass pace is set from the distance and is firm: a 6 m pass leaves the foot at about 13 m/s, a 12 m one at 18 m/s |
| Assisted pass targeting | **Approximated** | Direction cone (tight first, then wider), ranked by distance; not PES's exact assist curves |
| Receiver locked onto the pass | **Matched** | The intended receiver moves to meet the ball and stays on its line. The stick moves him along that line: with the ball's direction to let it run on (up to about 6 m), against it to come short; sideways input is ignored |
| Through balls into space | **Approximated** | Played goal-side of the runner, 3–18 m ahead depending on the gauge (capped before the goal line); he runs onto it rather than checking back. If an opponent would reach that spot first or step into the ball's path, it is played shorter or angled away from him instead (35 options scored by who wins the race). Measured against a centre-back 9 m ahead in the runner's path: kept 12/12 at every gauge level (0/12 before). A defender 2 m beside the runner still cuts most of them out. Measured with the runner 14–16 m ahead: collected about 1 m and 8–9 m further upfield at no and half gauge; at full gauge the ball ran 18 m ahead into the back line and a defender got there first |
| Automatic goalkeeper | **Matched** | Positions, narrows the angle, comes for through balls, sweeps, saves and parries, distributes; △ still sends him out. Reaction about 0.2 s, reach up to about 3 m at full stretch |
| Defensive switching | **Matched** | Semi-manual: control moves by itself only when the opponent passes (to the defender nearest the man it is going to) or crosses (the cross lock); otherwise L1 switches. A ✕ held while pressing does nothing when let go after winning the ball: playing it needs a fresh press |
| Pressing and tackling | **Approximated** | Holding ✕ sets an intercept course a step goal-side of the carrier and puts in a standing tackle in reach; from behind he goes round the man instead. Slides are judged along the leg, and fouls come mainly from going through the man |
| Defending crosses | **Approximated** | On an opposition cross, control jumps to the defender who can get to where it comes down; he is driven to the first point he or the attacker can head it, goal-side, with the stick only nudging. Any button directs the header, otherwise he clears it. Other defenders stay goal-side of their men while it is in the air |
| Loose and bouncing balls | **Approximated** | Point the player you control at a loose ball (or leave the stick if he is closest) and he locks on, running to the first point he can take it at chest height or below and bringing it down. Measured against a rival chasing from the other side: 54 of 60 won with the stick pointed once, 58 of 60 with no input (20 and 10 before) |
| Back line and goal kicks | **Approximated** | The line steps up with the ball (about 20 m from goal with the ball 20–30 m out, 32 m with it 40–50 m out); at goal kicks centre-backs split wide at the box edge and nobody waits inside it |
| First-time passes and shots (press before the ball arrives) | **Matched** | Buffered action is fired on the first touch |
| Crosses | **Approximated** | From the wide quarters by the byline, ○ always crosses into the box whatever the stick says. A short press aims at the near post, a long one at the back post, and the ball is aimed at the teammate best placed for that zone. The crosser's passing sets how far off it lands: about 4.5 m from his man for a 90-rated crosser, 9 m for a 55 |
| Finishing cone | **Approximated** | While □ is held the stick aims the shot across the goal mouth (straight at goal = middle, 40° or more either way = just inside a post) and the player keeps running the way he was going; a crosshair on the goal shows the aim |
| Broadcast camera | **Approximated** | 2D canvas with real perspective projection; no 3D models |
| Player animation | **Approximated (basic)** | Jointed figures (hips, knees, elbows) posed in 3D and projected through the camera: speed-based gait, arm swing, kick wind-up and follow-through, slides, dives, throw-ins; no motion capture or blending between moves |
| Pitch | **Approximated** | Mowing stripes to the boards, markings that foreshorten with distance, goalmouth wear, corner flags, four floodlight shadows per player |
| Physical contact, shielding | **Absent** | |
| Rules: throw-ins, corners, goal kicks, fouls, free kicks, penalties, offside, halves | **Matched (basic)** | No cards, no advantage, no VAR |
| CPU opponent (3 levels) | **Approximated** | Shape-based team AI with scored decisions; see §7 for its measured gaps |
| Tactics, substitutions, formations menu | **Absent** | Formations exist per club but cannot be changed in-game yet |
| Master League / Become a Legend / editing | **Out of scope** | |

## 3. Scope

**In (v1, built):**
- Quick match vs CPU: 28 fictional clubs, 3 difficulties, 4/6/10-minute matches. Also shipped as a single HTML file that runs offline with no install.
- Online 1v1 by link: create a match, share the URL, both pick clubs and ready up.
- Keyboard (two layouts), standard gamepads, and on-screen touch controls for phones and tablets.
- Procedural crowd and kick sounds (no audio files).
- Automated tests: simulation rules, determinism, input fuzzing, server rooms, reconnects.

**Out (v1):** accounts, matchmaking with strangers, rankings, leagues or cups as playable modes, tactics editor, substitutions, replays, 3D graphics, commentary audio, real licences.

## 4. Licensing approach

- **Club names** are blends of real towns and clubs (e.g. *Arsenford*, *Liverham*, *Mancaster Athletic*, *Tottenvale*). The **leagues are renamed and reshuffled**: the *Crown League* (20 English-style clubs) and *Continental Select* (8 European-style blends such as *Royal Madrelona*, *Bayerkusen*).
- **No crests, no real player names, no real kits' exact designs, no real sponsors, no PES/eFootball/Konami names or assets.** Players are generated from fictional name pools. Kits use plain colour patterns that only echo club colours.
- **The game's name, look, UI and code are original.** Game mechanics such as context-sensitive buttons or gauge shooting are not protected by copyright, but names, logos, art and trade dress are.
- **Residual risk (not legal advice):** names that are clearly recognisable blends of club trademarks still carry some trademark or passing-off risk, mainly if the game is sold, advertised or uses club colours prominently. The risk for a free, non-commercial hobby project is low but not zero. If it is ever commercialised, the names should be made more distinct and a lawyer consulted.

## 5. Architecture

```
final-third/
  shared/            Runs in both browser and Node — the single source of truth for the game
    constants.js     Pitch, physics, button and phase constants
    teams.js         Leagues, clubs, kits, generated squads
    protocol.js      Snapshot encode/decode for the network
    sim/
      match.js       Match state machine: phases, rules, cursor control, possession, restarts
      actions.js     Kicks, passes, crosses, shots, headers, tackles
      ai.js          Team shape, off-ball runs, pressing, CPU decisions, goalkeeping
      physics.js     Ball flight, roll, bounce, spin, post/net collisions
      formations.js  4-3-3, 4-2-3-1, 4-4-2
  server/            Node: static file server + WebSocket rooms (one dependency: ws)
  public/            Browser client: canvas renderer, input, audio, menus
  test/              node:test suites
  scripts/           Headless CPU-vs-CPU balance simulation
```

- **Fixed 60 Hz deterministic simulation** with a seeded RNG. The same code runs the offline game in the browser and the online game on the server.
- **No build step.** Plain ES modules are served as they are. `npm install && npm start` is the whole setup.

## 6. Online model

- **Server-authoritative.** Each client sends its controller state (stick plus buttons, with gauge power measured on the client and sent on release). The server runs the match and sends a snapshot to both players 30 times a second.
- **Clients render about 80 ms in the past** and interpolate between snapshots, so movement is smooth at the cost of a little input delay.
- **Rooms** are identified by a 6-character code in the URL (`?room=ABC123`). Seat tokens live in the browser tab, so a reload or a dropped connection reclaims the same seat. The match pauses for up to 90 seconds while a player is away. A third visitor is refused.
- **Trade-off:** there is no client-side prediction. On a 100 ms round trip a button press shows on screen roughly 200 ms later: 50 ms up, up to 33 ms waiting for the next snapshot, 50 ms down, plus the 83 ms interpolation delay. That figure is worked out from the design, not measured on a real network. This is good enough for casual play and noticeably laggier than local play. Rollback netcode is the upgrade path (§8).
- **Hosting:** online play needs the Node server reachable by both players: a host such as Render, Railway or Fly.io, or a tunnel from your own machine. A static host (GitHub Pages) can serve the vs-CPU game only.

## 7. Success criteria and current measurements

Measured with `npm run simulate` (CPU-vs-CPU, 6 minutes, Professional; 10 matches unless noted) and `npm test`:

| Criterion | Target | Now | Status |
|---|---|---|---|
| Simulation never produces invalid state under random input | 0 failures | 0 (fuzz test, 4 seeds) | Met |
| Same seed + inputs → same match | Identical | Identical | Met |
| Goals per match | 2–4 | 4.0 over 40 matches | Met, at the top of the range (CPU shots carry extra spread to hold it there; 10-match runs vary by about ±0.7) |
| Human finishing, unpressured, keeper only | Placed shots beat the keeper sometimes | 59 of 150 (39%): 60% from 12 m central, 37% from 16 m, 13% from 20 m | Met; was 7 of 150 (5%) |
| Pass completion (CPU) | 75–85% | 62% overall (the split by pass type was not re-measured this round) | **Not met** |
| Shots on target ratio | 30–45% | 52% (7.5 of 14.4, 40 matches) | **Not met**: shooters still miss too little |
| Corners per match | 6–10 | 1.1 | **Not met** |
| Offsides per match (CPU) | 1–4 | 0.6 | **Not met**: CPU rarely plays offside passes, and its runners rarely stray |
| Control behaviour (pass targeting by hold, receiver lock and movement, through-ball lead and avoidance, finishing cone, crosses, pressing, bouncing-ball control, cross lock, back line, goal-kick shape, auto-switch, automatic keeper) | Covered by tests | 23 tests in `test/control.test.js`, plus semi-manual switching, fresh press after winning the ball, loose-ball lock-on and pass pace | Met |
| Online: two browsers can play, reconnect, third player refused | Works | Works (automated + manual browser test) | Met locally; **not yet tested over the internet** |
| Runs in a current browser with no console errors | Yes | Yes (headless Chromium, desktop and emulated phones) | Met; real Firefox/Safari and real phones **untested** |
| Frame cost of the renderer | Under 16 ms | 9 ms at 1280×720 in software-rendered headless Chromium (was 6.6 ms before the new figures and pitch); GPU-accelerated browsers not measured | Met on that test; slower machines untested |

The "Not met" rows are tuning work, not architecture problems. They are the first items in the roadmap.

## 8. Roadmap

1. **Balance pass**: pass completion, shot accuracy, corners from blocked shots and clearances, CPU offside runs. Gate each change on `npm run simulate` numbers.
2. **Playtesting with people**: the only real test of "feels like PES". Log sessions, collect complaints on passing assist and shooting.
3. **Feel**: shielding, body contact, more dribble touches (feints with the right stick or a modifier), manual pass modifier.
4. **Match options**: formation and mentality picker, substitutions, cards and advantage.
5. **Netcode**: client-side prediction for the controlled player, then full rollback if lag complaints persist.
6. **Modes**: league table and cup using the fictional leagues; local 2-player on one keyboard/two pads.
7. **Presentation**: closer camera option, motion blending between poses, replays, crowd reactions, commentary captions.

## 9. Risks

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| R1 | "Exactly like PES" expectation is unachievable: PES has 3D animation blending, motion capture and 25+ years of tuning | Certain | High | Define "like PES" as the control scheme and match flow (§2); judge by playtests, not by visual parity |
| R2 | Trademark / passing-off complaint over recognisable club names or colours | Low (non-commercial) | Medium | Fictional names, no crests or players; rename if commercialised or if asked |
| R3 | Online lag feels bad on long distances | Medium | Medium | Host near players; add prediction (§8.5) |
| R4 | Single server process limits concurrent matches | Low at hobby scale | Low | Room cap (200); one sim costs ~1/400 of a CPU core, so a small instance handles dozens of matches (inference from simulate speed) |
| R5 | CPU AI is exploitable (repeatable goal patterns) | Likely | Medium | Playtests; add difficulty-specific counter-behaviour |
| R6 | Browser compatibility (Safari audio, gamepad differences) | Medium | Low | Test matrix before sharing widely |

## 10. Decisions made

- **2D canvas with perspective, not WebGL/3D**: keeps the project dependency-free and lets effort go into the feel of play. It costs visual fidelity.
- **Server-authoritative instead of peer-to-peer**: simpler, no cheating by editing the client, and works through any firewall. It costs input latency and needs a running server.
- **Single shared simulation**: offline and online use identical rules and physics, so a fix in one fixes both.
- **No framework, no bundler**: anyone can read and change the code with a text editor.
