// @name Transition
// A transition between two clips, recompiled on save. See src/gen/userShaders.ts for everything available.
//
//   from(uv)  the outgoing clip      to(uv)  the incoming one      uProgress  0 → 1
// Colours come (and go out) multiplied by alpha, so mix() just works. At 0 show only from(), at 1 only to().
//
// @param softness number 0.2 0.001 1

void main(){
  float n = clamp((fbm(vUv * vec2(uRes.x / uRes.y, 1.0) * 4.0) - 0.2) / 0.6, 0.0, 1.0);
  float th = mix(-u_softness, 1.0 + u_softness, uProgress);
  outColor = mix(from(vUv), to(vUv), 1.0 - smoothstep(th - u_softness, th + u_softness, n));
}
