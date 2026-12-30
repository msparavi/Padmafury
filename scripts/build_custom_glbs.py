#!/usr/bin/env python3
"""
Procedural Smooth-Shaded Multi-Node 3D GLB Compiler for Padma Fury.
Generates 11 bespoke smooth-normal, UV-textured 3D .glb assets:
  1. boats/aquajet.glb          - Playable Personal Watercraft (Aqua-Jet RS)
  2. world/padma_launch.glb     - Bangladeshi Double-Decker Passenger River Launch
  3. world/padma_ghat.glb       - Bengal Stepped River Ferry Ghat & Tin Pavilion
  4. world/jump_ramp.glb        - Floating Pontoon Timber Stunt Ramp
  5. nature/kashful.glb         - Swaying White Kashful (Kans Grass) Reed Cluster
  6-11. cockpits/helm_*.glb     - 6 Bespoke Articulated 1st-Person Boat Cockpits & Foredecks
"""
import io
import json
import math
import os
import random
import struct
from PIL import Image, ImageDraw

OUT_ROOT = "/home/antigravity/msparavi/Padmafury/public/assets/models"


# ---------------------------------------------------------------------------
# Vector math helpers
# ---------------------------------------------------------------------------
def v_sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def v_add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def v_mul(a, s):
    return (a[0] * s, a[1] * s, a[2] * s)


def v_cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def v_dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def v_norm(a):
    l = math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])
    if l < 1e-8:
        return (0.0, 1.0, 0.0)
    return (a[0] / l, a[1] / l, a[2] / l)


# ---------------------------------------------------------------------------
# MeshBuilder: accumulates smooth-shaded UV-mapped triangles for one node
# ---------------------------------------------------------------------------
class MeshBuilder:
    def __init__(self):
        self.positions = []
        self.normals = []
        self.uvs = []
        self.indices = []

    def add_vert(self, p, n, uv):
        idx = len(self.positions)
        self.positions.append((float(p[0]), float(p[1]), float(p[2])))
        self.normals.append(v_norm(n))
        self.uvs.append((float(uv[0]), float(uv[1])))
        return idx

    def add_tri(self, i0, i1, i2):
        if i0 != i1 and i1 != i2 and i0 != i2:
            self.indices.extend((i0, i1, i2))

    def add_quad(self, i0, i1, i2, i3):
        self.add_tri(i0, i1, i2)
        self.add_tri(i0, i2, i3)

    def recompute_smooth_normals_by_weld(self, eps=1e-4):
        """Computes area-weighted smooth normals across welded positions within this builder."""
        acc = [(0.0, 0.0, 0.0)] * len(self.positions)
        buckets = {}
        for idx, p in enumerate(self.positions):
            key = (round(p[0] / eps), round(p[1] / eps), round(p[2] / eps))
            buckets.setdefault(key, []).append(idx)

        face_acc = [[0.0, 0.0, 0.0] for _ in range(len(self.positions))]
        for t in range(0, len(self.indices), 3):
            ia, ib, ic = self.indices[t], self.indices[t + 1], self.indices[t + 2]
            pa, pb, pc = self.positions[ia], self.positions[ib], self.positions[ic]
            fn = v_cross(v_sub(pb, pa), v_sub(pc, pa))
            for iv in (ia, ib, ic):
                face_acc[iv][0] += fn[0]
                face_acc[iv][1] += fn[1]
                face_acc[iv][2] += fn[2]

        for group in buckets.values():
            sx = sum(face_acc[i][0] for i in group)
            sy = sum(face_acc[i][1] for i in group)
            sz = sum(face_acc[i][2] for i in group)
            n = v_norm((sx, sy, sz))
            for i in group:
                self.normals[i] = n

    def add_loft(self, rings, uv_rect=(0.0, 0.0, 1.0, 1.0), closed_ring=False, cap_ends=False):
        """
        Lofts a smooth surface across a list of cross-section rings.
        Each ring is a list of 3D points [(x,y,z), ...] with equal point count.
        """
        u0, v0, u1, v1 = uv_rect
        n_rings = len(rings)
        n_pts = len(rings[0])
        grid = []
        start_v = len(self.positions)

        for ri, ring in enumerate(rings):
            vv = v0 + (v1 - v0) * (ri / max(1, n_rings - 1))
            row = []
            cols = n_pts + (1 if closed_ring else 0)
            for pi in range(cols):
                p = ring[pi % n_pts]
                uu = u0 + (u1 - u0) * (pi / max(1, cols - 1))
                row.append(self.add_vert(p, (0, 1, 0), (uu, vv)))
            grid.append(row)

        cols = len(grid[0])
        for ri in range(n_rings - 1):
            for pi in range(cols - 1):
                a = grid[ri][pi]
                b = grid[ri][pi + 1]
                c = grid[ri + 1][pi + 1]
                d = grid[ri + 1][pi]
                self.add_quad(a, d, c, b)

        if cap_ends and len(rings[0]) >= 3:
            for end_idx, flip in ((0, True), (-1, False)):
                ring = rings[end_idx]
                cx = sum(p[0] for p in ring) / len(ring)
                cy = sum(p[1] for p in ring) / len(ring)
                cz = sum(p[2] for p in ring) / len(ring)
                c_uv = ((u0 + u1) * 0.5, v0 if end_idx == 0 else v1)
                ci = self.add_vert((cx, cy, cz), (0, 0, -1 if flip else 1), c_uv)
                r_ids = [self.add_vert(p, (0, 0, -1 if flip else 1), c_uv) for p in ring]
                for k in range(len(r_ids)):
                    k2 = (k + 1) % len(r_ids)
                    if flip:
                        self.add_tri(ci, r_ids[k2], r_ids[k])
                    else:
                        self.add_tri(ci, r_ids[k], r_ids[k2])

        # Compute smooth normals ONLY for the newly added loft vertices!
        end_v = len(self.positions)
        face_acc = [[0.0, 0.0, 0.0] for _ in range(end_v - start_v)]
        buckets = {}
        for idx in range(start_v, end_v):
            p = self.positions[idx]
            key = (round(p[0] * 2000), round(p[1] * 2000), round(p[2] * 2000))
            buckets.setdefault(key, []).append(idx)

        # Find triangles referencing start_v..end_v
        for t in range(0, len(self.indices), 3):
            ia, ib, ic = self.indices[t], self.indices[t + 1], self.indices[t + 2]
            if ia < start_v:
                continue
            pa, pb, pc = self.positions[ia], self.positions[ib], self.positions[ic]
            fn = v_cross(v_sub(pb, pa), v_sub(pc, pa))
            for iv in (ia, ib, ic):
                face_acc[iv - start_v][0] += fn[0]
                face_acc[iv - start_v][1] += fn[1]
                face_acc[iv - start_v][2] += fn[2]

        for group in buckets.values():
            sx = sum(face_acc[i - start_v][0] for i in group)
            sy = sum(face_acc[i - start_v][1] for i in group)
            sz = sum(face_acc[i - start_v][2] for i in group)
            n = v_norm((sx, sy, sz))
            for i in group:
                self.normals[i] = n

    def add_tube(self, path_pts, radii, segs=12, uv_rect=(0.0, 0.0, 1.0, 1.0), cap=True):
        """Sweeps a smooth circular/elliptical tube along a 3D polyline."""
        if isinstance(radii, (int, float)):
            radii = [radii] * len(path_pts)
        rings = []
        up_ref = (0.0, 1.0, 0.0)
        for i, pt in enumerate(path_pts):
            if i == 0:
                tang = v_norm(v_sub(path_pts[1], path_pts[0]))
            elif i == len(path_pts) - 1:
                tang = v_norm(v_sub(path_pts[-1], path_pts[-2]))
            else:
                tang = v_norm(v_sub(path_pts[i + 1], path_pts[i - 1]))
            if abs(v_dot(tang, up_ref)) > 0.94:
                up_ref = (1.0, 0.0, 0.0)
            side = v_norm(v_cross(up_ref, tang))
            up = v_norm(v_cross(tang, side))
            r = radii[i]
            rx, ry = (r[0], r[1]) if isinstance(r, (tuple, list)) else (r, r)
            ring = []
            for s in range(segs):
                a = (s / segs) * math.pi * 2.0
                ca, sa = math.cos(a), math.sin(a)
                p = v_add(pt, v_add(v_mul(side, ca * rx), v_mul(up, sa * ry)))
                ring.append(p)
            rings.append(ring)
        self.add_loft(rings, uv_rect=uv_rect, closed_ring=True, cap_ends=cap)

    def add_rounded_box(self, center, size, bevel=0.03, uv_rect=(0.0, 0.0, 1.0, 1.0), rot_x=0.0, rot_y=0.0, rot_z=0.0):
        """Smooth beveled 3D rounded box (zero sharp raw BoxGeometry edges!)."""
        cx, cy, cz = center
        wx, wy, wz = size[0] * 0.5, size[1] * 0.5, size[2] * 0.5
        b = min(bevel, wx * 0.45, wy * 0.45, wz * 0.45)

        def rot_pt(x, y, z):
            if rot_x:
                c, s = math.cos(rot_x), math.sin(rot_x)
                y, z = y * c - z * s, y * s + z * c
            if rot_y:
                c, s = math.cos(rot_y), math.sin(rot_y)
                x, z = x * c + z * s, -x * s + z * c
            if rot_z:
                c, s = math.cos(rot_z), math.sin(rot_z)
                x, y = x * c - y * s, x * s + y * c
            return (cx + x, cy + y, cz + z)

        # Loft along Z with rounded superellipse cross-sections
        z_slices = [
            (-wz, 0.15),
            (-wz + b * 0.4, 0.72),
            (-wz + b, 1.0),
            (wz - b, 1.0),
            (wz - b * 0.4, 0.72),
            (wz, 0.15),
        ]
        rings = []
        pts_per_ring = 16
        for zv, scale in z_slices:
            ring = []
            for k in range(pts_per_ring):
                a = (k / pts_per_ring) * math.pi * 2.0
                ca, sa = math.cos(a), math.sin(a)
                # Rounded rectangle profile (superellipse power 0.35)
                sx = math.copysign(abs(ca) ** 0.42, ca) * wx * scale
                sy = math.copysign(abs(sa) ** 0.42, sa) * wy * scale
                ring.append(rot_pt(sx, sy, zv))
            rings.append(ring)
        self.add_loft(rings, uv_rect=uv_rect, closed_ring=True, cap_ends=True)

    def add_quad_panel(self, p0, p1, p2, p3, uv_rect=(0.0, 0.0, 1.0, 1.0)):
        """Adds a clean planar quad (e.g. MFD screen or signboard) with exact 0..1 UVs."""
        u0, v0, u1, v1 = uv_rect
        n = v_norm(v_cross(v_sub(p1, p0), v_sub(p3, p0)))
        i0 = self.add_vert(p0, n, (u0, v1))
        i1 = self.add_vert(p1, n, (u1, v1))
        i2 = self.add_vert(p2, n, (u1, v0))
        i3 = self.add_vert(p3, n, (u0, v0))
        self.add_quad(i0, i1, i2, i3)


# ---------------------------------------------------------------------------
# Multi-Node GLB Scene Compiler
# ---------------------------------------------------------------------------
class GLBExporter:
    def __init__(self):
        self.images = []
        self.materials = []
        self.meshes = []
        self.nodes = []

    def add_texture_image(self, pil_img, fmt="JPEG", quality=88):
        buf = io.BytesIO()
        if fmt == "PNG":
            pil_img.save(buf, format="PNG", optimize=True)
            mime = "image/png"
        else:
            pil_img.convert("RGB").save(buf, format="JPEG", quality=quality, optimize=True)
            mime = "image/jpeg"
        idx = len(self.images)
        self.images.append((buf.getvalue(), mime))
        return idx

    def add_material(self, name, img_idx=None, base_color=(1, 1, 1, 1), metallic=0.15, roughness=0.55, double_sided=False, alpha_mode="OPAQUE", emissive=(0, 0, 0)):
        pbr = {
            "baseColorFactor": list(base_color),
            "metallicFactor": metallic,
            "roughnessFactor": roughness,
        }
        if img_idx is not None:
            pbr["baseColorTexture"] = {"index": img_idx}
        mat = {
            "name": name,
            "pbrMetallicRoughness": pbr,
            "doubleSided": double_sided,
        }
        if alpha_mode != "OPAQUE":
            mat["alphaMode"] = alpha_mode
            if alpha_mode == "MASK":
                mat["alphaCutoff"] = 0.35
        if any(c > 0 for c in emissive):
            mat["emissiveFactor"] = list(emissive)
        idx = len(self.materials)
        self.materials.append(mat)
        return idx

    def add_node(self, name, primitives, translation=(0, 0, 0), rotation=(0, 0, 0, 1)):
        """primitives: list of (MeshBuilder, mat_idx)"""
        valid = [(mb, mi) for mb, mi in primitives if len(mb.indices) > 0]
        node = {"name": name}
        if any(abs(v) > 1e-6 for v in translation):
            node["translation"] = [float(x) for x in translation]
        if rotation != (0, 0, 0, 1):
            node["rotation"] = [float(x) for x in rotation]
        if valid:
            mesh_idx = len(self.meshes)
            self.meshes.append((name + "_Mesh", valid))
            node["mesh"] = mesh_idx
        n_idx = len(self.nodes)
        self.nodes.append(node)
        return n_idx

    def save(self, path):
        bin_buf = bytearray()
        bvs = []
        accs = []

        def push_bv(raw, target=None):
            while len(bin_buf) % 4 != 0:
                bin_buf.append(0)
            off = len(bin_buf)
            bin_buf.extend(raw)
            bv = {"buffer": 0, "byteOffset": off, "byteLength": len(raw)}
            if target:
                bv["target"] = target
            bvs.append(bv)
            return len(bvs) - 1

        gltf_meshes = []
        for m_name, prim_list in self.meshes:
            g_prims = []
            for mb, mat_idx in prim_list:
                vc = len(mb.positions)
                pos_b = b"".join(struct.pack("<fff", *p) for p in mb.positions)
                nrm_b = b"".join(struct.pack("<fff", *n) for n in mb.normals)
                uv_b = b"".join(struct.pack("<ff", *u) for u in mb.uvs)
                u32 = vc > 65535
                idx_b = b"".join(struct.pack("<I" if u32 else "<H", i) for i in mb.indices)

                pmin = [min(p[k] for p in mb.positions) for k in range(3)]
                pmax = [max(p[k] for p in mb.positions) for k in range(3)]

                pos_acc = len(accs)
                accs.append({"bufferView": push_bv(pos_b, 34962), "componentType": 5126, "count": vc, "type": "VEC3", "min": pmin, "max": pmax})
                nrm_acc = len(accs)
                accs.append({"bufferView": push_bv(nrm_b, 34962), "componentType": 5126, "count": vc, "type": "VEC3"})
                uv_acc = len(accs)
                accs.append({"bufferView": push_bv(uv_b, 34962), "componentType": 5126, "count": vc, "type": "VEC2"})
                idx_acc = len(accs)
                accs.append({"bufferView": push_bv(idx_b, 34963), "componentType": 5125 if u32 else 5123, "count": len(mb.indices), "type": "SCALAR"})

                g_prims.append({
                    "attributes": {"POSITION": pos_acc, "NORMAL": nrm_acc, "TEXCOORD_0": uv_acc},
                    "indices": idx_acc,
                    "material": mat_idx,
                })
            gltf_meshes.append({"name": m_name, "primitives": g_prims})

        gltf_images = []
        gltf_textures = []
        for raw_img, mime in self.images:
            im_bv = push_bv(raw_img)
            im_idx = len(gltf_images)
            gltf_images.append({"bufferView": im_bv, "mimeType": mime})
            gltf_textures.append({"source": im_idx, "sampler": 0})

        j_data = {
            "asset": {"version": "2.0", "generator": "PadmaFurySmoothGLB/2.0"},
            "scene": 0,
            "scenes": [{"nodes": list(range(len(self.nodes)))}],
            "nodes": self.nodes,
            "meshes": gltf_meshes,
            "materials": self.materials,
            "accessors": accs,
            "bufferViews": bvs,
            "buffers": [{"byteLength": len(bin_buf)}],
        }
        if gltf_images:
            j_data["images"] = gltf_images
            j_data["textures"] = gltf_textures
            j_data["samplers"] = [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}]

        os.makedirs(os.path.dirname(path), exist_ok=True)
        j_bytes = json.dumps(j_data, separators=(",", ":")).encode("utf-8")
        while len(j_bytes) % 4 != 0:
            j_bytes += b" "
        while len(bin_buf) % 4 != 0:
            bin_buf.append(0)
        total = 12 + 8 + len(j_bytes) + 8 + len(bin_buf)
        with open(path, "wb") as f:
            f.write(struct.pack("<4sII", b"glTF", 2, total))
            f.write(struct.pack("<II", len(j_bytes), 0x4E4F534A))
            f.write(j_bytes)
            f.write(struct.pack("<II", len(bin_buf), 0x004E4942))
            f.write(bin_buf)
        print(f"  Built {os.path.relpath(path, OUT_ROOT):34s} | {total/1024:6.1f} KB | nodes={len(self.nodes)}")


# ---------------------------------------------------------------------------
# Procedural Surface Texture Atlases (512x512 crisp marine materials!)
# ---------------------------------------------------------------------------
def make_marine_atlas():
    """
    4x2 UV swatch atlas (512x512):
      Row 0 (v 0.0..0.5):
        [0.00..0.25] Carbon Fiber Weave
        [0.25..0.50] Varnished Mahogany Planks + Holly Inlay Stripes
        [0.50..0.75] Hand-Planed Dark Teak Wood (Padma Sampan)
        [0.75..1.00] Woven Golden Bamboo Mat (Chhoi Canopy)
      Row 1 (v 0.5..1.0):
        [0.00..0.25] Brushed Anodized Metal / Chrome
        [0.25..0.50] Racing Red / Cyan Accent Coat
        [0.50..0.75] Tactical Slate / Non-Skid Deck
        [0.75..1.00] Warm Brass / Rope / Terracotta
    """
    im = Image.new("RGB", (512, 512), (24, 30, 38))
    px = im.load()
    rng = random.Random(42)

    # Q0: Carbon Fiber Weave (0..128, 0..256)
    for y in range(256):
        for x in range(128):
            cell = ((x // 4) + (y // 4)) % 2
            g = 24 + (16 if cell else 4) + ((x + y) % 4) * 2
            px[x, y] = (g, g + 3, g + 7)

    # Q1: Varnished Mahogany Planks + Cream Caulking Stripes (128..256, 0..256)
    for y in range(256):
        for x in range(128, 256):
            lx = x - 128
            if lx % 21 in (0, 1):
                px[x, y] = (232, 214, 178)  # holly caulking inlay
            else:
                grain = math.sin(y * 0.16 + math.sin(lx * 0.4) * 2.2) * 14 + rng.randint(-4, 4)
                r = max(40, min(220, int(124 + grain)))
                g = max(18, min(140, int(52 + grain * 0.5)))
                b = max(10, min(90, int(25 + grain * 0.25)))
                px[x, y] = (r, g, b)

    # Q2: Heritage Dark Teak Wood Planks (256..384, 0..256)
    for y in range(256):
        for x in range(256, 384):
            lx = x - 256
            seam = (lx % 26 == 0) or (y % 85 == 0 and (lx // 26) % 2 == 0)
            if seam:
                px[x, y] = (38, 25, 14)
            else:
                grain = math.sin(y * 0.22 + lx * 0.15) * 11 + rng.randint(-5, 5)
                px[x, y] = (int(96 + grain), int(64 + grain * 0.7), int(36 + grain * 0.4))

    # Q3: Woven Bamboo Matting (384..512, 0..256)
    for y in range(256):
        for x in range(384, 512):
            bx = (x - 384) // 8
            by = y // 8
            over = (bx + by) % 2 == 0
            shade = ((x % 8) - 3.5) * 4 if over else ((y % 8) - 3.5) * 4
            base = 178 if over else 154
            v = max(80, min(235, int(base + shade + rng.randint(-4, 4))))
            px[x, y] = (v, int(v * 0.82), int(v * 0.48))

    # Row 1 Q4: Brushed Stainless / Aluminum (0..128, 256..512)
    for y in range(256, 512):
        streak = int(188 + math.sin(y * 0.9) * 14 + rng.randint(-6, 6))
        for x in range(128):
            v = max(120, min(245, streak + rng.randint(-3, 3)))
            px[x, y] = (v - 4, v, v + 5)

    # Row 1 Q5: Racing Red (top half) & Electric Cyan (bottom half) (128..256, 256..512)
    for y in range(256, 512):
        for x in range(128, 256):
            if y < 384:
                px[x, y] = (220 + (x % 7), 38, 42)
            else:
                px[x, y] = (18, 192 + (x % 9), 226)

    # Row 1 Q6: Tactical Slate Gray Non-Skid & Deep Blue Flake (256..384, 256..512)
    for y in range(256, 512):
        for x in range(256, 384):
            n = rng.randint(-7, 7)
            if y < 384:
                px[x, y] = (54 + n, 66 + n, 80 + n)
            else:
                px[x, y] = (26 + n, 76 + n, 158 + abs(n) * 2)

    # Row 1 Q7: Warm Burnished Brass & Jute Rope (384..512, 256..512)
    for y in range(256, 512):
        for x in range(384, 512):
            if y < 384:
                s = int(math.sin((x + y) * 0.12) * 16)
                px[x, y] = (216 + s, 172 + s, 74 + s // 2)
            else:
                twist = int(math.sin((x * 0.5 + y * 0.5)) * 18)
                px[x, y] = (168 + twist, 134 + twist, 84 + twist // 2)

    return im


UV_CARBON = (0.02, 0.02, 0.23, 0.48)
UV_MAHOGANY = (0.26, 0.02, 0.49, 0.48)
UV_TEAK = (0.52, 0.02, 0.73, 0.48)
UV_BAMBOO = (0.76, 0.02, 0.98, 0.48)
UV_CHROME = (0.02, 0.52, 0.23, 0.98)
UV_RED = (0.27, 0.52, 0.48, 0.73)
UV_CYAN = (0.27, 0.77, 0.48, 0.98)
UV_SLATE = (0.52, 0.52, 0.73, 0.73)
UV_BLUEFLAKE = (0.52, 0.77, 0.73, 0.98)
UV_BRASS = (0.77, 0.52, 0.98, 0.73)
UV_ROPE = (0.77, 0.77, 0.98, 0.98)


# ---------------------------------------------------------------------------
# 1. Playable Boat #6: Aqua-Jet RS (boats/aquajet.glb)
# ---------------------------------------------------------------------------
def build_aquajet_boat(atlas_img):
    exp = GLBExporter()
    im_id = exp.add_texture_image(atlas_img)
    mat_hull = exp.add_material("JetHull", im_id, metallic=0.35, roughness=0.28)
    mat_trim = exp.add_material("JetCarbon", im_id, metallic=0.2, roughness=0.55)
    mat_metal = exp.add_material("JetChrome", im_id, metallic=0.85, roughness=0.22)

    hull = MeshBuilder()
    trim = MeshBuilder()
    metal = MeshBuilder()

    # Smooth lofted deep-V jet-ski hull (+Z = forward bow, length ~3.5m)
    stations = [
        (-1.72, 0.48, 0.16, 0.02, 0.26),
        (-1.30, 0.62, 0.22, -0.06, 0.36),
        (-0.55, 0.66, 0.25, -0.10, 0.42),
        (0.25, 0.64, 0.24, -0.10, 0.46),
        (0.95, 0.48, 0.20, -0.04, 0.42),
        (1.48, 0.24, 0.14, 0.08, 0.32),
        (1.76, 0.05, 0.06, 0.20, 0.27),
    ]
    rings = []
    for z, hw, chine_y, keel_y, deck_y in stations:
        rings.append([
            (0.0, deck_y, z),
            (hw * 0.72, deck_y * 0.88, z),
            (hw, chine_y, z),
            (hw * 0.62, (chine_y + keel_y) * 0.5, z),
            (0.0, keel_y, z),
            (-hw * 0.62, (chine_y + keel_y) * 0.5, z),
            (-hw, chine_y, z),
            (-hw * 0.72, deck_y * 0.88, z),
        ])
    hull.add_loft(rings, uv_rect=UV_CYAN, closed_ring=True, cap_ends=True)

    # Upper sculpted sport hood & saddle cowling
    hood_rings = []
    for z, hw, y_lo, y_hi in [
        (-1.35, 0.26, 0.34, 0.56),
        (-0.75, 0.28, 0.36, 0.64),
        (-0.15, 0.30, 0.38, 0.68),
        (0.35, 0.34, 0.40, 0.84),
        (0.85, 0.28, 0.38, 0.72),
        (1.32, 0.14, 0.32, 0.46),
    ]:
        hood_rings.append([
            (0.0, y_hi, z),
            (hw, (y_lo + y_hi) * 0.52, z),
            (hw * 0.85, y_lo, z),
            (-hw * 0.85, y_lo, z),
            (-hw, (y_lo + y_hi) * 0.52, z),
        ])
    trim.add_loft(hood_rings, uv_rect=UV_CARBON, closed_ring=True, cap_ends=True)

    # Side sponsons / bumper rub-rails
    for s in (-1, 1):
        pts = [(s * hw, chine_y + 0.03, z) for z, hw, chine_y, _, _ in stations]
        trim.add_tube(pts, 0.048, segs=8, uv_rect=UV_RED)

    # Angled steering column & watercraft handlebars
    metal.add_tube([(0.0, 0.68, 0.28), (0.0, 1.02, 0.14)], 0.042, segs=10, uv_rect=UV_CHROME)
    trim.add_tube([(-0.36, 1.03, 0.08), (-0.18, 1.04, 0.14), (0.18, 1.04, 0.14), (0.36, 1.03, 0.08)], 0.026, segs=10, uv_rect=UV_CARBON)
    # Rear water-jet pump nozzle
    metal.add_tube([(0.0, 0.05, -1.65), (0.0, 0.04, -1.92)], (0.11, 0.10), segs=12, uv_rect=UV_CHROME)

    exp.add_node("AquaJetRS", [(hull, mat_hull), (trim, mat_trim), (metal, mat_metal)])
    exp.save(os.path.join(OUT_ROOT, "boats/aquajet.glb"))


# ---------------------------------------------------------------------------
# 2. Iconic Bangladeshi Double-Decker Passenger Launch (world/padma_launch.glb)
# ---------------------------------------------------------------------------
def build_padma_launch():
    # Custom crisp launch texture atlas: white steel superstructure, emerald green trim, glowing warm windows, red waterline
    im = Image.new("RGB", (512, 512), (242, 246, 250))
    draw = ImageDraw.Draw(im)
    # Q0 (0..256, 0..256): White cabin wall with rows of lit warm passenger windows
    draw.rectangle([0, 0, 255, 255], fill=(238, 244, 248))
    draw.rectangle([0, 0, 255, 26], fill=(16, 124, 84))     # Bangladesh river launch emerald roof band
    draw.rectangle([0, 224, 255, 255], fill=(16, 124, 84))
    for wx in range(14, 244, 32):
        draw.rounded_rectangle([wx, 52, wx + 20, 118], radius=4, fill=(255, 214, 128), outline=(28, 54, 68), width=2)
        draw.rounded_rectangle([wx, 142, wx + 20, 202], radius=4, fill=(255, 206, 112), outline=(28, 54, 68), width=2)
    # Q1 (256..512, 0..256): Hull steel (dark emerald upper hull + crimson anti-fouling lower hull)
    draw.rectangle([256, 0, 511, 140], fill=(15, 94, 72))
    draw.rectangle([256, 141, 511, 158], fill=(245, 248, 250))
    draw.rectangle([256, 159, 511, 255], fill=(168, 36, 36))
    # Q2 (0..256, 256..512): Teak/gray promenade deck
    draw.rectangle([0, 256, 255, 511], fill=(82, 96, 108))
    for y in range(260, 510, 16):
        draw.line([(0, y), (255, y)], fill=(66, 78, 90), width=2)
    # Q3 (256..512, 256..512): Funnel & lifebuoy orange/red
    draw.rectangle([256, 256, 511, 384], fill=(234, 88, 12))
    draw.rectangle([256, 385, 511, 511], fill=(28, 40, 52))

    exp = GLBExporter()
    tex_id = exp.add_texture_image(im)
    mat_main = exp.add_material("LaunchMat", tex_id, metallic=0.18, roughness=0.45)

    mb = MeshBuilder()
    # Lofted 22m river launch displacement hull (+Z bow)
    hull_stations = [
        (-10.5, 2.5, 0.2, -1.1, 1.5),
        (-7.0, 3.3, 0.1, -1.2, 1.55),
        (0.0, 3.5, 0.1, -1.2, 1.55),
        (6.0, 3.1, 0.2, -1.1, 1.65),
        (9.2, 1.6, 0.4, -0.8, 1.95),
        (11.0, 0.15, 0.8, -0.3, 2.25),
    ]
    rings = []
    for z, hw, mid_y, keel_y, deck_y in hull_stations:
        rings.append([
            (0.0, deck_y, z),
            (hw, deck_y, z),
            (hw * 0.94, mid_y, z),
            (hw * 0.55, keel_y, z),
            (0.0, keel_y - 0.1, z),
            (-hw * 0.55, keel_y, z),
            (-hw * 0.94, mid_y, z),
            (-hw, deck_y, z),
        ])
    mb.add_loft(rings, uv_rect=(0.52, 0.02, 0.98, 0.48), closed_ring=True, cap_ends=True)

    # Lower & Upper Passenger Cabin Decks (smooth beveled superstructures)
    mb.add_rounded_box((0, 2.65, -0.8), (5.8, 2.2, 15.6), bevel=0.35, uv_rect=(0.02, 0.02, 0.48, 0.48))
    mb.add_rounded_box((0, 4.75, -1.2), (5.2, 2.0, 13.8), bevel=0.32, uv_rect=(0.02, 0.02, 0.48, 0.48))
    # Top Wheelhouse Bridge
    mb.add_rounded_box((0, 6.35, 2.6), (3.6, 1.35, 3.8), bevel=0.22, uv_rect=(0.02, 0.02, 0.48, 0.25))
    # Promenade Roof Canopy
    mb.add_rounded_box((0, 5.82, -0.8), (5.9, 0.18, 15.2), bevel=0.06, uv_rect=(0.02, 0.52, 0.48, 0.98))
    # Twin Funnels + Radar Mast
    for sx in (-0.95, 0.95):
        mb.add_tube([(sx, 5.8, -3.6), (sx, 7.7, -3.9)], 0.38, segs=12, uv_rect=(0.52, 0.52, 0.98, 0.74))
    mb.add_tube([(0, 7.0, 3.2), (0, 9.6, 3.1)], 0.09, segs=8, uv_rect=(0.52, 0.78, 0.98, 0.98))

    exp.add_node("PadmaLaunch", [(mb, mat_main)])
    exp.save(os.path.join(OUT_ROOT, "world/padma_launch.glb"))


# ---------------------------------------------------------------------------
# 3. Authentic Bengal River Launch/Ferry Ghat (world/padma_ghat.glb)
# ---------------------------------------------------------------------------
def build_padma_ghat():
    im = Image.new("RGB", (512, 512), (120, 120, 120))
    draw = ImageDraw.Draw(im)
    # Q0: Brick & concrete ghat steps
    draw.rectangle([0, 0, 255, 255], fill=(154, 92, 72))
    for y in range(0, 256, 20):
        draw.line([(0, y), (255, y)], fill=(116, 78, 66), width=3)
        for x in range((y // 20 % 2) * 16, 256, 32):
            draw.line([(x, y), (x, y + 20)], fill=(116, 78, 66), width=2)
    # Q1: Corrugated galvanized tin roof + green trim
    for x in range(256, 512):
        s = int(168 + math.sin(x * 0.55) * 34)
        draw.line([(x, 0), (x, 255)], fill=(s - 6, s, s + 6))
    # Q2: Yellow/black pontoon steel barge
    draw.rectangle([0, 256, 255, 511], fill=(46, 56, 68))
    for k in range(-256, 512, 36):
        draw.polygon([(k, 256), (k + 18, 256), (k + 90, 320), (k + 72, 320)], fill=(245, 178, 24))
    # Q3: Emerald & Red Bangladesh ghat signboard + bamboo
    draw.rectangle([256, 256, 511, 384], fill=(14, 116, 78))
    draw.rectangle([264, 264, 503, 376], outline=(250, 204, 21), width=5)
    draw.ellipse([364, 292, 408, 348], fill=(220, 38, 38))
    draw.rectangle([256, 385, 511, 511], fill=(172, 142, 82))

    exp = GLBExporter()
    tid = exp.add_texture_image(im)
    mat = exp.add_material("GhatMat", tid, metallic=0.22, roughness=0.62)
    mb = MeshBuilder()

    # Stepped riverbank masonry ghat stairs descending toward +Z water
    for step in range(7):
        y = 2.4 - step * 0.34
        z = -5.8 + step * 0.85
        mb.add_rounded_box((0, y - 0.5, z), (11.5, 1.0, 1.05), bevel=0.05, uv_rect=(0.02, 0.02, 0.48, 0.48))

    # Sloped timber gangplank bridge connecting stairs to floating pontoon
    mb.add_rounded_box((0, 0.58, 1.4), (3.4, 0.18, 4.4), bevel=0.04, uv_rect=(0.52, 0.77, 0.98, 0.98), rot_x=0.12)

    # Floating steel pontoon barge
    mb.add_rounded_box((0, 0.15, 5.2), (13.6, 1.15, 4.6), bevel=0.18, uv_rect=(0.02, 0.52, 0.48, 0.98))

    # Arched corrugated-tin passenger waiting pavilion on pontoon
    for px in (-5.2, -1.8, 1.8, 5.2):
        for pz in (3.5, 6.8):
            mb.add_tube([(px, 0.7, pz), (px, 3.5, pz)], 0.10, segs=8, uv_rect=(0.52, 0.77, 0.98, 0.98))

    # Curved tin barrel-vault roof
    roof_rings = []
    for z in (-2.4, 0.0, 2.4):
        ring = []
        for k in range(11):
            u = k / 10.0
            x = -6.2 + u * 12.4
            y = 3.45 + math.sin(u * math.pi) * 0.95
            ring.append((x, y, 5.15 + z))
        roof_rings.append(ring)
    mb.add_loft(roof_rings, uv_rect=(0.52, 0.02, 0.98, 0.48), closed_ring=False, cap_ends=False)

    # Ghat Welcome Fascia Signboard facing river (+Z)
    mb.add_rounded_box((0, 3.75, 7.35), (6.4, 0.95, 0.14), bevel=0.03, uv_rect=(0.52, 0.52, 0.98, 0.74))

    # Mooring bollards & bamboo flagpoles
    for bx in (-5.8, 5.8):
        mb.add_tube([(bx, 0.7, 7.1), (bx, 5.6, 7.1)], 0.08, segs=8, uv_rect=(0.52, 0.77, 0.98, 0.98))
        mb.add_quad_panel((bx, 4.9, 7.1), (bx + 0.95, 5.15, 7.3), (bx + 0.95, 5.55, 7.3), (bx, 5.55, 7.1), uv_rect=(0.52, 0.52, 0.98, 0.74))

    exp.add_node("PadmaGhat", [(mb, mat)])
    exp.save(os.path.join(OUT_ROOT, "world/padma_ghat.glb"))


# ---------------------------------------------------------------------------
# 4. Floating Pontoon Timber Stunt Jump Ramp (world/jump_ramp.glb)
# ---------------------------------------------------------------------------
def build_jump_ramp(atlas_img):
    im = atlas_img.copy()
    draw = ImageDraw.Draw(im)
    # Paint crisp yellow chevron boost stripes across mahogany/teak swatch copy
    for cy in range(30, 230, 56):
        draw.line([(265, cy + 28), (320, cy), (375, cy + 28)], fill=(250, 204, 21), width=10)

    exp = GLBExporter()
    tid = exp.add_texture_image(im)
    mat = exp.add_material("RampMat", tid, metallic=0.22, roughness=0.58, double_sided=True)
    mb = MeshBuilder()

    # Normalized unit dimensions: width=6.2m, length=12.4m (-6.2..+6.2 along +Z launch), peakHeight=2.85m
    L = 12.4
    W = 6.2
    H = 2.85
    # Curved concave ski-jump deck
    deck_rings = []
    for i in range(9):
        u = i / 8.0
        z = -L * 0.5 + u * L
        y = -0.25 + (u ** 1.14) * (H + 0.25)
        deck_rings.append([
            (-W * 0.5, y - 0.18, z),
            (-W * 0.5, y, z),
            (W * 0.5, y, z),
            (W * 0.5, y - 0.18, z),
        ])
    mb.add_loft(deck_rings, uv_rect=UV_TEAK, closed_ring=True, cap_ends=True)

    # Twin cylindrical steel pontoons floating underneath
    for sx in (-W * 0.42, W * 0.42):
        mb.add_tube([(sx, -0.05, -L * 0.46), (sx, -0.05, L * 0.46)], 0.46, segs=12, uv_rect=UV_RED)
        # Vertical timber struts supporting ramp deck
        for u in (0.35, 0.65, 0.94):
            z = -L * 0.5 + u * L
            top_y = -0.25 + (u ** 1.14) * (H + 0.25) - 0.1
            mb.add_tube([(sx, 0.1, z), (sx, top_y, z)], 0.14, segs=8, uv_rect=UV_BAMBOO)
        # Side guide rails along deck edges
        rail_pts = [(sx * 1.14, -0.25 + ((k / 6.0) ** 1.14) * (H + 0.25) + 0.24, -L * 0.5 + (k / 6.0) * L) for k in range(7)]
        mb.add_tube(rail_pts, 0.08, segs=8, uv_rect=UV_BRASS)

    exp.add_node("JumpRamp", [(mb, mat)])
    exp.save(os.path.join(OUT_ROOT, "world/jump_ramp.glb"))


# ---------------------------------------------------------------------------
# 5. Swaying White Kashful (Kans Grass) Reed Cluster (nature/kashful.glb)
# ---------------------------------------------------------------------------
def build_kashful():
    im = Image.new("RGB", (256, 256), (240, 244, 248))
    draw = ImageDraw.Draw(im)
    # Bottom half: lush reed green stem; Top half: silky silvery-white Kashful plume
    for y in range(256):
        if y < 132:
            v = 236 + int(math.sin(y * 0.35) * 14)
            draw.line([(0, y), (255, y)], fill=(v, v - 2, v - 6))
        else:
            t = (y - 132) / 124.0
            r = int(120 - t * 48)
            g = int(168 - t * 38)
            b = int(78 - t * 36)
            draw.line([(0, y), (255, y)], fill=(r, g, b))

    exp = GLBExporter()
    tid = exp.add_texture_image(im, quality=86)
    mat = exp.add_material("KashfulMat", tid, metallic=0.02, roughness=0.78, double_sided=True)
    mb = MeshBuilder()

    rng = random.Random(2026)
    for k in range(14):
        ang = (k / 14.0) * math.pi * 2.0 + rng.uniform(-0.2, 0.2)
        rad = rng.uniform(0.05, 0.42)
        bx = math.cos(ang) * rad
        bz = math.sin(ang) * rad
        lean = rng.uniform(0.28, 0.72)
        ht = rng.uniform(1.85, 2.75)
        dx = math.cos(ang) * lean
        dz = math.sin(ang) * lean

        # Curved slender green stalk + fluffy tapered white plume at top
        pts = [
            (bx, 0.0, bz),
            (bx + dx * 0.22, ht * 0.38, bz + dz * 0.22),
            (bx + dx * 0.56, ht * 0.68, bz + dz * 0.56),
            (bx + dx * 0.85, ht * 0.86, bz + dz * 0.85),
            (bx + dx * 1.05, ht, bz + dz * 1.05),
        ]
        radii = [0.022, 0.018, 0.075, 0.095, 0.018]
        mb.add_tube(pts, radii, segs=6, uv_rect=(0.05, 0.96, 0.95, 0.04), cap=False)

    exp.add_node("KashfulCluster", [(mb, mat)])
    exp.save(os.path.join(OUT_ROOT, "nature/kashful.glb"))


# ---------------------------------------------------------------------------
# 6-11. Bespoke Articulated 1st-Person Boat Cockpit + Foredeck GLBs!
# Coordinate convention in Boat-Local Space (+Z = Bow Forward, +Y = Up, +X = Port/Left):
#   Driver eye sits around (0, eyeY, eyeZ) looking toward +Z (0, eyeY - 0.15, +25).
#   Therefore, in +Z-forward local coordinates:
#     +X is LEFT (Port), -X is RIGHT (Starboard)!
#     ScreenQuad normal faces -Z (toward the driver's eyes at smaller Z)!
# ---------------------------------------------------------------------------
def _add_screen_quad_facing_driver(mb, cx, cy, cz, w, h, tilt_back=0.18):
    """Creates a clean UV-mapped display screen facing -Z/+Y (toward driver at -Z)."""
    hw = w * 0.5
    hh = h * 0.5
    dy = math.cos(tilt_back) * hh
    dz = math.sin(tilt_back) * hh
    # Driver looks along +Z: left on screen is +X, right on screen is -X!
    p_bl = (cx + hw, cy - dy, cz - dz)
    p_br = (cx - hw, cy - dy, cz - dz)
    p_tr = (cx - hw, cy + dy, cz + dz)
    p_tl = (cx + hw, cy + dy, cz + dz)
    mb.add_quad_panel(p_bl, p_br, p_tr, p_tl, uv_rect=(0.0, 0.0, 1.0, 1.0))


def _build_helm_common_export(filename, atlas_img, body_prims, steer_prims, steer_pos, steer_quat, throttle_prims, throttle_pos, screen_mb, extra_nodes=None):
    exp = GLBExporter()
    tid = exp.add_texture_image(atlas_img)
    mat_surf = exp.add_material("HelmSurface", tid, metallic=0.22, roughness=0.45, double_sided=True)
    mat_metal = exp.add_material("HelmMetal", tid, metallic=0.82, roughness=0.24)
    mat_glass = exp.add_material("HelmGlass", None, base_color=(0.72, 0.90, 0.98, 0.18), metallic=0.1, roughness=0.08, alpha_mode="BLEND", double_sided=True)
    mat_screen = exp.add_material("HelmScreenMat", None, base_color=(1, 1, 1, 1), metallic=0.05, roughness=0.2)

    def bind(plist):
        out = []
        for mb, tag in plist:
            m = mat_metal if tag == "metal" else mat_glass if tag == "glass" else mat_surf
            out.append((mb, m))
        return out

    exp.add_node("HelmBody", bind(body_prims))
    exp.add_node("SteeringNode", bind(steer_prims), translation=steer_pos, rotation=steer_quat)
    exp.add_node("ThrottleNode", bind(throttle_prims), translation=throttle_pos)
    if screen_mb and len(screen_mb.indices) > 0:
        exp.add_node("ScreenNode", [(screen_mb, mat_screen)])
    if extra_nodes:
        for n_name, n_prims, n_pos in extra_nodes:
            exp.add_node(n_name, bind(n_prims), translation=n_pos)

    exp.save(os.path.join(OUT_ROOT, f"cockpits/{filename}"))


def quat_from_x_rot(rad):
    return (math.sin(rad * 0.5), 0.0, 0.0, math.cos(rad * 0.5))


def build_all_cockpits(atlas_img):
    # =========================================================================
    # A. Hydro-X1 Racing Hydroplane (helm_hydroplane.glb)
    # Driver eye: (0, 1.05, -0.35) looking +Z over twin pickle-fork sponsons!
    # =========================================================================
    body, metal, glass, screen = MeshBuilder(), MeshBuilder(), MeshBuilder(), MeshBuilder()
    # Twin aerodynamic pickle-fork racing sponsons stretching ahead (+Z = 0.2..3.6m)
    for sx in (-0.68, 0.68):
        sp_rings = []
        for z, rx, ry, y0 in [(0.1, 0.26, 0.16, 0.42), (1.4, 0.24, 0.15, 0.40), (2.6, 0.17, 0.11, 0.37), (3.65, 0.04, 0.04, 0.34)]:
            sp_rings.append([
                (sx, y0 + ry, z),
                (sx + rx, y0, z),
                (sx, y0 - ry * 0.6, z),
                (sx - rx, y0, z),
            ])
        body.add_loft(sp_rings, uv_rect=UV_RED, closed_ring=True, cap_ends=True)
    # Center carbon aero nose deck bridging the sponsons
    nose_rings = []
    for z, hw, y_hi in [(-0.2, 0.62, 0.72), (0.55, 0.58, 0.76), (1.6, 0.52, 0.60), (2.45, 0.38, 0.44)]:
        nose_rings.append([(0, y_hi, z), (hw, y_hi - 0.18, z), (hw, 0.38, z), (-hw, 0.38, z), (-hw, y_hi - 0.18, z)])
    body.add_loft(nose_rings, uv_rect=UV_CARBON, closed_ring=True, cap_ends=True)
    # Sculpted curved cockpit coaming & instrument hood
    coam_pts = [(0.56, 0.70, -0.35), (0.52, 0.80, 0.25), (0.26, 0.90, 0.48), (0.0, 0.92, 0.52), (-0.26, 0.90, 0.48), (-0.52, 0.80, 0.25), (-0.56, 0.70, -0.35)]
    body.add_tube(coam_pts, 0.045, segs=10, uv_rect=UV_RED)
    # Curved aero canopy frame tubes
    frame_pts = [(0.54, 0.74, -0.15), (0.42, 1.24, 0.32), (0.0, 1.32, 0.46), (-0.42, 1.24, 0.32), (-0.54, 0.74, -0.15)]
    metal.add_tube(frame_pts, 0.020, segs=10, uv_rect=UV_CHROME)
    # Recessed MFD bezel & screen at z=0.40, y=0.79
    body.add_rounded_box((0, 0.79, 0.43), (0.44, 0.18, 0.08), bevel=0.02, uv_rect=UV_CARBON)
    _add_screen_quad_facing_driver(screen, 0.0, 0.79, 0.385, 0.39, 0.14, tilt_back=0.12)
    # Steering column
    metal.add_tube([(0, 0.67, 0.36), (0, 0.70, 0.16)], 0.032, segs=10, uv_rect=UV_CHROME)

    # Articulated Carbon/Red F1 Hydro-Yoke (pivots around local Z!)
    yoke, yoke_m = MeshBuilder(), MeshBuilder()
    yoke.add_rounded_box((0, 0, 0), (0.28, 0.065, 0.026), bevel=0.01, uv_rect=UV_CARBON)
    for sx in (-0.14, 0.14):
        yoke.add_tube([(sx, -0.075, 0), (sx * 1.05, 0.0, 0), (sx * 0.92, 0.075, 0)], 0.020, segs=10, uv_rect=UV_RED)
    yoke_m.add_rounded_box((0, 0.0, -0.014), (0.07, 0.05, 0.02), bevel=0.008, uv_rect=UV_CHROME)

    # Right-hand billet throttle (-X = Starboard/Right!)
    thr_b, thr_m = MeshBuilder(), MeshBuilder()
    body.add_rounded_box((-0.44, 0.66, 0.14), (0.09, 0.07, 0.18), bevel=0.015, uv_rect=UV_CARBON)
    thr_m.add_tube([(0, 0, 0), (0, 0.16, 0)], 0.011, segs=8, uv_rect=UV_CHROME)
    thr_b.add_tube([(-0.04, 0.16, 0), (0.04, 0.16, 0)], 0.022, segs=10, uv_rect=UV_RED)

    _build_helm_common_export(
        "helm_hydroplane.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(yoke, "surf"), (yoke_m, "metal")], (0.0, 0.70, 0.14), quat_from_x_rot(0.18),
        [(thr_b, "surf"), (thr_m, "metal")], (-0.44, 0.68, 0.14),
        screen,
    )

    # =========================================================================
    # B. Aqua-Jet RS Personal Watercraft (helm_aquajet.glb)
    # Driver eye: (0, 1.24, -0.26) looking over cyan jet-ski cowling & handlebars!
    # =========================================================================
    body, metal, screen = MeshBuilder(), MeshBuilder(), MeshBuilder()
    cowl_rings = []
    for z, hw, y_lo, y_hi in [(-0.1, 0.34, 0.56, 0.88), (0.45, 0.36, 0.58, 0.96), (1.05, 0.28, 0.52, 0.80), (1.68, 0.12, 0.44, 0.58)]:
        cowl_rings.append([(0, y_hi, z), (hw, (y_lo + y_hi) * 0.5, z), (hw * 0.9, y_lo, z), (-hw * 0.9, y_lo, z), (-hw, (y_lo + y_hi) * 0.5, z)])
    body.add_loft(cowl_rings, uv_rect=UV_CYAN, closed_ring=True, cap_ends=True)
    # Twin sport wing mirrors on forward cowling
    for sx in (-0.34, 0.34):
        body.add_rounded_box((sx, 0.91, 0.66), (0.11, 0.065, 0.10), bevel=0.02, uv_rect=UV_CARBON)
    # Angled digital handlebar cluster pod
    body.add_rounded_box((0, 0.98, 0.46), (0.34, 0.14, 0.08), bevel=0.02, uv_rect=UV_CARBON)
    _add_screen_quad_facing_driver(screen, 0.0, 0.98, 0.415, 0.30, 0.11, tilt_back=0.28)

    # Articulated Watercraft Handlebars (rotates around Y/tilted stem!)
    hb_s, hb_m = MeshBuilder(), MeshBuilder()
    hb_m.add_tube([(0, -0.14, 0.04), (0, 0.02, 0.0)], 0.032, segs=10, uv_rect=UV_CHROME)
    hb_s.add_tube([(0.34, 0.03, -0.08), (0.18, 0.04, 0.0), (-0.18, 0.04, 0.0), (-0.34, 0.03, -0.08)], 0.020, segs=10, uv_rect=UV_CARBON)
    # Contoured cyan/red hand grips
    hb_s.add_tube([(0.23, 0.035, -0.025), (0.37, 0.028, -0.095)], 0.028, segs=10, uv_rect=UV_RED)
    hb_s.add_tube([(-0.23, 0.035, -0.025), (-0.37, 0.028, -0.095)], 0.028, segs=10, uv_rect=UV_RED)
    hb_s.add_rounded_box((0, 0.045, 0.0), (0.12, 0.055, 0.06), bevel=0.015, uv_rect=UV_CYAN)

    thr_m = MeshBuilder()
    thr_m.add_tube([(-0.24, 0.0, -0.05), (-0.33, -0.01, -0.11)], 0.010, segs=6, uv_rect=UV_BRASS)

    _build_helm_common_export(
        "helm_aquajet.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(hb_s, "surf"), (hb_m, "metal")], (0.0, 0.96, 0.16), (0, 0, 0, 1),
        [(thr_m, "metal")], (0.0, 0.96, 0.16),
        screen,
    )

    # =========================================================================
    # C. Mahogany GT Classic Runabout (helm_runabout.glb)
    # Gleaming curved mahogany planked foredeck + chrome bow pennant + ship wheel!
    # =========================================================================
    body, metal, screen = MeshBuilder(), MeshBuilder(), MeshBuilder()
    deck_rings = []
    for z, hw, y_deck in [(0.25, 0.86, 0.86), (1.1, 0.80, 0.88), (2.2, 0.56, 0.85), (3.25, 0.12, 0.82)]:
        deck_rings.append([(0, y_deck + 0.05, z), (hw, y_deck, z), (hw * 0.92, 0.52, z), (-hw * 0.92, 0.52, z), (-hw, y_deck, z)])
    body.add_loft(deck_rings, uv_rect=UV_MAHOGANY, closed_ring=True, cap_ends=True)
    # Chrome bow cleat & pennant staff at tip of mahogany bow
    metal.add_tube([(0, 0.83, 3.05), (0, 1.18, 3.12)], 0.014, segs=8, uv_rect=UV_CHROME)
    body.add_quad_panel((0, 1.04, 3.10), (0.22, 1.09, 2.95), (0.22, 1.15, 2.95), (0, 1.17, 3.12), uv_rect=UV_RED)
    # Curved wraparound brass/chrome windscreen frame
    ws_bot = [(0.82, 0.88, 0.25), (0.62, 0.91, 0.52), (0, 0.93, 0.62), (-0.62, 0.91, 0.52), (-0.82, 0.88, 0.25)]
    ws_top = [(0.76, 1.24, 0.12), (0.56, 1.32, 0.36), (0, 1.35, 0.45), (-0.56, 1.32, 0.36), (-0.76, 1.24, 0.12)]
    metal.add_tube(ws_bot, 0.020, segs=8, uv_rect=UV_CHROME)
    metal.add_tube(ws_top, 0.018, segs=8, uv_rect=UV_CHROME)
    for k in (0, 1, 3, 4):
        metal.add_tube([ws_bot[k], ws_top[k]], 0.016, segs=8, uv_rect=UV_CHROME)
    # Sculpted walnut dashboard fascia & chrome gauge bezel
    body.add_rounded_box((0, 0.78, 0.36), (1.52, 0.24, 0.22), bevel=0.04, uv_rect=UV_MAHOGANY)
    metal.add_rounded_box((0, 0.83, 0.27), (0.52, 0.19, 0.05), bevel=0.02, uv_rect=UV_BRASS)
    _add_screen_quad_facing_driver(screen, 0.0, 0.83, 0.242, 0.47, 0.15, tilt_back=0.08)

    # Turned 6-spoke mahogany & chrome ship's wheel
    wh_s, wh_m = MeshBuilder(), MeshBuilder()
    ring_pts = [(math.cos(a) * 0.16, math.sin(a) * 0.16, 0) for a in [i / 24.0 * math.pi * 2 for i in range(25)]]
    wh_s.add_tube(ring_pts, 0.019, segs=10, uv_rect=UV_MAHOGANY, cap=False)
    wh_m.add_tube([(0, 0, -0.02), (0, 0, 0.08)], 0.036, segs=12, uv_rect=UV_CHROME)
    for i in range(6):
        a = (i / 6.0) * math.pi * 2.0
        wh_m.add_tube([(0, 0, 0), (math.cos(a) * 0.155, math.sin(a) * 0.155, 0)], 0.008, segs=6, uv_rect=UV_CHROME)
        wh_s.add_tube([(math.cos(a) * 0.16, math.sin(a) * 0.16, 0), (math.cos(a) * 0.205, math.sin(a) * 0.205, 0)], 0.010, segs=6, uv_rect=UV_BRASS)

    thr_b, thr_m = MeshBuilder(), MeshBuilder()
    metal.add_rounded_box((-0.48, 0.72, 0.15), (0.09, 0.07, 0.18), bevel=0.02, uv_rect=UV_CHROME)
    thr_m.add_tube([(0, 0, 0), (0, 0.17, 0)], 0.010, segs=8, uv_rect=UV_CHROME)
    thr_b.add_rounded_box((0, 0.18, 0), (0.05, 0.05, 0.05), bevel=0.02, uv_rect=UV_MAHOGANY)

    _build_helm_common_export(
        "helm_runabout.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(wh_s, "surf"), (wh_m, "metal")], (0.0, 0.71, 0.12), quat_from_x_rot(0.20),
        [(thr_b, "surf"), (thr_m, "metal")], (-0.48, 0.74, 0.15),
        screen,
    )

    # =========================================================================
    # D. Delta Striker Sport Outboard (helm_bassboat.glb)
    # =========================================================================
    body, metal, screen = MeshBuilder(), MeshBuilder(), MeshBuilder()
    b_rings = []
    for z, hw, yd in [(0.2, 0.76, 0.76), (1.2, 0.72, 0.78), (2.2, 0.50, 0.77), (2.95, 0.14, 0.75)]:
        b_rings.append([(0, yd, z), (hw, yd + 0.04, z), (hw * 0.9, 0.44, z), (-hw * 0.9, 0.44, z), (-hw, yd + 0.04, z)])
    body.add_loft(b_rings, uv_rect=UV_BLUEFLAKE, closed_ring=True, cap_ends=True)
    # Stainless side bow rails
    for sx in (-1, 1):
        metal.add_tube([(sx * 0.68, 0.80, 0.5), (sx * 0.64, 0.88, 1.3), (sx * 0.42, 0.87, 2.2), (sx * 0.14, 0.79, 2.8)], 0.016, segs=8, uv_rect=UV_CHROME)
    # Center sport console pod & windscreen hoop
    body.add_rounded_box((0, 0.78, 0.36), (0.86, 0.28, 0.26), bevel=0.05, uv_rect=UV_SLATE)
    metal.add_tube([(0.41, 0.90, 0.30), (0.38, 1.20, 0.38), (-0.38, 1.20, 0.38), (-0.41, 0.90, 0.30)], 0.016, segs=8, uv_rect=UV_CHROME)
    _add_screen_quad_facing_driver(screen, 0.0, 0.85, 0.225, 0.46, 0.15, tilt_back=0.14)

    wh_s, wh_m = MeshBuilder(), MeshBuilder()
    ring_pts = [(math.cos(a) * 0.15, math.sin(a) * 0.15, 0) for a in [i / 24.0 * math.pi * 2 for i in range(25)]]
    wh_s.add_tube(ring_pts, 0.018, segs=10, uv_rect=UV_CARBON, cap=False)
    for a in (math.pi * 0.5, math.pi * 1.2, math.pi * 1.8):
        wh_m.add_tube([(0, 0, 0), (math.cos(a) * 0.145, math.sin(a) * 0.145, 0)], 0.012, segs=6, uv_rect=UV_CHROME)
    wh_m.add_tube([(0.10, -0.10, -0.03), (0.10, -0.10, 0.01)], 0.018, segs=8, uv_rect=UV_CHROME)  # suicide spinner knob!

    thr_b, thr_m = MeshBuilder(), MeshBuilder()
    body.add_rounded_box((-0.46, 0.72, 0.16), (0.09, 0.07, 0.18), bevel=0.02, uv_rect=UV_CARBON)
    thr_m.add_tube([(0, 0, 0), (0, 0.17, 0)], 0.011, segs=8, uv_rect=UV_CHROME)
    thr_b.add_tube([(-0.035, 0.17, 0), (0.035, 0.17, 0)], 0.020, segs=8, uv_rect=UV_CYAN)

    _build_helm_common_export(
        "helm_bassboat.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(wh_s, "surf"), (wh_m, "metal")], (0.0, 0.71, 0.13), quat_from_x_rot(0.22),
        [(thr_b, "surf"), (thr_m, "metal")], (-0.46, 0.74, 0.16),
        screen,
    )

    # =========================================================================
    # E. Interceptor P9 Armored River Patrol (helm_patrol.glb)
    # Enclosed armored pilothouse bridge + RIB bow collar + push knees + twin throttles!
    # =========================================================================
    body, metal, screen = MeshBuilder(), MeshBuilder(), MeshBuilder()
    # Heavy RIB bow tube collar + gray non-skid foredeck ahead (+Z = 0.5..3.7m)
    collar_pts = [(0.92, 0.82, 0.5), (0.86, 0.86, 1.8), (0.58, 0.92, 2.9), (0, 0.96, 3.55), (-0.58, 0.92, 2.9), (-0.86, 0.86, 1.8), (-0.92, 0.82, 0.5)]
    body.add_tube(collar_pts, 0.22, segs=12, uv_rect=UV_SLATE)
    body.add_rounded_box((0, 0.80, 1.9), (1.45, 0.18, 2.6), bevel=0.04, uv_rect=UV_SLATE)
    # Twin rubber bow push-knees + bow remote searchlight turret
    for sx in (-0.34, 0.34):
        body.add_rounded_box((sx, 1.02, 3.48), (0.18, 0.36, 0.18), bevel=0.03, uv_rect=UV_CARBON)
    metal.add_rounded_box((0, 1.14, 2.85), (0.22, 0.18, 0.26), bevel=0.04, uv_rect=UV_CHROME)

    # Armored Pilothouse cabin frame, angled mullions & roof radio overhang
    body.add_rounded_box((0, 0.92, 0.42), (1.66, 0.32, 0.34), bevel=0.04, uv_rect=UV_SLATE)
    body.add_rounded_box((0, 1.72, 0.26), (1.62, 0.09, 0.58), bevel=0.02, uv_rect=UV_SLATE)
    for px in (-0.78, -0.34, 0.34, 0.78):
        metal.add_tube([(px, 1.04, 0.48), (px * 0.96, 1.69, 0.36)], 0.024, segs=8, uv_rect=UV_CARBON)
    # Tactical Radar / Navigation MFD hood
    body.add_rounded_box((0, 1.04, 0.36), (0.58, 0.22, 0.14), bevel=0.03, uv_rect=UV_CARBON)
    _add_screen_quad_facing_driver(screen, 0.0, 1.04, 0.285, 0.52, 0.17, tilt_back=0.10)

    wh_s, wh_m = MeshBuilder(), MeshBuilder()
    ring_pts = [(math.cos(a) * 0.16, math.sin(a) * 0.16, 0) for a in [i / 24.0 * math.pi * 2 for i in range(25)]]
    wh_s.add_tube(ring_pts, 0.021, segs=10, uv_rect=UV_CARBON, cap=False)
    for i in range(5):
        a = (i / 5.0) * math.pi * 2.0
        wh_m.add_tube([(0, 0, 0), (math.cos(a) * 0.155, math.sin(a) * 0.155, 0)], 0.011, segs=6, uv_rect=UV_CHROME)

    # Twin patrol engine throttle levers
    thr_b, thr_m = MeshBuilder(), MeshBuilder()
    body.add_rounded_box((-0.48, 0.90, 0.20), (0.14, 0.08, 0.20), bevel=0.02, uv_rect=UV_CARBON)
    for lx in (-0.028, 0.028):
        thr_m.add_tube([(lx, 0, 0), (lx, 0.17, 0)], 0.009, segs=8, uv_rect=UV_CHROME)
        thr_b.add_rounded_box((lx, 0.18, 0), (0.026, 0.032, 0.038), bevel=0.01, uv_rect=UV_CYAN)

    _build_helm_common_export(
        "helm_patrol.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(wh_s, "surf"), (wh_m, "metal")], (0.0, 0.89, 0.15), quat_from_x_rot(0.24),
        [(thr_b, "surf"), (thr_m, "metal")], (-0.48, 0.93, 0.20),
        screen,
    )

    # =========================================================================
    # F. Padma Sampan — Authentic Heritage Wooden Boat (helm_sampan.glb)
    # ZERO modern car dashboard! Curved dark-teak upswept Galui prow, wooden
    # transverse hull ribs, coiled jute rope, woven bamboo Chhoi arch, swinging
    # brass hurricane lantern (LanternNode), brass river compass slate, and
    # carved wooden rudder tiller / long-tail helm (SteeringNode)!
    # =========================================================================
    body, metal, screen = MeshBuilder(), MeshBuilder(), MeshBuilder()
    # Curved teak-plank Sampan hull & upswept high Bengal Galui (গলুই) prow (+Z = -0.3..3.85m)!
    sampan_stations = [
        (-0.35, 0.78, 0.36, 0.68),
        (0.55, 0.74, 0.38, 0.72),
        (1.45, 0.60, 0.44, 0.78),
        (2.35, 0.40, 0.56, 0.92),
        (3.15, 0.20, 0.78, 1.16),
        (3.78, 0.06, 1.14, 1.48),
    ]
    s_rings = []
    for z, hw, floor_y, gun_y in sampan_stations:
        s_rings.append([
            (hw, gun_y, z),
            (hw * 0.76, floor_y + 0.05, z),
            (0.0, floor_y, z),
            (-hw * 0.76, floor_y + 0.05, z),
            (-hw, gun_y, z),
            (-hw * 0.92, gun_y - 0.04, z),
            (0.0, floor_y + 0.04, z),
            (hw * 0.92, gun_y - 0.04, z),
        ])
    body.add_loft(s_rings, uv_rect=UV_TEAK, closed_ring=True, cap_ends=True)

    # Transverse carved hardwood boat ribs (বাক / গুড়া) & cross-thwart planks
    for z, hw, floor_y, gun_y in sampan_stations[1:4]:
        rib_pts = [(hw * 0.94, gun_y - 0.02, z), (hw * 0.6, floor_y + 0.08, z), (0, floor_y + 0.05, z), (-hw * 0.6, floor_y + 0.08, z), (-hw * 0.94, gun_y - 0.02, z)]
        body.add_tube(rib_pts, 0.032, segs=8, uv_rect=UV_MAHOGANY)
    # Forward wooden thwart bench plank + coiled jute mooring rope
    body.add_rounded_box((0, 0.66, 1.18), (1.22, 0.05, 0.26), bevel=0.015, uv_rect=UV_TEAK)
    rope_pts = [(math.cos(a) * (0.06 + a * 0.008), 0.70, 1.18 + math.sin(a) * (0.06 + a * 0.008)) for a in [i * 0.45 for i in range(28)]]
    body.add_tube(rope_pts, 0.016, segs=6, uv_rect=UV_ROPE)

    # Peripheral woven bamboo Chhoi (ছৈ) canopy arch framing top/sides cleanly (high & wide so sightline is crystal clear!)
    for z_arch in (-0.28, 0.14, 0.52):
        arch_pts = []
        for k in range(13):
            u = k / 12.0
            ang = math.pi * u
            x = math.cos(ang) * 0.76
            y = 0.70 + math.sin(ang) * 0.88
            arch_pts.append((x, y, z_arch))
        body.add_tube(arch_pts, 0.026, segs=8, uv_rect=UV_BAMBOO)
    # Thin woven bamboo canopy roof strip overhead (y ~ 1.48..1.58, out of center horizon!)
    chhoi_rings = []
    for z_arch in (-0.32, 0.54):
        ring = []
        for k in range(11):
            ang = math.pi * (0.12 + 0.76 * (k / 10.0))
            ring.append((math.cos(ang) * 0.77, 0.70 + math.sin(ang) * 0.88, z_arch))
        chhoi_rings.append(ring)
    body.add_loft(chhoi_rings, uv_rect=UV_BAMBOO, closed_ring=False, cap_ends=False)

    # Traditional brass-framed navigator compass & river slate mounted low on left thwart (+X=0.26, y=0.73, z=0.46)
    body.add_rounded_box((0.22, 0.73, 0.48), (0.38, 0.14, 0.06), bevel=0.015, uv_rect=UV_TEAK, rot_x=-0.35)
    metal.add_rounded_box((0.22, 0.735, 0.475), (0.40, 0.15, 0.04), bevel=0.015, uv_rect=UV_BRASS, rot_x=-0.35)
    _add_screen_quad_facing_driver(screen, 0.22, 0.74, 0.45, 0.35, 0.12, tilt_back=0.35)

    # Swinging Brass Hurricane Lantern (LanternNode hanging from front Chhoi bamboo rib at x=-0.36, y=1.42, z=0.50!)
    lant_s, lant_m = MeshBuilder(), MeshBuilder()
    lant_m.add_tube([(0, 0, 0), (0, -0.14, 0)], 0.006, segs=6, uv_rect=UV_BRASS)
    lant_m.add_rounded_box((0, -0.16, 0), (0.09, 0.035, 0.09), bevel=0.01, uv_rect=UV_BRASS)
    lant_s.add_tube([(0, -0.17, 0), (0, -0.28, 0)], 0.042, segs=10, uv_rect=UV_RED)  # warm glowing glass globe
    lant_m.add_rounded_box((0, -0.30, 0), (0.11, 0.045, 0.11), bevel=0.015, uv_rect=UV_BRASS)

    # Articulated Carved Wooden Rudder Tiller / Long-tail Oar Helm (SteeringNode on starboard right x=-0.26, y=0.72, z=0.22)
    tiller = MeshBuilder()
    tiller_pts = [(0.0, -0.06, 0.38), (0.02, 0.02, 0.18), (0.05, 0.08, -0.06), (0.08, 0.11, -0.22)]
    tiller.add_tube(tiller_pts, [0.028, 0.024, 0.020, 0.026], segs=10, uv_rect=UV_MAHOGANY)
    # Brass collar band on wooden tiller
    tiller_m = MeshBuilder()
    tiller_m.add_tube([(0.01, -0.01, 0.25), (0.015, 0.005, 0.21)], 0.027, segs=10, uv_rect=UV_BRASS)

    # Brass shallow-engine throttle lever beside tiller
    thr_m = MeshBuilder()
    thr_m.add_tube([(0, 0, 0), (0, 0.14, 0.02)], 0.009, segs=8, uv_rect=UV_BRASS)
    thr_b = MeshBuilder()
    thr_b.add_rounded_box((0, 0.15, 0.02), (0.032, 0.032, 0.045), bevel=0.01, uv_rect=UV_TEAK)

    _build_helm_common_export(
        "helm_sampan.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(tiller, "surf"), (tiller_m, "metal")], (-0.24, 0.72, 0.20), (0, 0, 0, 1),
        [(thr_b, "surf"), (thr_m, "metal")], (-0.42, 0.68, 0.22),
        screen,
        extra_nodes=[("LanternNode", [(lant_s, "surf"), (lant_m, "metal")], (-0.38, 1.44, 0.50))],
    )


def main():
    atlas = make_marine_atlas()
    build_aquajet_boat(atlas)
    build_padma_launch()
    build_padma_ghat()
    build_jump_ramp(atlas)
    build_kashful()
    build_all_cockpits(atlas)


if __name__ == "__main__":
    main()
