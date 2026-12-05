const CANVAS_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const SURFACE_WAIT_MS = 3000;

async function waitForSurface(canvas, signal) {
  const deadline = performance.now() + SURFACE_WAIT_MS;
  for (;;) {
    if (signal.aborted) throw new Error('Game display setup was cancelled.');
    if (canvas.nativeElement.nativeView?.getSurface()?.isValid()) return;
    if (performance.now() >= deadline) throw new Error('Android did not open the game display surface.');
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
}

function checkShaders(context) {
  // The canvas wrapper can return a WebGLShader containing no native handle.
  // Passing that wrapper to its native compileShader call terminates V8.
  const createShader = context.createShader.bind(context);
  context.createShader = (type) => {
    const shader = createShader(type);
    if (!shader?.native) throw new Error('Android WebGL could not create a shader.');
    return shader;
  };

  const sources = [
    [context.VERTEX_SHADER, '#version 300 es\nvoid main(){gl_Position=vec4(0.0,0.0,0.0,1.0);}'],
    [context.FRAGMENT_SHADER, '#version 300 es\nprecision mediump float;out vec4 color;void main(){color=vec4(1.0);}'],
  ];
  for (const [type, source] of sources) {
    const shader = context.createShader(type);
    try {
      context.shaderSource(shader, source);
      context.compileShader(shader);
      if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) {
        throw new Error('Android WebGL could not compile a startup shader.');
      }
    } finally {
      context.deleteShader(shader);
    }
  }
}

export async function prepareNativeWebGL(parent, width, height, signal, preferThreaded) {
  const modes = preferThreaded ? [true, false] : [false];
  for (const threaded of modes) {
    const canvas = document.createElementNS(CANVAS_NAMESPACE, 'canvas');
    canvas.className = 'three-world-canvas';
    canvas.width = width;
    canvas.height = height;
    Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', touchAction: 'none' });
    try {
      parent.append(canvas);
      // Start on the real display surface so the GL context doesn't have to
      // switch from a temporary offscreen target during shader warmup.
      await waitForSurface(canvas, signal);
      const context = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance', threaded });
      if (!context) throw new Error('Android WebGL 2 is unavailable.');
      checkShaders(context);
      return { canvas, context };
    } catch (error) {
      canvas.remove();
      // Recreate the surface for the direct context. A canvas cannot change
      // its threading mode once its WebGL context has been initialized.
      if (signal.aborted || !threaded) throw error;
    }
  }
  throw new Error('Android could not start the game display.');
}
