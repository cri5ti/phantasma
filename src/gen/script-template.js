// @name Script
// @desc A starting point: a pulsing dot that draws a line to a caption. Edit and save, the clip redraws.
//
// A script generator is JavaScript. Header lines (`// @…`) become inspector controls:
//   @param <key> <number|int|color|bool|select|text|font> <default> [min max [step]] [options=a,b] [group=…] [hint="…"]
//   @data  <name> <json file>      → g.data.<name>      (the file is read again whenever it changes)
//   @image <name> <picture>        → g.images.<name>    (HTMLImageElement, or null until loaded)
//   @font  <family>                a Google font to load      @context webgl → g.gl is a WebGL2 context
//
// draw(g) is called for every frame and must depend only on g (scrubbing and renders draw frames in any order).
//   g.ctx   2D context, in stage units g.W × g.H     g.p   the params now (keyframes and audio modulation applied)
//   g.t     seconds since the clip started           g.rng()   a random number, the same on every frame
//   helpers: clamp lerp smooth(a,b,x) ease(name,x) window(t,a,b,fadeIn,fadeOut) rgba(color,alpha) wrap(text,maxWidth) once(key,fn)
//
// @param color   color  #E8C275
// @param text    text   Hello
// @param font    font   Inter
// @param size    number 64 8 400 1 group=Text
// @param x       number 0.5 0 1 0.001 group=Position
// @param y       number 0.5 0 1 0.001 group=Position
// @param draw    number 1.2 0.1 10 0.05 group=Timing label="Line draw (s)"
// @param pulse   number 1.8 0.2 10 0.1 group=Timing label="Pulse period (s)"

function draw(g) {
  const { ctx, W, H, p, t } = g;
  const dot = { x: W * p.x, y: H * p.y };
  const k = g.ease('easeOut', t / p.draw);                    // 0 → 1 while the line is drawn
  const ring = (t / p.pulse) % 1;                              // 0 → 1 once per pulse

  ctx.lineWidth = 2;
  ctx.strokeStyle = ctx.fillStyle = p.color;
  ctx.beginPath(); ctx.moveTo(dot.x, dot.y); ctx.lineTo(dot.x, dot.y + H * 0.2 * k); ctx.stroke();
  ctx.beginPath(); ctx.arc(dot.x, dot.y, 7, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = g.rgba(p.color, 1 - ring);
  ctx.beginPath(); ctx.arc(dot.x, dot.y, 7 + 22 * ring, 0, Math.PI * 2); ctx.stroke();

  ctx.globalAlpha = g.smooth(p.draw * 0.6, p.draw, t);
  ctx.font = `400 ${p.size}px "${p.font}"`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(p.text, dot.x, dot.y + H * 0.2 + 16);
}
