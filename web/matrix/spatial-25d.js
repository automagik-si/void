// Keep the existing AVS switch. Depth now controls drift, banking and wakes.
(() => {
  const canvas = document.getElementById("dust");
  const ctx = canvas.getContext("2d");
  const reduced = VoidClay.reduced;
  // Seed a volume of soft motes. Near particles travel faster and subtend
  // a larger angle. Zoom around the world origin without sliding the sky.
  const motes = Array.from({length:900}, () => ({
    x:Math.random(), y:Math.random(), depth:.09+.88*Math.random()**2,
    hue:Math.random(), radius:.6+Math.random()**4*3.3,
  }));
  let enabled = true, count;
  function resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    canvas.width = innerWidth*dpr;
    canvas.height = innerHeight*dpr;
    ctx.setTransform(dpr,0,0,dpr,0,0);
    count = Math.min(motes.length, Math.max(125,Math.round(innerWidth*innerHeight/4300)));
  }
  addEventListener("resize", resize);
  resize();

  function setEnabled(next) {
    enabled = !!next;
    document.body.classList.toggle("mode-25d", enabled);
    document.getElementById("btn-25d")?.setAttribute("aria-pressed", String(enabled));
    try { localStorage.setItem("void.flight.depth", String(+enabled)); } catch {}
    return { enabled };
  }
  const btn25d = document.getElementById("btn-25d");
  if (btn25d) btn25d.onclick = () => setEnabled(!enabled);
  try { enabled = localStorage.getItem("void.flight.depth") !== "0"; } catch {}
  setEnabled(enabled);
  window.VoidSpatial25D = {setEnabled, isEnabled:()=>enabled, getBackend:()=>window.VoidFleet ? "webgl2" : "2d"};

  function warpFactor(rp) {
    return rp ? Math.max(0,Math.min(1,(Math.hypot(rp.vx,rp.vy)-900)/3200)) : 0;
  }
  const wrap = (n,w) => (n%w+w)%w;
  function fog(color) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 128;
    const c = tile.getContext("2d");
    const gradient = c.createRadialGradient(64,64,0,64,64,64);
    gradient.addColorStop(0,color);
    gradient.addColorStop(.55,color+"50");
    gradient.addColorStop(1,color+"00");
    c.fillStyle = gradient;
    c.fillRect(0,0,128,128);
    return tile;
  }
  const haze = ["#70e1e5","#a9a2fa","#f9b1c5"].map(fog);
  function sky(now,cam,pilot) {
    ctx.clearRect(0,0,innerWidth,innerHeight);
    if (!enabled) return;
    const day = document.documentElement.dataset.theme === "day";
    const time = reduced.matches ? 0 : now*.001;
    const cruising = document.body.classList.contains("cruise-up");
    const warp = reduced.matches ? 0 : warpFactor(pilot);
    const speed = warp ? Math.hypot(pilot.vx,pilot.vy) : 1;
    const dx = warp ? pilot.vx/speed : 0, dy = warp ? pilot.vy/speed : (cruising ? -1 : 0);
    const w = innerWidth+240, h = innerHeight+240;
    const palette = day ? ["#7164ad","#6592bc","#bd7a98"] : ["#c3baf7","#9ddefb","#ffd2e4"];
    const z = Math.log(cam.zoom);
    // Layers of distant, diffuse colour give the eye depth cues in the void.
    ctx.globalAlpha = day ? .112 : .068;
    for (let i=0; i<12; i++) {
      const depth = .022+.013*(i%4);
      const x = wrap(i*677+cam.x*depth,innerWidth+900)-450;
      const y = wrap(i*439+(cam.y + (cruising ? time*210 : 0))*depth,innerHeight+520)-260;
      ctx.drawImage(haze[i%3],x-440,y-250,880,500);
    }
    const angle = Math.atan2(dy,dx);
    for (let i=0; i<count; i++) {
      const p = motes[i], d = p.depth;
      const x = wrap(p.x*w + d*(cam.x*.69 + time*(cruising ? 0.6 : 4) + (p.x-.5)*w*z*.25),w)-120;
      const y = wrap(p.y*h + d*(cam.y*.69 + time*(cruising ? 135 : 1.5) + (p.y-.5)*h*z*.25),h)-120;
      const r = (.47+d)*p.radius;
      ctx.fillStyle = palette[Math.floor(p.hue*3)];
      if (r > 2.7 && warp === 0) {
        ctx.globalAlpha = day ? .27 : .4;
        ctx.drawImage(haze[i%3],x-r*2.4,y-r*2.4,r*4.8,r*4.8);
        continue;
      }
      ctx.globalAlpha = (.16+d*.19+warp*.22)*(day ? 1 : 1.5);
      ctx.beginPath();
      if (warp) {
        const reach = r+warp*d*115;
        ctx.save();
        ctx.translate(x,y);
        ctx.rotate(angle);
        ctx.drawImage(haze[i%3],-reach,-r*1.8,reach*2,r*3.6);
        ctx.restore();
        continue;
      }
      ctx.arc(x,y,r,0,Math.PI*2);
      ctx.fill();
    }
    // Soft downward ion plumes behind any cruising hangar ships during onboarding
    if (cruising && window.VoidHangarScreen) {
      for (const info of Object.values(window.VoidHangarScreen)) {
        if (!info.visible) continue;
        const sc = info.scale;
        for (const side of [-1, 1]) {
          const ex = info.sx + side * sc * 0.82;
          const ey = info.sy + sc * 1.12;
          const fade = ctx.createLinearGradient(ex, ey, ex, ey + sc * 3.9);
          fade.addColorStop(0, info.color + "b0");
          fade.addColorStop(1, info.color + "00");
          ctx.beginPath();
          ctx.moveTo(ex, ey);
          ctx.lineTo(ex, ey + sc * 3.9);
          ctx.lineCap = "round";
          ctx.strokeStyle = fade;
          ctx.lineWidth = Math.max(1.5, sc * 0.065);
          ctx.stroke();
          ctx.globalAlpha = 0.15;
          ctx.lineWidth = sc * 0.22;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  // Direct piloting and point-to-point navigation share velocity and thrust
  // limits. Cap the change in velocity, including on diagonal course changes.
  function accelerate(rp,vx,vy,force,dt) {
    const ax = vx-rp.vx, ay = vy-rp.vy;
    const gain = Math.min(1,force*dt/(Math.hypot(ax,ay)||1));
    rp.vx += ax*gain;
    rp.vy += ay*gain;
    rp.x += rp.vx*dt;
    rp.y += rp.vy*dt;
  }
  const cruise = 820, warpSpeed = 4800;
  function thrust(rp,x,y,warp,dt) {
    const len = Math.hypot(x,y);
    const speed = (warp ? warpSpeed : cruise)/(len||1);
    const exiting = Math.hypot(rp.vx,rp.vy)>cruise+1;
    const force = len && warp ? 20500 : exiting ? 31000 : len ? 4900 : 3400;
    accelerate(rp,x*speed,y*speed,force,dt);
  }
  function steer(rp,tx,ty,dt,warp) {
    const dx = tx-rp.x, dy = ty-rp.y, d = Math.hypot(dx,dy);
    if (reduced.matches || (d < .45 && Math.hypot(rp.vx,rp.vy)<12)) {
      rp.x = tx; rp.y = ty; rp.vx = rp.vy = 0;
      return;
    }
    const force = warp || Math.hypot(rp.vx,rp.vy)>cruise+1 ? 24000 : 4900;
    // v² = 2ad. Reserve braking margin for the discrete integration step.
    const speed = Math.min(warp ? warpSpeed : cruise, Math.sqrt(1.62*force*d), d*(warp ? 23 : 14));
    accelerate(rp,dx/(d||1)*speed,dy/(d||1)*speed,force,dt);
  }

  function project(rp, cam, pose, now, dt, facing) {
    const animate = enabled && !reduced.matches;
    const speed = Math.hypot(rp.vx,rp.vy);
    const moving = Math.min(1,speed/185);
    if ((!rp.pinned && !rp.el.hasAttribute("data-orbit")) || moving > .1) rp.clock = (rp.clock ?? now*.001) + dt;
    const t = animate ? (rp.clock || 0)*.49 + rp.phase : rp.phase;
    const drift = animate ? 1-moving : 0;
    if (!rp.pinned) rp.float += (drift-rp.float)*Math.min(1,dt*5);
    const cruisingSelf = document.body.classList.contains("cruise-up") && rp.el.dataset.self === "true";
    const amplitude = animate ? rp.float*(rp.dock ? .17 : cruisingSelf ? .45 : 1) : 0;
    const x = rp.x + amplitude * (cam.zoom>1.8 ? 48 : 25)*Math.sin(t);
    const y = rp.y + (cruisingSelf ? -72 : 0) + amplitude * (cruisingSelf ? 11 : 19)*Math.sin(t*1.55);
    rp.sx = innerWidth/2 + cam.x + x*cam.zoom;
    rp.sy = innerHeight/2 + cam.y + y*cam.zoom;
    rp.layer = Math.round(100+30*Math.cos(t*.8)+Math.max(-50,Math.min(50,rp.y*.05)));
    rp.scale = Math.max(16, 32*Math.pow(cam.zoom,.78)) * (1 + .085*Math.cos(t*.8));
    rp.visible = rp.sx > -rp.scale*5 && rp.sx < innerWidth+rp.scale*5 &&
      rp.sy > -rp.scale*5 && rp.sy < innerHeight+rp.scale*5;
    if (Math.abs(rp.vx)>40) rp.side = Math.sign(rp.vx);
    const turn = moving > .15 ? Math.max(-1, Math.min(1,rp.vx/100)) : facing || rp.side;
    const desired = cruisingSelf ? Math.PI + .08*Math.sin(t*.7) : turn * (.635+.405*moving) + .08*Math.sin(t) + pose.glance*.02;
    const blend = animate ? 1 - Math.exp(-dt*(6+moving*9)) : 1;
    rp.yaw += (desired-rp.yaw)*blend;
    const bank = cruisingSelf ? .07*Math.cos(t*.9) : (-.095+.345*moving)*turn - .55*rp.vy/(speed||1)*turn*moving + .065*Math.cos(t*1.4);
    rp.roll += (bank-rp.roll)*blend;
    const climb = moving * rp.vy/(speed||1);
    const pitch = cruisingSelf ? 1.18 + .04*Math.sin(t*1.2) : .315 + (pose.pitch/180)*Math.PI + .65*climb - (animate ? .08*Math.sin(t) : 0);
    rp.pitch = (rp.pitch ?? pitch) + (pitch-(rp.pitch ?? pitch))*blend;
    rp.power = animate ? (cruisingSelf ? .95+.18*Math.cos(t*2.6) : .22+.10*Math.cos(t*3)+.69*moving+warpFactor(rp)*2.6) : 0;
    rp.seam = pose.seam;

    const size = rp.scale*3.25/cam.zoom;
    const style = rp.el.style;
    // Keep a passing pilot's label clear of station titles below it.
    if (rp.visible && rp.target.fixed) {
      let near = false;
      for (const p of window.VoidPlaces?.current?.values() || []) {
        const down = (p.y-y)*cam.zoom;
        if (Math.abs((p.x-x)*cam.zoom)<165 && down>0 && down<rp.scale*1.4+85+cam.zoom*82) {
          near = true;
          break;
        }
      }
      rp.el.toggleAttribute("data-near-station",near);
    } else rp.el.removeAttribute("data-near-station");
    style.setProperty("--caption-visibility",rp.sy<60 || rp.sy>innerHeight-90 ? "hidden" : "visible");
    style.transform = "translate("+x.toFixed(2)+"px,"+y.toFixed(2)+"px)";
    style.zIndex = rp.layer;
    style.setProperty("--size",size.toFixed(1)+"px");
    style.setProperty("--bank",(-rp.roll).toFixed(3)+"rad");
    // The terminal glyph must stay readable when a fallback sprite turns left.
    const left = rp.yaw < 0;
    const codex = rp.el.dataset.profile === "codex";
    if (codex && !document.body.classList.contains("has-fleet")) {
      const preview = rp.el.querySelector("img");
      const src = left ? "/matrix/ships/codex-left.png" : "/matrix/ships/codex.png";
      if (preview.getAttribute("src") !== src) preview.src = src;
    }
    style.setProperty("--direction",left && !codex ? -1 : 1);
    if (rp.dock) {
      rp.power = 0;
      rp.track.length = 0;
      if (rp.visible) field(rp,cam,now);
    } else if (animate && rp.visible) wake(rp, cam, now, moving);
    else rp.track.length = 0;
  }

  // A soft column links a settled ship to the emitter on its station.
  // Endpoints use the same camera transform as the meshes, including bobbing.
  function field(rp,cam,now) {
    const x = innerWidth/2+cam.x+rp.dock.x*cam.zoom;
    const y = innerHeight/2+cam.y+(rp.dock.y+39)*cam.zoom;
    const dx = rp.sx-x, dy = rp.sy-y, length = Math.hypot(dx,dy);
    if (length<1) return;
    const width = Math.max(5,rp.scale*.52);
    const tint = VoidPlaces.colors[rp.dock.type];
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(-Math.atan2(dx,dy));
    const gradient = ctx.createLinearGradient(-width,0,width,0);
    gradient.addColorStop(0,tint+"00");
    gradient.addColorStop(.4,tint+"54");
    gradient.addColorStop(.5,"#e4fbffed");
    gradient.addColorStop(.6,tint+"54");
    gradient.addColorStop(1,tint+"00");
    ctx.fillStyle = gradient;
    ctx.fillRect(-width,0,width*2,length);
    ctx.lineWidth = Math.max(.85,cam.zoom*1.5);
    ctx.strokeStyle = tint+"90";
    for (const sign of [-1,1]) {
      ctx.beginPath();
      ctx.moveTo(0,0);
      ctx.bezierCurveTo(sign*width*.75,length*.33,sign*width*.15,length*.63,sign*width,length);
      ctx.stroke();
    }
    // Field lines remain visible with reduced motion.
    const cycle = reduced.matches || !enabled ? .25 : now/2300+rp.phase;
    for (let i=0;i<3;i++) {
      const t = (cycle+i/3)%1;
      ctx.globalAlpha = Math.sin(Math.PI*t)*.88;
      ctx.beginPath();
      ctx.ellipse(0,length*t,width*(.5+.6*t),width*.2,0,0,Math.PI*2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function wake(rp, cam, now, moving) {
    const cruisingSelf = document.body.classList.contains("cruise-up") && rp.el.dataset.self === "true";
    const warp = warpFactor(rp);
    const color = warp ? "#55bdff" : rp.seam || VoidClay.profiles[rp.el.dataset.profile].color;
    const scale = rp.scale;
    const track = rp.track;
    if (!track.length || now-track[track.length-1].time >= 22) {
      track.push({ x:rp.x, y:rp.y, time:now });
    }
    while (track.length>1 && track[0].time < now-380) track.shift();
    // Twin ion plumes. Derive each nozzle from the same rotation as the hull.
    const cr = Math.cos(rp.roll), sr = Math.sin(rp.roll);
    const cy = Math.cos(rp.yaw), sy = Math.sin(rp.yaw);
    const pitch = Math.sin(rp.pitch);
    const z = rp.el.dataset.profile === "codex" ? -1.53 : -1.35;
    for (const side of [-1,1]) {
      const a = .84*side*cy+z*sy, b = (.84*side*sy-z*cy)*pitch;
      const x = rp.sx + scale*(cr*a-sr*b), y = rp.sy - scale*(sr*a+cr*b);
      const dx = (-sy*cr - cy*pitch*sr)*scale, dy = (sy*sr-cy*pitch*cr)*scale;
      const glow = ctx.createRadialGradient(x,y,0,x,y,scale*.52);
      glow.addColorStop(0,color+"a6"); glow.addColorStop(1,color+"00");
      ctx.fillStyle = glow;
      ctx.fillRect(x-scale,y-scale,scale*2,scale*2);
      ctx.beginPath(); ctx.moveTo(x,y);
      const endX = cruisingSelf ? x : x+dx*3.5;
      const endY = cruisingSelf ? y + scale*4.2 : y+dy*2.9+scale*.72;
      const traveling = !cruisingSelf && (moving >= .1 || Math.hypot(track[0].x-rp.x,track[0].y-rp.y)>=5);
      if (cruisingSelf) {
        ctx.bezierCurveTo(x, y + scale*1.3, x, y + scale*2.8, endX, endY);
      } else if (!traveling) {
        ctx.bezierCurveTo(x+dx,y+dy,x+dx*2,y+dy*2.1,endX,endY);
      } else {
        ctx.lineTo(x+dx*.6, y+dy*.6);
        for (let i=track.length-1; i>=0; i--) {
          const p = track[i];
          ctx.lineTo(x+dx*.6+(p.x-rp.x)*cam.zoom,y+dy*.6+(p.y-rp.y)*cam.zoom);
        }
      }
      const fade = ctx.createLinearGradient(x,y,
        traveling ? x+(track[0].x-rp.x)*cam.zoom+dx : endX,
        traveling ? y+(track[0].y-rp.y)*cam.zoom+dy : endY);
      fade.addColorStop(0,color+"b8"); fade.addColorStop(1,color+"00");
      ctx.lineCap="round"; ctx.strokeStyle=fade; ctx.lineWidth=Math.max(1.2,scale*(cruisingSelf ? .055 : .028+.05*warp)); ctx.stroke();
      ctx.globalAlpha=.16; ctx.lineWidth=scale*(cruisingSelf ? .20 : .14+warp*.25); ctx.stroke(); ctx.globalAlpha=1;
    }
  }
  window.VoidFlight = {sky,steer,project,thrust,warpFactor};
})();
