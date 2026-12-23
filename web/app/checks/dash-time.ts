/** `?speed=60`: a minute passes in a second, for every clock of the page. It comes before what reads the clock. */
const speed = Number(new URLSearchParams(location.search).get("speed")) || 1;
const real = Date.now.bind(Date), began = real(), every = window.setInterval.bind(window);
if (speed !== 1) {
  Date.now = () => began + (real() - began) * speed;
  window.setInterval = ((f: () => void, ms: number) => every(f, ms / speed)) as typeof window.setInterval;
}
export const timers: number[] = [];
const set = window.setInterval;
window.setInterval = ((f: () => void, ms: number) => { timers.push(ms); return set(f, ms); }) as typeof window.setInterval;
