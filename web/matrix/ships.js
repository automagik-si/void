// World units inside a ship. The nose points along +Z, both engines exhaust toward -Z.
import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export function lightFleet(scene) {
  scene.add(new T.HemisphereLight(0xfff8f3, 0xc6b8ef, 1.65));
  for (const [color, power, xyz] of [
    [0xfff5e5, 2.25, [-4, 6, 3]], [0xc3eaff, 3.1, [2, 3, -4]], [0xffd4e8, .6, [4, 1, 1]],
  ]) {
    const light = new T.DirectionalLight(color, power);
    light.position.set(...xyz);
    scene.add(light);
  }
}

const molds = new Map();
const clay = new T.MeshStandardMaterial({ vertexColors:true, roughness:.65 });
const glass = new T.MeshStandardMaterial({ vertexColors:true, roughness:.22 });
const signal = new T.MeshBasicMaterial({ vertexColors:true });
const ice = "#eefaff";
const navy = "#1c2952";

function sculpt(key, role = "builder") {
  const { color, trim, light } = VoidClay.profiles[key] || VoidClay.profiles.violet;
  const parts = new Map([[clay, []], [glass, []], [signal, []]]);
  const ship = new T.Group();
  // Soft rectangular cross-sections. Bake pigment, underside shade and contact at joins.
  function shell(tint, xyz, radii, power = 1, angles = [0,0,0], material = clay, shape) {
    const geo = new T.SphereGeometry(1, 36, 24);
    const pos = geo.attributes.position;
    const colors = [];
    const bands = (Array.isArray(tint) ? tint : [tint]).map(c=>new T.Color(c));
    const curve = n => Math.sign(n) * Math.pow(Math.abs(n), power);
    for (let i = 0; i < pos.count; i++) {
      const x = curve(pos.getX(i)), y = curve(pos.getY(i)), z = curve(pos.getZ(i));
      const point = shape ? shape(x,y,z) : [x,y,z];
      pos.setXYZ(i, ...point);
      const pigment = bands.length === 1 ? bands[0] : bands[y < -.45 ? 2 : y < -.15 ? 1 : 0];
      const shade = material === signal ? 1 : .76 + .24 * y;
      colors.push(pigment.r * shade, pigment.g * shade, pigment.b * (.88 + .12 * y));
    }
    geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    geo.scale(...radii);
    geo.computeVertexNormals();
    geo.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...angles)));
    geo.translate(...xyz);
    parts.get(material).push(geo);
  }

  const isScout = key === "codex";
  const isTug = key === "claude";
  const isPilot = key === "human";
  const round = isTug ? .52 : .86;
  const base = isTug ? .98 : .82;
  const tail = isScout ? -1.12 : -.94;
  // Keel, ceramic fairing and a smoked, inset instrument window.
  shell([color,ice,trim], [0,0,0], [base+.04,.70,1.25], round);
  shell(navy, [0,.30,.84], [.68,.455,.608], .72, [-.36,0,0], glass);
  shell("#88baff", [-.21,.717,.98], [.20,.021,.029], 1, [0,0,.22], glass);
  if (isScout) {
    // The terminal prompt is inlaid in the canopy, readable from both banks.
    for (const side of [-1,1]) {
      shell(ice, [-.18,.523+side*.083,1.406-side*.032], [.168,.039,.041], .67, [-.36,-.14,-side*.61], signal);
    }
    shell(ice, [.176,.372,1.448], [.146,.039,.045], .67, [-.36,.17,0], signal);
    shell(color, [0,.58,-.72], [.092,.48,.37], .74, [-.6,0,0]);
    shell(ice, [0,.896,-.94], [.095,.038,.20], .7, [-.15,0,0]);
  } else {
    for (const side of [-1,1]) {
      shell(ice,[side*.19,.52,1.39],[.050,.103,.048],.8,[-.36,side*.1,0],signal);
    }
  }
  for (const s of [-1,1]) {
    // Swept wings are solid sections, curved down at the tips.
    const sweep = (x,y,z) => [x, y - .6*x*x, z - .6*s*x];
    if (isTug) {
      shell(trim,[s*.98,-.05,-.12],[.45,.20,.65],.54);
      shell(color,[s*1.34,.04,.44],[.30,.32,.68],.56,[-.18,s*.12,0]);
      shell(trim,[s*1.34,.04,.94],[.285,.306,.075],.62,[-.18,s*.12,0]);
      shell(ice,[s*1.34,.09,1.04],[.15,.055,.045],.55,[],signal);
      shell(color,[s*.62,.56,-.55],[.14,.32,.28],.66,[-.43,0,-s*.26]);
    } else {
      shell(isPilot ? color : ice,[s*1.03,-.10,-.19],[.92,.119,.5],.76,[0,0,s*.14],clay,sweep);
      shell(color,[s*1.77,-.04,-.48],[.17,.103,.31],.78,[0,-s*.45,s*.10]);
      shell(light,[s*1.855,.015,-.49],[.080,.038,.12],.85,[],signal);
      if (isPilot) {
        shell(trim,[s*.63,.42,-.60],[.12,.40,.34],.86,[-.65,0,-s*.63]);
      }
    }
    const ex = s * .84;
    shell(trim, [ex,.015,tail+.27],[.32,.33,.60],.78);
    shell(color,[ex,.051,tail+.38],[.327,.31,.51],.8);
    shell(ice,[ex,.035,tail+.19],[.336,.327,.075],.88);
    shell(navy,[ex,.01,tail-.22],[.284,.28,.19],.8);
    shell(light,[ex,.01,tail-.36],[.219,.222,.09],.8,[],signal);
    shell(ice,[ex,.01,tail-.43],[.146,.151,.04],1,[],signal);
    if (!isScout && !isTug && !isPilot) {
      shell(color, [s*.35,.63,-.26],[.19,.34,.18], .86, [-.3,0,-s*.52]);
    }
  }
  // Physical 3D Dorsal Role Modules — identifies every ship's purpose in pure silhouette!
  const gold = "#F2C15A";
  const cyan = "#6AD2F8";
  const mint = "#52E5B8";
  if (role === "research") {
    // Angled dorsal radar pylon + wide parabolic sensor dish + glowing cyan receiver needle
    shell(trim, [0, .74, -.26], [.11, .34, .11], .72, [-.22, 0, 0]);
    shell([ice, color, trim], [0, 1.06, -.18], [.58, .12, .56], .88, [.42, 0, 0]);
    shell(navy, [0, 1.09, -.14], [.44, .06, .42], .9, [.42, 0, 0], glass);
    shell(cyan, [0, 1.24, -.02], [.065, .24, .065], .85, [.42, 0, 0], signal);
    shell(ice, [0, 1.38, .06], [.11, .11, .11], 1, [0, 0, 0], signal);
  } else if (role === "design") {
    // Floating sculpted drafting halo ring + central antique-gold prism fin
    shell(trim, [0, .74, -.22], [.09, .26, .16], .7);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      shell(gold, [Math.cos(a) * .46, 1.14 + Math.sin(a) * .30, -.18], [.11, .09, .09], .85);
    }
    shell(ice, [0, 1.14, -.18], [.11, .28, .22], .48, [0, .35, 0], signal);
  } else if (role === "mentor") {
    // Twin sculpted golden library crown fins + floating warm amber lantern
    for (const s of [-1, 1]) {
      shell(gold, [s * .44, .88, -.16], [.12, .42, .34], .62, [-.28, s * .18, -s * .34]);
      shell(ice, [s * .52, 1.14, -.22], [.07, .12, .18], .7, [-.2, 0, -s * .3], signal);
    }
    shell(gold, [0, 1.18, -.06], [.20, .20, .20], 1, [0, 0, 0], signal);
  } else if (role === "coordinator") {
    // Tall orbital comms relay spire + twin glowing signal collars
    shell(trim, [0, .96, -.20], [.10, .54, .10], .78);
    shell(ice, [0, .94, -.20], [.36, .06, .36], .9, [0, 0, 0], signal);
    shell(cyan, [0, 1.22, -.20], [.25, .055, .25], .9, [0, 0, 0], signal);
    shell(gold, [0, 1.48, -.20], [.13, .13, .13], 1, [0, 0, 0], signal);
  } else if (role === "infra") {
    // Armored dorsal vault dome + cyan containment halo
    shell(trim, [0, .78, -.18], [.50, .30, .56], .58);
    shell(navy, [0, .96, -.18], [.36, .20, .42], .68, [0, 0, 0], glass);
    shell(cyan, [0, .86, -.18], [.54, .055, .60], .62, [0, 0, 0], signal);
  } else if (role === "captain") {
    // Sleek flagship dorsal command fin + twin mint navigation chevrons
    shell(trim, [0, .86, -.28], [.085, .44, .50], .62, [-.24, 0, 0]);
    shell(mint, [0, 1.14, -.42], [.095, .08, .28], .75, [-.12, 0, 0], signal);
  } else if (role === "builder") {
    // Sturdy forge / cargo gantry rail + twin dorsal utility pods
    for (const s of [-1, 1]) {
      shell(trim, [s * .54, .70, -.26], [.20, .20, .42], .52);
      shell(light, [s * .54, .74, .16], [.12, .08, .08], .7, [0, 0, 0], signal);
    }
    shell(ice, [0, .80, -.28], [.58, .07, .14], .55);
  }

  // Three draws per hull regardless of the number of sculpted parts.
  for (const [material, geometries] of parts) {
    ship.add(new T.Mesh(mergeGeometries(geometries), material));
    for (const geo of geometries) geo.dispose();
  }
  return ship;
}

const exhaust = new T.SphereGeometry(1, 14, 10);
const colors = new Map();
export function buildShip(key, role = "builder") {
  const moldKey = `${key}:${role}`;
  if (!molds.has(moldKey)) molds.set(moldKey, sculpt(key, role));
  const model = molds.get(moldKey).clone();
  const jets = [-1,1].map(s => {
    const jet = new T.Mesh(exhaust,signal);
    jet.position.set(s*.84,.01,key === "codex" ? -1.53 : -1.35);
    model.add(jet);
    return jet;
  });
  function thrust(power, seam) {
    const color = seam || (VoidClay.profiles[key] || VoidClay.profiles.violet).light;
    if (!colors.has(color)) colors.set(color, new T.MeshBasicMaterial({color}));
    for (const jet of jets) {
      jet.material = colors.get(color);
      jet.scale.set(.125,.125,.08 + power*.68);
    }
  }
  thrust(0);
  return { model, thrust };
}
