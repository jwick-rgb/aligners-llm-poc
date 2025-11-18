#!/usr/bin/env python3
"""
prep_teeth_gums_from_indices.py (UV-enabled, Blender-compatible)

This version includes REQUIRED fixes so Blender will correctly import UVs:

    - Ensure TextureVisuals() is explicitly created
    - Attach a dummy texture
    - Assign a SimpleMaterial referencing the image
    - Without a material, GLB exporter drops TEXCOORD_0 entirely

Every fix is marked with  # --- FIX ADDED ---
"""

import json
import argparse
import numpy as np
import csv
import trimesh
import trimesh.visual
from trimesh.exchange.gltf import export_glb
# --- FIX ADDED ---
from trimesh.visual.material import SimpleMaterial   # Needed for UV retention


# ------------------------ Geometry helpers ------------------------

def cylindrical_uv(positions: np.ndarray, axis: str = 'z') -> np.ndarray:
    p = positions
    if axis == 'z':
        x, y, z = p[:, 0], p[:, 1], p[:, 2]
    elif axis == 'y':
        x, y, z = p[:, 0], p[:, 2], p[:, 1]
    else:  # 'x'
        x, y, z = p[:, 1], p[:, 2], p[:, 0]
    theta = np.arctan2(y, x)
    u = (theta + np.pi) / (2 * np.pi)
    zmin, zmax = z.min(), z.max()
    v = (z - zmin) / max(1e-8, (zmax - zmin))
    return np.stack([u, v], axis=1)


def spherical_uv(positions: np.ndarray) -> np.ndarray:
    p = positions.astype(np.float64)
    p = p - p.mean(axis=0, keepdims=True)
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    r = np.linalg.norm(p, axis=1) + 1e-8
    u = (np.arctan2(z, x) + np.pi) / (2 * np.pi)
    v = 0.5 - np.arcsin(np.clip(y / r, -1.0, 1.0)) / np.pi
    return np.stack([u, v], axis=1).astype(np.float32)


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
    _ = m.vertex_normals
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
    ap.add_argument('--ply', required=True)
    ap.add_argument('--json', required=True)
    ap.add_argument('--out', default='teeth_gums_per_tooth.glb')
    ap.add_argument('--uv_axis', choices=['x', 'y', 'z'], default='z')

    ap.add_argument('--dilate_rings', type=int, default=0)
    ap.add_argument('--split_mode_teeth', choices=['all', 'majority', 'any'], default='majority')
    ap.add_argument('--split_mode_gums', choices=['all', 'majority', 'any'], default='all')
    ap.add_argument('--bridge_rings', type=int, default=0)
    ap.add_argument('--exclusive_faces', action='store_true')
    ap.add_argument('--shrink_gums', type=float, default=0.0)
    ap.add_argument('--fill_holes', action='store_true')
    ap.add_argument('--map_csv', default=None)

    ap.add_argument('--teeth_group_name', default='TeethGroup')
    ap.add_argument('--gums_group_name', default='GumsGroup')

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
        raise ValueError("No 'teeth' array in JSON")

    per_tooth_idxs = []
    per_tooth_fdi = []
    per_tooth_klass = []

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
        raise ValueError("No valid vertex_indices found.")

    # Build neighbors
    neighbors = None
    if args.dilate_rings > 0 or args.bridge_rings > 0:
        neighbors = build_vertex_neighbors(nverts, faces)

    # Base masks
    base_vmasks = []
    for idxs in per_tooth_idxs:
        m = np.zeros(nverts, dtype=bool)
        m[idxs] = True
        if args.dilate_rings > 0:
            m = dilate_vertex_mask(m, neighbors, args.dilate_rings)
        base_vmasks.append(m)

    union_teeth_mask = np.any(np.stack(base_vmasks, axis=0), axis=0)
    base_gums_mask = ~union_teeth_mask

    if args.bridge_rings > 0:
        per_tooth_vmask_for_faces = [dilate_vertex_mask(m, neighbors, args.bridge_rings) for m in base_vmasks]
        gums_vmask_for_faces = dilate_vertex_mask(base_gums_mask, neighbors, args.bridge_rings)
    else:
        per_tooth_vmask_for_faces = base_vmasks
        gums_vmask_for_faces = base_gums_mask

    # Face assignment
    per_tooth_fmask = assign_faces_to_teeth(
        faces, per_tooth_vmask_for_faces, args.split_mode_teeth, args.exclusive_faces
    )

    # ------------------- Build tooth meshes -------------------

    tooth_meshes = []
    tooth_counts = []

    for fdi, fmask in zip(per_tooth_fdi, per_tooth_fmask):
        if not np.any(fmask):
            tooth_meshes.append((fdi, None))
            tooth_counts.append((fdi, 0, 0))
            continue

        tm = mesh.submesh([fmask], append=True, repair=True)
        if args.fill_holes:
            trimesh.repair.fill_holes(tm)

        # ---------------- UV Fix Block ----------------
        try:
            uv_tooth = spherical_uv(tm.vertices)

            # --- FIX ADDED: force use of TextureVisuals
            tm.visual = trimesh.visual.TextureVisuals()

            tm.visual.uv = uv_tooth

            # --- FIX ADDED: embed tiny RGBA texture
            img = _tiny_white_rgba()
            tm.visual.image = img

            # --- FIX ADDED: attach material referencing image
            tm.visual.material = SimpleMaterial(image=img)

        except Exception as ex:
            print(f"[WARN] UV assignment failed on {fdi}: {ex}")

        tooth_meshes.append((fdi, tm))
        tooth_counts.append((fdi, int(tm.vertices.shape[0]), int(tm.faces.shape[0])))

    # ------------------- Gums -------------------

    gums_fmask = face_keep_mask_from_vertex_mask(faces, gums_vmask_for_faces, args.split_mode_gums)
    gums_mesh = None

    if np.any(gums_fmask):
        gums_mesh = mesh.submesh([gums_fmask], append=True, repair=True)
        if args.fill_holes:
            trimesh.repair.fill_holes(gums_mesh)
        if args.shrink_gums != 0:
            gums_mesh = offset_vertices_along_normals(gums_mesh, args.shrink_gums)

        try:
            uv = cylindrical_uv(gums_mesh.vertices, axis=args.uv_axis)

            # --- FIX ADDED ---
            gums_mesh.visual = trimesh.visual.TextureVisuals()
            gums_mesh.visual.uv = uv

            img = _tiny_white_rgba()
            gums_mesh.visual.image = img

            # --- FIX ADDED ---
            gums_mesh.visual.material = SimpleMaterial(image=img)

        except Exception as ex:
            print(f"[WARN] UV assignment failed for gums: {ex}")

    # ---------------- Summaries ----------------

    print("---- UV SUMMARY ----")
    for (name, tm) in tooth_meshes:
        has_uv = (tm is not None and getattr(getattr(tm, "visual", None), "uv", None) is not None)
        print(f"{name}: {'UV OK' if has_uv else 'NO UV'}")
    if gums_mesh:
        print("Gums:", "UV OK" if gums_mesh.visual.uv is not None else "NO UV")
    print("----------------------------------")

    # ---------------- Scene ----------------

    scene = trimesh.Scene()
    base = scene.graph.base_frame

    teeth_parent = args.teeth_group_name
    if teeth_parent not in scene.graph.nodes:
        scene.graph.update(frame_from=base, frame_to=teeth_parent, matrix=np.eye(4))

    klass_names = sorted(set(per_tooth_klass))
    for k in klass_names:
        if k not in scene.graph.nodes:
            scene.graph.update(frame_from=teeth_parent, frame_to=k, matrix=np.eye(4))

    for (fdi, tm, klass) in zip(per_tooth_fdi, [tm for _, tm in tooth_meshes], per_tooth_klass):
        if tm is None:
            continue
        scene.add_geometry(tm, node_name=fdi)
        scene.graph.update(frame_from=klass, frame_to=fdi, matrix=np.eye(4))

    gums_parent = args.gums_group_name
    if gums_parent not in scene.graph.nodes:
        scene.graph.update(frame_from=base, frame_to=gums_parent, matrix=np.eye(4))
    if gums_mesh is not None:
        scene.add_geometry(gums_mesh, node_name='Gums')
        scene.graph.update(frame_from=gums_parent, frame_to='Gums', matrix=np.eye(4))

    # ---------------- Export ----------------

    glb = export_glb(scene)
    with open(args.out, 'wb') as f:
        f.write(glb)

    print(f"Exported GLB → {args.out}")


if __name__ == '__main__':
    main()
