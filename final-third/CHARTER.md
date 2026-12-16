# Final Third — Project Charter

## 1. Purpose

A browser football game that plays like the PlayStation-era *Pro Evolution Soccer* games: assisted tap passing, gauge through balls and lobs, charged shots, context-sensitive buttons that change meaning between attack and defence, and a side-on broadcast camera. Two people can play each other by one sending the other a link. Nothing needs installing.

## 2. What "plays like PES" means here

The target is the **feel of the controls and the shape of the match**, not a copy of the game. A literal "plays exactly like PES" cannot be met by this project (see §9, risk R1). The table below says what is matched, what is approximated and what is absent.

| Area | Status | Notes |
|---|---|---|
| Button scheme (✕ pass, ○ lob/cross, □ shoot, △ through, L1 switch, R1 sprint) | **Matched** | Same roles, keyboard and gamepad |
| Defending on the same buttons (✕ press, □ teammate pressure, ○ slide, △ keeper rush) | **Matched** | |
| Short pass has no gauge; gauge on shot, through ball and lob | **Matched** | Gauges fill in 0.7 s for shots and lobs and 0.65 s for through balls (1.0, 0.95 and 0.85 s before). A tap passes to the nearest teammate in the stick's direction; holding ✕ longer steps out to the next one (at 0.2 s, 0.42 s and 0.65 s), and a marker shows who it will go to. Pass pace is set from the distance and is firm: an 8 m pass leaves the foot at about 18.5 m/s, 12 m at 21.5, 16 m at 25. The passer's opponents react to a pass about 0.38 s after it is played, and a quick ball is harder to stick a foot on. Measured with passes to a random teammate 0.5 s after getting the ball: 78% of passes under 10 m arrive (62% before this round), 86% of 10–18 m (83%), 81% overall (74%) |
| Assisted pass targeting | **Approximated** | Direction cone (tight first, then wider), ranked by distance; not PES's exact assist curves |
| Receiver locked onto the pass | **Matched** | The intended receiver moves to meet the ball and stays on its line. The stick moves him along that line: with the ball's direction to let it run on (up to about 6 m), against it to come short; sideways input is ignored |
| Through balls into space | **Approximated** | Into the runner's path for him to run onto: along his line if he's moving (turned toward goal if he's going backwards), goal-side if he's standing. Measured on a 45° diagonal run: 6° off his line on average (42° before, when it always went goal-side). Up to 80% of the gauge sets the lead, 3 m (a tap: into his feet as he sets off) to 18 m (a race in behind); a white mark on the gauge shows 80%. Past it the ball is overhit: up to 10 m further and 4 m/s quicker, wilder, and the passer stops steering it round defenders. If an opponent would reach the spot first or step into the ball's path, a shorter or angled spot is chosen (35 options scored by who wins the race), weighted by the passer's passing. Passing also sets how far off the spot it ends up. Measured on a runner 8 m ahead with nobody near: at 60% gauge the spread is 0.6 m for a 95-rated passer and 3.6 m long by 1.9 m wide for a 55; at full gauge 2.2 m and 13 m by 7.5 m, kept 22/24 and 17/24. A tap with the stick at a man level with you plays it 4.5 m in front of him, 12/12 kept. Always quicker off the foot than ✕ to the same runner, but never so hard that, if he doesn't get to it, it would run out of play: the pace is capped to stop it about 1.5 m short of the line it's heading for. Measured on sideways balls to a wide man (passer central, man 18–27 m across, standing, running forward or running toward the line; 10 each at a tap, 40% and 75% gauge): none ran out (up to 6 in 10 did before), and kept 203 of 240 across two heights of defensive line (162 before). The cap covers the touchlines only: toward the byline, the runner instead won't let a ball run past him to a meeting point the keeper would reach first, and stretches a little further (0.2 m) for a ball meant for him. Through the middle to a striker on the last line (3 layouts, tap/45%/75% gauge, 10 each): the keeper collected 5 of 90 (27 of 90 last round, when the cap also covered the byline, which slowed central balls), the striker kept 80 (53). The weak spot: a winger running forward with a CPU defender about 12 m from the spot, kept 2–3 in 10 at 40% gauge and above, since the held-back ball arrives after he's run past. Kept 12/12 below 80% against a centre-back 9 m ahead in line, 5 m ahead and 3 m across, and two centre-backs; with one level with the runner 2 m across, 12/12 at 60% (10/12 for a 50-rated passer), 11/12 at 80%, 8/12 overhit |
| Chipped through ball (L1 + △) | **Approximated** | Lofted over the top to drop into the runner's path, with backspin so it sits up when it lands. The arc is as flat as it can be while clearing anyone near its path, and the spot is picked by who can get to the ball on its way down: defenders from head height, the runner at chest height or below. Measured: over a man 7 m in front of the passer, chipped 12/12 kept (along the ground, which goes round him, 12/12); runner level with a flat back three, chipped 9/12 kept, along the ground 2/12 |
| Automatic goalkeeper | **Matched** | Positions, narrows the angle, comes for through balls, sweeps, saves and parries, distributes; △ still sends him out. Reaction about 0.2 s, reach up to about 3 m at full stretch. On a shot he sets square to the ball and shuffles across (about 2.5–3 m/s), then dives only in the last 0.3–0.48 s: low shots skim along the ground at about 0.5 m, high ones are a leap at about 60° with both arms up, angled a little forward toward the ball, then he lands on his side. Measured over 10 CPU matches: he leaves his feet on average 0.33 s before the ball arrives (at most 0.48 s; up to 1.8 s before, with a 3 s slide, last round) A striker dribbling into the box gets charged whether or not defenders are around him (it used to need a clear run), and once he's close the keeper goes down at his feet: a low dive that gathers the ball if he gets a hand to it (his keeping against the striker's dribbling, easier against a slow touch) or pushes it loose. Measured, a striker walking in from 30 m with nobody else near: keeper got it 19/20, walked in 1/20 (4/20 before) |
| Directed through balls | **Matched** | With two or more runners, the stick picks which one △ goes in front of: the nearest in its direction, judged on where each will be 0.6 s later, preferring men already running forward. A marker shows the choice while △ is held. Measured with two runners 10–20 m apart in 5 layouts, stick toward each in turn: it went to the one pointed at 10/10 (8/10 before) |
| One-two (L1 + ✕) | **Approximated** | Hold L1 as you release ✕: once the ball leaves his foot the passer sprints about 18 m upfield for 2 s for the return. If no pass comes back in that time he stops and rejoins the shape. Measured: over 8 m forward in the 2 s, under 4 m more in the next 1.5 s |
| Knock-on (right stick) | **Approximated** | A flick of the right stick (keyboard: arrow keys on the WASD layout, I J K L on the arrows layout; phone: ⇥) pushes the ball that way: a soft touch that dies quickly on the grass (it carries extra drag until someone touches it), paced so it's at most about 1.5 m ahead from a standing start and 2.3 m at a sprint; a poorer dribbler's touch is wilder in length and direction. Without the ball at his feet he runs at full sprint (dribbling caps him at about 93%) plus an 8% burst for 0.9 s. Until he's back on it the ball is loose and any defender can take it. Measured: back at his feet after 1.1 s on average, ball up to 2.2 m ahead, 22.3 m covered in 3 s against 21.0 m dribbling; with a defender 6 m ahead and 4 m across he keeps it 9/12, knocked straight at one 10 m ahead 0/12. CPU players don't use it |
| Defensive switching | **Matched** | Semi-manual: control moves by itself only when the opponent passes (to the defender nearest the man it is going to) or crosses (the cross lock); otherwise L1 switches. A ✕ held while pressing does nothing when let go after winning the ball: playing it needs a fresh press |
| Pressing and tackling | **Approximated** | Holding ✕ sets an intercept course a step goal-side of the carrier and puts in a standing tackle in reach; from behind he goes round the man instead. Slides are judged along the leg, and fouls come mainly from going through the man. A man standing on the ball is easier to dispossess, each failed challenge on the same man makes the next likelier, and the tackler's defending against the carrier's dribbling counts for less than it did (a forward pressing a skilful dribbler was winning about 13% of attempts). CPU against a human standing still: dispossessed 40/40, median 0.8 s once closed down, longest 3.3 s (1.4 s and 11.4 s before, with one 15 s run won by nobody). Tackling a moving dribbler, for either side, is unchanged. Against a human on the ball, the CPU presser now closes down the way a human holding ✕ does: to where you're going, a step goal-side, round you rather than through you, and only challenges from in front or the side. Measured, walking the ball straight at goal from kick-off: tackled 12/12 at Professional and Legend, no fouls (it was 6 tackles and 6 fouls at Professional; 18 of 33 challenges came from behind). Sprinting: tackled or kept out by the keeper every time, no goals, but at Legend 6/12 runs end in a foul, mostly slide tackles on a sprinting man. CPU carriers are still chased straight at the ball: their dribbling doesn't know how to take on a man jockeying in front, and with goal-side pressing CPU-v-CPU games stalled into sideways passing (1.7 goals a match) |
| Defending crosses and long balls | **Approximated** | On an opposition cross, or a lofted pass to a man one of your players is within 7 m of, control jumps to the defender who can get to where it comes down; he is driven to the first point he or the attacker can head it, goal-side, with the stick only nudging, and the attacker goes up for it too. Any button directs the header; with none he takes it down on his chest or thigh, or cushions it down to himself if it's above about 1.75 m, and nobody on your side heads it away on his own (in 6 matches with no input: 0 headed away, 47 last round). A CPU side still heads clear in its own box and heads for goal from a cross into yours; elsewhere it takes the ball down too. Challenges in the air (from up to 2 m apart) are won on aerial ability (65%) and strength (35%), plus a little for getting there first. A new aerial rating (high for centre-backs and strikers, low for wingers) also sets how high a player can head. Measured on a long ball to a striker with your centre-back goal-side, no input: defender wins 31/40 when he is the stronger in the air (88 aerial v 55), 23/40 when even, 15/40 when weaker; 0/40 in every case last round (he didn't go for it). Other defenders stay goal-side of their men while a cross is in the air |
| Loose and bouncing balls | **Approximated** | Point the player you control at a loose ball (or leave the stick if he is closest) and he locks on, running to the first point he can take it at chest height or below and bringing it down. With the stick left alone he also goes for an opponent's pass he can reach before its man (stray or under-hit), and always when he is your team's nearest to it. Measured against a rival chasing from the other side: 54 of 60 won with the stick pointed once, 58 of 60 with no input. In 6 matches with no input, moments where your player was nearest a loose ball and stood still: 0 (3 before, all opponent passes) |
| Back line and goal kicks | **Approximated** | The line steps up with the ball (about 20 m from goal with the ball 20–30 m out, 32 m with it 40–50 m out); at goal kicks centre-backs split wide at the box edge and nobody waits inside it. Out of possession the line now sits higher: about 18 m from goal with the ball 21 m out, 37 m with it on halfway (it was 12 m and 31 m). Your teammate nearest the ball (when you're controlling someone else) used to jockey 2.2 m off the man and rarely challenge; outside your own third he now closes down from the front as the CPU does to you and challenges, with a second man covering 3.5 m behind, and inside it he gets tight goal-side. Measured with you idle: CPU carriers pressed within 3 m 12% of the time in midfield (3% before), 54% 20–35 m from goal (35%); a CPU midfielder on the ball with your man 8 m off, closed down within tackling range 8/8 (0/8). I tried also squeezing the midfield toward the ball: it didn't raise the pressure and cut your pass completion from 85% to 78%, so it isn't in. CPU goal kicks go short only to a man who's free with a clear lane (the same test the keeper uses in open play), otherwise long to whoever has the most room where it lands and the edge in the air over the nearest opponent. CPU lofted passes in open play are held back when a defender within about 10 m would get across to contest them. Measured with you chasing the ball: CPU goal kicks kept 28/30 (4/30 before, mostly a 37 m ground pass to a full-back past your forward); after a CPU kick-off, 6 of 96 passes in the first 8 s went straight to you (10 of 89 before) and you won it back 7 times in 30 (14); CPU lofted passes lost 46% (67%) |
| First-time passes and shots (press before the ball arrives) | **Matched** | Buffered action is fired on the first touch |
| Crosses and corners | **Approximated** | From the wide quarters by the byline, ○ always crosses into the box whatever the stick says. A short press aims at the near post, a long one at the back post, and the ball is aimed at the teammate best placed for that zone. A reticle on the grass shows where it is aimed, labelled NEAR POST or BACK POST, and switches as the hold passes halfway: at corners all the time, elsewhere while ○ is held. The crosser's passing sets how far off it lands: about 4.5 m from his man for a 90-rated crosser, 9 m for a 55; a 97-rated crosser lands within 1.6 m of the reticle on average. Near post is about 4.5 m out and 3 m from the near post; back post is 5.5 m out, 5.5 m past the far post. The pull toward a teammate is capped at 3 m so the two never merge (they had been only 5–6 m apart, which read as near post either way). Corners measured: short press lands at y +1.5 to +4.9, long press at −3.5 to −5.5; in the browser at either flag, short 150 ms and long 800 ms holds land 7–9 m apart. The man the cross or a headed pass is meant for runs to where it comes down, as with a pass |
| Finishing cone | **Approximated** | While □ is held the stick aims the shot across the goal mouth (straight at goal = middle, 40° or more either way = just inside a post) and the player keeps running the way he was going; a crosshair on the goal shows the aim |
| Broadcast camera | **Approximated** | 2D canvas with real perspective projection; no 3D models |
| Player animation | **Approximated (basic)** | Jointed figures (hips, knees, elbows) posed in 3D and projected through the camera: speed-based gait, arm swing, kick wind-up and follow-through, slides, keeper set stance and dives in stages (push-off, roll out, land), throw-ins. Headers: players under a dropping ball take off about 0.3 s before it arrives (dip, spring, back arched) and nod through it; measured, 376 of 460 headers met in a jump already under way, contact on average at 54% of the jump (peak at 58%). The scorer's celebration runs, arms out, then slows with a fist up. A ball taken travels into the feet or the keeper's hands over up to 0.25 s, never more than 0.3 m a frame beyond the player's own movement (catches had snapped up to 1.1 m in one frame); in a diving catch it sits in his hands out to the side. No motion capture or blending between moves |
| Pitch | **Approximated** | Mowing stripes to the boards, markings that foreshorten with distance, goalmouth wear, corner flags, four floodlight shadows per player |
| Physical contact, shielding | **Absent** | |
| Rules: throw-ins, corners, goal kicks, fouls, free kicks, penalties, offside, halves | **Matched (basic)** | No cards, no advantage, no VAR. Offside is not given for 4 s after a corner or throw-in (until someone controls the ball), and an offside flag lapses if the play hasn't reached him within 3 s. The first is stricter than the laws, which would still judge a flick-on from a corner. Half and full time wait: a penalty awarded as time runs out is always taken and played out, and with time up the whistle holds while the ball is in either box, a shot or cross is in the air, or a side has it in its final third, until the ball is cleared from there or goes dead (at most about two extra game minutes, a penalty excepted). Measured: penalty awarded with 1 s left, taken before half time 10/10 (0/10 before); over 30 matches, 1 of 57 period endings came with a side on the ball in its final third (11 of 60 before); the rest that ended near a box came as the ball crossed the box edge or the goal line |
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
| Goals per match | 2–4 | 3.0 over 40 matches | Met |
| Human finishing, unpressured, keeper only | Placed shots beat the keeper sometimes | 59 of 150 (39%): 60% from 12 m central, 37% from 16 m, 13% from 20 m | Met; was 7 of 150 (5%) |
| Pass completion (CPU) | 75–85% | 79% overall (40 matches), up from 67% now that the CPU holds back contested lofted passes | Met |
| Shots on target ratio | 30–45% | 49% (7.8 of 16.0, 40 matches) | **Not met**: shooters still miss too little |
| Corners per match | 6–10 | 0.7 | **Not met** |
| Offsides per match (CPU) | 1–4 | 0.4 | **Not met**: CPU rarely plays offside passes, and its runners rarely stray |
| Control behaviour (pass targeting by hold, receiver lock and movement, through-ball lead, pace and avoidance, finishing cone, crosses and the cross reticle, pressing, bouncing-ball control, cross and long-ball lock, aerial duels, back line, goal-kick shape, auto-switch, automatic keeper and late dive, corner zones, set-piece offside, directed through balls, L1 one-two, header receiver lock, ball into the feet, tackling a stationary carrier, through ball into the runner's path, overhit and passing accuracy, chipped through ball, CPU pressing from the front, keeper smother, taking high balls down, CPU goal kicks) | Covered by tests | 47 tests in `test/control.test.js` (whistle timing, sideways and central through balls, teammate pressing, knock-on included) | Met |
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
