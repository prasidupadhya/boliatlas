import * as THREE from "three";
import { pineBough, randomSource, surface } from "./village-panorama.js";

const { sin, cos, PI } = Math;
const Point = THREE.Vector3;

function spray(kind: "grass" | "pipal" | "gurans") {
  const context = surface(256, 256), rand = randomSource(98);
  for (let index = 0; index < (kind === "grass" ? 52 : 115); index++) {
    const across = rand() * 230 + 13, top = 27 + rand() * 158 + Math.abs(across - 128) * .32;
    context.beginPath(); context.moveTo(kind === "grass" ? across + rand() * 55 - 27 : 128, 256);
    context.quadraticCurveTo(across - 15, top + 36, across, top);
    context.lineWidth = kind === "grass" ? 3 + rand() * 3 : 2;
    context.strokeStyle = kind === "grass" ? `hsl(60 30% ${28 + rand() * 50}%)` : "#655130";
    context.stroke();
    if (kind === "grass") continue;
    context.save(); context.translate(across, top); context.rotate(rand() * 3 - 1.5);
    context.fillStyle = `hsl(${74 + rand() * 34} 37% ${13 + rand() * 16 + (180 - top) * .1}%)`;
    context.beginPath(); context.moveTo(0, 0); context.bezierCurveTo(-20, -14, -24, 8, 0, 35);
    context.bezierCurveTo(22, 8, 18, -14, 0, 0); context.fill();
    if (kind === "gurans" && top < 122 && rand() < .54) {
      for (let petal = 0; petal < 14; petal++) {
        context.rotate(2.4); context.fillStyle = `hsl(${350 + rand() * 14} 85% ${32 + rand() * 31}%)`;
        context.beginPath(); context.ellipse(rand() * 19, 0, 10, 7, 0, 0, PI * 2); context.fill();
      }
    }
    context.restore();
  }
  return context.canvas;
}

function botanical(canvas: HTMLCanvasElement) {
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map, alphaTest: .42, side: THREE.DoubleSide, roughness: 1,
    emissiveMap: map, emissive: "#665336" });
}

function finish(kind: "stone" | "slate" | "earth" | "lime" | "bark", tint: string) {
  const rand = randomSource(91);
  const dim = 512;
  const context = surface(dim, dim);
  context.fillStyle = kind === "stone" || kind === "slate" ? "#645a51" : "#e4e0ce";
  context.fillRect(0, 0, dim, dim);
  if (kind === "stone" || kind === "slate") {
    const height = kind === "stone" ? 64 : 32;
    for (let row = 0; row < dim; row += height) {
      for (let left = -rand() * 90; left < dim;) {
        const width = kind === "stone" ? 58 + rand() * 84 : 59;
        const shade = 49 + rand() * 39;
        const slab = context.createLinearGradient(0, row, 0, row + height);
        slab.addColorStop(0, `hsl(40 8% ${shade * .61}%)`);
        slab.addColorStop(.24, `hsl(35 8% ${shade}%)`);
        slab.addColorStop(1, `hsl(${rand() < .18 ? 72 : 32} 14% ${shade - 7}%)`);
        context.fillStyle = slab;
        context.beginPath(); context.roundRect(left, row + rand() * 3, width - 2, height - 3, kind === "stone" ? [rand() * 19, 7, rand() * 15, 5] : 2); context.fill();
        left += width;
      }
    }
  }
  // Direct ImageData pixel-buffer grain replaces 38,000 Canvas2D fillRect calls per texture
  const img = context.getImageData(0, 0, dim, dim);
  const data = img.data;
  const alpha = 0x38 / 255;
  const invA = 1 - alpha;
  const maxH = kind === "bark" ? 62 : kind === "earth" ? 10 : 0;
  for (let count = 0; count < 38000; count++) {
    const bright = rand() > .5;
    const size = count < 500 ? 18 : 2;
    const x0 = Math.floor(rand() * dim);
    const y0 = Math.floor(rand() * dim);
    const rw = Math.max(1, Math.floor(rand() * size));
    const rh = Math.max(1, Math.floor(rand() * (maxH || size)));
    const sr = bright ? 255 * alpha : 57 * alpha;
    const sg = bright ? 255 * alpha : 41 * alpha;
    const sb = bright ? 255 * alpha : 21 * alpha;
    const yEnd = Math.min(dim, y0 + rh);
    const xEnd = Math.min(dim, x0 + rw);
    for (let y = y0; y < yEnd; y++) {
      let idx = (y * dim + x0) * 4;
      for (let x = x0; x < xEnd; x++, idx += 4) {
        data[idx] = data[idx]! * invA + sr;
        data[idx + 1] = data[idx + 1]! * invA + sg;
        data[idx + 2] = data[idx + 2]! * invA + sb;
      }
    }
  }
  context.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(context.canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.repeat.set(kind === "earth" || kind === "bark" ? 1 : 3, 1);
  map.anisotropy = 4;
  const relief = map.clone(); relief.colorSpace = THREE.NoColorSpace;
  return new THREE.MeshStandardMaterial({ color: tint, map, roughnessMap: relief, bumpMap: relief, bumpScale: kind === "stone" ? .29 : .12, side: THREE.DoubleSide });
}

export function village(scene: THREE.Scene, time: THREE.IUniform<number>, narrow: boolean) {
  const rand = randomSource(612);
  const stone = finish("stone", "#b3a797"), slate = finish("slate", "#485261");
  const lime = finish("lime", "#fff4d9");
  const clay = lime.clone();
  clay.color.set("#c04d28");
  const earth = finish("earth", "white");
  const fields = ["#85934a", "#be944e", "#a4a559", "#64793c", "#c6ac59", "#817355"].map((color, index) => {
    const field = (index === 5 ? stone : earth).clone();
    field.color.set(color); field.vertexColors = true; return field;
  });
  const wood = finish("bark", "#593322");
  const lamp = new THREE.MeshBasicMaterial({ color: "#ffab40" });
  const needles = botanical(pineBough()), leaves = botanical(spray("pipal"));
  const flowers = botanical(spray("gurans")), grass = botanical(spray("grass"));
  const cube = new THREE.BoxGeometry(), card = new THREE.PlaneGeometry();
  const bough = new THREE.PlaneGeometry().translate(.47, 0, 0);
  const cob = new THREE.SphereGeometry(1, 10, 8), kernels = new THREE.MeshStandardMaterial();
  const stem = new THREE.CylinderGeometry(.68, 1, 1, 12);
  const batches = new Map<THREE.BufferGeometry, Map<THREE.Material, [THREE.Matrix4, THREE.Color][]>>();
  const parent = new THREE.Object3D(), part = new THREE.Object3D();
  function place(shape: THREE.BufferGeometry, material: THREE.Material, left: number, up: number, depth: number,
    width: number, height: number, length: number, tint = "white") {
    part.position.set(left, up, depth); part.scale.set(width, height, length); part.updateMatrix();
    if (!batches.has(shape)) batches.set(shape, new Map());
    const group = batches.get(shape)!;
    if (!group.has(material)) group.set(material, []);
    group.get(material)!.push([new THREE.Matrix4().multiplyMatrices(parent.matrix, part.matrix), new THREE.Color(tint)]);
    part.rotation.set(0, 0, 0);
  }
  function branch(start: THREE.Vector3, end: THREE.Vector3, radius: number) {
    const midpoint = start.clone().lerp(end, .5);
    part.quaternion.setFromUnitVectors(new Point(0, 1, 0), end.clone().sub(start).normalize());
    place(stem, wood, midpoint.x, midpoint.y, midpoint.z, radius, start.distanceTo(end), radius);
  }
  function origin(left = 0, up = 0, depth = 0, scale = 1, angle = 0) {
    parent.position.set(left, up, depth); parent.rotation.y = angle; parent.scale.setScalar(scale); parent.updateMatrix();
  }
  const edge = (left: number, step: number) => -15 + step * 4.3 + 3.2 * sin(left * .16 + step * .38) + 1.2 * cos(left * .32 - step * .26)
    + 1.03 * sin(left * .23 - step * 1.3) + .21 * cos(left * 1.36 + step) + .07 * sin(left * 3.7);
  const level = (left: number, step: number) => -8.7 + Math.hypot(left, 6) * .17 - step * .94 + .23 * sin(left * .32);
  const base = (left: number, step: number) => new Point(left, level(left, step), (edge(left, step) + edge(left, step + 1)) / 2);
  for (let step = 0; step < 16; step++) {
    for (const riser of [false, true]) {
      const positions: number[] = [], uv: number[] = [], indices: number[] = [], tones: number[] = [];
      for (let sample = 0; sample <= 480; sample++) {
        const left = sample / 3 - 80;
        const top = level(left, step);
        const front = edge(left, step + 1);
        positions.push(left, top, riser ? front : edge(left, step), left, riser ? top - 1 : top, front);
        uv.push(left / 7, 0, left / 7, riser ? .44 : 1);
        const shade = .8 + .17 * sin(left * .54 + step) + .12 * cos(left * 1.9 - step) + rand() * .14;
        const back = shade * (riser ? .94 : .46), lip = shade * (riser ? .35 : 1);
        tones.push(back, back, back, lip, lip, lip);
        const offset = sample * 2;
        if (sample) indices.push(offset - 2, offset - 1, offset, offset, offset - 1, offset + 1);
        if (riser || step > 13 || Math.abs(left) > 61) continue;
        for (let tuft = 0; tuft < 3; tuft++) {
          const height = .12 + rand() * .34;
          part.rotation.set(-.32, rand() * 2 - 1, rand() * .36 - .18);
          place(card, grass, left, top + height * .38, front - (tuft ? rand() * 3.5 : .08), .56, height, 1,
            step % 3 ? "#c1ad70" : "#96a660");
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      geometry.setAttribute("color", new THREE.Float32BufferAttribute(tones, 3));
      geometry.setIndex(indices); geometry.computeVertexNormals();
      const field = new THREE.Mesh(geometry, fields[riser ? 5 : step * 3 % 5]!);
      field.receiveShadow = true;
      scene.add(field);
    }
  }

  const chimneys: THREE.Vector3[] = [];
  const pool = surface(128, 128);
  const falloff = pool.createRadialGradient(64, 64, 0, 64, 64, 64);
  falloff.addColorStop(0, "white"); falloff.addColorStop(1, "#ffffff00");
  pool.fillStyle = falloff; pool.fillRect(0, 0, 128, 128);
  const glow = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(pool.canvas), color: "#ff9637", blending: THREE.AdditiveBlending, transparent: true, opacity: .36, depthWrite: false });
  const shade = new THREE.MeshBasicMaterial({ map: glow.map, color: "#160c04", transparent: true, opacity: .88, depthWrite: false });
  function house(left: number, step: number, scale: number, angle: number, smoke: boolean) {
    const ground = base(left, step);
    origin(left, ground.y + .83, ground.z, scale, angle);
    const box = (material: THREE.Material, across: number, up: number, depth: number, width: number, height: number, length: number) =>
      place(cube, material, across, up, depth, width, height, length);
    box(stone, 0, -1.6, 0, 11, 3.2, 7.8);
    part.rotation.x = -PI / 2; place(card, shade, 0, .018, 0, 14, 8, 1);
    part.rotation.x = -PI / 2; place(card, glow, 0, .04, 2.69, 4, 2.4, 1);
    for (let log = 0; log < 18; log++) {
      part.rotation.x = PI / 2;
      place(stem, wood, 4.48, .13 + log % 3 * .24, 1.83 - Math.floor(log / 3) * .27, .15, .95, .15, log % 2 ? "#c99764" : "white");
    }
    box(stone, 0, 1, 0, 8, 2, 4.5);
    box(clay, 0, 2.25, 0, 8.04, 1.32, 4.54);
    box(lime, 0, 3.62, 0, 8, 1.56, 4.5);
    box(wood, 0, 2.14, 2.71, 8.9, .18, 1.66);
    box(wood, 0, 4.42, 0, 9.5, .23, 6.96);
    for (const side of [-1, 1]) {
      part.rotation.x = side * .445;
      box(slate, 0, 5.29, side * 1.82, 9.96, .24, 4.14);
      for (let course = 1; course <= 10; course++) {
        const depth = course * .37;
        part.rotation.x = side * .56;
        box(slate, 0, 6.306 - depth * .477, side * depth, 10.02, .044, .079);
      }
      for (let rafter = -6; rafter <= 6; rafter++) {
        part.rotation.x = side * .445;
        box(wood, rafter * .72, 5.08, side * 1.82, .13, .16, 4.25);
      }
      for (let row = 0; row < 12; row++) {
        const across = row * .31;
        box(wood, 0, 6.07 - across * .475, side * across, 8 - row * .004, .21, .33);
      }
      for (const up of [1.12, 3.42]) {
        box(wood, side * 4.05, up, 0, .15, 1.29, 1.3);
        box(lamp, side * 4.14, up, 0, .04, .91, .86);
        box(wood, side * 4.17, up, 0, .06, 1, .12);
      }
    }
    box(wood, 0, 6.23, 0, 10.36, .22, .29);
    for (const across of [-3.91, -1.35, 1.35, 3.91]) box(wood, across, 2.27, 3.24, .16, 4.54, .16);
    for (const up of [2.4, 3.04]) box(wood, 0, up, 3.31, 8.45, .11, .13);
    for (let across = -4; across <= 4; across += .34) box(wood, across, 2.71, 3.31, .068, .72, .07);
    for (const across of [-2.64, 0, 2.64]) {
      for (const up of [1, 3.44]) {
        const height = up === 1 && !across ? 2 : 1.32;
        box(wood, across, up, 2.31, 1.42, height, .24);
        box(wood, across, up + height / 2, 2.35, 1.72, .15, .29);
        box(lamp, across, up, 2.45, .94, height - .32, .04);
        place(card, glow, across, up, 2.61, 2.7, 2.35, 1);
        box(wood, across, up - height / 2, 2.4, 1.65, .12, .43);
        for (const diagonal of [-1, 1]) {
          part.rotation.z = diagonal * .76;
          box(wood, across, up + .37, 2.53, .048, .44, .05);
        }
        for (const bar of [-.21, .21]) box(wood, across + bar, up, 2.49, .08, height, .08);
        box(wood, across, up + .2, 2.49, 1, .09, .08);
      }
    }
    for (let corn = 0; corn < 27; corn++) {
      part.rotation.z = rand() * .36 - .18;
      place(cob, kernels, -3.8 + corn * .081, 2 - rand() * .3, 3.52, .073, .33, .09, rand() > .5 ? "#ec9922" : "#ffcf50");
    }
    if (smoke) {
      box(stone, 2.85, 6, -.88, .66, 1.96, .72);
      box(wood, 2.85, 7, -.88, .91, .17, .97);
      chimneys.push(new Point(2.85, 7, -.88).applyMatrix4(parent.matrix));
    }
  }
  for (const side of [-1, 1]) {
    house(side * 40, side < 0 ? 1 : 2, .75, side * -.28, false);
    house(side * 22, side < 0 ? 2 : 1, .66, side * -.45, true);
    house(side * (narrow ? 14 : 32), narrow ? 10 : side < 0 ? 6 : 5, narrow ? .82 : 1.18, side * -.36, side < 0);
  }
  origin();
  for (let index = 0; index < 134; index++) {
    const left = (rand() - .5) * 114;
    const step = index < 106 ? 0 : 4 + Math.floor(rand() * 5);
    if (Math.abs(left) < 14 || (step && Math.abs(left) < 39)) continue;
    const ground = base(left, step);
    const height = 1.8 + rand() ** 2 * 7;
    branch(ground, ground.clone().add(new Point(0, height * .97, 0)), height * .014);
    const spread = height * (.17 + rand() * .12);
    for (let tier = 0; tier < 82; tier++) {
      const fraction = tier / 82, angle = tier * 2.4 + rand() * .5;
      const radius = spread * (1 - fraction ** 1.45) * (.63 + rand() * .53);
      part.rotation.set(-.27, angle, fraction * .88 - .51 + rand() * .56, "YXZ");
      place(bough, needles, left, ground.y + height * (.18 + fraction * .79), ground.z,
        radius, height * (.165 - fraction * .08), 1, cos(angle) < -.45 ? "#ffedc5" : "#92ac99");
    }
  }
  const tree = base(narrow ? -21 : -44, 5);
  origin(tree.x, tree.y + .55, tree.z);
  place(cube, stone, 0, -.95, 0, 8, 2, 5);
  place(cube, stone, 0, .3, 0, 6, .6, 4);
  part.rotation.x = -PI / 2; place(card, shade, 0, .62, 0, 5, 4, 1);
  function pipal(start: THREE.Vector3, angle: number, length: number, order: number) {
    const end = start.clone().add(new Point(sin(angle), cos(angle), rand() - .5).multiplyScalar(length));
    const bend = start.clone().lerp(end, .5).add(new Point((rand() - .5) * length * .35, 0, rand() * .4));
    branch(start, bend, length * .13); branch(bend, end, length * .104);
    if (order) {
      for (const side of [-1, 1]) pipal(end, angle + side * (.27 + rand() * .65), length * .71, order - 1);
    } else {
      for (let cluster = 0; cluster < 25; cluster++) {
        const radius = 1.1 + rand() * 1.6, rise = rand() * 2;
        part.rotation.set(-rand(), rand() * 2 - 1, rand() * 2 - 1);
        place(card, leaves, end.x + rand() * 3 - 1.5, end.y + rise, end.z + rand() * 3, radius, radius, 1,
          rise > 1.3 ? "#ffeca1" : "#899952");
      }
    }
  }
  pipal(new Point(), .09, 4.4, 5);
  origin();
  for (let index = 0; index < 160; index++) {
    const step = index / 12;
    const left = -44 + step * 4.8 + sin(step * 1.45) * 2;
    const ground = base(left, step);
    part.rotation.y = .8 + rand() * .2;
    place(cube, stone, left, ground.y + .3, ground.z, 2.14 + rand() * .45, .56, .76);
    for (const side of [-1, 1]) {
      part.rotation.set(rand(), rand(), rand());
      place(cob, stone, left + side * .88, ground.y + .28, ground.z - side * .85, .24 + rand() * .35, .29, .41);
    }
  }
  for (let index = 0; index < 275; index++) {
    const left = (rand() - .5) * 100;
    const ground = base(left, 7 + Math.floor(rand() * 5));
    ground.z += (rand() - .5) * 2.8;
    const radius = .27 + rand() * .94;
    for (let bloom = 0; bloom < 6; bloom++) {
      part.rotation.set(-rand() * .85, rand() * 2 - 1, rand() - .5);
      place(card, bloom < 4 ? leaves : flowers, left + rand() - .5, ground.y + radius * .65, ground.z + rand(), radius * 1.75, radius * 1.65, 1);
    }
  }
  const colors = ["#1647a5", "#fffae7", "#C8102E", "#18733e", "#ffb900"];
  // GPU vertex-shader prayer flag ripple: zero per-frame CPU geometry or normal recomputation
  const cloth = colors.map(color => {
    const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: .16, map: lime.map, side: THREE.DoubleSide });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = time;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aPhase;\nuniform float uTime;")
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          float down = -position.y;
          float waveArg = aPhase + uTime * 2.1 + down * 3.0 + position.x * 2.4;
          transformed.z += down * (0.34 + 0.23 * sin(waveArg));`,
        );
    };
    return mat;
  });
  let flagIndex = 0;
  for (const side of [-1, 1]) {
    const first = narrow ? 22 : 46, last = narrow ? 5 : 18;
    const point = (fraction: number) => new Point(side * (first + (last - first) * fraction),
      (narrow ? -10.8 : 2.8) - (narrow ? 1 : 5) * fraction - (narrow ? 1.25 : 3.3) * sin(fraction * PI), (narrow ? 43 : 22) + 2 * fraction);
    for (const fraction of [0, 1]) {
      const top = point(fraction);
      branch(top.clone().setY(-27), top.clone().add(new Point(0, .55, 0)), .09);
    }
    const count = narrow ? 16 : 21;
    for (let index = 0; index < count; index++) {
      branch(point(index / count), point((index + 1) / count), .027);
      const geo = new THREE.PlaneGeometry((first - last) / count * .86, 1.53, 5, 6);
      geo.translate(0, -.765, 0);
      const phases = new Float32Array(geo.attributes.position!.count).fill(flagIndex++);
      geo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
      const flag = new THREE.Mesh(geo, cloth[index % 5]);
      flag.position.copy(point((index + .5) / count));
      flag.rotation.z = side * Math.atan(((narrow ? 1 : 5) + (narrow ? 1.25 : 3.3) * PI * cos(PI * (index + .5) / count)) / (first - last));
      scene.add(flag);
    }
  }
  for (const [shape, materials] of batches) {
    for (const [material, instances] of materials) {
      const mesh = new THREE.InstancedMesh(shape, material, instances.length);
      instances.forEach(([matrix, tint], index) => { mesh.setMatrixAt(index, matrix); mesh.setColorAt(index, tint); });
      mesh.castShadow = material !== lamp && !material.transparent; mesh.receiveShadow = true;
      scene.add(mesh);
    }
  }
  return { chimneys, update() {
    lamp.color.set("#ffab40").multiplyScalar(.92 + .08 * sin(time.value * 3));
  } };
}
