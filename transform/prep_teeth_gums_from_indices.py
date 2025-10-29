#!/usr/bin/env python3
"""
prep_teeth_gums_from_indices.py (UV-enabled)

Generates a GLB scene with:
- One mesh per TOOTH, node name from JSON["teeth"][i]["fdi"].
- Each tooth node parented under a GLTF group from JSON["teeth"][i]["klass"].
- All klass groups parented under a top-level "TeethGroup" (configurable).
- One gums mesh named "Gums" parented under "GumsGroup" (configurable).

Adds:
- UVs for **all non-empty tooth meshes** (spherical unwrap).
- A tiny in-memory image attached to both **teeth** and **gums** visuals so the
  GLB exporter keeps TEXCOORD_0 ("Fix A").
- A terminal **UV SUMMARY** before export indicating whether UVs were applied.

Example:
  python prep_teeth_gums_from_indices.py \
      --ply input.ply \
      --json teeth_simple.json \
      --out teeth_gums_per_tooth.glb \
      --exclusive_faces \
      --split_mode_teeth majority \
      --split_mode_gums all \
      --dilate_rings 1 \
      --bridge_rings 1 \
      --fill_holes \
      --teeth_group_name TeethGroup \
      --gums_group_name GumsGroup
"""

import json
import argparse
import numpy as np
import csv
import trimesh
import trimesh.visual  # NEW: for TextureVisuals
from trimesh.exchange.gltf import export_glb


# ------------------------ Geometry helpers ------------------------

def cylindrical_uv(positions: np.ndarray, axis: str = 'z') -> np.ndarray:
    p = positions
    if axis == 'z':
        x, y, z = p[:, 0], p[:, 1], p[:, 2]
    elif axis == 'y':
        x, y, z = p[:, 0], p[:, 2], p[:, 1]
    else:  # 'x'
        x, y, z = p[:, 1], p[:, 2], p[:, 0]
    theta = np.arctan2(y, x)                   # [-pi, pi]
    u = (theta + np.pi) / (2 * np.pi)          # [0,1]
    zmin, zmax = z.min(), z.max()
    v = (z - zmin) / max(1e-8, (zmax - zmin))  # [0,1]
    return np.stack([u, v], axis=1)

# NEW: spherical UVs for teeth

def spherical_uv(positions: np.ndarray) -> np.ndarray:
    p = positions.astype(np.float64)
    p = p - p.mean(axis=0, keepdims=True)
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    r = np.linalg.norm(p, axis=1) + 1e-8
    u = (np.arctan2(z, x) + np.pi) / (2 * np.pi)
    v = 0.5 - np.arcsin(np.clip(y / r, -1.0, 1.0)) / np.pi
    return np.stack([u, v], axis=1).astype(np.float32)

# NEW: tiny image to force TEXCOORD_0 emission in GLB

def _tiny_white_rgba() -> np.ndarray:
    return (np.ones((2, 2, 4), dtype=np.uint8) * 255)


def build_vertex_neighbors(nverts: int, faces: np.ndarray) -> list[np.ndarray]:
    e_src = faces[:, [0, 1, 2, 1, 2, 0]].reshape(-1)
    e_dst = faces[:, [1, 2, 0, 0, 1, 2]].reshape(-1)
    order = np.argsort(e_src, kind='mergesort')
    e_src_sorted = e_src[order]
    e_dst_sorted = e_dst[order]
    starts = np.searchsorted(e_src_sorted, np.arange(nverts), side='left')
    ends   = np.searchsorted(e_src_sorted, np.arange(nverts), side='right')
    neighbors: list[np.ndarray] = []
    for v in range(nverts):
        if ends[v] == starts[v]:
            neighbors.append(np.empty(0, dtype=np.int64))
        else:
            neigh = e_dst_sorted[starts[v]:ends[v]]
            if neigh.size:
                neigh = np.unique(neigh)
                neigh = neigh[neigh != v]
            neighbors.append(neigh.astype(np.int64, copy=False))
    return neighbors


def dilate_vertex_mask(mask: np.ndarray, neighbors: list[np.ndarray], rings: int) -> np.ndarray:
    if rings <= 0:
        return mask
    cur = mask.copy()
    for _ in range(rings):
        idx = np.nonzero(cur)[0]
        if idx.size == 0:
            break
        concat = np.concatenate([neighbors[i] for i in idx if neighbors[i].size], dtype=np.int64) \
                 if idx.size else np.empty(0, dtype=np.int64)
        if concat.size == 0:
            break
        cur[np.unique(concat)] = True
    return cur


def offset_vertices_along_normals(mesh: trimesh.Trimesh, delta: float) -> trimesh.Trimesh:
    if delta == 0:
        return mesh
    m = mesh.copy()
    _ = m.vertex_normals  # compute if needed
    n = m.vertex_normals
    m.vertices = m.vertices - n * delta
    return m


def face_keep_mask_from_vertex_mask(faces: np.ndarray, vmask: np.ndarray, mode: str) -> np.ndarray:
    s = vmask[faces].sum(axis=1)
    if mode == 'all':
        return (s == 3)
    elif mode == 'majority':
        return (s >= 2)
    elif mode == 'any':
        return (s >= 1)
    else:
        raise ValueError("mode must be 'all' | 'majority' | 'any'")


# ------------------------ Per-tooth splitting ------------------------

def assign_faces_to_teeth(
    faces: np.ndarray,
    per_tooth_vmask_for_faces: list[np.ndarray],
    mode: str,
    exclusive: bool = True
) -> list[np.ndarray]:
    """
    Assign faces to each tooth using vertex-mask coverage counts.

    - counts[t, f] = number of vertices (0..3) of face f inside tooth t's mask.
    - Threshold by mode ('all'==3, 'majority'>=2, 'any'>=1).
    - If exclusive, a face goes to the eligible tooth with max count.
    """
    T = len(per_tooth_vmask_for_faces)
    F = faces.shape[0]
    counts = np.zeros((T, F), dtype=np.int8)
    for t in range(T):
        counts[t] = per_tooth_vmask_for_faces[t][faces].sum(axis=1)

    if mode == 'all':
        eligible = (counts == 3)
    elif mode == 'majority':
        eligible = (counts >= 2)
    elif mode == 'any':
        eligible = (counts >= 1)
    else:
        raise ValueError("mode must be 'all' | 'majority' | 'any'")

    if exclusive:
        argmax = counts.argmax(axis=0)
        maxval = counts.max(axis=0)
        per_tooth_fmask = []
        for t in range(T):
            fmask = (argmax == t) & eligible[t] & (maxval > 0)
            per_tooth_fmask.append(fmask)
        return per_tooth_fmask
    else:
        return [eligible[t].copy() for t in range(T)]


# ------------------------ Main pipeline ------------------------

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ply', required=True, help='Input PLY (triangles)')
    ap.add_argument('--json', required=True, help='JSON with "teeth": items with keys: vertex_indices, fdi, klass')
    ap.add_argument('--out', default='teeth_gums_per_tooth.glb', help='Output GLB filename')
    ap.add_argument('--uv_axis', choices=['x', 'y', 'z'], default='z', help='Axis for cylindrical UVs on gums')

    ap.add_argument('--dilate_rings', type=int, default=0, help='Expand each tooth vertex-mask by N rings')
    ap.add_argument('--split_mode_teeth', choices=['all', 'majority', 'any'], default='majority',
                    help="Face keep rule for teeth")
    ap.add_argument('--split_mode_gums', choices=['all', 'majority', 'any'], default='all',
                    help="Face keep rule for gums")
    ap.add_argument('--bridge_rings', type=int, default=0,
                    help='Extra rings for per-face selection (creates small overlap lip)')
    ap.add_argument('--exclusive_faces', action='store_true',
                    help='Assign each face to at most ONE tooth (recommended)')
    ap.add_argument('--shrink_gums', type=float, default=0.0,
                    help='Shrink gums inward along normals by this distance (model units)')
    ap.add_argument('--fill_holes', action='store_true', help='Fill tiny holes on split parts')
    ap.add_argument('--map_csv', default=None, help='Optional CSV path for tooth counts summary')

    ap.add_argument('--teeth_group_name', default='TeethGroup',
                    help='Top-level GLTF parent for all tooth klass groups')
    ap.add_argument('--gums_group_name', default='GumsGroup',
                    help='Parent GLTF node name for gums')

    args = ap.parse_args()

    # Load mesh
    mesh = trimesh.load(args.ply, process=True)
    if not isinstance(mesh, trimesh.Trimesh):
        mesh = trimesh.util.concatenate(mesh.dump())
    nverts = len(mesh.vertices)
    faces  = mesh.faces

    # Read JSON
    with open(args.json, 'r') as f:
        data = json.load(f)

    raw_teeth = data.get('teeth', [])
    if not raw_teeth:
        raise ValueError("No 'teeth' array found in JSON.")

    # Collect per-tooth data
    per_tooth_idxs: list[np.ndarray] = []
    per_tooth_fdi: list[str] = []
    per_tooth_klass: list[str] = []

    for i, t in enumerate(raw_teeth, start=1):
        idxs = np.asarray(t.get('vertex_indices', []), dtype=np.int64)
        valid = (idxs >= 0) & (idxs < nverts)
        idxs = idxs[valid]
        if idxs.size == 0:
            continue
        fdi = str(t.get('fdi') or f"Tooth_{i:02d}")
        klass = str(t.get('klass') or "Teeth")
        per_tooth_idxs.append(idxs)
        per_tooth_fdi.append(fdi)
        per_tooth_klass.append(klass)

    T = len(per_tooth_idxs)
    if T == 0:
        raise ValueError("No valid vertex_indices found in JSON 'teeth' items.")

    # Build neighbors if needed
    neighbors = None
    if args.dilate_rings > 0 or args.bridge_rings > 0:
        neighbors = build_vertex_neighbors(nverts, faces)

    # Base vertex masks (+ optional dilation)
    base_vmasks = []
    for idxs in per_tooth_idxs:
        m = np.zeros(nverts, dtype=bool)
        m[idxs] = True
        if args.dilate_rings > 0:
            m = dilate_vertex_mask(m, neighbors, args.dilate_rings)
        base_vmasks.append(m)

    # Union for gums
    union_teeth_mask = np.any(np.stack(base_vmasks, axis=0), axis=0)
    base_gums_mask = ~union_teeth_mask

    # Bridge masks only for per-face selection
    if args.bridge_rings > 0:
        per_tooth_vmask_for_faces = [dilate_vertex_mask(m, neighbors, args.bridge_rings) for m in base_vmasks]
        gums_vmask_for_faces = dilate_vertex_mask(base_gums_mask, neighbors, args.bridge_rings)
    else:
        per_tooth_vmask_for_faces = base_vmasks
        gums_vmask_for_faces = base_gums_mask

    # Face assignment for teeth
    per_tooth_fmask = assign_faces_to_teeth(
        faces=faces,
        per_tooth_vmask_for_faces=per_tooth_vmask_for_faces,
        mode=args.split_mode_teeth,
        exclusive=bool(args.exclusive_faces)
    )

    # Build tooth meshes
    tooth_meshes: list[tuple[str, trimesh.Trimesh | None]] = []
    tooth_counts = []
    for fdi, fmask in zip(per_tooth_fdi, per_tooth_fmask):
        if not np.any(fmask):
            tooth_meshes.append((fdi, None))
            tooth_counts.append((fdi, 0, 0))
            continue
        tm = mesh.submesh([fmask], append=True, repair=True)
        if args.fill_holes:
            trimesh.repair.fill_holes(tm)
        # NEW: assign UVs + dummy image so TEXCOORD_0 is kept
        try:
            uv_tooth = spherical_uv(tm.vertices)
            tm.visual = tm.visual or trimesh.visual.TextureVisuals()
            tm.visual.uv = uv_tooth
            tm.visual.image = _tiny_white_rgba()
        except Exception as ex:
            print(f"[WARN] Failed to set UVs on tooth '{fdi}': {ex}")
        tooth_meshes.append((fdi, tm))
        tooth_counts.append((fdi, int(tm.vertices.shape[0]), int(tm.faces.shape[0])))

    # Gums
    gums_fmask = face_keep_mask_from_vertex_mask(faces, gums_vmask_for_faces, args.split_mode_gums)
    gums_mesh = None
    if np.any(gums_fmask):
        gums_mesh = mesh.submesh([gums_fmask], append=True, repair=True)
        if args.fill_holes:
            trimesh.repair.fill_holes(gums_mesh)
        if args.shrink_gums != 0.0:
            gums_mesh = offset_vertices_along_normals(gums_mesh, delta=args.shrink_gums)
        uv = cylindrical_uv(gums_mesh.vertices, axis=args.uv_axis)
        gums_mesh.visual = gums_mesh.visual or trimesh.visual.TextureVisuals()
        gums_mesh.visual.uv = uv
        gums_mesh.visual.image = _tiny_white_rgba()  # NEW: force TEXCOORD_0

    # ---------------- UV SUMMARY (pre-export) ----------------
    teeth_with_uv = []
    teeth_without_uv = []
    for name, tm in tooth_meshes:
        if tm is None:
            teeth_without_uv.append(name)
            continue
        has_uv = getattr(getattr(tm, 'visual', None), 'uv', None) is not None
        (teeth_with_uv if has_uv else teeth_without_uv).append(name)

    gums_has_uv = (gums_mesh is not None) and (getattr(getattr(gums_mesh, 'visual', None), 'uv', None) is not None)

    print("---- UV SUMMARY (pre-export) ----")
    print(f"Teeth with UVs:   {len(teeth_with_uv)}  -> {', '.join(teeth_with_uv) if teeth_with_uv else '(none)'}")
    print(f"Teeth w/o UVs:    {len(teeth_without_uv)}  -> {', '.join(teeth_without_uv) if teeth_without_uv else '(none)'}")
    print(f"Gums has UVs:     {'YES' if gums_has_uv else 'NO'}")
    print("Note: a tiny dummy image is attached so TEXCOORD_0 will be included in the GLB.")
    print("----------------------------------")

    # Assemble scene with hierarchy using the scene graph
    scene = trimesh.Scene()
    base = scene.graph.base_frame  # typically "world"

    # Ensure top-level teeth group
    teeth_parent = args.teeth_group_name or 'TeethGroup'
    if teeth_parent not in scene.graph.nodes:
        scene.graph.update(frame_from=base, frame_to=teeth_parent, matrix=np.eye(4))

    # Ensure klass groups under top-level teeth parent
    klass_names = sorted(set(per_tooth_klass))
    for k in klass_names:
        if k not in scene.graph.nodes:
            scene.graph.update(frame_from=teeth_parent, frame_to=k, matrix=np.eye(4))

    # Add each tooth geometry, then parent via graph.update
    for (fdi, tm, klass) in zip(per_tooth_fdi, [tm for _, tm in tooth_meshes], per_tooth_klass):
        if tm is None:
            continue
        # Add geometry with its own node name
        scene.add_geometry(tm, node_name=fdi)
        # Parent that node under the klass frame
        scene.graph.update(frame_from=klass, frame_to=fdi, matrix=np.eye(4))

    # Gums parent and mesh
    gums_parent = args.gums_group_name or 'GumsGroup'
    if gums_parent not in scene.graph.nodes:
        scene.graph.update(frame_from=base, frame_to=gums_parent, matrix=np.eye(4))
    if gums_mesh is not None:
        scene.add_geometry(gums_mesh, node_name='Gums')
        scene.graph.update(frame_from=gums_parent, frame_to='Gums', matrix=np.eye(4))

    # Export GLB
    glb = export_glb(scene)
    with open(args.out, 'wb') as f:
        f.write(glb)

    # Optional CSV
    if args.map_csv:
        with open(args.map_csv, 'w', newline='') as csvfile:
            w = csv.writer(csvfile)
            w.writerow(['tooth_node_fdi', 'klass_group', 'vertex_count', 'face_count'])
            for (fdi, vcntfcnt, klass) in zip(per_tooth_fdi, tooth_counts, per_tooth_klass):
                vcnt, fcnt = vcntfcnt[1], vcntfcnt[2]
                w.writerow([fdi, klass, vcnt, fcnt])

    # Report
    union_teeth_vertices = int(union_teeth_mask.sum())
    gums_vertices        = int((~union_teeth_mask).sum())
    print(f"Exported: {args.out}")
    print(f"Tooth nodes (non-empty): {sum(1 for _, tm in tooth_meshes if tm is not None)} / {len(tooth_meshes)}")
    print(f"Union vertex counts — Teeth: {union_teeth_vertices:,} | Gums: {gums_vertices:,}")
    missing = [name for (name, tm) in tooth_meshes if tm is None]
    if missing:
        print("Empty tooth meshes (check indices/dilation/split mode): " + ", ".join(missing))


if __name__ == '__main__':
    main()
