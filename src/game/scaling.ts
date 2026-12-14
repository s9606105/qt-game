/**
 * MODULE: scaling
 * Purpose: Monster strength compensation for equipment (v1.9). Gear is balanced as "keeping up", so every monster's
 *          HP and ATK are raised by exactly what a typically-geared hero of the monster's level gains:
 *            HP  × (hero ATK with gear ÷ hero ATK without)            → same number of hits per kill
 *            ATK chosen so (ATK − 0.6·DEF) ÷ HP stays the same          → same number of hits to die
 *          A hero with better-than-typical gear (enhanced, 英雄 early) still feels stronger; an ungeared hero
 *          feels the difference, which is the point of the system.
 * Use case: Monster constructor; balance.ts uses the same numbers so docs/balance.md matches the game.
 */
import { CLASSES, CORE_CLASSES } from './data';
import { expectedGear } from './gear';

const cls = CORE_CLASSES.map(c => CLASSES[c]);   // anchored to the 4 launch classes, so new classes don't re-tune the world
const avg = (f: (c: typeof cls[0]) => number) => cls.reduce((a, c) => a + f(c), 0) / cls.length;
export const heroAtk = (L: number) => avg(c => c.base.atk + c.grow.atk * (L - 1));
export const heroHp = (L: number) => avg(c => c.base.hp + c.grow.hp * (L - 1));
export const heroDef = (L: number) => avg(c => c.base.def + c.grow.def * (L - 1));

/**
 * @param L monster level
 * @return hp multiplier and a function mapping the monster's data ATK to its compensated ATK
 * Time: O(classes + slots)
 */
export function gearScale(L: number) {
  const g = expectedGear(L), a = heroAtk(L), h = heroHp(L), d = heroDef(L);
  return {
    hp: (a + g.atk) / a,
    atk: (atk: number) => Math.max(atk, (atk - 0.6 * d) * ((h + g.hp) / h) + 0.6 * (d + g.def)),
    gear: g,
  };
}
