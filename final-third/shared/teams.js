// Fictional clubs. Each name is a portmanteau of two real clubs and the kit colours evoke the
// first one, so teams feel familiar without using any real club name, crest, league mark or player.
// Squads are generated deterministically from the club id, so the server and every client agree.

import { mulberry32, hashStr, clamp, colorDist } from './util.js';
import { FORMATIONS, roleOf } from './sim/formations.js';

const kit = (shirt, sleeve, shorts, socks, pattern = 'plain', trim = null) =>
  ({ shirt, sleeve, shorts, socks, pattern, trim: trim || (isLight(shirt) ? '#111827' : '#ffffff') });

function isLight(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 160;
}

// pattern: plain | sleeves (contrasting sleeves) | stripes (vertical, sleeve = 2nd colour) | hoops | band (central stripe)
const CROWN = [
  { id: 'arf', name: 'Arsenford', short: 'ARF', rating: 86, formation: '4-3-3', style: { tempo: 0.8, press: 0.75, direct: 0.3 },
    home: kit('#db0007', '#ffffff', '#ffffff', '#db0007', 'sleeves') },
  { id: 'lvh', name: 'Liverham', short: 'LVH', rating: 86, formation: '4-3-3', style: { tempo: 0.85, press: 0.85, direct: 0.45 },
    home: kit('#c8102e', '#c8102e', '#c8102e', '#c8102e') },
  { id: 'mca', name: 'Mancaster Athletic', short: 'MCA', rating: 85, formation: '4-3-3', style: { tempo: 0.7, press: 0.7, direct: 0.2 },
    home: kit('#6cabdd', '#6cabdd', '#ffffff', '#6cabdd') },
  { id: 'chs', name: 'Chelsham', short: 'CHS', rating: 83, formation: '4-2-3-1', style: { tempo: 0.7, press: 0.65, direct: 0.35 },
    home: kit('#034694', '#034694', '#034694', '#ffffff') },
  { id: 'nwr', name: 'Newland Rovers', short: 'NWR', rating: 81, formation: '4-3-3', style: { tempo: 0.75, press: 0.8, direct: 0.5 },
    home: kit('#ffffff', '#111111', '#111111', '#111111', 'stripes', '#111111') },
  { id: 'ast', name: 'Astonmouth', short: 'AST', rating: 80, formation: '4-2-3-1', style: { tempo: 0.7, press: 0.6, direct: 0.4 },
    home: kit('#670e36', '#95bfe5', '#ffffff', '#95bfe5', 'sleeves') },
  { id: 'tva', name: 'Tottenvale', short: 'TVA', rating: 79, formation: '4-2-3-1', style: { tempo: 0.8, press: 0.7, direct: 0.45 },
    home: kit('#f8fafc', '#f8fafc', '#132257', '#f8fafc', 'plain', '#132257') },
  { id: 'mfu', name: 'Manford United', short: 'MFU', rating: 79, formation: '4-2-3-1', style: { tempo: 0.75, press: 0.6, direct: 0.5 },
    home: kit('#da291c', '#da291c', '#ffffff', '#111111') },
  { id: 'bpu', name: 'Brightpool United', short: 'BPU', rating: 77, formation: '4-2-3-1', style: { tempo: 0.7, press: 0.65, direct: 0.3 },
    home: kit('#0057b8', '#ffffff', '#0057b8', '#0057b8', 'stripes') },
  { id: 'crf', name: 'Crystal Forest', short: 'CRF', rating: 77, formation: '4-4-2', style: { tempo: 0.65, press: 0.55, direct: 0.6 },
    home: kit('#c4122e', '#1b458f', '#1b458f', '#1b458f', 'stripes', '#ffffff') },
  { id: 'trw', name: 'Trentham Wanderers', short: 'TRW', rating: 77, formation: '4-2-3-1', style: { tempo: 0.6, press: 0.5, direct: 0.6 },
    home: kit('#dd0000', '#dd0000', '#ffffff', '#dd0000') },
  { id: 'bnc', name: 'Bournecastle', short: 'BNC', rating: 76, formation: '4-2-3-1', style: { tempo: 0.75, press: 0.8, direct: 0.5 },
    home: kit('#da291c', '#111111', '#111111', '#111111', 'stripes') },
  { id: 'brh', name: 'Brentham', short: 'BRH', rating: 75, formation: '4-4-2', style: { tempo: 0.65, press: 0.6, direct: 0.65 },
    home: kit('#e30613', '#ffffff', '#111111', '#e30613', 'stripes', '#111111') },
  { id: 'evc', name: 'Evercastle', short: 'EVC', rating: 75, formation: '4-4-2', style: { tempo: 0.6, press: 0.6, direct: 0.6 },
    home: kit('#003399', '#003399', '#ffffff', '#ffffff') },
  { id: 'fuw', name: 'Fulston Wanderers', short: 'FUW', rating: 75, formation: '4-2-3-1', style: { tempo: 0.65, press: 0.55, direct: 0.4 },
    home: kit('#ffffff', '#ffffff', '#111111', '#ffffff', 'plain', '#111111') },
  { id: 'wsu', name: 'Westley United', short: 'WSU', rating: 74, formation: '4-3-3', style: { tempo: 0.6, press: 0.5, direct: 0.55 },
    home: kit('#7a263a', '#1bb1e7', '#ffffff', '#ffffff', 'sleeves') },
  { id: 'wor', name: 'Wolverton Rovers', short: 'WOR', rating: 73, formation: '4-3-3', style: { tempo: 0.65, press: 0.55, direct: 0.5 },
    home: kit('#fdb913', '#fdb913', '#231f20', '#fdb913', 'plain', '#231f20') },
  { id: 'lef', name: 'Leedsford City', short: 'LEF', rating: 73, formation: '4-3-3', style: { tempo: 0.8, press: 0.85, direct: 0.5 },
    home: kit('#ffffff', '#ffffff', '#ffffff', '#ffffff', 'plain', '#1d428a') },
  { id: 'smt', name: 'Sundermouth Town', short: 'SMT', rating: 72, formation: '4-4-2', style: { tempo: 0.6, press: 0.6, direct: 0.6 },
    home: kit('#eb172b', '#ffffff', '#111111', '#eb172b', 'stripes', '#111111') },
  { id: 'bur', name: 'Burnchester', short: 'BUR', rating: 71, formation: '4-4-2', style: { tempo: 0.55, press: 0.5, direct: 0.7 },
    home: kit('#6c1d45', '#99d6ea', '#ffffff', '#6c1d45', 'sleeves') },
];

const CONTINENTAL = [
  { id: 'mdl', name: 'Royal Madrelona', short: 'RML', rating: 88, formation: '4-3-3', style: { tempo: 0.75, press: 0.6, direct: 0.45 },
    home: kit('#f8fafc', '#f8fafc', '#f8fafc', '#f8fafc', 'plain', '#c9a227') },
  { id: 'byk', name: 'Bayerkusen', short: 'BYK', rating: 87, formation: '4-2-3-1', style: { tempo: 0.8, press: 0.8, direct: 0.4 },
    home: kit('#dc052d', '#dc052d', '#dc052d', '#dc052d') },
  { id: 'bct', name: 'Barcetica', short: 'BCT', rating: 86, formation: '4-3-3', style: { tempo: 0.85, press: 0.75, direct: 0.15 },
    home: kit('#a50044', '#004d98', '#004d98', '#a50044', 'stripes', '#edbb00') },
  { id: 'psl', name: 'Parisaint Lyon', short: 'PSL', rating: 86, formation: '4-3-3', style: { tempo: 0.75, press: 0.6, direct: 0.4 },
    home: kit('#004170', '#da291c', '#004170', '#004170', 'band', '#ffffff') },
  { id: 'mlt', name: 'Milanter', short: 'MLT', rating: 83, formation: '4-4-2', style: { tempo: 0.6, press: 0.55, direct: 0.45 },
    home: kit('#0068a8', '#111111', '#111111', '#111111', 'stripes', '#ffffff') },
  { id: 'dtf', name: 'Dortfurt', short: 'DTF', rating: 81, formation: '4-2-3-1', style: { tempo: 0.85, press: 0.8, direct: 0.55 },
    home: kit('#fde100', '#fde100', '#111111', '#fde100', 'plain', '#111111') },
  { id: 'jnp', name: 'Juvenapoli', short: 'JNP', rating: 81, formation: '4-3-3', style: { tempo: 0.6, press: 0.55, direct: 0.4 },
    home: kit('#ffffff', '#111111', '#ffffff', '#ffffff', 'stripes', '#111111') },
  { id: 'ajh', name: 'Ajaxhoven', short: 'AJH', rating: 77, formation: '4-3-3', style: { tempo: 0.85, press: 0.75, direct: 0.25 },
    home: kit('#ffffff', '#d2122e', '#ffffff', '#ffffff', 'band', '#d2122e') },
];

const ALT_SHIRTS = ['#111827', '#f8fafc', '#facc15', '#0f766e', '#6d28d9', '#ea580c', '#0ea5e9', '#be123c', '#334155', '#16a34a'];
const GK_SHIRTS = ['#22c55e', '#f59e0b', '#a855f7', '#0f172a', '#ec4899', '#06b6d4', '#84cc16'];

function awayKitFor(def) {
  let best = ALT_SHIRTS[0], bestD = -1;
  // Deterministic but varied: rotate the palette by club hash, then take the farthest colour.
  const off = hashStr(def.id) % ALT_SHIRTS.length;
  for (let i = 0; i < ALT_SHIRTS.length; i++) {
    const c = ALT_SHIRTS[(i + off) % ALT_SHIRTS.length];
    const d = Math.min(colorDist(c, def.home.shirt), colorDist(c, def.home.sleeve));
    if (d > bestD + 40) { bestD = d; best = c; }
  }
  const shorts = isLight(best) ? '#1f2937' : '#f8fafc';
  return kit(best, best, isLight(best) ? best : shorts, best);
}

export const LEAGUES = [
  { id: 'crown', name: 'Crown League', blurb: 'Twenty clubs with a familiar look and an unfamiliar name.', teams: CROWN },
  { id: 'continental', name: 'Continental Select', blurb: 'Jumbled giants from across the water.', teams: CONTINENTAL },
];

for (const lg of LEAGUES) for (const t of lg.teams) { t.league = lg.id; t.away = awayKitFor(t); }

const ALL = new Map(LEAGUES.flatMap((l) => l.teams).map((t) => [t.id, t]));

export const allTeams = () => [...ALL.values()];

// ---------------------------------------------------------------------------------------------
// Squad generation

const FIRST = ['Alfie', 'Bram', 'Callum', 'Dario', 'Elias', 'Femi', 'Gael', 'Hugo', 'Ivo', 'Jonas', 'Kai', 'Leon', 'Mateo',
  'Nico', 'Oskar', 'Pablo', 'Quinn', 'Rafa', 'Sami', 'Tomas', 'Umar', 'Viktor', 'Wes', 'Yannick', 'Zeki', 'Aaron', 'Bilal',
  'Cian', 'Duje', 'Emeka', 'Filip', 'Goran', 'Harvey', 'Isak', 'Joel', 'Kofi', 'Luca', 'Milan', 'Nils', 'Ollie', 'Pierre',
  'Reece', 'Santi', 'Theo', 'Uli', 'Vito', 'Wilf', 'Yusuf', 'Zane', 'Ade', 'Bas', 'Cole', 'Dani', 'Enzo', 'Finn', 'Gus',
  'Hamza', 'Iker', 'Kian', 'Lars', 'Moussa', 'Noah', 'Otto', 'Piet', 'Rio', 'Sol', 'Tariq', 'Ugo', 'Vince', 'Wim', 'Yves',
  'Zak', 'Arlo', 'Benji', 'Cass', 'Dex', 'Eli', 'Fabio', 'Gino', 'Hal', 'Ilya', 'Jari', 'Kenji', 'Lukas', 'Marco', 'Nando'];

const LAST = ['Ashdown', 'Bellwood', 'Calloway', 'Dunmore', 'Eastham', 'Fairbairn', 'Garside', 'Hollins', 'Ingleby', 'Jessop',
  'Kettering', 'Lowther', 'Marchetti', 'Norbury', 'Okonjo', 'Pemberton', 'Quayle', 'Ridley', 'Stanforth', 'Thackeray',
  'Underhill', 'Valcarce', 'Whitlock', 'Yardley', 'Zeller', 'Abara', 'Brannock', 'Cardoso', 'Delacourt', 'Espinar',
  'Fonsella', 'Gallard', 'Haverford', 'Ilicic', 'Janssard', 'Kowalik', 'Lindqvist', 'Mbaye', 'Nakashima', 'Oduyemi',
  'Pacheco', 'Rasmuss', 'Santorio', 'Tolland', 'Uddin', 'Valdivia', 'Wexler', 'Yilmazer', 'Zubiri', 'Akande', 'Barlowe',
  'Castell', 'Dorsey', 'Ekwueme', 'Ferreiro', 'Grainger', 'Holbrook', 'Ivanek', 'Juarros', 'Kerridge', 'Lomax', 'Morettino',
  'Nkemelu', 'Oyelaran', 'Prentice', 'Rourke', 'Sandoval', 'Tremlett', 'Vargo', 'Wakefield', 'Arkwright', 'Blyton',
  'Crossley', 'Dempster', 'Elsworth', 'Fenwick', 'Goddard', 'Hartigan', 'Irving', 'Jolliffe', 'Kinsella', 'Lavelle',
  'Mallory', 'Nesbitt', 'Ormerod', 'Pickard', 'Rowntree', 'Sheridan', 'Tattersall', 'Venn', 'Whitworth', 'Aldana',
  'Belloc', 'Cheval', 'Duvernay', 'Esteve', 'Fournel', 'Gisbert', 'Hautier', 'Ibarrola', 'Jaquet', 'Kaltenbach',
  'Lindgren', 'Moreau', 'Navarre', 'Olsberg', 'Peralta', 'Quintela', 'Roskilde', 'Stromberg', 'Tavora', 'Urquiza',
  'Vanterpool', 'Wouters', 'Ystad', 'Zandvoort', 'Adeyemo', 'Bakayoko', 'Coulibar', 'Diatta', 'Ebuka', 'Fofanah'];

// Attribute offsets by position relative to the club's base rating.
const ROLE_ATTR = {
  GK: { spd: -18, acc: -12, sta: -10, pas: -14, sho: -40, dri: -30, def: -30, phy: 0, gk: 6 },
  CB: { spd: -6, acc: -8, sta: 0, pas: -8, sho: -25, dri: -15, def: 6, phy: 6 },
  LB: { spd: 3, acc: 2, sta: 4, pas: -3, sho: -18, dri: -4, def: 1, phy: -3 },
  RB: { spd: 3, acc: 2, sta: 4, pas: -3, sho: -18, dri: -4, def: 1, phy: -3 },
  DM: { spd: -4, acc: -3, sta: 5, pas: 3, sho: -10, dri: -3, def: 2, phy: 3 },
  CM: { spd: -2, acc: 0, sta: 5, pas: 5, sho: -5, dri: 1, def: -4, phy: 0 },
  AM: { spd: 0, acc: 2, sta: 0, pas: 5, sho: 1, dri: 5, def: -22, phy: -5 },
  LM: { spd: 4, acc: 4, sta: 3, pas: 1, sho: -4, dri: 3, def: -12, phy: -6 },
  RM: { spd: 4, acc: 4, sta: 3, pas: 1, sho: -4, dri: 3, def: -12, phy: -6 },
  LW: { spd: 6, acc: 6, sta: 0, pas: 0, sho: 1, dri: 6, def: -25, phy: -6 },
  RW: { spd: 6, acc: 6, sta: 0, pas: 0, sho: 1, dri: 6, def: -25, phy: -6 },
  ST: { spd: 2, acc: 2, sta: -2, pas: -6, sho: 7, dri: 1, def: -30, phy: 4 },
};
const ATTRS = ['spd', 'acc', 'sta', 'pas', 'sho', 'dri', 'def', 'phy', 'gk'];
// Aerial ability by position: centre-backs and centre-forwards win their headers, wingers don't.
const AER_OFF = { GK: -10, CB: 9, LB: -4, RB: -4, DM: 3, CM: -1, AM: -7, LM: -8, RM: -8, LW: -10, RW: -10, ST: 6 };
const PREFERRED_NUM = { GK: [1], LB: [3], CB: [5, 4, 6], RB: [2], DM: [6, 4], CM: [8, 14], AM: [10], LM: [11], RM: [7], LW: [11], RW: [7], ST: [9, 19] };

const squadCache = new Map();

function buildSquad(def) {
  if (squadCache.has(def.id)) return squadCache.get(def.id);
  const rand = mulberry32(hashStr('squad:' + def.id));
  const ri = (a, b) => a + Math.floor(rand() * (b - a + 1));
  const positions = FORMATIONS[def.formation].map((f) => f[0]);
  const usedNames = new Set();
  const usedNums = new Set();
  const base = def.rating - 4;
  const starIdx = (() => {
    const cands = positions.map((p, i) => [p, i]).filter(([p]) => p === 'ST' || p === 'AM' || p === 'LW' || p === 'RW');
    return cands[ri(0, cands.length - 1)][1];
  })();

  const players = positions.map((pos, i) => {
    let name;
    do { name = `${FIRST[ri(0, FIRST.length - 1)][0]}. ${LAST[ri(0, LAST.length - 1)]}`; } while (usedNames.has(name));
    usedNames.add(name);
    const off = ROLE_ATTR[pos];
    const a = {};
    for (const k of ATTRS) {
      if (k === 'gk' && pos !== 'GK') { a.gk = ri(15, 30); continue; }
      a[k] = clamp(Math.round(base + (off[k] || 0) + ri(-5, 5)), 30, 97);
    }
    if (i === starIdx) for (const k of ['spd', 'sho', 'dri', 'pas']) a[k] = clamp(a[k] + ri(4, 8), 30, 97);
    // Aerial ability (heading reach and timing), from its own seed so the other ratings stay as
    // they were before it existed.
    const ra = mulberry32(hashStr(`aer:${def.id}:${i}`));
    a.aer = clamp(Math.round(base + (AER_OFF[pos] || 0) + Math.floor(ra() * 15) - 7), 30, 97);
    let num = PREFERRED_NUM[pos].find((n) => !usedNums.has(n));
    while (num === undefined || usedNums.has(num)) num = ri(12, 33);
    usedNums.add(num);
    return { name, num, pos, role: roleOf(pos), a };
  });
  squadCache.set(def.id, players);
  return players;
}

export function getTeam(id) {
  const def = ALL.get(id);
  if (!def) throw new Error(`Unknown team: ${id}`);
  return { ...def, players: buildSquad(def) };
}

export const hasTeam = (id) => ALL.has(id);

// Pick kits so the two sides (and both keepers) are distinguishable.
export function resolveKits(home, away) {
  const homeKit = home.home;
  let awayKit = away.home;
  const clash = (a, b) => colorDist(a.shirt, b.shirt) < 160 || (a.pattern !== 'plain' && colorDist(a.sleeve, b.shirt) < 90 && colorDist(a.shirt, b.sleeve) < 90);
  if (clash(homeKit, awayKit)) awayKit = away.away;
  if (clash(homeKit, awayKit)) {
    const alt = ALT_SHIRTS.slice().sort((x, y) => colorDist(y, homeKit.shirt) - colorDist(x, homeKit.shirt))[0];
    awayKit = kit(alt, alt, isLight(alt) ? '#1f2937' : '#f8fafc', alt);
  }
  const gk = [];
  for (const k of [homeKit, awayKit]) {
    const pick = GK_SHIRTS.slice().sort((x, y) => score(y) - score(x))[0];
    function score(c) { return Math.min(colorDist(c, homeKit.shirt), colorDist(c, awayKit.shirt), ...gk.map((g) => colorDist(c, g))); }
    gk.push(pick);
    void k;
  }
  return { kits: [homeKit, awayKit], gk };
}
