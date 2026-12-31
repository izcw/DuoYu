// Vite supplies the unmodified GLSL strings from the pinned distribution.
// Link only. There is no render loop or transfer of any page/DOM content.
declare const __DUOYU_GLASS_PROGRAM__: { vertex: string; fragment: string };

function prepare(finish: (success: boolean) => void) {
  const gl = new OffscreenCanvas(1, 1).getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!gl) return finish(false);
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const program = gl.createProgram();
  if (!program) return finish(false);
  const { vertex, fragment } = __DUOYU_GLASS_PROGRAM__;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return finish(false);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  const check = () => {
    if (
      parallel &&
      !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)
    ) {
      setTimeout(check, 50);
      return;
    }
    const ok = gl.getProgramParameter(program, gl.LINK_STATUS);
    gl.deleteProgram(program);
    finish(!!ok);
  };
  check();
}

// A refresh can destroy a dedicated worker halfway through a cold driver
// link. Let the next document reuse the same in-flight result instead.
const linked = new Promise<boolean>(prepare).catch(() => false);
addEventListener('connect', (event) => {
  const port = (event as MessageEvent).ports[0];
  if (!port) return;
  void linked.then((result) => {
    port.postMessage(result);
    port.close();
  });
});
export {};
