// @name  Blur dissolve
// @desc  both clips defocus as one becomes the other
// @mipmaps
// @param radius number 70 0 300 1 hint="stage px at the middle"

void main(){
  float p = uProgress, rad = u_radius * uPx * sin(3.14159265 * p);
  float lod = log2(max(1.0, rad / 9.0)), turn = hash(gl_FragCoord.xy) * 0.9;
  float k = smoothstep(0.25, 0.75, p);
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 48; i++) {
    float r = sqrt((float(i) + 0.5) / 48.0) * rad, a = float(i) * 2.39996 + turn;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * r / uRes;
    acc += mix(textureLod(uFrom, uv, lod), textureLod(uTo, uv, lod), k);
  }
  outColor = acc / 48.0;
}
