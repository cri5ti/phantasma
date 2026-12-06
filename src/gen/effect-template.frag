// @name Effect
// A project shader used as an effect: it reads the clip's picture with src(uv) and writes the new one. Recompiled on
// save. See src/gen/userShaders.ts for everything available.
//
//   uRes   size of the picture (px)          uPx   its pixels per stage pixel (write sizes as 12.0 * uPx)
//
// @param split  number 6 0 80 0.5 label="RGB split" hint="stage px"
// @param kick   number 1 0 4 label="Beat kick"
// @param amount number 1 0 1 label="Mix"

void main(){
  vec4 base = src(vUv);
  vec2 d = vec2(u_split * uPx * (1.0 + u_kick * uPulse), 0.0) / uRes;
  vec4 l = src(vUv - d), r = src(vUv + d);
  vec4 fx = vec4(l.r, base.g, r.b, max(base.a, max(l.a, r.a)));
  outColor = mix(base, fx, u_amount);
}
