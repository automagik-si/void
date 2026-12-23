// Background for copilot selection. The picker owns the animation loop.
(() => {
  const canvas = document.getElementById("dust");
  const ctx = canvas.getContext("2d");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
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
    try { localStorage.setItem("void.flight.depth", String(+enabled)); } catch {}
    return { enabled };
  }
  try { enabled = localStorage.getItem("void.flight.depth") !== "0"; } catch {}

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
  function drawBackground(now) {
    ctx.clearRect(0,0,innerWidth,innerHeight);
    if (!enabled) return;
    const day = document.documentElement.dataset.theme === "day";
    const time = reduced.matches ? 0 : now*.001;
    const w = innerWidth+240, h = innerHeight+240;
    const palette = day ? ["#7164ad","#6592bc","#bd7a98"] : ["#c3baf7","#9ddefb","#ffd2e4"];
    // Layers of distant, diffuse colour give the eye depth cues in the void.
    ctx.globalAlpha = day ? .112 : .068;
    for (let i=0; i<12; i++) {
      const depth = .022+.013*(i%4);
      const x = wrap(i*677,innerWidth+900)-450;
      const y = wrap(i*439+time*210*depth,innerHeight+520)-260;
      ctx.drawImage(haze[i%3],x-440,y-250,880,500);
    }
    for (let i=0; i<count; i++) {
      const p = motes[i], d = p.depth;
      const x = wrap(p.x*w + d*time*.6,w)-120;
      const y = wrap(p.y*h + d*time*135,h)-120;
      const r = (.47+d)*p.radius;
      ctx.fillStyle = palette[Math.floor(p.hue*3)];
      if (r > 2.7) {
        ctx.globalAlpha = day ? .27 : .4;
        ctx.drawImage(haze[i%3],x-r*2.4,y-r*2.4,r*4.8,r*4.8);
        continue;
      }
      ctx.globalAlpha = (.16+d*.19)*(day ? 1 : 1.5);
      ctx.beginPath();
      ctx.arc(x,y,r,0,Math.PI*2);
      ctx.fill();
    }
    if (window.VoidHangarScreen) {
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

  window.VoidSpatial25D = { setEnabled, isEnabled: () => enabled, drawBackground };
})();
