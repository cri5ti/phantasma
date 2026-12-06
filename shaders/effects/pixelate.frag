// @name  Pixelate
// @desc  mosaic blocks or dots
// @param size number 16 1 160 1 hint="block size, stage px"
// @param kick number 0 0 4 label="Beat kick" hint="blocks grow on each beat"
// @param dots bool   false
// @param gap  number 0 0 1 hint="darken the seams between blocks"

void main(){
  float cell = max(1.0, u_size * (1.0 + u_kick * uPulse) * uPx);
  vec2 p = gl_FragCoord.xy - 0.5 * uRes, id = floor(p / cell);
  vec4 c = src(((id + 0.5) * cell + 0.5 * uRes) / uRes);
  vec2 q = p / cell - id - 0.5;
  if (u_dots > 0.5) c.a *= 1.0 - smoothstep(0.5 - 1.0 / cell, 0.5, length(q));
  float edge = smoothstep(0.5 - max(1.0 / cell, 0.08), 0.5, max(abs(q.x), abs(q.y)));
  c.rgb *= 1.0 - u_gap * edge;
  outColor = c;
}
