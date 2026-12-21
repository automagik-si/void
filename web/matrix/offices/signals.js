import * as T from "three";

// XR fields connect two world-space points, so both eyes see the same port.
const ring = new T.RingGeometry(.255,.265,64);
const ray = new T.CylinderGeometry(.012,.035,1,12,1,true);
const up = new T.Vector3(0,1,0);
export function shipSignals(scene) {
  const group = new T.Group();
  const beam = new T.Mesh(ray,new T.MeshBasicMaterial({transparent:true,opacity:.43,depthWrite:false,side:T.DoubleSide}));
  const halo = new T.Mesh(ring,new T.MeshBasicMaterial({transparent:true,opacity:.83,side:T.DoubleSide}));
  halo.rotation.x = -Math.PI*.38;
  const canvas = document.createElement("canvas");
  canvas.width=640; canvas.height=196;
  const ctx = canvas.getContext("2d");
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const tag = new T.Sprite(new T.SpriteMaterial({map,depthWrite:false}));
  tag.scale.set(.72,.22,1);
  group.add(halo,beam,tag);
  scene.add(group);
  const delta = new T.Vector3();
  let last;
  function update(ship,status,pose,docked) {
    const {model,actor,dock} = ship;
    halo.position.copy(model.position);
    halo.position.y -= .04;
    tag.position.copy(model.position);
    tag.position.y -= .30;
    beam.visible = docked;
    if (docked) {
      beam.material.color.set(VoidPlaces.colors[dock.type]);
      delta.set((dock.x+95)/245,1.5-(dock.y-170)/285-.16,-3.4).sub(model.position);
      beam.position.copy(model.position).addScaledVector(delta,.5);
      beam.scale.y = delta.length();
      beam.quaternion.setFromUnitVectors(up,delta.normalize());
    }
    if (last?.actor===actor && last.status===status && last.speaking===pose.speaking) return;
    last = {actor,status,speaking:pose.speaking};
    const info = VoidClay.indicator(actor,status,pose.speaking);
    halo.material.color.set(info.color);
    ctx.clearRect(0,0,640,196);
    ctx.textAlign = "center";
    ctx.fillStyle = "#332d46";
    function line(text,y,font) {
      ctx.font = font;
      if (ctx.measureText(text).width>620) {
        while (text.length && ctx.measureText(text+"…").width>620) text=text.slice(0,-1);
        text += "…";
      }
      ctx.fillText(text,320,y);
    }
    line(actor.name || actor.id,50,"bold 48px sans-serif");
    if (info.purpose!==actor.name) line(info.purpose,101,"40px sans-serif");
    line([info.label,info.progress!==null && info.progress+"%"].filter(Boolean).join(" · "),info.purpose && info.purpose!==actor.name ? 151 : 101,"bold 38px sans-serif");
    map.needsUpdate = true;
  }
  function dispose() {
    scene.remove(group);
    map.dispose();
    for (const mesh of group.children) mesh.material.dispose();
  }
  return {update,dispose};
}
