// Headless CPU-vs-CPU matches for balancing and smoke-testing the engine.
// Usage: node scripts/simulate.js [matches=10] [minutes=6] [difficulty=1]
import { Match } from '../shared/sim/match.js';
import { PHASE } from '../shared/constants.js';
import { allTeams } from '../shared/teams.js';

const N = Number(process.argv[2] || 10);
const minutes = Number(process.argv[3] || 6);
const difficulty = Number(process.argv[4] ?? 1);
const teams = allTeams().map((t) => t.id);

const agg = { goals: 0, shots: 0, onTarget: 0, passes: 0, passesDone: 0, fouls: 0, corners: 0, offsides: 0, tackles: 0, ticks: 0 };
const phaseTicks = new Array(7).fill(0);
const restarts = {};
let nanCount = 0;
const t0 = Date.now();

for (let i = 0; i < N; i++) {
  const home = teams[(i * 7) % teams.length];
  let away = teams[(i * 11 + 3) % teams.length];
  if (away === home) away = teams[(i + 1) % teams.length];
  const m = new Match({ home, away, minutes, difficulty, humans: [false, false], seed: 1000 + i });
  let guard = 0;
  while (!m.finished && guard++ < minutes * 60 * 60 * 3) {
    m.events.length = 0;
    const ph = m.phase;
    m.step();
    phaseTicks[m.phase]++;
    if (m.phase === PHASE.DEAD && ph !== PHASE.DEAD) restarts[m.pendingRestart.type] = (restarts[m.pendingRestart.type] || 0) + 1;
    const b = m.ball;
    if (!Number.isFinite(b.x + b.y + b.z) || m.players.some((p) => !Number.isFinite(p.x + p.y))) { nanCount++; break; }
  }
  const s = m.summary();
  agg.ticks += m.tick;
  agg.goals += s.score[0] + s.score[1];
  for (const k of ['shots', 'onTarget', 'passes', 'passesDone', 'fouls', 'corners', 'offsides', 'tackles']) agg[k] += s.teams[0][k] + s.teams[1][k];
  console.log(`${m.teams[0].short} ${s.score[0]}-${s.score[1]} ${m.teams[1].short}  shots ${s.teams[0].shots}/${s.teams[1].shots}  ` +
    `pass% ${pct(s.teams[0].passesDone, s.teams[0].passes)}/${pct(s.teams[1].passesDone, s.teams[1].passes)}  poss ${s.teams[0].possession}%  ` +
    `fouls ${s.teams[0].fouls + s.teams[1].fouls} off ${s.teams[0].offsides + s.teams[1].offsides}  ${m.finished ? '' : 'DID NOT FINISH'}`);
}

function pct(a, b) { return b ? Math.round((a / b) * 100) : 0; }
const per = (k) => (agg[k] / N).toFixed(1);
console.log('---');
console.log(`per match: goals ${per('goals')} shots ${per('shots')} onTarget ${per('onTarget')} passes ${per('passes')} ` +
  `completion ${pct(agg.passesDone, agg.passes)}% fouls ${per('fouls')} corners ${per('corners')} offsides ${per('offsides')} tackles ${per('tackles')}`);
console.log(`phase share: ${['kickoff', 'play', 'dead', 'restart', 'goal', 'half', 'full'].map((n, i) => `${n} ${pct(phaseTicks[i], agg.ticks)}%`).join(' ')}`);
console.log('restarts per match:', Object.entries(restarts).map(([k, v]) => `${k} ${(v / N).toFixed(1)}`).join(' '));
console.log(`NaN matches: ${nanCount}; sim speed: ${((agg.ticks / 60) / ((Date.now() - t0) / 1000)).toFixed(0)}x real time`);
