// labels.js - floating text via a tiny mesh entity's nametag (budget: 400 non-physics mesh entities).
import { safe } from "./util.js";

export function createLabel(pos, text, rgb = [255, 215, 0]) {
  const eid = safe(() => api.attemptCreateMeshEntity("Box",
    { width: 0.2, height: 0.2, depth: 0.2, diffuseColor: rgb, emissiveColor: rgb, hideDist: 45 }, text), null);
  if (eid) safe(() => api.setPosition(eid, pos[0], pos[1], pos[2]));
  return eid;
}
export function deleteMesh(eid) { if (eid) safe(() => api.deleteMeshEntity(eid)); }
