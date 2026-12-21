import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

// Reusable station hulls. Origin is the centre of the service spine.
// Decks, optics and pressure modules share a single draw per station.
const molds = new Map();
const material = new T.MeshStandardMaterial({vertexColors:true,roughness:.43,metalness:.12});
const white = "#f6f5ff", silver = "#acbdda", glass = "#344263", ink = "#252f55", ice = "#85edff";
function station(type) {
  const parts = [];
  const accent = {studio:"#f67b49", observatory:"#5883ee", garden:"#28beaa", tower:"#a37bee"}[type];
  function part(g,c,x,y,z,angles=[]) {
    if (g.index) g = g.toNonIndexed();
    g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...angles)));
    const n = g.attributes.normal, color = new T.Color(c), colors = [];
    for (let i=0;i<n.count;i++) {
      const v = .85+.15*n.getY(i);
      colors.push(color.r*v,color.g*v,color.b*v);
    }
    g.setAttribute("color",new T.Float32BufferAttribute(colors,3));
    parts.push(g.translate(x,y,z));
  }
  const box = (c,x,y,z,w,h,d,r=3,a) => part(new RoundedBoxGeometry(w,h,d,1,r),c,x,y,z,a);
  const orb = (c,x,y,z,w,h=w,d=w) => part(new T.SphereGeometry(1,24,14).scale(w,h,d),c,x,y,z);
  const hoop = (c,x,y,z,r,t,a) => part(new T.TorusGeometry(r,t,10,56),c,x,y,z,a);
  const drum = (c,x,y,z,r,h,b=r,a) => part(new T.CylinderGeometry(r,b,h,32),c,x,y,z,a);
  const flat = [Math.PI/2,0,0];

  // Every station has a recessed field emitter below its core.
  drum(glass,0,-19,0,21,27,13);
  drum(white,0,-31,0,17,8,14);
  drum(accent,0,-36,0,13,5,10);
  orb(ice,0,-39,0,9,5,9);

  if (type === "studio") {
    // Fabrication studio. Offset gimbals carry a faceted amber workpiece.
    hoop(white,0,6,0,50,7,[.27,-.39,.12]);
    hoop(accent,0,6,0,43,3,[.27,-.39,.12]);
    hoop(accent,0,6,0,60,5,[1.27,.21,.28]);
    hoop(glass,0,6,0,60,2,[1.20,.21,.28]);
    part(new T.IcosahedronGeometry(23,0),"#ffae52",0,7,0,[.1,.25,.1]);
    for (const s of [-1,1]) {
      box(ink,s*57,6+s*13,0,23,14,19);
      box(white,s*63,6+s*13,0,16,24,22,6);
      box(accent,s*67,6+s*13,0,5,26,24);
      box(ice,s*61,6+s*13,12,7,3,2);
    }
    box(white,0,-29,0,32,15,27,6);
  } else if (type === "observatory") {
    // Simulation lab. A radio telescope with paired photovoltaic wings.
    drum(white,0,-4,0,23,33);
    drum(glass,0,-5,0,24,12);
    drum(accent,0,12,0,26,7);
    const tilt = [.23,-.35,-.64];
    drum(silver,7,26,0,37,22,10,tilt);
    drum(white,14,35,2,38,3,37,tilt);
    drum("#628def",15,36,2,32,2,32,tilt);
    drum(ink,23,47,5,2,31,3,tilt);
    orb(ice,33,60,7,6);
    for (const s of [-1,1]) {
      box(silver,s*35,-8,0,32,5,6);
      box(white,s*65,-8,0,47,44,7,3,[0,0,s*.13]);
      for (let j=-1;j<=1;j++) for (let k=-1;k<=1;k++) {
        box(k===1 ? "#698efa" : "#41529f",s*(65+j*14-k*1.55),-8+k*13+j*1.8,4,13,12,3,1,[0,0,s*.13]);
      }
    }
  } else if (type === "garden") {
    // Archive. Armoured memory capsules orbit a glazed, living seed vault.
    orb("#53cbbf",0,15,0,37,36,37);
    hoop(white,0,15,0,37,2,[0,1.45,0]);
    hoop(silver,0,15,0,37,2,[0,.62,0]);
    drum(white,0,1,0,47,12);
    drum(ink,0,-9,0,45,10,32);
    hoop(accent,0,3,0,49,4,flat);
    hoop(silver,0,-6,0,68,4,flat);
    for (let i=0;i<10;i++) {
      const a = i*Math.PI/5, x=68*Math.sin(a), z=68*Math.cos(a);
      drum(glass,x,-4,z,9,23);
      drum(white,x,3,z,10,16);
      drum(accent,x,12,z,8,3);
      drum(silver,x,-14,z,10,6);
      orb(ice,x,14,z,4,2,4);
    }
    orb(white,-12,43,14,5,3,6);
  } else {
    // Test station. Two instrument pods flank a vertical stack of test bays.
    drum(silver,0,13,0,15,68);
    drum(glass,0,48,0,3,31);
    orb(ice,0,65,0,4);
    for(let j=0;j<3;j++) {
      const y = j*23-12, r = 39-j*7;
      drum(white,0,y,0,r,9,r-3);
      drum(accent,0,y+5,0,r,4);
      drum(glass,0,y+12,0,r-8,10);
      for (let k=-2;k<=2;k++) box(ice,(r-7)*Math.sin(k*.38),y+12,(r-7)*Math.cos(k*.38),3,4,3);
    }
    for (const s of [-1,1]) {
      box(ink,s*44,3,0,43,9,9);
      box(white,s*62,5,0,24,49,23,10);
      box(accent,s*62,10,9,23,22,8);
      orb(glass,s*62,10,15,8,8,5);
      orb(ice,s*62,10,19,4);
      drum(glass,s*62,-20,0,9,6);
    }
  }
  const mesh = new T.Mesh(mergeGeometries(parts),material);
  for (const g of parts) g.dispose();
  return mesh;
}
export function addPlaces(scene, place) {
  const group = new T.Group();
  scene.add(group);
  function rebuild() {
    group.clear();
    for (const p of VoidPlaces.current.values()) {
      if (!molds.has(p.type)) molds.set(p.type,station(p.type));
      const model = molds.get(p.type).clone();
      model.rotation.set(.245,-.22,0,"XYZ");
      model.userData.place = p;
      place(model,p);
      group.add(model);
    }
  }
  addEventListener("void-places",rebuild);
  rebuild();
  return group;
}
