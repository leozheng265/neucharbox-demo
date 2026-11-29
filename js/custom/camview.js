// The AI camera's own picture (kit_camera): what the room looks like from the camera, beside the objects it lists. A
// small render of the room from the camera's eye (measure.js eyeOf: its position and facing, CAMERA_FOV across), drawn
// into a canvas on the device's card. Page only: the box reads the object list, not the picture.
//   createCamView({ R }) → { shoot(holder, canvas) → bool }
//   viewCamera(THREE, holder, cam?) → a PerspectiveCamera at the eye (VIEW_W × VIEW_H, CAMERA_FOV across)
// shoot() renders into the bottom-left corner of the room's own canvas and copies it out at once; it runs in a frame
// callback, before the room's own render paints over the whole canvas in the same frame, so nothing shows there. The
// main renderer draws it (tone mapping and colours as the room's, no second WebGL context) without the room's post
// effects (ambient occlusion, bloom).
import { eyeOf, CAMERA_FOV } from './measure.js';

export const VIEW_W = 320, VIEW_H = 240;
// the vertical field of view for CAMERA_FOV across at 4:3
export const VIEW_VFOV = (2 * Math.atan(Math.tan(((CAMERA_FOV / 2) * Math.PI) / 180) * (VIEW_H / VIEW_W)) * 180) / Math.PI;

export function viewCamera(THREE, holder, cam = new THREE.PerspectiveCamera(VIEW_VFOV, VIEW_W / VIEW_H, 0.03, 30)) {
  holder.updateWorldMatrix(true, true);
  const { at, fwd } = eyeOf(THREE, holder);
  cam.position.copy(at); cam.up.set(0, 1, 0); cam.lookAt(at.clone().add(fwd)); cam.updateMatrixWorld();
  return cam;
}

export function createCamView({ R }) {
  const THREE = R.THREE, cam = new THREE.PerspectiveCamera(VIEW_VFOV, VIEW_W / VIEW_H, 0.03, 30);
  const vp = new THREE.Vector4(), sc = new THREE.Vector4();
  return {
    shoot(holder, out) {
      const r = R.renderer, dom = r.domElement, pr = r.getPixelRatio();
      const cw = Math.ceil(VIEW_W / pr), ch = Math.ceil(VIEW_H / pr), dw = Math.min(dom.width, Math.floor(cw * pr)), dh = Math.min(dom.height, Math.floor(ch * pr));
      if (!holder || !out || dw < 40 || dh < 30) return false;
      viewCamera(THREE, holder, cam);
      r.getViewport(vp); r.getScissor(sc); const scOn = r.getScissorTest(), target = r.getRenderTarget();
      try {
        r.setRenderTarget(null); r.setViewport(0, 0, cw, ch); r.setScissor(0, 0, cw, ch); r.setScissorTest(true);
        r.render(R.scene, cam);
        out.getContext('2d').drawImage(dom, 0, dom.height - dh, dw, dh, 0, 0, out.width, out.height);
      } finally { r.setViewport(vp); r.setScissor(sc); r.setScissorTest(scOn); r.setRenderTarget(target); }
      return true;
    },
  };
}
