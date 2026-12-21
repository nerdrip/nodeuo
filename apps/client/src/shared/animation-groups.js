// Shared by the game and Studio. A group number only has meaning within its bank.
export const PEOPLE_GROUP = {
  walk: 0, walkArmed: 1, walkWar: 15, run: 2, runArmed: 3,
  idle: 4, idleWar: 7, idleWar2H: 8,
  fidget: 5, fidget2: 6,
  attack: 9, attackUnarmed: 10, attackUnarmed2: 11,
  attack2H: 12, attack2HWide: 13, attack2HJab: 14,
  attackBow: 18, attackXbow: 19,
  cast: 16, castArea: 17,
  getHit: 20, die1: 21, die2: 22,
  rideSlow: 23, rideFast: 24, rideStand: 25,
  rideAttack: 26, rideAttackBow: 27,
  // Legacy People fallback groups. Scoped Originals Gargoyle flights follow
  // their separately registered UOP action bank in the mobile renderer.
  fly: 62, flyIdle: 19, flyAttack: 64,
  flyGetHit: 71, flyLand: 72, flyTakeoff: 75, flyBlock: 76, flyFire: 77,
};
export const HIGH_GROUP = {  // monsters
  walk: 0, run: 0, idle: 1, flight: 19, fidget: 17, attack: 4,
  cast: 12, getHit: 13, die1: 2, die2: 3,
};
export const LOW_GROUP = {   // animals
  walk: 0, run: 1, idle: 2, fidget: 9, attack: 5,
  die1: 8, die2: 12,
};
// Modern UOP monsters/animals use dedicated peaceful movement groups.
// ClassicUO selects 22/24/25 for walk/run/idle and keeps 0/1 for the
// corresponding war-mode poses.
export const UOP_HIGH_GROUP = {
  walk: 22, walkWar: 0, run: 24,
  idle: 25, idleWar: 1,
  flight: 19, fidget: 17, attack: 4, cast: 12, getHit: 13,
  die1: 2, die2: 3,
};
