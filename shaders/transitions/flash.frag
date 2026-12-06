// @name  Flash
// @desc  through a flash of colour: white for a hit, black for a dip
// @param color     color  #ffffff
// @param sharpness number 3 0.5 12 0.1 hint="higher = a shorter flash"

void main(){
  float p = uProgress, k = pow(max(sin(3.14159265 * p), 0.0), u_sharpness) * u_color.a;
  vec4 c = mix(from(vUv), to(vUv), smoothstep(0.42, 0.58, p));
  outColor = mix(c, vec4(u_color.rgb, 1.0), k);
}
