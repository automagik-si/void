/** When a session gives way to a fresh one, for the copilot (copilot-renewal.mjs) and the leads (overseers.mjs) alike. Everything in ms. */
const HOUR = 3_600_000, DAY = 24 * HOUR, OFTEN = 4;
export const QUIET = 15 * 60_000; // after a start of Void nobody is asked to hand over for so long

/**
 * It is, a little before its hours are over, or as soon as it holds too much. That counts only once it is an hour old, and not when it held
 * so much from the start: a fresh one would be no emptier. `first`: what it held when it began. `holds`: null where nobody knows it.
 */
export const isDue = ({ since, first = 0, holds }, { hours, tokens, now }) =>
  now >= since + hours * HOUR - (hours * HOUR) / 24 || ((holds ?? 0) >= tokens && first < tokens && now - since >= HOUR);

export const lately = (renewed = [], now) => renewed.filter((at) => at > now - DAY);
/** So many times within a day Void begins a fresh session by itself, or as many as the hours that were chosen need. */
export const tooOften = (renewed, hours, now) => lately(renewed, now).length >= Math.max(OFTEN, Math.ceil(24 / hours));
