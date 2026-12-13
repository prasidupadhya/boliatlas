import * as THREE from "three";
import { village } from "./village-model.js";
import { canUseGpuMassif, hills, hillsGpu, massif, massifGpu, paintFallback, randomSource } from "./village-panorama.js";

const noise = `
  varying vec2 coord;
  uniform float seconds;
  float hash(vec2 cell) {
    vec3 seed = fract(cell.xyx * .1031);
    seed += dot(seed, seed.yzx + 33.33);
    return fract((seed.x + seed.y) * seed.z);
  }
  float cloud(vec2 pos) {
    vec2 cell = floor(pos), weight = smoothstep(0., 1., fract(pos));
    return mix(mix(hash(cell),hash(cell+vec2(1,0)),weight.x),
      mix(hash(cell+vec2(0,1)),hash(cell+vec2(1)),weight.x),weight.y);
  }
  float haze(vec2 pos) {
    return .52*cloud(pos)+.27*cloud(pos*2.1)+.14*cloud(pos*4.3)+.07*cloud(pos*8.7);
  }`;

const vertexShader = `varying vec2 coord;
  void main(){coord=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;

function buildScene(renderer: THREE.WebGLRenderer, narrow: boolean) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2("#ffdfb8", .0043);
  const time = { value: 0 };
  const resolution = { value: new THREE.Vector2() };
  const angle = .35;
  const sky = new THREE.Mesh(new THREE.SphereGeometry(280, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { seconds: time, resolution }, vertexShader,
    fragmentShader: `${noise}
      uniform vec2 resolution;
      void main(){
        vec2 screen = gl_FragCoord.xy/resolution;
        vec2 delta = screen - vec2(.135,.82);
        delta.x *= resolution.x/resolution.y;
        float radius = length(delta);
        vec3 sky = mix(vec3(1.,.844,.63),vec3(.29,.50,.66),smoothstep(.59,1.08,screen.y));
        vec2 drift = screen*vec2(5.,29.)+vec2(seconds*.009,0.);
        float silk = haze(drift+1.6*haze(drift*.47));
        sky = mix(sky,vec3(1.,.91,.81),smoothstep(.41,.78,silk)*.48);
        sky = mix(sky,vec3(1.,.79,.52),exp(-radius*3.9));
        sky += vec3(.48,.39,.29)*exp(-radius*14.) + .47*(1.-smoothstep(.021,.026,radius));
        gl_FragColor=vec4(sky,1.);
      }`,
  }));
  sky.renderOrder = -10;
  scene.add(sky);
  const layers = new THREE.Group();
  layers.rotation.x = -angle;
  scene.add(layers);
  const gpuDisposables: (() => void)[] = [];
  let mountains: THREE.Mesh;
  let ridges: THREE.Mesh;
  if (canUseGpuMassif(renderer)) {
    const mGpu = massifGpu(renderer);
    const hGpu = hillsGpu(renderer);
    gpuDisposables.push(() => { mGpu.dispose(); hGpu.dispose(); });
    const mGeo = new THREE.PlaneGeometry(1, 1, 400, 130);
    const mMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        uColor: { value: mGpu.colorTarget.texture },
        uRelief: { value: mGpu.reliefTarget.texture },
      },
      vertexShader: `
        uniform sampler2D uRelief;
        out vec2 vUv;
        void main() {
          vUv = uv;
          vec3 pos = position;
          pos.z += texture(uRelief, uv).r * 0.023;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }`,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uColor;
        in vec2 vUv;
        out vec4 outColor;
        void main() {
          vec4 c = texture(uColor, vUv);
          if (c.a < 0.4) discard;
          outColor = c;
        }`,
      fog: false,
      toneMapped: false,
    });
    mountains = new THREE.Mesh(mGeo, mMat);
    mountains.position.z = -72;
    layers.add(mountains);

    const rMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { uColor: { value: hGpu.colorTarget.texture } },
      vertexShader: `
        out vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uColor;
        in vec2 vUv;
        out vec4 outColor;
        void main() {
          vec4 c = texture(uColor, vUv);
          if (c.a < 0.4) discard;
          outColor = c;
        }`,
      fog: false,
      toneMapped: false,
    });
    ridges = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), rMat);
    ridges.position.z = -42;
    layers.add(ridges);
  } else {
    const { canvas, relief } = massif();
    function layer(source: HTMLCanvasElement, depth: number, mountain: boolean) {
      const map = new THREE.CanvasTexture(source);
      map.colorSpace = THREE.SRGBColorSpace;
      const geometry = new THREE.PlaneGeometry(1, 1, mountain ? 400 : 1, mountain ? 130 : 1);
      if (mountain) {
        const positions = geometry.attributes.position!, uv = geometry.attributes.uv!;
        for (let index = 0; index < positions.count; index++) {
          const col = Math.round(uv.getX(index) * (source.width - 1));
          const row = Math.round((1 - uv.getY(index)) * (source.height - 1));
          positions.setZ(index, relief[row * source.width + col]! * .023);
        }
      }
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map, alphaTest: .4, fog: false, toneMapped: false }));
      mesh.position.z = depth; layers.add(mesh);
      return mesh;
    }
    mountains = layer(canvas, -72, true);
    ridges = layer(hills(), -42, false);
  }
  const model = village(scene, time, narrow);
  function vapor(smoke: boolean) {
    return new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      uniforms: { seconds: time, smoke: { value: smoke } }, vertexShader, transparent: true, depthWrite: false,
      fragmentShader: `${noise}
        uniform bool smoke;
        void main(){
          vec2 pos = coord;
          float opacity;
          if (smoke) {
            pos.x += .13*sin(pos.y*9.-seconds*.68)*pos.y-.26*pos.y;
            pos.x += .25*pos.y*(haze(pos*4.-vec2(0.,seconds*.23))-.5);
            opacity = exp(-pow(abs(pos.x-.5)/(.035+.24*pos.y),2.))*pow(1.-pos.y,1.4)*haze(pos*7.-vec2(0.,seconds*.31));
          } else {
            float fog=haze(pos*vec2(7.,4.)-vec2(seconds*.019,0.));
            opacity=smoothstep(.22,.82,fog)*sin(pos.y*3.14159)*.48;
          }
          gl_FragColor=vec4(1.,.92,.8,opacity);
        }`,
    }));
  }
  for (const chimney of model.chimneys) {
    const smoke = vapor(true);
    smoke.scale.set(6, 9, 1); smoke.position.copy(chimney); smoke.position.y += 4.5;
    scene.add(smoke);
  }
  const mist = [vapor(false), vapor(false)];
  layers.add(...mist);
  const sun = new THREE.DirectionalLight("#ffda9d", 3.65);
  sun.position.set(-49, 32, 21); sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -62, right: 62, top: 45, bottom: -45, far: 155 });
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.normalBias = .047; sun.shadow.bias = -.00025;
  const bounce = new THREE.DirectionalLight("#ffc182", .41); bounce.position.set(6, -4, 9);
  scene.add(sun, bounce, new THREE.HemisphereLight("#bddbff", "#927660", 1.52));
  const rand = randomSource(923);
  const motes = new THREE.Points(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 95 }, () =>
    new THREE.Vector3(rand() * 110 - 55, rand() * 19 - 12, 21 + rand() * 9))),
  new THREE.PointsMaterial({ size: .098, color: "#ffde82", transparent: true, opacity: .73 }));
  scene.add(motes);
  const camera = new THREE.OrthographicCamera(-50, 50, 22, -22, .1, 450);
  function layout(aspect: number) {
    const height = narrow ? 64 : Math.max(44, 80 / aspect), width = height * aspect;
    Object.assign(camera, { left: -width / 2, right: width / 2, top: height / 2, bottom: -height / 2 });
    camera.updateProjectionMatrix();
    mountains.scale.set(width * (narrow ? 1.82 : 1.04), height * (narrow ? .54 : .76), 1);
    mountains.position.y = (height - mountains.scale.y) / 2;
    ridges.scale.set(width * 1.05, height, 1);
    mist.forEach((ribbon, index) => {
      ribbon.scale.set(width * 1.1, height * .32, 1);
      ribbon.position.set(0, height * (.15 - index * .13), -53 + index * 24);
    });
  }
  function render(renderer: THREE.WebGLRenderer, pointer: THREE.Vector2, seconds: number) {
    time.value = seconds;
    renderer.getDrawingBufferSize(resolution.value);
    camera.position.set(pointer.x * 2.2, 78 * Math.sin(angle) + pointer.y, 78 * Math.cos(angle));
    camera.lookAt(0, 0, 0);
    motes.position.set(Math.sin(seconds * .17) * 2, Math.sin(seconds * .46), 0);
    model.update(); renderer.render(scene, camera);
  }
  function dispose() {
    const textures = new Set<THREE.Texture>();
    scene.traverse(object => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Points) {
        object.geometry.dispose();
        for (const value of Object.values(object.material)) if (value instanceof THREE.Texture) textures.add(value);
        object.material.dispose();
        if (object instanceof THREE.InstancedMesh) object.dispose();
      }
    });
    textures.forEach(texture => texture.dispose());
    gpuDisposables.forEach(fn => fn());
    sun.shadow.dispose();
  }
  return { layout, render, dispose, narrow };
}

export function mountVillage(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true, alpha: false });
  if (!context) return paintFallback(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const pointer = new THREE.Vector2(), target = new THREE.Vector2();
  let world: ReturnType<typeof buildScene> | undefined;
  let frame = 0, last = 0, seconds = 0, visible = false;
  function animate(now: number) {
    const elapsed = Math.min((now - last) / 1000, .08);
    seconds += elapsed; last = now;
    pointer.lerp(target, 1 - Math.exp(-elapsed * 3));
    world?.render(renderer, pointer, seconds);
    frame = requestAnimationFrame(animate);
  }
  function sync() {
    cancelAnimationFrame(frame);
    if (visible && !document.hidden && !reduced.matches) frame = requestAnimationFrame(animate);
  }
  function move(event: PointerEvent) {
    if (event.pointerType !== "mouse" || !visible || reduced.matches) return;
    const bounds = canvas.getBoundingClientRect();
    target.set((event.clientX - bounds.left) / bounds.width - .5, (event.clientY - bounds.top) / bounds.height - .5);
  }
  const resize = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const narrow = width < 720;
    if (world?.narrow !== narrow) {
      world?.dispose(); world = buildScene(renderer, narrow); renderer.shadowMap.needsUpdate = true;
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(width, height, false);
    world.layout(width / height); world.render(renderer, pointer, seconds);
    canvas.dataset.villageRenderer = "webgl"; canvas.dataset.villageReady = "true";
  });
  const observer = new IntersectionObserver(([entry]) => { visible = !!entry?.isIntersecting; sync(); });
  observer.observe(canvas); resize.observe(canvas);
  reduced.addEventListener("change", sync);
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("pointermove", move);
  return () => {
    cancelAnimationFrame(frame); observer.disconnect(); resize.disconnect();
    reduced.removeEventListener("change", sync);
    document.removeEventListener("visibilitychange", sync);
    window.removeEventListener("pointermove", move);
    world?.dispose(); renderer.dispose();
  };
}
