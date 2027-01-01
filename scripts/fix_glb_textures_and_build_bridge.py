#!/usr/bin/env python3
"""
1. Fixes UV-seam black bleeding & harsh JPEG normal-map block artifacts across PBR .glb assets:
   - Dilates non-black island colors into pure-black (R,G,B < 16) UV background padding so mipmaps
     never bleed black jagged scars onto white/colored boat hulls or palm/willow foliage!
   - Sets gentle normalTexture.scale = 0.38 to eliminate JPEG block-quantization shading blotches.
   - Enables doubleSided = True on all tree/foliage GLBs so canopies look full and lush.
2. Builds an authentic 3D Padma Multipurpose Steel Truss Bridge (`world/padma_truss_bridge.glb`)
   with inclined Warren steel truss chords, upper highway deck, lower rail deck, and concrete river piers!
"""
import io
import json
import math
import os
import struct
from PIL import Image, ImageDraw, ImageFilter

import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_custom_glbs import GLBExporter, MeshBuilder

MODELS_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "public", "assets", "models"))


def dilate_black_uv_background(img: Image.Image, passes: int = 5) -> Image.Image:
    """Replaces pure-black UV atlas background pixels with adjacent island colors to stop mipmap seam bleed."""
    rgb = img.convert("RGB")
    px = rgb.load()
    w, h = rgb.size
    black_count = 0
    for y in range(0, h, 4):
        for x in range(0, w, 4):
            r, g, b = px[x, y]
            if r < 14 and g < 14 and b < 14:
                black_count += 1
    total_samples = (w // 4) * (h // 4)
    # Only dilate if image actually has a black UV background (>8% near-black pixels)
    if black_count < total_samples * 0.08:
        return rgb

    cur = rgb
    for _ in range(passes):
        blurred = cur.filter(ImageFilter.MaxFilter(3))
        # Build mask where current pixel is near-black UV void
        gray = cur.convert("L")
        mask = gray.point(lambda v: 255 if v < 15 else 0)
        cur = Image.composite(blurred, cur, mask)
    return cur


def repair_pbr_glb(rel_path: str, is_foliage: bool = False):
    full_path = os.path.join(MODELS_ROOT, rel_path)
    if not os.path.exists(full_path):
        return

    with open(full_path, "rb") as f:
        data = f.read()

    magic, version, _ = struct.unpack("<III", data[:12])
    if magic != 0x46546C67:
        return
    jlen, jtype = struct.unpack("<II", data[12:20])
    gltf = json.loads(data[20 : 20 + jlen].decode("utf-8"))
    bin_off = 20 + jlen + 8
    bin_len = struct.unpack("<I", data[20 + jlen : 20 + jlen + 4])[0]
    old_bin = data[bin_off : bin_off + bin_len]

    # Identify baseColorTexture image indices
    base_color_images = set()
    textures = gltf.get("textures", [])
    for mat in gltf.get("materials", []):
        pbr = mat.get("pbrMetallicRoughness", {})
        bct = pbr.get("baseColorTexture")
        if bct is not None and bct.get("index") is not None:
            t_idx = bct["index"]
            if 0 <= t_idx < len(textures) and textures[t_idx].get("source") is not None:
                base_color_images.add(textures[t_idx]["source"])

        # Tame harsh JPEG normal-map block artifacts on curved hulls
        if "normalTexture" in mat and isinstance(mat["normalTexture"], dict):
            mat["normalTexture"]["scale"] = 0.35

        if is_foliage:
            mat["doubleSided"] = True

    # Rebuild binary buffer with repaired baseColor JPEG images
    bvs = gltf.get("bufferViews", [])
    images = gltf.get("images", [])
    bv_to_img = {}
    for im_idx, im in enumerate(images):
        if "bufferView" in im and im_idx in base_color_images:
            bv_to_img[im["bufferView"]] = im_idx

    if not bv_to_img and not is_foliage:
        # Still write material normal scale adjustments
        pass

    new_bin = bytearray()
    for bv_idx, bv in enumerate(bvs):
        off = bv.get("byteOffset", 0)
        ln = bv["byteLength"]
        chunk_bytes = old_bin[off : off + ln]

        if bv_idx in bv_to_img:
            try:
                pil_im = Image.open(io.BytesIO(chunk_bytes))
                fixed = dilate_black_uv_background(pil_im, passes=6)
                out_io = io.BytesIO()
                fixed.save(out_io, format="JPEG", quality=90, optimize=True)
                chunk_bytes = out_io.getvalue()
            except Exception as exc:
                print("  warn image decode:", rel_path, exc)

        while len(new_bin) % 4 != 0:
            new_bin.append(0)
        bv["byteOffset"] = len(new_bin)
        bv["byteLength"] = len(chunk_bytes)
        new_bin.extend(chunk_bytes)

    while len(new_bin) % 4 != 0:
        new_bin.append(0)
    if gltf.get("buffers"):
        gltf["buffers"][0]["byteLength"] = len(new_bin)

    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "

    total_len = 12 + 8 + len(json_bytes) + 8 + len(new_bin)
    with open(full_path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(new_bin), 0x004E4942))
        f.write(new_bin)
    print(f"  Repaired PBR GLB: {rel_path:34s} | {total_len / 1024:6.1f} KB")


def build_padma_truss_bridge():
    """
    Sculpts an iconic 3D Bangladeshi Padma Multipurpose Bridge (`world/padma_truss_bridge.glb`):
    - Two-level composite steel Warren truss (lower rail deck + upper concrete 4-lane highway viaduct)
    - Twin monumental river Y-piers at x = ±0.28 * span with red/white marine collision fenders
      leaving a grand, tall central navigation channel AND two outer navigation spans!
    """
    im = Image.new("RGB", (256, 256), (160, 168, 176))
    draw = ImageDraw.Draw(im)
    # Q1 (0..127, 0..127): Brushed steel truss grey
    draw.rectangle([0, 0, 127, 127], fill=(156, 165, 174))
    for y in range(0, 128, 16):
        draw.line([(0, y), (127, y)], fill=(134, 143, 152), width=2)
    # Q2 (128..255, 0..127): Concrete pier & highway deck + yellow lane markings
    draw.rectangle([128, 0, 255, 127], fill=(186, 184, 178))
    draw.line([(132, 64), (251, 64)], fill=(245, 188, 36), width=5)
    # Q3 (0..127, 128..255): Dark asphalt roadbed
    draw.rectangle([0, 128, 127, 255], fill=(56, 62, 70))
    # Q4 (128..255, 128..255): Red/white marine safety fender stripes
    draw.rectangle([128, 128, 255, 255], fill=(238, 242, 246))
    for k in range(128, 256, 24):
        draw.rectangle([128, k, 255, min(255, k + 12)], fill=(216, 46, 38))

    UV_STEEL = (0.04, 0.04, 0.46, 0.46)
    UV_CONC = (0.54, 0.04, 0.96, 0.46)
    UV_ROAD = (0.04, 0.54, 0.46, 0.96)
    UV_FENDER = (0.54, 0.54, 0.96, 0.96)

    exp = GLBExporter()
    tid = exp.add_texture_image(im, quality=90)
    mat_steel = exp.add_material("PadmaBridgeSteel", tid, metallic=0.48, roughness=0.42)
    mat_conc = exp.add_material("PadmaBridgeConcrete", tid, metallic=0.08, roughness=0.78)

    steel = MeshBuilder()
    conc = MeshBuilder()

    # Span normalized to 120m width (-60..+60 along X), roadway 10.5m deep along Z, clearance y=11.5m above water!
    SPAN = 120.0
    HALF = SPAN * 0.5
    Y_BOT = 11.5
    Y_TOP = 16.8
    Z_HALF = 4.6

    # Upper 4-lane highway concrete viaduct slab + crash barriers
    conc.add_rounded_box((0, Y_TOP + 0.45, 0), (SPAN, 0.95, 11.6), bevel=0.12, uv_rect=UV_CONC)
    conc.add_rounded_box((0, Y_TOP + 0.98, 0), (SPAN, 0.14, 9.8), bevel=0.02, uv_rect=UV_ROAD)
    for sz in (-5.5, 5.5):
        conc.add_rounded_box((0, Y_TOP + 1.25, sz), (SPAN, 0.72, 0.45), bevel=0.06, uv_rect=UV_CONC)

    # Lower railway deck beam inside steel truss
    steel.add_rounded_box((0, Y_BOT + 0.25, 0), (SPAN, 0.55, 6.4), bevel=0.08, uv_rect=UV_STEEL)

    # Longitudinal top & bottom Warren truss chords + diagonal steel web members!
    BAYS = 18
    dx = SPAN / BAYS
    for sz in (-Z_HALF, Z_HALF):
        steel.add_tube([(-HALF, Y_BOT + 0.3, sz), (HALF, Y_BOT + 0.3, sz)], 0.34, segs=8, uv_rect=UV_STEEL)
        steel.add_tube([(-HALF, Y_TOP, sz), (HALF, Y_TOP, sz)], 0.34, segs=8, uv_rect=UV_STEEL)
        for b in range(BAYS):
            x0 = -HALF + b * dx
            x1 = x0 + dx
            if b % 2 == 0:
                steel.add_tube([(x0, Y_BOT + 0.3, sz), (x1, Y_TOP, sz)], 0.24, segs=6, uv_rect=UV_STEEL)
            else:
                steel.add_tube([(x0, Y_TOP, sz), (x1, Y_BOT + 0.3, sz)], 0.24, segs=6, uv_rect=UV_STEEL)

    # Cross floor-beams & highway lamppost masts
    for b in range(0, BAYS + 1, 2):
        xb = -HALF + b * dx
        steel.add_tube([(xb, Y_BOT + 0.3, -Z_HALF), (xb, Y_BOT + 0.3, Z_HALF)], 0.22, segs=6, uv_rect=UV_STEEL)
        for sz in (-5.4, 5.4):
            steel.add_tube([(xb, Y_TOP + 1.5, sz), (xb, Y_TOP + 5.6, sz), (xb, Y_TOP + 6.0, sz * 0.78)], 0.10, segs=6, uv_rect=UV_STEEL)

    # Twin Monumental Padma River Concrete Y-Piers at x = ±0.28 * SPAN (±33.6m in model space)
    for sx in (-1, 1):
        px = sx * SPAN * 0.28
        # Pile-cap dolphin + red/white marine navigation fender at waterline (y = -5.5..+2.2)
        conc.add_rounded_box((px, -1.8, 0), (7.6, 7.2, 13.4), bevel=0.8, uv_rect=UV_CONC)
        conc.add_rounded_box((px, 1.35, 0), (8.1, 1.65, 13.9), bevel=0.45, uv_rect=UV_FENDER)
        # Tapered concrete pier column + V-hammerhead pier cap supporting the truss
        conc.add_tube([(px, 2.0, -2.6), (px, 9.2, -3.2)], (1.55, 1.35), segs=12, uv_rect=UV_CONC)
        conc.add_tube([(px, 2.0, 2.6), (px, 9.2, 3.2)], (1.55, 1.35), segs=12, uv_rect=UV_CONC)
        conc.add_rounded_box((px, 10.3, 0), (5.6, 2.2, 10.8), bevel=0.35, uv_rect=UV_CONC)

    # Outer bank abutment piers at x = ±0.48 * SPAN
    for sx in (-1, 1):
        ax = sx * SPAN * 0.48
        conc.add_rounded_box((ax, 4.0, 0), (6.5, 15.0, 12.2), bevel=0.4, uv_rect=UV_CONC)

    exp.add_node("PadmaTrussBridge", [(conc, mat_conc), (steel, mat_steel)])
    exp.save(os.path.join(MODELS_ROOT, "world", "padma_truss_bridge.glb"))


def main():
    pbr_boats_and_props = [
        ("boats/hydroplane.glb", False),
        ("boats/runabout.glb", False),
        ("boats/bassboat.glb", False),
        ("boats/patrol.glb", False),
        ("boats/sampan.glb", False),
        ("boats/ferry.glb", False),
        ("boats/tugboat.glb", False),
        ("boats/sail_nouka.glb", False),
        ("world/boathouse.glb", False),
        ("world/dock_pier.glb", False),
        ("world/stilt_house.glb", False),
        ("world/lighthouse.glb", False),
        ("nature/palm_pbr.glb", True),
        ("nature/willow_pbr.glb", True),
        ("nature/tropical_tree.glb", True),
        ("nature/q_palm1.glb", True),
        ("nature/q_palm2.glb", True),
        ("nature/q_willow1.glb", True),
        ("nature/fern1.glb", True),
        ("nature/fern2.glb", True),
        ("nature/q_bush1.glb", True),
    ]
    for rel, fol in pbr_boats_and_props:
        repair_pbr_glb(rel, is_foliage=fol)

    build_padma_truss_bridge()


if __name__ == "__main__":
    main()
