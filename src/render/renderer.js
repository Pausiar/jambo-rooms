import * as THREE from 'three';

// Low-resolution WebGL renderer: the drawing buffer is scaled by RENDER_SCALE
// and the canvas is stretched to the window with pixelated filtering.
export function createRenderer(canvas, cfg) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  renderer.setPixelRatio(cfg.RENDER_SCALE);

  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.imageRendering = 'pixelated';

  const fogColor = new THREE.Color(cfg.FOG_COLOR);

  const scene = new THREE.Scene();
  scene.background = fogColor.clone();
  scene.fog = new THREE.Fog(fogColor, cfg.FOG_NEAR, cfg.FOG_FAR);

  const ambient = new THREE.AmbientLight(0xfff2c0, 0.45);
  scene.add(ambient);

  const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 80);
  camera.rotation.order = 'YXZ';

  function resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    // updateStyle=false: CSS size stays 100% so the canvas scales up pixelated.
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function onWindowResize() {
    resize();
  }

  function render() {
    renderer.render(scene, camera);
  }

  function dispose() {
    window.removeEventListener('resize', onWindowResize);
    scene.fog = null;
    scene.background = null;
    renderer.dispose();
  }

  window.addEventListener('resize', onWindowResize);
  resize();

  return { renderer, scene, camera, resize, render, dispose };
}
