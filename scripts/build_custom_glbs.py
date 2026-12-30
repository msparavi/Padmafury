#!/usr/bin/env python3
"""
Procedural Smooth-Shaded Multi-Node 3D GLB Compiler v3 for Padma Fury.
Generates 16 bespoke smooth-normal, UV-textured 3D .glb assets:
  1. boats/aquajet.glb          - Playable Personal Watercraft (Aqua-Jet RS)
  2. world/padma_launch.glb     - Bangladeshi Double-Decker Passenger River Launch
  3. world/bulkhead_barge.glb   - Bangladeshi Steel Sand-Cargo Bulkhead Barge
  4. world/sand_dredger.glb     - Anchored Padma Sand Dredger + Floating Pipeline
  5. world/fishing_nouka.glb    - Curved Wooden Bengal Fishing Nouka with Colorful Sail & Net
  6. world/sandbar_char.glb     - Sculpted Alluvial Padma Char (Sandbar Island) + Kashful
  7. world/channel_tower.glb    - Steel Lattice Maritime Navigation Beacon Tower
  8. world/padma_ghat.glb       - Bengal Stepped River Ferry Ghat & Tin Pavilion
  9. world/jump_ramp.glb        - Sleek Catamaran Hydro-Slalom Stunt Ramp
  10. props/nitro_pod.glb       - Twin-Cylinder Metallic Hydro-Nitro Pickup (replaces boxes!)
  11. nature/kashful.glb        - Swaying White Kashful (Kans Grass) Reed Cluster
  12-17. cockpits/helm_*.glb    - 6 Panoramic Low-Profile 1st-Person Cockpits with 3D Pilot Hands!
"""
import io
import json
import math
import os
import random
import struct
from PIL import Image, ImageDraw

OUT_ROOT = "/home/antigravity/msparavi/Padmafury/public/assets/models"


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

    def add_loft(self, rings, uv_rect=(0.0, 0.0, 1.0, 1.0), closed_ring=False, cap_ends=False):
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

        end_v = len(self.positions)
        face_acc = [[0.0, 0.0, 0.0] for _ in range(end_v - start_v)]
        buckets = {}
        for idx in range(start_v, end_v):
            p = self.positions[idx]
            key = (round(p[0] * 2000), round(p[1] * 2000), round(p[2] * 2000))
            buckets.setdefault(key, []).append(idx)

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
                sx = math.copysign(abs(ca) ** 0.42, ca) * wx * scale
                sy = math.copysign(abs(sa) ** 0.42, sa) * wy * scale
                ring.append(rot_pt(sx, sy, zv))
            rings.append(ring)
        self.add_loft(rings, uv_rect=uv_rect, closed_ring=True, cap_ends=True)

    def add_dome(self, center, radii, segs_u=18, segs_v=8, uv_rect=(0.0, 0.0, 1.0, 1.0)):
        """Smooth organic dome/mound (ideal for river sandbars, cargo sand piles, lamp domes!)."""
        cx, cy, cz = center
        rx, ry, rz = radii
        rings = []
        for iv in range(segs_v + 1):
            phi = (iv / segs_v) * (math.pi * 0.49)
            cp = math.cos(phi)
            sp = math.sin(phi)
            ring = []
            for iu in range(segs_u):
                th = (iu / segs_u) * math.pi * 2.0
                # Subtle organic shoreline undulation
                wobble = 1.0 + 0.08 * math.sin(th * 3.0) + 0.05 * math.cos(th * 5.0)
                x = cx + math.cos(th) * cp * rx * wobble
                z = cz + math.sin(th) * cp * rz * wobble
                y = cy + sp * ry
                ring.append((x, y, z))
            rings.append(ring)
        self.add_loft(rings, uv_rect=uv_rect, closed_ring=True, cap_ends=False)

    def add_quad_panel(self, p0, p1, p2, p3, uv_rect=(0.0, 0.0, 1.0, 1.0)):
        u0, v0, u1, v1 = uv_rect
        n = v_norm(v_cross(v_sub(p1, p0), v_sub(p3, p0)))
        i0 = self.add_vert(p0, n, (u0, v1))
        i1 = self.add_vert(p1, n, (u1, v1))
        i2 = self.add_vert(p2, n, (u1, v0))
        i3 = self.add_vert(p3, n, (u0, v0))
        self.add_quad(i0, i1, i2, i3)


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
            "asset": {"version": "2.0", "generator": "PadmaFurySmoothGLB/3.0"},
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


def make_marine_atlas():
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
                px[x, y] = (232, 214, 178)
            else:
                grain = math.sin(y * 0.16 + math.sin(lx * 0.4) * 2.2) * 14 + rng.randint(-4, 4)
                px[x, y] = (
                    max(40, min(220, int(124 + grain))),
                    max(18, min(140, int(52 + grain * 0.5))),
                    max(10, min(90, int(25 + grain * 0.25))),
                )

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

    # Q3: Woven Golden Bamboo & Golden River Sand (384..512, 0..256)
    for y in range(256):
        for x in range(384, 512):
            if y < 140:
                bx = (x - 384) // 8
                by = y // 8
                over = (bx + by) % 2 == 0
                shade = ((x % 8) - 3.5) * 4 if over else ((y % 8) - 3.5) * 4
                base = 178 if over else 154
                v = max(80, min(235, int(base + shade + rng.randint(-4, 4))))
                px[x, y] = (v, int(v * 0.82), int(v * 0.48))
            else:
                # Fine Padma alluvial river sand
                n = rng.randint(-9, 9) + int(math.sin(x * 0.25 + y * 0.15) * 7)
                px[x, y] = (212 + n, 190 + n, 142 + n)

    # Row 1 Q4: Brushed Stainless / Aluminum (0..128, 256..512)
    for y in range(256, 512):
        streak = int(188 + math.sin(y * 0.9) * 14 + rng.randint(-6, 6))
        for x in range(128):
            v = max(120, min(245, streak + rng.randint(-3, 3)))
            px[x, y] = (v - 4, v, v + 5)

    # Row 1 Q5: Racing Red & Electric Cyan (128..256, 256..512)
    for y in range(256, 512):
        for x in range(128, 256):
            if y < 384:
                px[x, y] = (220 + (x % 7), 38, 42)
            else:
                px[x, y] = (18, 192 + (x % 9), 226)

    # Row 1 Q6: Tactical Slate Gray & Deep Blue Flake (256..384, 256..512)
    for y in range(256, 512):
        for x in range(256, 384):
            n = rng.randint(-7, 7)
            if y < 384:
                px[x, y] = (54 + n, 66 + n, 80 + n)
            else:
                px[x, y] = (26 + n, 76 + n, 158 + abs(n) * 2)

    # Row 1 Q7: Warm Brass / Saffron Sail / Skin & Glove Tone (384..512, 256..512)
    for y in range(256, 512):
        for x in range(384, 512):
            if y < 340:
                s = int(math.sin((x + y) * 0.12) * 16)
                px[x, y] = (216 + s, 172 + s, 74 + s // 2)
            elif y < 430:
                # Colorful patched saffron-orange Bengali river sail cloth!
                patch = ((x - 384) // 32 + (y - 340) // 30) % 2
                n = rng.randint(-5, 5)
                if patch == 0:
                    px[x, y] = (232 + n, 126 + n, 28 + n)
                else:
                    px[x, y] = (206 + n, 58 + n, 34 + n)
            else:
                # Warm South Asian skin / leather helm grip tone
                n = rng.randint(-4, 4)
                px[x, y] = (176 + n, 124 + n, 88 + n)

    return im


UV_CARBON = (0.02, 0.02, 0.23, 0.48)
UV_MAHOGANY = (0.26, 0.02, 0.49, 0.48)
UV_TEAK = (0.52, 0.02, 0.73, 0.48)
UV_BAMBOO = (0.76, 0.02, 0.98, 0.25)
UV_SAND = (0.76, 0.29, 0.98, 0.48)
UV_CHROME = (0.02, 0.52, 0.23, 0.98)
UV_RED = (0.27, 0.52, 0.48, 0.73)
UV_CYAN = (0.27, 0.77, 0.48, 0.98)
UV_SLATE = (0.52, 0.52, 0.73, 0.73)
UV_BLUEFLAKE = (0.52, 0.77, 0.73, 0.98)
UV_BRASS = (0.77, 0.52, 0.98, 0.65)
UV_SAIL = (0.77, 0.68, 0.98, 0.82)
UV_HAND = (0.77, 0.86, 0.98, 0.98)


# ---------------------------------------------------------------------------
# 1. Playable Boat #2: Aqua-Jet RS (boats/aquajet.glb)
# ---------------------------------------------------------------------------
def build_aquajet_boat(atlas_img):
    exp = GLBExporter()
    im_id = exp.add_texture_image(atlas_img)
    mat_hull = exp.add_material("JetHull", im_id, metallic=0.35, roughness=0.28)
    mat_trim = exp.add_material("JetCarbon", im_id, metallic=0.2, roughness=0.55)
    mat_metal = exp.add_material("JetChrome", im_id, metallic=0.85, roughness=0.22)

    hull, trim, metal = MeshBuilder(), MeshBuilder(), MeshBuilder()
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

    for s in (-1, 1):
        pts = [(s * hw, chine_y + 0.03, z) for z, hw, chine_y, _, _ in stations]
        trim.add_tube(pts, 0.048, segs=8, uv_rect=UV_RED)

    metal.add_tube([(0.0, 0.68, 0.28), (0.0, 1.02, 0.14)], 0.042, segs=10, uv_rect=UV_CHROME)
    trim.add_tube([(-0.36, 1.03, 0.08), (-0.18, 1.04, 0.14), (0.18, 1.04, 0.14), (0.36, 1.03, 0.08)], 0.026, segs=10, uv_rect=UV_CARBON)
    metal.add_tube([(0.0, 0.05, -1.65), (0.0, 0.04, -1.92)], (0.11, 0.10), segs=12, uv_rect=UV_CHROME)

    exp.add_node("AquaJetRS", [(hull, mat_hull), (trim, mat_trim), (metal, mat_metal)])
    exp.save(os.path.join(OUT_ROOT, "boats/aquajet.glb"))


# ---------------------------------------------------------------------------
# 2. Bangladeshi Double-Decker Passenger Launch (world/padma_launch.glb)
# ---------------------------------------------------------------------------
def build_padma_launch():
    im = Image.new("RGB", (512, 512), (242, 246, 250))
    draw = ImageDraw.Draw(im)
    draw.rectangle([0, 0, 255, 255], fill=(238, 244, 248))
    draw.rectangle([0, 0, 255, 26], fill=(16, 124, 84))
    draw.rectangle([0, 224, 255, 255], fill=(16, 124, 84))
    for wx in range(14, 244, 32):
        draw.rounded_rectangle([wx, 52, wx + 20, 118], radius=4, fill=(255, 214, 128), outline=(28, 54, 68), width=2)
        draw.rounded_rectangle([wx, 142, wx + 20, 202], radius=4, fill=(255, 206, 112), outline=(28, 54, 68), width=2)
    draw.rectangle([256, 0, 511, 140], fill=(15, 94, 72))
    draw.rectangle([256, 141, 511, 158], fill=(245, 248, 250))
    draw.rectangle([256, 159, 511, 255], fill=(168, 36, 36))
    draw.rectangle([0, 256, 255, 511], fill=(82, 96, 108))
    for y in range(260, 510, 16):
        draw.line([(0, y), (255, y)], fill=(66, 78, 90), width=2)
    draw.rectangle([256, 256, 511, 384], fill=(234, 88, 12))
    draw.rectangle([256, 385, 511, 511], fill=(28, 40, 52))

    exp = GLBExporter()
    tex_id = exp.add_texture_image(im)
    mat_main = exp.add_material("LaunchMat", tex_id, metallic=0.18, roughness=0.45)

    mb = MeshBuilder()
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
            (0.0, deck_y, z), (hw, deck_y, z), (hw * 0.94, mid_y, z), (hw * 0.55, keel_y, z),
            (0.0, keel_y - 0.1, z), (-hw * 0.55, keel_y, z), (-hw * 0.94, mid_y, z), (-hw, deck_y, z),
        ])
    mb.add_loft(rings, uv_rect=(0.52, 0.02, 0.98, 0.48), closed_ring=True, cap_ends=True)
    mb.add_rounded_box((0, 2.65, -0.8), (5.8, 2.2, 15.6), bevel=0.35, uv_rect=(0.02, 0.02, 0.48, 0.48))
    mb.add_rounded_box((0, 4.75, -1.2), (5.2, 2.0, 13.8), bevel=0.32, uv_rect=(0.02, 0.02, 0.48, 0.48))
    mb.add_rounded_box((0, 6.35, 2.6), (3.6, 1.35, 3.8), bevel=0.22, uv_rect=(0.02, 0.02, 0.48, 0.25))
    mb.add_rounded_box((0, 5.82, -0.8), (5.9, 0.18, 15.2), bevel=0.06, uv_rect=(0.02, 0.52, 0.48, 0.98))
    for sx in (-0.95, 0.95):
        mb.add_tube([(sx, 5.8, -3.6), (sx, 7.7, -3.9)], 0.38, segs=12, uv_rect=(0.52, 0.52, 0.98, 0.74))
    mb.add_tube([(0, 7.0, 3.2), (0, 9.6, 3.1)], 0.09, segs=8, uv_rect=(0.52, 0.78, 0.98, 0.98))

    exp.add_node("PadmaLaunch", [(mb, mat_main)])
    exp.save(os.path.join(OUT_ROOT, "world/padma_launch.glb"))


# ---------------------------------------------------------------------------
# 3. NEW: Bangladeshi Steel Sand-Cargo Bulkhead Barge (world/bulkhead_barge.glb)
# Iconic Padma River low-slung steel sand carrier with aft wheelhouse & golden sand mounds!
# ---------------------------------------------------------------------------
def build_bulkhead_barge(atlas_img):
    exp = GLBExporter()
    tid = exp.add_texture_image(atlas_img)
    mat_steel = exp.add_material("BulkheadSteel", tid, metallic=0.35, roughness=0.52)
    mat_sand = exp.add_material("RiverSandCargo", tid, metallic=0.02, roughness=0.92)

    steel, sand = MeshBuilder(), MeshBuilder()
    # 18m low-freeboard steel cargo hull (+Z pointed bow)
    stations = [
        (-8.6, 2.0, 0.1, -0.95, 0.92),
        (-5.5, 2.35, 0.05, -1.0, 0.85),
        (2.5, 2.35, 0.05, -1.0, 0.85),
        (6.2, 1.85, 0.15, -0.85, 1.05),
        (8.8, 0.18, 0.45, -0.35, 1.38),
    ]
    rings = []
    for z, hw, mid_y, keel_y, deck_y in stations:
        rings.append([
            (0.0, deck_y, z), (hw, deck_y, z), (hw * 0.95, mid_y, z), (hw * 0.65, keel_y, z),
            (0.0, keel_y, z), (-hw * 0.65, keel_y, z), (-hw * 0.95, mid_y, z), (-hw, deck_y, z),
        ])
    steel.add_loft(rings, uv_rect=UV_SLATE, closed_ring=True, cap_ends=True)

    # Cargo hold coaming walls + crimson gunwale trim
    for sx in (-1.92, 1.92):
        steel.add_tube([(sx, 0.98, -4.5), (sx, 0.98, 4.8)], 0.16, segs=8, uv_rect=UV_RED)

    # Aft colorful wheelhouse cabin (blue & red Bengal river livery) + exhaust stack
    steel.add_rounded_box((0, 1.85, -6.4), (2.9, 1.85, 2.8), bevel=0.18, uv_rect=UV_BLUEFLAKE)
    steel.add_rounded_box((0, 2.86, -6.3), (3.2, 0.18, 3.2), bevel=0.05, uv_rect=UV_RED)
    steel.add_tube([(1.15, 1.6, -7.6), (1.15, 3.8, -7.7)], 0.11, segs=8, uv_rect=UV_CARBON)

    # Realistic sculpted golden Padma sand mounds inside the open cargo hold!
    for cz, ry in [(-2.6, 1.45), (0.3, 1.65), (3.0, 1.35)]:
        sand.add_dome((0, 0.72, cz), (1.72, ry, 1.95), segs_u=16, segs_v=7, uv_rect=UV_SAND)

    exp.add_node("BulkheadBarge", [(steel, mat_steel), (sand, mat_sand)])
    exp.save(os.path.join(OUT_ROOT, "world/bulkhead_barge.glb"))


# ---------------------------------------------------------------------------
# 4. NEW: Anchored Padma Sand Dredger + Floating Suction Pipeline (world/sand_dredger.glb)
# ---------------------------------------------------------------------------
def build_sand_dredger(atlas_img):
    exp = GLBExporter()
    tid = exp.add_texture_image(atlas_img)
    mat = exp.add_material("DredgerMat", tid, metallic=0.38, roughness=0.48)
    mb = MeshBuilder()

    # Steel industrial pontoon hull (14m x 5.6m)
    mb.add_rounded_box((0, 0.15, 0), (5.6, 1.55, 13.5), bevel=0.25, uv_rect=UV_SLATE)
    # Engine room & upper operator control cabin
    mb.add_rounded_box((0, 1.85, -1.6), (4.2, 1.9, 6.6), bevel=0.2, uv_rect=UV_BRASS)
    mb.add_rounded_box((0, 3.45, 0.4), (3.0, 1.5, 3.0), bevel=0.16, uv_rect=UV_CYAN)
    # Forward A-frame gantry crane & angled suction cutter ladder plunging into the river!
    for sx in (-1.45, 1.45):
        mb.add_tube([(sx, 0.9, 4.2), (sx * 0.35, 5.4, 7.6)], 0.14, segs=8, uv_rect=UV_RED)
    mb.add_tube([(-0.5, 5.4, 7.6), (0.5, 5.4, 7.6)], 0.14, segs=8, uv_rect=UV_RED)
    # Suction cutter pipe plunging forward + cable
    mb.add_tube([(0, 1.2, 3.6), (0, -1.4, 8.8)], 0.32, segs=10, uv_rect=UV_CARBON)
    mb.add_tube([(0, 5.35, 7.6), (0, -0.4, 8.3)], 0.04, segs=6, uv_rect=UV_CHROME)
    # Aft floating discharge slurry pipe supported on orange cylindrical float collars!
    mb.add_tube([(0, 1.2, -5.0), (0, 0.35, -7.5), (0.8, 0.32, -12.5), (2.2, 0.32, -17.5)], 0.26, segs=10, uv_rect=UV_CARBON)
    for px, pz in [(0.1, -8.5), (0.8, -12.5), (1.9, -16.5)]:
        mb.add_tube([(px - 0.85, 0.25, pz), (px + 0.85, 0.25, pz)], 0.38, segs=10, uv_rect=UV_RED)

    exp.add_node("SandDredger", [(mb, mat)])
    exp.save(os.path.join(OUT_ROOT, "world/sand_dredger.glb"))


# ---------------------------------------------------------------------------
# 5. NEW: Traditional Bengal Wooden Fishing Nouka with Colorful Sail & Net (world/fishing_nouka.glb)
# ---------------------------------------------------------------------------
def build_fishing_nouka(atlas_img):
    exp = GLBExporter()
    tid = exp.add_texture_image(atlas_img)
    mat = exp.add_material("NoukaMat", tid, metallic=0.10, roughness=0.68, double_sided=True)
    mb = MeshBuilder()

    # Graceful curved dark-teak Crescent Hull (7.6m long, high curved bow & stern Galui!)
    stations = [
        (-3.8, 0.06, 0.85, 1.18),
        (-2.6, 0.46, 0.12, 0.66),
        (-1.1, 0.82, -0.18, 0.50),
        (0.0, 0.90, -0.22, 0.48),
        (1.2, 0.80, -0.18, 0.52),
        (2.7, 0.42, 0.14, 0.72),
        (3.85, 0.06, 0.92, 1.28),
    ]
    rings = []
    for z, hw, keel_y, gun_y in stations:
        rings.append([
            (0.0, keel_y + 0.12, z), (hw, gun_y, z), (hw * 0.75, keel_y, z),
            (0.0, keel_y - 0.06, z), (-hw * 0.75, keel_y, z), (-hw, gun_y, z),
        ])
    mb.add_loft(rings, uv_rect=UV_TEAK, closed_ring=True, cap_ends=True)

    # Woven Golden Bamboo Chhoi Canopy in aft-mid section
    ch_rings = []
    for z in (-1.65, -0.75, 0.15):
        ring = []
        for k in range(9):
            a = math.pi * (k / 8.0)
            ring.append((math.cos(a) * 0.76, 0.48 + math.sin(a) * 0.82, z))
        ch_rings.append(ring)
    mb.add_loft(ch_rings, uv_rect=UV_BAMBOO, closed_ring=False, cap_ends=False)

    # Bamboo mast + billowed Saffron-Crimson Bengali square river sail!
    mb.add_tube([(0, 0.1, 0.95), (0, 4.5, 0.95)], 0.055, segs=8, uv_rect=UV_BAMBOO)
    mb.add_tube([(-1.55, 4.15, 0.95), (1.55, 4.15, 0.95)], 0.038, segs=8, uv_rect=UV_BAMBOO)
    mb.add_tube([(-1.45, 1.55, 0.95), (1.45, 1.55, 0.95)], 0.035, segs=8, uv_rect=UV_BAMBOO)
    sail_rings = []
    for iy in range(6):
        v = iy / 5.0
        y = 1.58 + v * 2.55
        belly = math.sin(v * math.pi) * 0.46
        hw = 1.44 + v * 0.1
        sail_rings.append([
            (-hw, y, 0.96),
            (-hw * 0.5, y, 0.96 + belly * 0.85),
            (0.0, y, 0.96 + belly),
            (hw * 0.5, y, 0.96 + belly * 0.85),
            (hw, y, 0.96),
        ])
    mb.add_loft(sail_rings, uv_rect=UV_SAIL, closed_ring=False, cap_ends=False)

    # Crossed bamboo triangular fishing dip-net frame extending off bow!
    for sx in (-1, 1):
        mb.add_tube([(0, 0.55, 2.2), (sx * 1.35, 1.35, 4.4)], 0.03, segs=6, uv_rect=UV_BAMBOO)
    mb.add_tube([(-1.35, 1.35, 4.4), (1.35, 1.35, 4.4)], 0.025, segs=6, uv_rect=UV_BAMBOO)

    exp.add_node("FishingNouka", [(mb, mat)])
    exp.save(os.path.join(OUT_ROOT, "world/fishing_nouka.glb"))


# ---------------------------------------------------------------------------
# 6. NEW: Sculpted Alluvial Padma Char Island (world/sandbar_char.glb)
# Natural golden river sandbar shoal with Kashful reed tufts & wooden warning post!
# ---------------------------------------------------------------------------
def build_sandbar_char(atlas_img):
    exp = GLBExporter()
    tid = exp.add_texture_image(atlas_img)
    mat_sand = exp.add_material("CharSand", tid, metallic=0.02, roughness=0.92)
    mat_post = exp.add_material("CharPost", tid, metallic=0.15, roughness=0.65, double_sided=True)

    sand, post = MeshBuilder(), MeshBuilder()
    # Smooth gentle elliptical river shoal mound (diameter ~12m, gentle 1.35m crest — zero rocky look!)
    sand.add_dome((0, -0.55, 0), (5.6, 1.85, 7.2), segs_u=22, segs_v=8, uv_rect=UV_SAND)

    # Bamboo river-shoal marker pole with red danger pennant + driftwood log
    post.add_tube([(0.4, 0.9, 0.5), (0.45, 4.2, 0.55)], 0.065, segs=8, uv_rect=UV_BAMBOO)
    post.add_quad_panel((0.45, 3.55, 0.55), (1.55, 3.8, 0.65), (1.55, 4.18, 0.65), (0.45, 4.18, 0.55), uv_rect=UV_RED)
    post.add_tube([(-2.2, 0.62, -1.5), (1.4, 0.88, -2.4)], [0.16, 0.11], segs=8, uv_rect=UV_TEAK)

    exp.add_node("SandbarChar", [(sand, mat_sand), (post, mat_post)])
    exp.save(os.path.join(OUT_ROOT, "world/sandbar_char.glb"))


# ---------------------------------------------------------------------------
# 7. NEW: Steel Lattice Maritime Channel Marker Beacon Tower (world/channel_tower.glb)
# ---------------------------------------------------------------------------
def build_channel_tower(atlas_img):
    exp = GLBExporter()
    tid = exp.add_texture_image(atlas_img)
    mat = exp.add_material("TowerMat", tid, metallic=0.55, roughness=0.38)
    mat_glow = exp.add_material("BeaconGlow", None, base_color=(1.0, 0.35, 0.15, 1.0), emissive=(1.0, 0.32, 0.1))

    mb, glow = MeshBuilder(), MeshBuilder()
    # Concrete caisson collar at waterline
    mb.add_tube([(0, -1.2, 0), (0, 1.1, 0)], (1.55, 1.35), segs=14, uv_rect=UV_SLATE)
    # 4 tapered steel lattice legs + cross-bracing
    corners = [(-0.95, -0.95), (0.95, -0.95), (0.95, 0.95), (-0.95, 0.95)]
    for cx, cz in corners:
        mb.add_tube([(cx, 1.0, cz), (cx * 0.45, 7.6, cz * 0.45)], 0.08, segs=8, uv_rect=UV_RED)
    for h, s in [(2.8, 0.82), (4.8, 0.66), (6.8, 0.50)]:
        ring = [(cx * s, h, cz * s) for cx, cz in corners] + [(corners[0][0] * s, h, corners[0][1] * s)]
        mb.add_tube(ring, 0.055, segs=6, uv_rect=UV_CHROME)
    # Top radar reflector platform + solar panel + glowing marine beacon dome
    mb.add_rounded_box((0, 7.7, 0), (1.45, 0.22, 1.45), bevel=0.05, uv_rect=UV_RED)
    mb.add_rounded_box((0, 8.1, 0.45), (0.9, 0.06, 0.55), bevel=0.02, uv_rect=UV_BLUEFLAKE, rot_x=0.45)
    glow.add_dome((0, 7.8, 0), (0.36, 0.55, 0.36), segs_u=12, segs_v=5)

    exp.add_node("ChannelTower", [(mb, mat), (glow, mat_glow)])
    exp.save(os.path.join(OUT_ROOT, "world/channel_tower.glb"))


# ---------------------------------------------------------------------------
# 8. Bengal Stepped River Ghat (world/padma_ghat.glb)
# ---------------------------------------------------------------------------
def build_padma_ghat():
    im = Image.new("RGB", (512, 512), (120, 120, 120))
    draw = ImageDraw.Draw(im)
    draw.rectangle([0, 0, 255, 255], fill=(154, 92, 72))
    for y in range(0, 256, 20):
        draw.line([(0, y), (255, y)], fill=(116, 78, 66), width=3)
        for x in range((y // 20 % 2) * 16, 256, 32):
            draw.line([(x, y), (x, y + 20)], fill=(116, 78, 66), width=2)
    for x in range(256, 512):
        s = int(168 + math.sin(x * 0.55) * 34)
        draw.line([(x, 0), (x, 255)], fill=(s - 6, s, s + 6))
    draw.rectangle([0, 256, 255, 511], fill=(46, 56, 68))
    for k in range(-256, 512, 36):
        draw.polygon([(k, 256), (k + 18, 256), (k + 90, 320), (k + 72, 320)], fill=(245, 178, 24))
    draw.rectangle([256, 256, 511, 384], fill=(14, 116, 78))
    draw.rectangle([264, 264, 503, 376], outline=(250, 204, 21), width=5)
    draw.ellipse([364, 292, 408, 348], fill=(220, 38, 38))
    draw.rectangle([256, 385, 511, 511], fill=(172, 142, 82))

    exp = GLBExporter()
    tid = exp.add_texture_image(im)
    mat = exp.add_material("GhatMat", tid, metallic=0.22, roughness=0.62)
    mb = MeshBuilder()

    for step in range(7):
        y = 2.4 - step * 0.34
        z = -5.8 + step * 0.85
        mb.add_rounded_box((0, y - 0.5, z), (11.5, 1.0, 1.05), bevel=0.05, uv_rect=(0.02, 0.02, 0.48, 0.48))
    mb.add_rounded_box((0, 0.58, 1.4), (3.4, 0.18, 4.4), bevel=0.04, uv_rect=(0.52, 0.77, 0.98, 0.98), rot_x=0.12)
    mb.add_rounded_box((0, 0.15, 5.2), (13.6, 1.15, 4.6), bevel=0.18, uv_rect=(0.02, 0.52, 0.48, 0.98))
    for px in (-5.2, -1.8, 1.8, 5.2):
        for pz in (3.5, 6.8):
            mb.add_tube([(px, 0.7, pz), (px, 3.5, pz)], 0.10, segs=8, uv_rect=(0.52, 0.77, 0.98, 0.98))
    roof_rings = []
    for z in (-2.4, 0.0, 2.4):
        ring = [(-6.2 + (k / 10.0) * 12.4, 3.45 + math.sin((k / 10.0) * math.pi) * 0.95, 5.15 + z) for k in range(11)]
        roof_rings.append(ring)
    mb.add_loft(roof_rings, uv_rect=(0.52, 0.02, 0.98, 0.48), closed_ring=False, cap_ends=False)
    mb.add_rounded_box((0, 3.75, 7.35), (6.4, 0.95, 0.14), bevel=0.03, uv_rect=(0.52, 0.52, 0.98, 0.74))
    for bx in (-5.8, 5.8):
        mb.add_tube([(bx, 0.7, 7.1), (bx, 5.6, 7.1)], 0.08, segs=8, uv_rect=(0.52, 0.77, 0.98, 0.98))
        mb.add_quad_panel((bx, 4.9, 7.1), (bx + 0.95, 5.15, 7.3), (bx + 0.95, 5.55, 7.3), (bx, 5.55, 7.1), uv_rect=(0.52, 0.52, 0.98, 0.74))

    exp.add_node("PadmaGhat", [(mb, mat)])
    exp.save(os.path.join(OUT_ROOT, "world/padma_ghat.glb"))


# ---------------------------------------------------------------------------
# 9. Catamaran Hydro-Slalom Stunt Jump Ramp (world/jump_ramp.glb)
# ---------------------------------------------------------------------------
def build_jump_ramp(atlas_img):
    im = atlas_img.copy()
    draw = ImageDraw.Draw(im)
    for cy in range(30, 230, 52):
        draw.line([(138, cy + 28), (192, cy), (246, cy + 28)], fill=(34, 211, 238), width=10)

    exp = GLBExporter()
    tid = exp.add_texture_image(im)
    mat = exp.add_material("RampMat", tid, metallic=0.30, roughness=0.45, double_sided=True)
    mb = MeshBuilder()

    L, W, H = 12.4, 6.2, 2.85
    deck_rings = []
    for i in range(9):
        u = i / 8.0
        z = -L * 0.5 + u * L
        y = -0.22 + (u ** 1.14) * (H + 0.22)
        deck_rings.append([(-W * 0.5, y - 0.16, z), (-W * 0.5, y, z), (W * 0.5, y, z), (W * 0.5, y - 0.16, z)])
    mb.add_loft(deck_rings, uv_rect=UV_MAHOGANY, closed_ring=True, cap_ends=True)

    # Twin sculpted catamaran hulls under ramp (replaces plain cylinders!)
    for sx in (-W * 0.43, W * 0.43):
        hull_pts = [(sx, -0.02, -L * 0.48), (sx, -0.02, L * 0.36), (sx, 0.18, L * 0.50)]
        mb.add_tube(hull_pts, [0.42, 0.48, 0.08], segs=12, uv_rect=UV_CYAN)
        for u in (0.35, 0.68, 0.94):
            z = -L * 0.5 + u * L
            top_y = -0.22 + (u ** 1.14) * (H + 0.22) - 0.08
            mb.add_tube([(sx, 0.1, z), (sx, top_y, z)], 0.12, segs=8, uv_rect=UV_CHROME)
        rail_pts = [(sx * 1.12, -0.22 + ((k / 6.0) ** 1.14) * (H + 0.22) + 0.24, -L * 0.5 + (k / 6.0) * L) for k in range(7)]
        mb.add_tube(rail_pts, 0.075, segs=8, uv_rect=UV_RED)

    exp.add_node("JumpRamp", [(mb, mat)])
    exp.save(os.path.join(OUT_ROOT, "world/jump_ramp.glb"))


# ---------------------------------------------------------------------------
# 10. NEW: Sleek Twin-Cylinder Metallic Hydro-Nitro Pickup Pod (props/nitro_pod.glb)
# Completely replaces floating wooden crates/boxes in the river!
# ---------------------------------------------------------------------------
def build_nitro_pod(atlas_img):
    exp = GLBExporter()
    tid = exp.add_texture_image(atlas_img)
    mat_body = exp.add_material("NitroBody", tid, metallic=0.72, roughness=0.22)
    mat_glow = exp.add_material("NitroCore", None, base_color=(0.15, 0.92, 1.0, 1.0), emissive=(0.08, 0.78, 0.96))

    body, glow = MeshBuilder(), MeshBuilder()
    for sx in (-0.36, 0.36):
        # Pressurized domed marine nitro bottles
        body.add_tube([(sx, -0.75, 0), (sx, -0.58, 0), (sx, 0.55, 0), (sx, 0.76, 0)], [0.10, 0.28, 0.28, 0.08], segs=14, uv_rect=UV_CYAN)
        # Brass top valve manifold
        body.add_tube([(sx, 0.74, 0), (sx, 0.95, 0)], 0.08, segs=10, uv_rect=UV_BRASS)
        # Glowing plasma sight-band around middle of each bottle
        glow.add_tube([(sx, -0.14, 0), (sx, 0.16, 0)], 0.295, segs=14)
    # Chrome cross-manifold & protective roll-hoop handle
    body.add_tube([(-0.36, 0.88, 0), (0.36, 0.88, 0)], 0.045, segs=8, uv_rect=UV_CHROME)
    body.add_tube([(-0.66, -0.35, 0), (0.66, -0.35, 0)], 0.055, segs=8, uv_rect=UV_CARBON)
    body.add_tube([(-0.66, 0.38, 0), (0.66, 0.38, 0)], 0.055, segs=8, uv_rect=UV_CARBON)

    exp.add_node("NitroPod", [(body, mat_body), (glow, mat_glow)])
    exp.save(os.path.join(OUT_ROOT, "props/nitro_pod.glb"))


# ---------------------------------------------------------------------------
# 11. Swaying White Kashful Reed Cluster (nature/kashful.glb)
# ---------------------------------------------------------------------------
def build_kashful():
    im = Image.new("RGB", (256, 256), (240, 244, 248))
    draw = ImageDraw.Draw(im)
    for y in range(256):
        if y < 132:
            v = 236 + int(math.sin(y * 0.35) * 14)
            draw.line([(0, y), (255, y)], fill=(v, v - 2, v - 6))
        else:
            t = (y - 132) / 124.0
            draw.line([(0, y), (255, y)], fill=(int(120 - t * 48), int(168 - t * 38), int(78 - t * 36)))

    exp = GLBExporter()
    tid = exp.add_texture_image(im, quality=86)
    mat = exp.add_material("KashfulMat", tid, metallic=0.02, roughness=0.78, double_sided=True)
    mb = MeshBuilder()

    rng = random.Random(2026)
    for k in range(14):
        ang = (k / 14.0) * math.pi * 2.0 + rng.uniform(-0.2, 0.2)
        rad = rng.uniform(0.05, 0.42)
        bx, bz = math.cos(ang) * rad, math.sin(ang) * rad
        lean = rng.uniform(0.28, 0.72)
        ht = rng.uniform(1.85, 2.75)
        dx, dz = math.cos(ang) * lean, math.sin(ang) * lean
        pts = [
            (bx, 0.0, bz),
            (bx + dx * 0.22, ht * 0.38, bz + dz * 0.22),
            (bx + dx * 0.56, ht * 0.68, bz + dz * 0.56),
            (bx + dx * 0.85, ht * 0.86, bz + dz * 0.85),
            (bx + dx * 1.05, ht, bz + dz * 1.05),
        ]
        mb.add_tube(pts, [0.022, 0.018, 0.075, 0.095, 0.018], segs=6, uv_rect=(0.05, 0.96, 0.95, 0.04), cap=False)

    exp.add_node("KashfulCluster", [(mb, mat)])
    exp.save(os.path.join(OUT_ROOT, "nature/kashful.glb"))


# ---------------------------------------------------------------------------
# 12-17. PANORAMIC LOW-PROFILE 1ST-PERSON COCKPITS + 3D PILOT HANDS!
# Every single cockpit is engineered so the dashboard & tapered bow sit WELL BELOW
# the driver's eye horizon (-18° to -32° below eye level), with ZERO center mullions
# or top crossbars blocking forward river visibility even at full planing boost!
# ---------------------------------------------------------------------------
def _add_screen_quad_facing_driver(mb, cx, cy, cz, w, h, tilt_back=0.22):
    """
    UV-mapped MFD quad facing -Z/+Y toward the driver at smaller Z!
    Wait: in +Z-forward local coordinates, driver looks toward +Z:
      Screen LEFT = +X (u=0), Screen RIGHT = -X (u=1)
      Screen TOP  = +Y (v=0 with flipY=false), Screen BOTTOM = -Y (v=1 with flipY=false)!
    """
    hw = w * 0.5
    hh = h * 0.5
    dy = math.cos(tilt_back) * hh
    dz = math.sin(tilt_back) * hh
    p_bl = (cx + hw, cy - dy, cz - dz)
    p_br = (cx - hw, cy - dy, cz - dz)
    p_tr = (cx - hw, cy + dy, cz + dz)
    p_tl = (cx + hw, cy + dy, cz + dz)
    i0 = mb.add_vert(p_bl, (0, 0.2, -1), (0.0, 1.0))
    i1 = mb.add_vert(p_br, (0, 0.2, -1), (1.0, 1.0))
    i2 = mb.add_vert(p_tr, (0, 0.2, -1), (1.0, 0.0))
    i3 = mb.add_vert(p_tl, (0, 0.2, -1), (0.0, 0.0))
    mb.add_quad(i0, i1, i2, i3)


def _add_pilot_grip_hand(mb, gx, gy, gz, side_sign=1, uv=UV_HAND):
    """Sculpted 3D pilot hand, wrapped thumb/knuckles & forearm sleeve gripping the helm!"""
    # Contoured palm & wrapped fingers around wheel/yoke/handlebar/tiller
    mb.add_rounded_box((gx, gy, gz - 0.012), (0.074, 0.088, 0.078), bevel=0.026, uv_rect=UV_HAND)
    # Thumb wrapping inward across grip
    mb.add_rounded_box((gx - side_sign * 0.036, gy + 0.016, gz - 0.018), (0.038, 0.032, 0.044), bevel=0.014, uv_rect=UV_HAND)
    # Wrist cuff + forearm sleeve extending back toward driver seat
    mb.add_tube([(gx, gy - 0.012, gz - 0.035), (gx + side_sign * 0.03, gy - 0.06, gz - 0.13)], [0.036, 0.040], segs=10, uv_rect=uv)
    mb.add_tube([(gx + side_sign * 0.03, gy - 0.06, gz - 0.13), (gx + side_sign * 0.08, gy - 0.16, gz - 0.34)], [0.040, 0.050], segs=10, uv_rect=UV_CARBON if uv == UV_HAND else uv)


def _export_helm(filename, atlas_img, body_prims, steer_prims, steer_pos, steer_quat, throttle_prims, throttle_pos, screen_mb, extra_nodes=None):
    exp = GLBExporter()
    tid = exp.add_texture_image(atlas_img)
    mat_surf = exp.add_material("HelmSurface", tid, metallic=0.22, roughness=0.45, double_sided=True)
    mat_metal = exp.add_material("HelmMetal", tid, metallic=0.82, roughness=0.24)
    mat_screen = exp.add_material("HelmScreenMat", None, base_color=(1, 1, 1, 1), metallic=0.05, roughness=0.2)

    def bind(plist):
        return [(mb, mat_metal if tag == "metal" else mat_surf) for mb, tag in plist]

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
    # A. Hydro-X1 Panoramic Racing Cockpit (eye at y=1.28, z=-0.32!)
    # Low-slung twin sponsons (y=0.36..0.52) & low MFD (top y=0.82) -> 100% open river ahead!
    # =========================================================================
    body, metal, screen = MeshBuilder(), MeshBuilder(), MeshBuilder()
    for sx in (-0.74, 0.74):
        sp_rings = [
            [(sx, y0 + ry, z), (sx + rx, y0, z), (sx, y0 - ry * 0.6, z), (sx - rx, y0, z)]
            for z, rx, ry, y0 in [(0.1, 0.25, 0.14, 0.38), (1.5, 0.23, 0.13, 0.36), (2.7, 0.16, 0.09, 0.33), (3.7, 0.04, 0.03, 0.30)]
        ]
        body.add_loft(sp_rings, uv_rect=UV_RED, closed_ring=True, cap_ends=True)
    nose_rings = [
        [(0, yh, z), (hw, yh - 0.12, z), (hw, 0.34, z), (-hw, 0.34, z), (-hw, yh - 0.12, z)]
        for z, hw, yh in [(-0.2, 0.64, 0.68), (0.6, 0.58, 0.66), (1.7, 0.50, 0.50), (2.55, 0.34, 0.36)]
    ]
    body.add_loft(nose_rings, uv_rect=UV_CARBON, closed_ring=True, cap_ends=True)
    # Wide open side coaming bolsters (no tall center brow!)
    coam_pts = [(0.62, 0.68, -0.35), (0.58, 0.74, 0.32), (0.0, 0.75, 0.52), (-0.58, 0.74, 0.32), (-0.62, 0.68, -0.35)]
    body.add_tube(coam_pts, 0.040, segs=10, uv_rect=UV_RED)
    # Low recessed wide racing MFD (center y=0.77, z=0.40)
    body.add_rounded_box((0, 0.77, 0.43), (0.46, 0.16, 0.07), bevel=0.02, uv_rect=UV_CARBON)
    _add_screen_quad_facing_driver(screen, 0.0, 0.77, 0.39, 0.42, 0.13, tilt_back=0.22)
    metal.add_tube([(0, 0.67, 0.36), (0, 0.72, 0.14)], 0.028, segs=10, uv_rect=UV_CHROME)

    yoke, yoke_m = MeshBuilder(), MeshBuilder()
    yoke.add_rounded_box((0, 0, 0), (0.29, 0.058, 0.024), bevel=0.01, uv_rect=UV_CARBON)
    for sx in (-0.145, 0.145):
        yoke.add_tube([(sx, -0.07, 0), (sx * 1.04, 0.0, 0), (sx * 0.92, 0.07, 0)], 0.019, segs=10, uv_rect=UV_RED)
        _add_pilot_grip_hand(yoke, sx * 1.02, -0.005, 0.0, side_sign=1 if sx > 0 else -1, uv=UV_RED)
    yoke_m.add_rounded_box((0, 0.0, -0.014), (0.065, 0.045, 0.02), bevel=0.008, uv_rect=UV_CHROME)

    thr_b, thr_m = MeshBuilder(), MeshBuilder()
    body.add_rounded_box((-0.46, 0.65, 0.14), (0.09, 0.06, 0.18), bevel=0.015, uv_rect=UV_CARBON)
    thr_m.add_tube([(0, 0, 0), (0, 0.15, 0)], 0.011, segs=8, uv_rect=UV_CHROME)
    thr_b.add_tube([(-0.04, 0.15, 0), (0.04, 0.15, 0)], 0.020, segs=10, uv_rect=UV_RED)

    _export_helm(
        "helm_hydroplane.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(yoke, "surf"), (yoke_m, "metal")], (0.0, 0.72, 0.13), quat_from_x_rot(0.22),
        [(thr_b, "surf"), (thr_m, "metal")], (-0.46, 0.67, 0.14),
        screen,
    )

    # =========================================================================
    # B. Aqua-Jet RS Panoramic Watercraft Helm (eye at y=1.42, z=-0.30!)
    # =========================================================================
    body, metal, screen = MeshBuilder(), MeshBuilder(), MeshBuilder()
    cowl_rings = [
        [(0, yh, z), (hw, (yl + yh) * 0.5, z), (hw * 0.9, yl, z), (-hw * 0.9, yl, z), (-hw, (yl + yh) * 0.5, z)]
        for z, hw, yl, yh in [(-0.1, 0.34, 0.52, 0.80), (0.5, 0.35, 0.54, 0.86), (1.15, 0.26, 0.48, 0.68), (1.75, 0.10, 0.40, 0.50)]
    ]
    body.add_loft(cowl_rings, uv_rect=UV_CYAN, closed_ring=True, cap_ends=True)
    for sx in (-0.38, 0.38):
        body.add_rounded_box((sx, 0.84, 0.68), (0.11, 0.06, 0.09), bevel=0.02, uv_rect=UV_CARBON)
    body.add_rounded_box((0, 0.90, 0.46), (0.36, 0.13, 0.07), bevel=0.02, uv_rect=UV_CARBON)
    _add_screen_quad_facing_driver(screen, 0.0, 0.90, 0.42, 0.32, 0.105, tilt_back=0.30)

    hb_s, hb_m = MeshBuilder(), MeshBuilder()
    hb_m.add_tube([(0, -0.14, 0.04), (0, 0.02, 0.0)], 0.030, segs=10, uv_rect=UV_CHROME)
    hb_s.add_tube([(0.34, 0.03, -0.08), (0.18, 0.04, 0.0), (-0.18, 0.04, 0.0), (-0.34, 0.03, -0.08)], 0.020, segs=10, uv_rect=UV_CARBON)
    hb_s.add_tube([(0.22, 0.035, -0.02), (0.36, 0.028, -0.09)], 0.026, segs=10, uv_rect=UV_RED)
    hb_s.add_tube([(-0.22, 0.035, -0.02), (-0.36, 0.028, -0.09)], 0.026, segs=10, uv_rect=UV_RED)
    _add_pilot_grip_hand(hb_s, 0.29, 0.032, -0.055, side_sign=1, uv=UV_CYAN)
    _add_pilot_grip_hand(hb_s, -0.29, 0.032, -0.055, side_sign=-1, uv=UV_CYAN)
    hb_s.add_rounded_box((0, 0.042, 0.0), (0.11, 0.05, 0.055), bevel=0.015, uv_rect=UV_CYAN)

    thr_m = MeshBuilder()
    thr_m.add_tube([(-0.24, 0.0, -0.05), (-0.33, -0.01, -0.11)], 0.010, segs=6, uv_rect=UV_BRASS)

    _export_helm(
        "helm_aquajet.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(hb_s, "surf"), (hb_m, "metal")], (0.0, 0.92, 0.16), (0, 0, 0, 1),
        [(thr_m, "metal")], (0.0, 0.92, 0.16),
        screen,
    )

    # =========================================================================
    # C. Mahogany GT Panoramic Classic Runabout (eye at y=1.38, z=-0.34!)
    # Open-top classic speedster windscreen (no horizon-blocking top bar!) + tapered gleaming bow!
    # =========================================================================
    body, metal, screen = MeshBuilder(), MeshBuilder(), MeshBuilder()
    deck_rings = [
        [(0, yd + 0.04, z), (hw, yd, z), (hw * 0.92, 0.46, z), (-hw * 0.92, 0.46, z), (-hw, yd, z)]
        for z, hw, yd in [(0.25, 0.86, 0.78), (1.15, 0.78, 0.77), (2.25, 0.52, 0.73), (3.30, 0.10, 0.68)]
    ]
    body.add_loft(deck_rings, uv_rect=UV_MAHOGANY, closed_ring=True, cap_ends=True)
    # Sleek low bow chrome cleat & small pennant (well below horizon!)
    metal.add_tube([(0, 0.70, 3.10), (0, 0.94, 3.16)], 0.013, segs=8, uv_rect=UV_CHROME)
    body.add_quad_panel((0, 0.82, 3.14), (0.18, 0.86, 3.00), (0.18, 0.92, 3.00), (0, 0.93, 3.16), uv_rect=UV_RED)
    # Low curved brass windscreen base & sleek side wings (open panoramic center!)
    ws_bot = [(0.84, 0.80, 0.24), (0.64, 0.83, 0.50), (0, 0.84, 0.58), (-0.64, 0.83, 0.50), (-0.84, 0.80, 0.24)]
    metal.add_tube(ws_bot, 0.018, segs=8, uv_rect=UV_CHROME)
    for sx in (-1, 1):
        metal.add_tube([(sx * 0.84, 0.80, 0.24), (sx * 0.78, 1.08, 0.14), (sx * 0.64, 0.83, 0.50)], 0.015, segs=8, uv_rect=UV_CHROME)
    body.add_rounded_box((0, 0.73, 0.36), (1.54, 0.20, 0.20), bevel=0.04, uv_rect=UV_MAHOGANY)
    metal.add_rounded_box((0, 0.81, 0.28), (0.50, 0.17, 0.05), bevel=0.02, uv_rect=UV_BRASS)
    _add_screen_quad_facing_driver(screen, 0.0, 0.81, 0.25, 0.46, 0.14, tilt_back=0.16)

    wh_s, wh_m = MeshBuilder(), MeshBuilder()
    ring_pts = [(math.cos(a) * 0.155, math.sin(a) * 0.155, 0) for a in [i / 24.0 * math.pi * 2 for i in range(25)]]
    wh_s.add_tube(ring_pts, 0.018, segs=10, uv_rect=UV_MAHOGANY, cap=False)
    wh_m.add_tube([(0, 0, -0.02), (0, 0, 0.08)], 0.034, segs=12, uv_rect=UV_CHROME)
    for i in range(6):
        a = (i / 6.0) * math.pi * 2.0
        wh_m.add_tube([(0, 0, 0), (math.cos(a) * 0.15, math.sin(a) * 0.15, 0)], 0.008, segs=6, uv_rect=UV_CHROME)
    _add_pilot_grip_hand(wh_s, 0.15, -0.02, 0.0, side_sign=1, uv=UV_HAND)
    _add_pilot_grip_hand(wh_s, -0.15, -0.02, 0.0, side_sign=-1, uv=UV_HAND)

    thr_b, thr_m = MeshBuilder(), MeshBuilder()
    metal.add_rounded_box((-0.48, 0.69, 0.15), (0.09, 0.06, 0.18), bevel=0.02, uv_rect=UV_CHROME)
    thr_m.add_tube([(0, 0, 0), (0, 0.16, 0)], 0.010, segs=8, uv_rect=UV_CHROME)
    thr_b.add_rounded_box((0, 0.17, 0), (0.048, 0.048, 0.048), bevel=0.02, uv_rect=UV_MAHOGANY)

    _export_helm(
        "helm_runabout.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(wh_s, "surf"), (wh_m, "metal")], (0.0, 0.69, 0.12), quat_from_x_rot(0.22),
        [(thr_b, "surf"), (thr_m, "metal")], (-0.48, 0.71, 0.15),
        screen,
    )

    # =========================================================================
    # D. Delta Striker Panoramic Sport Outboard (eye at y=1.36, z=-0.32!)
    # =========================================================================
    body, metal, screen = MeshBuilder(), MeshBuilder(), MeshBuilder()
    b_rings = [
        [(0, yd, z), (hw, yd + 0.03, z), (hw * 0.9, 0.42, z), (-hw * 0.9, 0.42, z), (-hw, yd + 0.03, z)]
        for z, hw, yd in [(0.2, 0.76, 0.70), (1.2, 0.72, 0.70), (2.2, 0.50, 0.68), (2.95, 0.14, 0.65)]
    ]
    body.add_loft(b_rings, uv_rect=UV_BLUEFLAKE, closed_ring=True, cap_ends=True)
    for sx in (-1, 1):
        metal.add_tube([(sx * 0.68, 0.73, 0.5), (sx * 0.64, 0.80, 1.3), (sx * 0.42, 0.79, 2.2), (sx * 0.14, 0.70, 2.8)], 0.015, segs=8, uv_rect=UV_CHROME)
    body.add_rounded_box((0, 0.73, 0.36), (0.86, 0.22, 0.24), bevel=0.04, uv_rect=UV_SLATE)
    _add_screen_quad_facing_driver(screen, 0.0, 0.81, 0.235, 0.46, 0.14, tilt_back=0.18)

    wh_s, wh_m = MeshBuilder(), MeshBuilder()
    ring_pts = [(math.cos(a) * 0.15, math.sin(a) * 0.15, 0) for a in [i / 24.0 * math.pi * 2 for i in range(25)]]
    wh_s.add_tube(ring_pts, 0.018, segs=10, uv_rect=UV_CARBON, cap=False)
    for a in (math.pi * 0.5, math.pi * 1.2, math.pi * 1.8):
        wh_m.add_tube([(0, 0, 0), (math.cos(a) * 0.145, math.sin(a) * 0.145, 0)], 0.011, segs=6, uv_rect=UV_CHROME)
    _add_pilot_grip_hand(wh_s, 0.145, -0.02, 0.0, side_sign=1, uv=UV_HAND)
    _add_pilot_grip_hand(wh_s, -0.145, -0.02, 0.0, side_sign=-1, uv=UV_HAND)

    thr_b, thr_m = MeshBuilder(), MeshBuilder()
    body.add_rounded_box((-0.46, 0.68, 0.16), (0.09, 0.06, 0.18), bevel=0.02, uv_rect=UV_CARBON)
    thr_m.add_tube([(0, 0, 0), (0, 0.16, 0)], 0.011, segs=8, uv_rect=UV_CHROME)
    thr_b.add_tube([(-0.035, 0.16, 0), (0.035, 0.16, 0)], 0.019, segs=8, uv_rect=UV_CYAN)

    _export_helm(
        "helm_bassboat.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(wh_s, "surf"), (wh_m, "metal")], (0.0, 0.69, 0.13), quat_from_x_rot(0.22),
        [(thr_b, "surf"), (thr_m, "metal")], (-0.46, 0.70, 0.16),
        screen,
    )

    # =========================================================================
    # E. Interceptor P9 Wide-Bridge Armored Patrol (eye at y=1.52, z=-0.30!)
    # Wide unobstructed front armored glass (pillars pushed out to x=±0.86, roof raised to y=1.96!)
    # =========================================================================
    body, metal, screen = MeshBuilder(), MeshBuilder(), MeshBuilder()
    collar_pts = [(0.92, 0.76, 0.5), (0.86, 0.78, 1.8), (0.58, 0.82, 2.9), (0, 0.84, 3.55), (-0.58, 0.82, 2.9), (-0.86, 0.78, 1.8), (-0.92, 0.76, 0.5)]
    body.add_tube(collar_pts, 0.20, segs=12, uv_rect=UV_SLATE)
    body.add_rounded_box((0, 0.74, 1.9), (1.45, 0.16, 2.6), bevel=0.04, uv_rect=UV_SLATE)
    for sx in (-0.38, 0.38):
        body.add_rounded_box((sx, 0.88, 3.48), (0.16, 0.28, 0.16), bevel=0.03, uv_rect=UV_CARBON)
    # Searchlight mounted off-center on starboard bow rail so center sightline is 100% clear!
    metal.add_rounded_box((-0.56, 0.98, 2.45), (0.18, 0.15, 0.22), bevel=0.03, uv_rect=UV_CHROME)

    # Wide panoramic bridge console (top y=0.98) & high roof canopy (y=1.96, wide outer pillars ±0.86 ONLY!)
    body.add_rounded_box((0, 0.86, 0.42), (1.74, 0.26, 0.32), bevel=0.04, uv_rect=UV_SLATE)
    body.add_rounded_box((0, 1.96, 0.24), (1.74, 0.08, 0.56), bevel=0.02, uv_rect=UV_SLATE)
    for px in (-0.86, 0.86):
        metal.add_tube([(px, 0.98, 0.48), (px * 0.96, 1.94, 0.36)], 0.026, segs=8, uv_rect=UV_CARBON)
    body.add_rounded_box((0, 0.98, 0.35), (0.56, 0.19, 0.12), bevel=0.03, uv_rect=UV_CARBON)
    _add_screen_quad_facing_driver(screen, 0.0, 0.98, 0.285, 0.50, 0.15, tilt_back=0.14)

    wh_s, wh_m = MeshBuilder(), MeshBuilder()
    ring_pts = [(math.cos(a) * 0.16, math.sin(a) * 0.16, 0) for a in [i / 24.0 * math.pi * 2 for i in range(25)]]
    wh_s.add_tube(ring_pts, 0.020, segs=10, uv_rect=UV_CARBON, cap=False)
    for i in range(5):
        a = (i / 5.0) * math.pi * 2.0
        wh_m.add_tube([(0, 0, 0), (math.cos(a) * 0.155, math.sin(a) * 0.155, 0)], 0.011, segs=6, uv_rect=UV_CHROME)
    _add_pilot_grip_hand(wh_s, 0.155, -0.01, 0.0, side_sign=1, uv=UV_CARBON)
    _add_pilot_grip_hand(wh_s, -0.155, -0.01, 0.0, side_sign=-1, uv=UV_CARBON)

    thr_b, thr_m = MeshBuilder(), MeshBuilder()
    body.add_rounded_box((-0.50, 0.86, 0.20), (0.14, 0.07, 0.20), bevel=0.02, uv_rect=UV_CARBON)
    for lx in (-0.028, 0.028):
        thr_m.add_tube([(lx, 0, 0), (lx, 0.16, 0)], 0.009, segs=8, uv_rect=UV_CHROME)
        thr_b.add_rounded_box((lx, 0.17, 0), (0.026, 0.032, 0.038), bevel=0.01, uv_rect=UV_CYAN)

    _export_helm(
        "helm_patrol.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(wh_s, "surf"), (wh_m, "metal")], (0.0, 0.87, 0.15), quat_from_x_rot(0.24),
        [(thr_b, "surf"), (thr_m, "metal")], (-0.50, 0.89, 0.20),
        screen,
    )

    # =========================================================================
    # F. Padma Sampan — Commanding Open-Bow Majhi POV (eye at y=1.48, z=-0.28!)
    # High Majhi vantage looking cleanly DOWN over the graceful curved wooden Galui
    # prow (prow tip y=0.96, 52cm BELOW eye level -> 100% panoramic river view ahead!),
    # bamboo Chhoi arch positioned high/aft so it frames periphery without blocking sky,
    # swinging brass lantern on side post, and Majhi hand gripping wooden Hal tiller!
    # =========================================================================
    body, metal, screen = MeshBuilder(), MeshBuilder(), MeshBuilder()
    sampan_stations = [
        (-0.40, 0.80, 0.34, 0.68),
        (0.55, 0.76, 0.36, 0.70),
        (1.50, 0.60, 0.40, 0.73),
        (2.45, 0.40, 0.48, 0.79),
        (3.25, 0.18, 0.62, 0.88),
        (3.82, 0.05, 0.78, 0.96),
    ]
    s_rings = []
    for z, hw, floor_y, gun_y in sampan_stations:
        s_rings.append([
            (hw, gun_y, z), (hw * 0.76, floor_y + 0.05, z), (0.0, floor_y, z),
            (-hw * 0.76, floor_y + 0.05, z), (-hw, gun_y, z), (-hw * 0.92, gun_y - 0.04, z),
            (0.0, floor_y + 0.04, z), (hw * 0.92, gun_y - 0.04, z),
        ])
    body.add_loft(s_rings, uv_rect=UV_TEAK, closed_ring=True, cap_ends=True)

    for z, hw, floor_y, gun_y in sampan_stations[1:4]:
        rib_pts = [(hw * 0.94, gun_y - 0.02, z), (hw * 0.6, floor_y + 0.07, z), (0, floor_y + 0.04, z), (-hw * 0.6, floor_y + 0.07, z), (-hw * 0.94, gun_y - 0.02, z)]
        body.add_tube(rib_pts, 0.030, segs=8, uv_rect=UV_MAHOGANY)

    body.add_rounded_box((0, 0.62, 1.25), (1.24, 0.05, 0.26), bevel=0.015, uv_rect=UV_TEAK)
    rope_pts = [(math.cos(a) * (0.06 + a * 0.008), 0.66, 1.25 + math.sin(a) * (0.06 + a * 0.008)) for a in [i * 0.45 for i in range(26)]]
    body.add_tube(rope_pts, 0.015, segs=6, uv_rect=UV_SAND)

    # High peripheral bamboo Chhoi arch (y = 1.92 overhead, completely above FOV horizon!)
    for z_arch in (-0.42, 0.05):
        arch_pts = [(math.cos(math.pi * (k / 12.0)) * 0.84, 0.72 + math.sin(math.pi * (k / 12.0)) * 1.18, z_arch) for k in range(13)]
        body.add_tube(arch_pts, 0.026, segs=8, uv_rect=UV_BAMBOO)
    # Curved bamboo lantern hanger post on far starboard edge (x=-0.62)
    body.add_tube([(-0.66, 0.70, 0.62), (-0.64, 1.38, 0.62), (-0.50, 1.44, 0.62)], 0.022, segs=8, uv_rect=UV_BAMBOO)

    # Brass river compass & telemetry slate on port thwart (x=+0.26, y=0.76, z=0.46)
    body.add_rounded_box((0.26, 0.75, 0.46), (0.38, 0.14, 0.06), bevel=0.015, uv_rect=UV_TEAK, rot_x=-0.38)
    metal.add_rounded_box((0.26, 0.755, 0.455), (0.40, 0.15, 0.04), bevel=0.015, uv_rect=UV_BRASS, rot_x=-0.38)
    _add_screen_quad_facing_driver(screen, 0.26, 0.76, 0.43, 0.35, 0.12, tilt_back=0.38)

    lant_s, lant_m = MeshBuilder(), MeshBuilder()
    lant_m.add_tube([(0, 0, 0), (0, -0.12, 0)], 0.006, segs=6, uv_rect=UV_BRASS)
    lant_m.add_rounded_box((0, -0.14, 0), (0.08, 0.03, 0.08), bevel=0.01, uv_rect=UV_BRASS)
    lant_s.add_tube([(0, -0.15, 0), (0, -0.25, 0)], 0.038, segs=10, uv_rect=UV_RED)
    lant_m.add_rounded_box((0, -0.27, 0), (0.10, 0.04, 0.10), bevel=0.015, uv_rect=UV_BRASS)

    # Carved Wooden Rudder Tiller (হাল) + 3D Majhi Hand gripping tiller handle!
    tiller, tiller_m = MeshBuilder(), MeshBuilder()
    tiller_pts = [(0.0, -0.06, 0.40), (0.02, 0.03, 0.18), (0.05, 0.10, -0.05), (0.07, 0.13, -0.20)]
    tiller.add_tube(tiller_pts, [0.028, 0.024, 0.020, 0.025], segs=10, uv_rect=UV_MAHOGANY)
    _add_pilot_grip_hand(tiller, 0.06, 0.115, -0.12, side_sign=-1, uv=UV_HAND)
    tiller_m.add_tube([(0.01, -0.01, 0.25), (0.015, 0.005, 0.21)], 0.027, segs=10, uv_rect=UV_BRASS)

    thr_m, thr_b = MeshBuilder(), MeshBuilder()
    thr_m.add_tube([(0, 0, 0), (0, 0.14, 0.02)], 0.009, segs=8, uv_rect=UV_BRASS)
    thr_b.add_rounded_box((0, 0.15, 0.02), (0.032, 0.032, 0.045), bevel=0.01, uv_rect=UV_TEAK)

    _export_helm(
        "helm_sampan.glb", atlas_img,
        [(body, "surf"), (metal, "metal")],
        [(tiller, "surf"), (tiller_m, "metal")], (-0.26, 0.78, 0.22), (0, 0, 0, 1),
        [(thr_b, "surf"), (thr_m, "metal")], (-0.46, 0.72, 0.24),
        screen,
        extra_nodes=[("LanternNode", [(lant_s, "surf"), (lant_m, "metal")], (-0.50, 1.44, 0.62))],
    )


def main():
    atlas = make_marine_atlas()
    build_aquajet_boat(atlas)
    build_padma_launch()
    build_bulkhead_barge(atlas)
    build_sand_dredger(atlas)
    build_fishing_nouka(atlas)
    build_sandbar_char(atlas)
    build_channel_tower(atlas)
    build_padma_ghat()
    build_jump_ramp(atlas)
    build_nitro_pod(atlas)
    build_kashful()
    build_all_cockpits(atlas)


if __name__ == "__main__":
    main()
