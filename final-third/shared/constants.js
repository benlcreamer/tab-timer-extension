// Shared constants. Imported by the browser client and the Node server.
// Units: metres, seconds, radians. World origin is the centre spot.
// +x runs along the pitch length, +y runs toward the broadcast camera (screen down), +z is up.

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const SNAP_EVERY = 2; // server sends a snapshot every N ticks (30 Hz)

export const PITCH = Object.freeze({
  L: 105, W: 68, HL: 52.5, HW: 34,
  GOAL_HW: 3.66, GOAL_H: 2.44, NET_D: 2.0,
  BOX_D: 16.5, BOX_HW: 20.16,
  SIX_D: 5.5, SIX_HW: 9.16,
  PEN_SPOT: 11, CIRCLE_R: 9.15,
});

export const PHYS = Object.freeze({
  G: 9.81,
  BALL_R: 0.11,
  ROLL_K: 0.6,   // proportional rolling resistance (1/s)
  ROLL_C: 0.5,   // constant rolling resistance (m/s^2)
  AIR_K: 0.12,   // horizontal air drag (1/s)
  BOUNCE: 0.5,
  BOUNCE_FRICTION: 0.8,
  STOP_SPEED: 0.15,
  POST_R: 0.06,
});

// Logical buttons, laid out like a PlayStation pad.
// KNOCK is an event only (right stick flick): never held; its event's third value is the direction,
// angle / 2π in [0, 1), or kind 1 for "the way he's facing".
// R1 is a held modifier: with □ it's a chip shot. (Sprint is R2.)
export const BTN = Object.freeze({ PASS: 0, LOB: 1, SHOOT: 2, THROUGH: 3, SWITCH: 4, SPRINT: 5, KNOCK: 6, R1: 7 });
export const BTN_COUNT = 8;

// How a ball is struck, for the animation: side-foot, lofted, laces, driven, a touch, a chip, a
// whipped cross, a volley, and first-touch control on the chest or thigh.
export const STRIKE = Object.freeze({ SIDE: 0, LOFT: 1, LACES: 2, DRIVEN: 3, TOUCH: 4, CHIP: 5, WHIP: 6, VOLLEY: 7, CHEST: 8, THIGH: 9 });
// Follow-through length (s) for each.
export const STRIKE_DUR = Object.freeze([0.26, 0.36, 0.4, 0.32, 0.18, 0.26, 0.36, 0.36, 0.26, 0.22]);
// Seconds of holding needed to fill the power gauge.
// Seconds to fill each gauge. ✕'s value is only used for stepping out the pass target by hold length.
export const CHARGE_FULL = Object.freeze([0.85, 0.7, 0.7, 0.65, 1, 1, 1, 1]);

export const PHASE = Object.freeze({ KICKOFF: 0, PLAY: 1, DEAD: 2, RESTART: 3, GOAL: 4, HALFTIME: 5, FULLTIME: 6 });

export const ANIM = Object.freeze({
  IDLE: 0, RUN: 1, KICK: 2, SLIDE: 3, DOWN: 4, DIVE: 5, JUMP: 6, HOLD: 7, THROW: 8, CELEB: 9, TACKLE: 10,
});

export const RESTART = Object.freeze({
  KICKOFF: 'kickoff', THROW: 'throw', CORNER: 'corner', GOALKICK: 'goalkick', FREEKICK: 'freekick', PENALTY: 'penalty',
});

export const MATCH_MINUTES = Object.freeze([4, 6, 10]); // total real minutes per match
export const DIFFICULTY = Object.freeze(['Amateur', 'Professional', 'Legend']);
