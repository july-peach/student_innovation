import { retargetAnimationFromUrl } from 'https://unpkg.com/vrm-mixamo-retarget@1.0.3/dist/index.esm.js';

/**
 * Load a Mixamo FBX animation and retarget it to a VRM model.
 *
 * This follows the spirit of the three-vrm official Mixamo example:
 * - Load FBX
 * - Retarget Mixamo rig tracks to VRM humanoid normalized bones
 *
 * Notes:
 * - Retarget quality depends on both rigs. If retarget fails, caller should fall back.
 *
 * @param {string} fbxUrl URL to Mixamo FBX animation (With Skin)
 * @param {any} vrm three-vrm VRM instance (vrm.scene, vrm.humanoid)
 * @param {object} [opts]
 * @returns {Promise<THREE.AnimationClip>}
 */
export async function loadMixamoAnimation(fbxUrl, vrm, opts = {}) {
  if (!vrm?.scene) throw new Error('VRM not ready');
  const clip = await retargetAnimationFromUrl(fbxUrl, vrm, {
    // Mixamo default clip name:
    animationClipName: 'mixamo.com',
    logWarnings: true,
    ...(opts || {}),
  });
  if (!clip) throw new Error('Retarget failed: ' + fbxUrl);
  return clip;
}

