/**
 * The pets, as data. ships.js is what draws them.
 *
 * A pet is drawn standing up and facing you: x to the right, y up, z towards you. It has pieces, and each piece is a
 * list of blocks: [colour, [x, y, z], [width, height, depth], { r, turn, glow, shape }].
 * r rounds the edges, turn rotates the block, glow ignores the light, shape is an outline cut as a flat plate.
 *
 * The pieces "eyes" and "star" move: the eyes blink and look around, the thing on the head turns. `at` is where a
 * piece stands. `jets` are the points the thrust comes out of, and `light` is its colour.
 */
const ink = "#241a1c", white = "#ffffff";

// ---- Claude: a square body, short arms, four legs that are the thrusters, and its star turning on its head. ----
function claude(body = "#D97757", shade = "#B9593B") {
  const cream = "#FFF1E2", gold = "#FFC98F";
  const legs = [-.80, -.44, .44, .80];
  const hull = [[body,[0,.12,0],[2.1,1.26,.86],{r:.11}]];
  for (const s of [-1,1]) {
    hull.push(
      [body,[s*1.2,.03,.04],[.42,.36,.46],{r:.09}],                                   // arm
      // A swept wing behind the arm, its tip in the body's colour, and a light on it.
      [cream,[0,0,-.34],[1,1,.12],{shape:[[s*.8,.6],[s*1.7,-.36],[s*1.7,-.78],[s*.8,-.3]]}],
      [body,[0,0,-.34],[1,1,.15],{shape:[[s*1.66,-.3],[s*2.06,-.72],[s*2.06,-1.0],[s*1.66,-.76]]}],
      [gold,[s*1.98,-.7,-.24],[.09,.09,.09],{r:.045,glow:true}],
      [shade,[s*.5,.2,-.6],[.6,.92,.46],{r:.16}],                                     // booster on the back
      [cream,[s*.5,.58,-.62],[.63,.12,.5],{r:.06}],
      [ink,[s*.5,-.34,-.6],[.42,.2,.32],{r:.08}],
    );
  }
  for (const x of legs) hull.push([body,[x,-.66,.06],[.24,.4,.34],{r:.06}],[ink,[x,-.86,.06],[.2,.09,.28],{r:.04}]);
  hull.push([cream,[0,-.34,.425],[2.11,.05,.03],{r:.012}],[shade,[0,.8,-.04],[.2,.16,.2],{r:.06}]);
  return {
    light: gold,
    jets: legs.map(x => [x,-.93,.06]),
    pieces: [
      { name: "hull", blocks: hull },
      { name: "eyes", at: [0,.27,.42], blocks: [-1,1].flatMap(s => [
        [ink,[s*.5,0,0],[.2,.42,.07],{r:.045,glow:true}],
        [white,[s*.5-.035,.11,.034],[.07,.09,.02],{r:.01,glow:true}],
      ]) },
      { name: "star", at: [0,1.2,-.04], blocks: Array.from({length:6},(_,i)=>
        [gold,[0,0,0],[.075,.74-(i%2)*.14,.085],{r:.037,turn:[0,0,i*Math.PI/6],glow:true}]) },
    ],
  };
}

/** What the others share with Claude: arms, swept wings with a light at the tip, and boosters on the back. */
function limbs({ body, shade, pale, light }, side) {
  return [-1,1].flatMap(s => [
    [body,[s*(side+.15),-.04,.04],[.4,.34,.44],{r:.11}],
    [pale,[0,0,-.34],[1,1,.12],{shape:[[s*.7,.46],[s*1.68,-.38],[s*1.68,-.76],[s*.7,-.34]]}],
    [body,[0,0,-.34],[1,1,.15],{shape:[[s*1.64,-.32],[s*2.02,-.7],[s*2.02,-.98],[s*1.64,-.74]]}],
    [light,[s*1.94,-.68,-.24],[.09,.09,.09],{r:.045,glow:true}],
    [shade,[s*.48,.18,-.58],[.56,.84,.44],{r:.2}],
    [ink,[s*.48,-.33,-.58],[.4,.2,.3],{r:.08}],
  ]);
}

/** Alex: a round head in a captain's cap, two sturdy legs, and a beacon turning above it. */
function alex(colors) {
  const { body, shade, pale, light } = colors;
  const legs = [-.46, .46];
  return {
    light,
    jets: legs.map(x => [x,-.93,.06]),
    pieces: [
      { name: "hull", blocks: [
        [body,[0,.08,0],[1.72,1.36,.9],{r:.4}],
        ...limbs(colors, .86),
        ...legs.flatMap(x => [
          [body,[x,-.67,.06],[.42,.38,.4],{r:.12}],
          [ink,[x,-.86,.06],[.34,.09,.32],{r:.04}],
        ]),
        [shade,[0,.7,.02],[1.3,.26,.94],{r:.11}],                                     // the cap,
        [shade,[0,.57,.44],[1.02,.09,.24],{r:.04}],                                   // its brim
        [light,[0,.72,.5],[.2,.11,.04],{r:.02,glow:true}],                            // and badge
        [pale,[0,-.33,.44],[1.5,.07,.04],{r:.02}],
        [shade,[0,.92,-.02],[.1,.3,.1],{r:.04}],
      ] },
      { name: "eyes", at: [0,.2,.45], blocks: [-1,1].flatMap(s => [
        [ink,[s*.36,0,0],[.24,.36,.07],{r:.11,glow:true}],
        [white,[s*.36-.04,.09,.034],[.08,.08,.02],{r:.01,glow:true}],
      ]) },
      { name: "star", at: [0,1.25,-.02], blocks: [
        [light,[0,0,0],[.27,.27,.11],{r:.04,turn:[0,0,Math.PI/4],glow:true}],
        [light,[0,0,0],[.68,.055,.07],{r:.025,glow:true}],
      ] },
    ],
  };
}

/** Antigravity: nothing of it touches the ground. A tapered body, two pods that hover below, and a turning halo. */
function antigravity() {
  const colors = { body: "#AC8AFF", shade: "#6746C1", pale: "#F4EEFF", light: "#F0AEFC" };
  const { body, shade, pale, light } = colors;
  const pods = [-.46, .46];
  return {
    light,
    jets: pods.map(x => [x,-.99,.06]),
    pieces: [
      { name: "hull", blocks: [
        [body,[0,.3,0],[1.9,.92,.88],{r:.34}],
        [body,[0,-.26,0],[1.46,.4,.78],{r:.18}],
        [shade,[0,-.49,0],[.66,.16,.54],{r:.07}],
        ...limbs(colors, .95),
        ...pods.flatMap(x => [
          [body,[x,-.77,.06],[.36,.22,.36],{r:.11}],
          [light,[x,-.9,.06],[.22,.07,.24],{r:.03,glow:true}],
        ]),
        [pale,[0,-.12,.43],[1.34,.06,.05],{r:.025}],
      ] },
      { name: "eyes", at: [0,.34,.44], blocks: [-1,1].flatMap(s => [
        [ink,[s*.42,0,0],[.28,.34,.07],{r:.14,glow:true}],
        [white,[s*.42-.05,.08,.034],[.09,.09,.02],{r:.01,glow:true}],
      ]) },
      { name: "star", at: [0,1.17,-.04], blocks: Array.from({length:8},(_,i)=> {
        const a = i*Math.PI/4;
        return [i%2 ? shade : light,[Math.cos(a)*.3,Math.sin(a)*.3,0],[.13,.13,.09],{r:.05,glow:true}];
      }) },
    ],
  };
}

/** Codex: a wide head with a dark visor its eyes shine in, two ears, four legs, and a square frame that turns. */
function codex() {
  const colors = { body: "#438EFF", shade: "#2446B5", pale: "#EEFAFF", light: "#65E9FF" };
  const { body, shade, pale, light } = colors;
  const navy = "#1c2952";
  const legs = [-.66, -.3, .3, .66];
  return {
    light,
    jets: legs.map(x => [x,-.93,.06]),
    pieces: [
      { name: "hull", blocks: [
        [body,[0,.1,0],[1.96,1.3,.86],{r:.22}],
        ...limbs(colors, .98),
        ...legs.flatMap(x => [
          [shade,[x,-.66,.06],[.22,.4,.32],{r:.06}],
          [ink,[x,-.86,.06],[.19,.09,.27],{r:.04}],
        ]),
        [navy,[0,.24,.42],[1.62,.66,.08],{r:.2}],                                     // visor
        ...[-1,1].flatMap(s => [
          [shade,[s*.68,.85,-.04],[.14,.34,.16],{r:.05}],
          [light,[s*.68,1.05,-.04],[.2,.14,.2],{r:.05,glow:true}],
        ]),
        [pale,[0,-.34,.425],[1.97,.06,.04],{r:.018}],
        [shade,[0,.8,-.04],[.16,.16,.16],{r:.05}],
      ] },
      { name: "eyes", at: [0,.25,.47], blocks: [-1,1].map(s =>
        [light,[s*.38,0,0],[.22,.3,.04],{r:.05,glow:true}]) },
      { name: "star", at: [0,1.16,-.04], blocks: [-1,1].flatMap(s => [
        [body,[0,s*.18,0],[.45,.09,.09],{r:.035,glow:true}],
        [body,[s*.18,0,0],[.09,.45,.09],{r:.035,glow:true}],
      ]) },
    ],
  };
}

const human = alex({ body: "#24D7B2", shade: "#047980", pale: "#EEFAFF", light: "#95FFF3" });

/** By profile, the name the bridge and the page give each look. Other agents wear Alex's shape in their own colour. */
export const PETS = {
  claude: claude(),
  human,
  violet: antigravity(),
  codex: codex(),
  gold: alex({ body: "#F5BD4C", shade: "#A15C33", pale: "#FFF8E4", light: "#FFF1B7" }),
  rose: alex({ body: "#FC94BD", shade: "#BD477A", pale: "#FFF0F6", light: "#FFC5F0" }),
};

const painted = new Map();
/** Claude in another colour, for the copilot's agents: the same shape, the same star. */
export function claudeIn(color) {
  if (!painted.has(color)) painted.set(color, claude(color, `#${[1, 3, 5].map((i) => Math.round(parseInt(color.slice(i, i + 2), 16) * 0.72).toString(16).padStart(2, "0")).join("")}`));
  return painted.get(color);
}

export const petOf = (key) => key?.pieces ? key : PETS[{ alex: "human", antigravity: "violet" }[key] || key] || PETS.human;
