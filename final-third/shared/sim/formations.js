// Formation home positions in the team frame:
//   fx: 0 = own goal line, 1 = opponent goal line
//   fy: -1 = left touchline, +1 = right touchline (from the team's own point of view)
// Positions describe the shape with the ball on the centre spot; the AI shifts them live.

const GK = ['GK', 0.03, 0];
const BACK4 = [['LB', 0.22, -0.72], ['CB', 0.17, -0.25], ['CB', 0.17, 0.25], ['RB', 0.22, 0.72]];

export const FORMATIONS = Object.freeze({
  '4-3-3': [GK, ...BACK4,
    ['CM', 0.40, -0.38], ['DM', 0.33, 0], ['CM', 0.40, 0.38],
    ['LW', 0.60, -0.72], ['ST', 0.66, 0], ['RW', 0.60, 0.72]],
  '4-2-3-1': [GK, ...BACK4,
    ['DM', 0.34, -0.22], ['DM', 0.34, 0.22],
    ['LM', 0.52, -0.72], ['AM', 0.52, 0], ['RM', 0.52, 0.72],
    ['ST', 0.66, 0]],
  '4-4-2': [GK, ...BACK4,
    ['LM', 0.44, -0.74], ['CM', 0.39, -0.24], ['CM', 0.39, 0.24], ['RM', 0.44, 0.74],
    ['ST', 0.63, -0.2], ['ST', 0.65, 0.2]],
});

export const FORMATION_NAMES = Object.keys(FORMATIONS);

export function roleOf(pos) {
  if (pos === 'GK') return 'GK';
  if (pos === 'LB' || pos === 'CB' || pos === 'RB') return 'DEF';
  if (pos === 'LW' || pos === 'RW' || pos === 'ST') return 'FWD';
  return 'MID';
}

export const isWide = (pos) => pos === 'LB' || pos === 'RB' || pos === 'LM' || pos === 'RM' || pos === 'LW' || pos === 'RW';
