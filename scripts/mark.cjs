// Clipline's symbol and its colours, for the scripts that draw icons. The interface has the same shape in
// src/renderer/src/shell/Brand.tsx.
const COLOURS = { night: '#08131E', dusk: '#1A3148', panel: '#122436', ice: '#69DCFF', lilac: '#A6ABFF', slate: '#2A4058' }

/** A play symbol with a cut through it, around the middle of a circle. `scale` 1 makes it 25.5 wide. */
const mark = (x, y, scale, [back, front] = [COLOURS.lilac, COLOURS.ice]) =>
  `<g transform="translate(${x - 13.6 * scale} ${y - 15.9 * scale}) scale(${scale})">` +
  `<path fill="${back}" d="M3.5 8a5.3 5.3 0 0 1 8-4.6l7.1 4.1L3.5 22.6Z"/>` +
  `<path fill="${front}" d="M5 26.4 21.7 9.6l5.4 3.1a3.8 3.8 0 0 1 0 6.6l-15.6 9A5.25 5.25 0 0 1 5 26.4Z"/></g>`

module.exports = { COLOURS, mark }
