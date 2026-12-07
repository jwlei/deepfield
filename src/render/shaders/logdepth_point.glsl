// Logarithmic depth for point sprites, written by the vertex instead of every fragment.
//
// three's log depth writes gl_FragDepth in the fragment shader, and a shader that writes its own
// depth switches off the GPU's early depth test: every fragment of every star runs before the depth
// test can drop the ones behind a planet. A point sprite has one depth for all its fragments (its
// vertex's), so the same value can be put into gl_Position.z instead: the rasterizer then produces
// exactly the depth the fragment shader used to write, and early-Z stays on.
//   three's fragment depth:  log2(1 + w) · logDepthBufFC · 0.5       (window depth, 0 … 1)
//   here:                    z = (log2(1 + w) · logDepthBufFC − 1) · w   (clip z; z / w · 0.5 + 0.5 is the same)
// Only for a perspective camera (three keeps gl_FragCoord.z otherwise), and only for a vertex inside
// the usual depth range: one nearer than the near plane, beyond the far one, or moved out of view on
// purpose (stars.vert hides a star at z = 2w) is clipped exactly as before.
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
uniform float logDepthBufFC;
#endif

void pointLogDepth() {
#ifdef USE_LOGARITHMIC_DEPTH_BUFFER
  if (projectionMatrix[2][3] == -1.0 && abs(gl_Position.z) <= gl_Position.w) {
    gl_Position.z = (log2(max(1e-6, 1.0 + gl_Position.w)) * logDepthBufFC - 1.0) * gl_Position.w;
  }
#endif
}
