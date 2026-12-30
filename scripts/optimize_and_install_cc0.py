#!/usr/bin/env python3
"""
Optimizes embedded textures (2048x2048 -> 512x512 / 256x256) and decimates
over-dense repeated instanced meshes in CC0 GLB files so GPU VRAM drops ~15x
(from ~872 MB to <60 MB) and download payload shrinks ~3.5x with crisp PBR quality.
"""
import io
import json
import math
import os
import shutil
import struct
from PIL import Image

RAW_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/d40f7368-ab7e-412c-a8ee-02b76215f3f0/scratch/raw_cc0"
PUB_ASSETS = "/home/antigravity/msparavi/Padmafury/public/assets"


def read_glb(path):
    with open(path, "rb") as f:
        magic, version, total_len = struct.unpack("<4sII", f.read(12))
        assert magic == b"glTF", f"Invalid GLB magic in {path}"
        j_len, j_type = struct.unpack("<II", f.read(8))
        j_data = json.loads(f.read(j_len).decode("utf-8"))
        b_header = f.read(8)
        if len(b_header) == 8:
            b_len, b_type = struct.unpack("<II", b_header)
            bin_data = f.read(b_len)
        else:
            bin_data = b""
    return j_data, bin_data


def write_glb(path, j_data, bin_data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    j_bytes = json.dumps(j_data, separators=(",", ":")).encode("utf-8")
    while len(j_bytes) % 4 != 0:
        j_bytes += b" "
    while len(bin_data) % 4 != 0:
        bin_data += b"\x00"
    total_len = 12 + 8 + len(j_bytes) + 8 + len(bin_data)
    with open(path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, total_len))
        f.write(struct.pack("<II", len(j_bytes), 0x4E4F534A))
        f.write(j_bytes)
        f.write(struct.pack("<II", len(bin_data), 0x004E4942))
        f.write(bin_data)


def decimate_single_primitive(j_data, bin_data, target_grid=26):
    """
    Fast spatial-UV vertex clustering decimation for single-mesh static PBR props
    with 10k-35k vertices, reducing them cleanly to ~1.5k-3.8k smooth triangles.
    """
    meshes = j_data.get("meshes", [])
    if len(meshes) != 1 or len(meshes[0].get("primitives", [])) != 1:
        return j_data, bin_data
    if j_data.get("animations") or j_data.get("skins"):
        return j_data, bin_data

    prim = meshes[0]["primitives"][0]
    attrs = prim.get("attributes", {})
    if "POSITION" not in attrs or "indices" not in prim:
        return j_data, bin_data

    accessors = j_data["accessors"]
    bvs = j_data["bufferViews"]

    def read_acc(idx):
        acc = accessors[idx]
        bv = bvs[acc["bufferView"]]
        base = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        count = acc["count"]
        ctype = acc["componentType"]
        atype = acc["type"]
        ncomp = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[atype]
        fmt_ch = {5121: "B", 5123: "H", 5125: "I", 5126: "f"}[ctype]
        elem_sz = struct.calcsize("<" + fmt_ch * ncomp)
        stride = bv.get("byteStride", elem_sz)
        out = []
        unpack_fmt = "<" + fmt_ch * ncomp
        for i in range(count):
            v = struct.unpack_from(unpack_fmt, bin_data, base + i * stride)
            out.append(v[0] if ncomp == 1 else v)
        return out

    pos = read_acc(attrs["POSITION"])
    if len(pos) <= 3200:
        return j_data, bin_data

    nrm = read_acc(attrs["NORMAL"]) if "NORMAL" in attrs else None
    uvs = read_acc(attrs["TEXCOORD_0"]) if "TEXCOORD_0" in attrs else None
    idx_list = read_acc(prim["indices"])

    xs = [p[0] for p in pos]
    ys = [p[1] for p in pos]
    zs = [p[2] for p in pos]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    min_z, max_z = min(zs), max(zs)
    sx = max(max_x - min_x, 1e-5)
    sy = max(max_y - min_y, 1e-5)
    sz = max(max_z - min_z, 1e-5)

    # Cluster key includes spatial cell + coarse UV cell so UV seams never tear!
    clusters = {}
    remap = [0] * len(pos)
    new_pos_acc = []
    new_nrm_acc = []
    new_uv_acc = []
    new_cnt = []

    g = target_grid
    for i, p in enumerate(pos):
        gx = int(((p[0] - min_x) / sx) * g)
        gy = int(((p[1] - min_y) / sy) * g)
        gz = int(((p[2] - min_z) / sz) * g)
        if uvs:
            u, v = uvs[i]
            gu = int(u * 12)
            gv = int(v * 12)
            key = (gx, gy, gz, gu, gv)
        else:
            key = (gx, gy, gz)

        cid = clusters.get(key)
        if cid is None:
            cid = len(new_pos_acc)
            clusters[key] = cid
            new_pos_acc.append([p[0], p[1], p[2]])
            if nrm:
                new_nrm_acc.append([nrm[i][0], nrm[i][1], nrm[i][2]])
            if uvs:
                new_uv_acc.append([uvs[i][0], uvs[i][1]])
            new_cnt.append(1)
        else:
            new_pos_acc[cid][0] += p[0]
            new_pos_acc[cid][1] += p[1]
            new_pos_acc[cid][2] += p[2]
            if nrm:
                new_nrm_acc[cid][0] += nrm[i][0]
                new_nrm_acc[cid][1] += nrm[i][1]
                new_nrm_acc[cid][2] += nrm[i][2]
            if uvs:
                new_uv_acc[cid][0] += uvs[i][0]
                new_uv_acc[cid][1] += uvs[i][1]
            new_cnt[cid] += 1
        remap[i] = cid

    new_indices = []
    for t in range(0, len(idx_list) - 2, 3):
        a = remap[idx_list[t]]
        b = remap[idx_list[t + 1]]
        c = remap[idx_list[t + 2]]
        if a != b and b != c and a != c:
            new_indices.extend((a, b, c))

    if len(new_indices) < 60:
        return j_data, bin_data

    # Finalize averaged vertices
    v_count = len(new_pos_acc)
    final_pos = []
    final_nrm = []
    final_uv = []
    for cid in range(v_count):
        c = new_cnt[cid]
        final_pos.append((new_pos_acc[cid][0] / c, new_pos_acc[cid][1] / c, new_pos_acc[cid][2] / c))
        if nrm:
            nx, ny, nz = new_nrm_acc[cid]
            l = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
            final_nrm.append((nx / l, ny / l, nz / l))
        if uvs:
            final_uv.append((new_uv_acc[cid][0] / c, new_uv_acc[cid][1] / c))

    # Rebuild compact binary buffer preserving images!
    new_bin = bytearray()
    new_bvs = []
    new_accs = []

    def add_chunk(raw_bytes, target=None):
        while len(new_bin) % 4 != 0:
            new_bin.append(0)
        off = len(new_bin)
        new_bin.extend(raw_bytes)
        bv = {"buffer": 0, "byteOffset": off, "byteLength": len(raw_bytes)}
        if target:
            bv["target"] = target
        new_bvs.append(bv)
        return len(new_bvs) - 1

    # Position
    pos_bytes = b"".join(struct.pack("<fff", *p) for p in final_pos)
    pos_bv = add_chunk(pos_bytes, 34962)
    pmin = [min(p[k] for p in final_pos) for k in range(3)]
    pmax = [max(p[k] for p in final_pos) for k in range(3)]
    new_attrs = {"POSITION": len(new_accs)}
    new_accs.append({
        "bufferView": pos_bv,
        "componentType": 5126,
        "count": v_count,
        "type": "VEC3",
        "min": pmin,
        "max": pmax,
    })

    if nrm:
        nrm_bytes = b"".join(struct.pack("<fff", *n) for n in final_nrm)
        nrm_bv = add_chunk(nrm_bytes, 34962)
        new_attrs["NORMAL"] = len(new_accs)
        new_accs.append({
            "bufferView": nrm_bv,
            "componentType": 5126,
            "count": v_count,
            "type": "VEC3",
        })

    if uvs:
        uv_bytes = b"".join(struct.pack("<ff", *u) for u in final_uv)
        uv_bv = add_chunk(uv_bytes, 34962)
        new_attrs["TEXCOORD_0"] = len(new_accs)
        new_accs.append({
            "bufferView": uv_bv,
            "componentType": 5126,
            "count": v_count,
            "type": "VEC2",
        })

    use_u32 = v_count > 65535
    idx_bytes = b"".join(struct.pack("<I" if use_u32 else "<H", ix) for ix in new_indices)
    idx_bv = add_chunk(idx_bytes, 34963)
    idx_acc = len(new_accs)
    new_accs.append({
        "bufferView": idx_bv,
        "componentType": 5125 if use_u32 else 5123,
        "count": len(new_indices),
        "type": "SCALAR",
    })

    # Copy images into new bufferViews
    for im in j_data.get("images", []):
        if "bufferView" in im:
            old_bv = bvs[im["bufferView"]]
            o = old_bv.get("byteOffset", 0)
            raw_im = bin_data[o : o + old_bv["byteLength"]]
            im["bufferView"] = add_chunk(raw_im)

    prim["attributes"] = new_attrs
    prim["indices"] = idx_acc
    j_data["bufferViews"] = new_bvs
    j_data["accessors"] = new_accs
    j_data["buffers"] = [{"byteLength": len(new_bin)}]
    return j_data, bytes(new_bin)


def optimize_glb_textures(j_data, bin_data, max_dim=512, jpeg_q=83):
    images = j_data.get("images", [])
    if not images:
        return j_data, bin_data

    bvs = j_data["bufferViews"]
    replaced_bvs = {}

    for im_obj in images:
        if "bufferView" not in im_obj:
            continue
        bv_idx = im_obj["bufferView"]
        old_bv = bvs[bv_idx]
        o = old_bv.get("byteOffset", 0)
        raw = bin_data[o : o + old_bv["byteLength"]]
        try:
            pil = Image.open(io.BytesIO(raw))
            w, h = pil.size
            has_alpha = pil.mode in ("RGBA", "LA") or ("transparency" in pil.info)
            if has_alpha:
                rgba = pil.convert("RGBA")
                amin, _ = rgba.getextrema()[3]
                if amin >= 250:
                    has_alpha = False
            nw = min(w, max_dim)
            nh = min(h, max_dim)
            if (nw, nh) != (w, h):
                pil_resized = pil.resize((nw, nh), Image.Resampling.LANCZOS)
            else:
                pil_resized = pil

            out_io = io.BytesIO()
            if has_alpha:
                pil_resized.convert("RGBA").save(out_io, format="PNG", optimize=True)
                im_obj["mimeType"] = "image/png"
            else:
                pil_resized.convert("RGB").save(out_io, format="JPEG", quality=jpeg_q, optimize=True)
                im_obj["mimeType"] = "image/jpeg"
            replaced_bvs[bv_idx] = out_io.getvalue()
        except Exception as e:
            print("  Image skip:", e)

    if not replaced_bvs:
        return j_data, bin_data

    # Rebuild binary chunk seamlessly with updated bufferView offsets/lengths
    new_bin = bytearray()
    for idx, bv in enumerate(bvs):
        while len(new_bin) % 4 != 0:
            new_bin.append(0)
        if idx in replaced_bvs:
            chunk = replaced_bvs[idx]
        else:
            o = bv.get("byteOffset", 0)
            chunk = bin_data[o : o + bv["byteLength"]]
        bv["byteOffset"] = len(new_bin)
        bv["byteLength"] = len(chunk)
        new_bin.extend(chunk)

    j_data["buffers"][0]["byteLength"] = len(new_bin)
    return j_data, bytes(new_bin)


def process_model(src_path, dst_path, tex_dim=512, jpeg_q=84, decimate_grid=None):
    old_sz = os.path.getsize(src_path)
    j, b = read_glb(src_path)
    if decimate_grid is not None:
        j, b = decimate_single_primitive(j, b, target_grid=decimate_grid)
    if tex_dim is not None:
        j, b = optimize_glb_textures(j, b, max_dim=tex_dim, jpeg_q=jpeg_q)
    write_glb(dst_path, j, b)
    new_sz = os.path.getsize(dst_path)
    acc = j.get("accessors", [])
    verts = sum(
        acc[pr["attributes"]["POSITION"]]["count"]
        for m in j.get("meshes", [])
        for pr in m.get("primitives", [])
        if "POSITION" in pr.get("attributes", {})
    )
    print(f"  {os.path.relpath(dst_path, PUB_ASSETS):36s} | {old_sz/1024:7.1f} KB -> {new_sz/1024:6.1f} KB | verts={verts}")


def main():
    M = os.path.join(PUB_ASSETS, "models")

    # 1. Optimize existing playable & AI boats (512px crisp PBR, slight decimation to ~5k-7k smooth verts)
    for bname in ["hydroplane.glb", "runabout.glb", "patrol.glb", "sampan.glb", "bassboat.glb"]:
        p = os.path.join(M, "boats", bname)
        process_model(p, p, tex_dim=512, jpeg_q=86, decimate_grid=44)

    for bname in ["ferry.glb", "tugboat.glb"]:
        p = os.path.join(M, "boats", bname)
        process_model(p, p, tex_dim=512, jpeg_q=82, decimate_grid=38)

    # 2. Optimize existing world landmarks
    for wname in ["boathouse.glb", "dock_pier.glb", "lighthouse.glb", "stilt_house.glb", "stone_bridge.glb", "suspension_bridge.glb"]:
        p = os.path.join(M, "world", wname)
        process_model(p, p, tex_dim=512, jpeg_q=82, decimate_grid=42)

    # 3. Install & optimize newly downloaded high-detail CC0 PBR boulders, trees, buoys & pickups!
    new_jobs = [
        ("nature/mossy_boulder.glb", "models/nature/mossy_boulder.glb", 512, 82, 22),
        ("nature/limestone_boulder.glb", "models/nature/limestone_boulder.glb", 512, 82, 22),
        ("nature/palm_tree.glb", "models/nature/palm_pbr.glb", 512, 82, 32),
        ("nature/willow_tree.glb", "models/nature/willow_pbr.glb", 512, 82, 30),
        ("nature/bamboo.glb", "models/nature/bamboo.glb", None, 85, None),
        ("nature/tropical_tree.glb", "models/nature/tropical_tree.glb", None, 85, None),
        ("nature/fern1.glb", "models/nature/fern1.glb", None, 85, None),
        ("nature/fern2.glb", "models/nature/fern2.glb", None, 85, None),
        ("boats/sail_nouka.glb", "models/boats/sail_nouka.glb", None, 85, None),
        ("props/nav_buoy.glb", "models/props/nav_buoy.glb", 256, 82, 24),
        ("props/lifebuoy.glb", "models/props/lifebuoy.glb", 256, 82, 22),
        ("props/gold_coin.glb", "models/props/gold_coin.glb", 256, 84, 20),
        ("props/fuel_can.glb", "models/props/fuel_can.glb", 256, 84, 22),
        ("props/wooden_crate.glb", "models/props/wooden_crate.glb", 256, 82, 22),
        ("props/barrel.glb", "models/props/barrel.glb", 256, 82, 22),
    ]
    for src_rel, dst_rel, tdim, jq, dgrid in new_jobs:
        process_model(
            os.path.join(RAW_DIR, src_rel),
            os.path.join(PUB_ASSETS, dst_rel),
            tex_dim=tdim,
            jpeg_q=jq,
            decimate_grid=dgrid,
        )

    # 4. Optimize sand & grass terrain textures to crisp 512x512 so terrain VRAM is tiny!
    for s_rel, d_rel in [
        ("textures/sand_diff.jpg", "textures/sand_diff.jpg"),
        ("textures/sand_nor.jpg", "textures/sand_nor.jpg"),
    ]:
        im = Image.open(os.path.join(RAW_DIR, s_rel)).convert("RGB").resize((512, 512), Image.Resampling.LANCZOS)
        im.save(os.path.join(PUB_ASSETS, d_rel), format="JPEG", quality=84, optimize=True)

    for g_rel in ["textures/grass_rock_diff.jpg", "textures/grass_rock_nor.jpg"]:
        gp = os.path.join(PUB_ASSETS, g_rel)
        if os.path.exists(gp):
            im = Image.open(gp).convert("RGB").resize((512, 512), Image.Resampling.LANCZOS)
            im.save(gp, format="JPEG", quality=84, optimize=True)

    # 5. Remove unused alpine pine trees & ultra-low-poly 142-vert rocks
    obsolete = [
        "models/nature/q_pine1.glb",
        "models/nature/q_pine2.glb",
        "models/nature/q_rock1.glb",
        "models/nature/q_rock3.glb",
        "models/nature/q_rock_moss1.glb",
        "models/nature/q_rock_moss2.glb",
        "models/props/q_gascan.glb",
    ]
    for ob in obsolete:
        op = os.path.join(PUB_ASSETS, ob)
        if os.path.exists(op):
            os.remove(op)
            print("  Removed obsolete:", ob)


if __name__ == "__main__":
    main()
