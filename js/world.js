// The map: the sunset photo (assets/sky.jpg) shown exactly as it is, plus a walkable ground.
// The ground is the photo's own ground projected from where the photo was taken (CAM_H above the floor),
// so from the spawn point the view is pixel-for-pixel the picture. Near your feet, a tile cut from the
// same photo adds sharp detail in the photo's own colours, so it stays crisp wherever you walk.
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

export const CAM_H = 1.7;     // height the photo was taken from (m)
const TOP_R = 8.0;            // half-size of the high-res top-down ground texture (m)
export const SUN_DIR = new THREE.Vector3(0.786, 0.041, 0.617).normalize();   // from the photo

const EQUIRECT = /* glsl */`
  vec2 equirectUv(vec3 d) {
    return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
  }
  // sample with seam-safe derivatives (atan jumps from 1 to 0 on one meridian)
  vec4 sampleEquirect(sampler2D t, vec3 d) {
    vec2 uv = equirectUv(d);
    vec2 uv2 = vec2(fract(uv.x + 0.5), uv.y);
    vec2 dx = dFdx(uv), dy = dFdy(uv), dx2 = dFdx(uv2), dy2 = dFdy(uv2);
    if (abs(dx.x) + abs(dy.x) > abs(dx2.x) + abs(dy2.x)) { dx = dx2; dy = dy2; }
    return textureGrad(t, uv, dx, dy);
  }`;

export function createWorld({ renderer, scene, base = './assets/' }) {
  const tl = new THREE.TextureLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const sky = tl.load(base + 'sky.jpg');
  sky.colorSpace = THREE.SRGBColorSpace; sky.anisotropy = aniso; sky.generateMipmaps = true;
  sky.minFilter = THREE.LinearMipmapLinearFilter; sky.wrapS = THREE.RepeatWrapping;
  const top = tl.load(base + 'ground_top.jpg');
  top.colorSpace = THREE.SRGBColorSpace; top.flipY = false; top.anisotropy = aniso;
  const tile = tl.load(base + 'ground_tile.jpg');
  tile.colorSpace = THREE.SRGBColorSpace; tile.wrapS = tile.wrapT = THREE.RepeatWrapping; tile.anisotropy = aniso;

  // ---- sky: a sphere that always follows the eye => no parallax, exactly the picture ----
  const skyMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: sky } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform sampler2D map; varying vec3 vDir; ${EQUIRECT}
      void main(){ gl_FragColor = sampleEquirect(map, normalize(vDir));
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, depthWrite: false, depthTest: true, toneMapped: false,
  });
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(100, 64, 32), skyMat);
  skyMesh.frustumCulled = false; skyMesh.renderOrder = -10;
  skyMesh.onBeforeRender = (r, s, cam) => { cam.getWorldPosition(skyMesh.position); skyMesh.updateMatrixWorld(); };
  scene.add(skyMesh);

  // ---- ground ----
  const groundMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: sky }, top: { value: top }, tile: { value: tile }, camH: { value: CAM_H }, topR: { value: TOP_R }, eye: { value: new THREE.Vector3() } },
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform sampler2D map, top, tile; uniform float camH, topR; uniform vec3 eye; varying vec3 vW; ${EQUIRECT}
      float lum(vec3 c){ return dot(c, vec3(0.2126,0.7152,0.0722)); }
      void main(){
        vec2 p = vW.xz; float r = length(p);
        // the photo's ground, as seen from where it was taken
        vec4 photo;
        if (r < topR) photo = texture2D(top, (p + topR) / (2.0 * topR));
        else photo = sampleEquirect(map, normalize(vec3(p.x, -camH, p.y)));
        // blurred photo colour (only the colour/brightness of each patch of ground)
        vec4 soft = r < topR ? textureLod(top, (p + topR) / (2.0 * topR), 6.0) : photo;
        // sharp real ground, two scales so the tile doesn't repeat visibly
        vec3 t1 = texture2D(tile, p * 0.5).rgb, t2 = texture2D(tile, vec2(p.y, -p.x) * 0.23 + 0.37).rgb;
        vec3 tileC = mix(t1, t2, 0.35);
        vec3 near = soft.rgb * (tileC / vec3(0.0401, 0.0194, 0.0158));   // tile / its average colour = pure detail
        // how much detail to add: a lot near you and away from the photo's sharp centre, none far away
        float dEye = length(vW - eye);
        float blurry = smoothstep(1.2, 3.0, r);                 // the photo is sharp right under the camera
        float closeToMe = 1.0 - smoothstep(4.0, 9.0, dEye);
        // standing at the spawn, keep the photo exact
        float atSpawn = 1.0 - smoothstep(0.4, 1.5, length(eye.xz));
        float k = blurry * closeToMe * (1.0 - atSpawn);
        gl_FragColor = vec4(mix(photo.rgb, near, k), 1.0);
        #include <colorspace_fragment>
      }`,
    toneMapped: false,
  });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 96).rotateX(-Math.PI / 2), groundMat);
  ground.renderOrder = -5;
  scene.add(ground);

  // ---- shadows from the sun, on a see-through catcher just above the ground ----
  const shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.32 }));
  shadowCatcher.position.y = 0.003; shadowCatcher.receiveShadow = true; scene.add(shadowCatcher);

  // sun is almost on the horizon in the photo; lift it a little so shadows stay a sensible length
  const sunDir = SUN_DIR.clone(); sunDir.y = Math.max(sunDir.y, 0.42); sunDir.normalize();
  const sun = new THREE.DirectionalLight(0xffd9b0, 1.6);
  sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera; sc.left = -6; sc.right = 6; sc.top = 6; sc.bottom = -6; sc.near = 0.5; sc.far = 30;
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  // ---- image-based lighting from the same photo (HDR) so skeletons and the sword sit in it ----
  const pmrem = new THREE.PMREMGenerator(renderer);
  new RGBELoader().load(base + 'env.hdr', (hdr) => {
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = pmrem.fromEquirectangular(hdr).texture; hdr.dispose(); pmrem.dispose();
  });

  return {
    update(eye) {
      groundMat.uniforms.eye.value.copy(eye);
      shadowCatcher.position.x = eye.x; shadowCatcher.position.z = eye.z;
      sun.target.position.set(eye.x, 0, eye.z); sun.position.copy(sun.target.position).addScaledVector(sunDir, 15);
    },
  };
}
