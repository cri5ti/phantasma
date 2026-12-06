// @name  Push
// @desc  the next clip pushes the current one out of the frame
// @param direction select left options=left,right,up,down hint="the way the pictures move"
// @param gap       number 0 0 0.2 0.002 hint="empty space between the two"

void main(){
  vec2 d = u_direction < 0.5 ? vec2(-1.0, 0.0) : u_direction < 1.5 ? vec2(1.0, 0.0) : u_direction < 2.5 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
  float span = 1.0 + u_gap;
  vec2 a = vUv - d * uProgress * span, b = a + d * span;
  bool inA = a.x >= 0.0 && a.x <= 1.0 && a.y >= 0.0 && a.y <= 1.0;
  bool inB = b.x >= 0.0 && b.x <= 1.0 && b.y >= 0.0 && b.y <= 1.0;
  outColor = inA ? from(a) : inB ? to(b) : vec4(0.0);
}
