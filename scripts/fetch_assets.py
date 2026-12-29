import json
import os
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

ROOT = "/home/antigravity/padma-fury/public/assets"
UA = "PadmaFuryBoatGame/1.0 (CC0 asset download)"

MINT_MODELS = {
    # Playable Boats (5 distinct classes)
    "models/boats/hydroplane.glb": "7a579075044e0211e47cc25f4d26312629e7af5fa1af79e47ec9dddb098283b0",
    "models/boats/runabout.glb": "e6d67a67eeb05bf578b6de7d273b9609aa85d072577b4a786c379f88242ba2e3",
    "models/boats/patrol.glb": "b4691dd8d19a624b5520d8ccc277801797cdec3b3da6cf863532330a062d87ec",
    "models/boats/sampan.glb": "0973e71326430ad39e08f5a640d2d1c7645ab059582a905e0a82b33c45a06f35",
    "models/boats/jetski.glb": "e42b5b629902ad89a7aeb316ff6b4db0f84a4b9bb65025b2b53c056cdb78466f",
    # AI River Traffic & Rivals
    "models/boats/tugboat.glb": "b0a89ee01b384ee55bcaee2a31579fc9d040b5a8e7c9709e1df96a208788b601",
    "models/boats/ferry.glb": "7a4ab3816052782ebe2a7b89f9c9f15ab26b9d4b3d059d9185599d9370cfdb5d",
    "models/boats/bassboat.glb": "a1ff50ea90dfd40a380d930285f37a31abd2f38728afe39fec729f962138c02b",
    # Landmarks & Bridges
    "models/world/suspension_bridge.glb": "f3a04ea945bffc5d5c98cc9790253a65694dee9608e135a790e3bcb960b4a999",
    "models/world/stone_bridge.glb": "c178d0a48b27022943b76689526a773950df471a51ff5e9924d3fd2f14aa3af5",
    "models/world/lighthouse.glb": "12ca67fcafb48a1eab810b350fa6c907633999317d77f198547cce66e041bdb8",
    "models/world/boathouse.glb": "a41cf37726748edc3d5c35dfb09e94d8f68e57e3c434af04b5c3653d26f4e893",
    "models/world/dock_pier.glb": "b03435e82667b7ef105db72d9dc844e8afdbf9e3a8cbe350f12611a94f46bac7",
    "models/world/stilt_house.glb": "99d629fd15a9c10f77fd9507f2325defb26a217e61c737cc7f74672412aefb2f",
    # Nature
    "models/nature/pine_tree.glb": "5f06200f17281ac0475fd60fbad5f6baab6b8351a1c314726103f5cf27a1a034",
    "models/nature/palm_tree.glb": "8e3682817ae6257ad8068014018cf68763474c16a1012e605f82f0763c232825",
    "models/nature/willow_tree.glb": "47f4574144418f497f67e5d740ccde0c24fb584992706cfff285b8d6b60d37c6",
    "models/nature/mossy_boulder.glb": "f47883dcc9fa02edf1f09decf5de3aa76de17174dd4a2946852038b08f636769",
    "models/nature/limestone_boulder.glb": "676a0241df5f6226abb32e8eb53682e6c5a960fd851c208535b413e5bd953241",
    # Props & Pickups
    "models/props/nav_buoy.glb": "8dd47e8f7420076516a65a8c0556c7ef7ee97f556c757c6090c0210f2d895ac7",
    "models/props/lifebuoy.glb": "a17e51604d4f63a51d6d52daa8beb3be9f2e2cced6e1725b8d4e6acdc425d01c",
    "models/props/gold_coin.glb": "af8b421e4c659676a3d687e26da812dab2a6e9a59e68d4644c35eeb0c808e10b",
    "models/props/fuel_can.glb": "b3b9291293720669fcf378d09ac3a67710c6e0de63a0db2b4f1860dee0bf408f",
    "models/props/wooden_crate.glb": "fa99263fa1bf01ffac76c362101073c66a88ba2c471a97590194d449a250c237",
    "models/props/barrel.glb": "0b0c5bd28a104493734b53fc54e84ad43f24aeb27c4b31bd6032482884555013",
}

DIRECT_FILES = {
    # Three.js official animated wildlife & water normal map
    "models/wildlife/stork.glb": "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Stork.glb",
    "models/wildlife/flamingo.glb": "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Flamingo.glb",
    "textures/waternormals.jpg": "https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/waternormals.jpg",
    # Quaternius CC0 jumping river wildlife & simple foliage
    "models/wildlife/dolphin.glb": "https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/fish_pack/Dolphin.glb",
    "models/wildlife/fish1.glb": "https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/fish_pack/Fish1.glb",
    "models/nature/lilypad.glb": "https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/nature_pack/Lilypad.glb",
    "models/nature/wood_log.glb": "https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/nature_pack/WoodLog_Moss.glb",
    # Poly Haven 1K CC0 HDRIs
    "hdri/day.hdr": "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/blau_river_1k.hdr",
    "hdri/sunset.hdr": "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/belfast_sunset_puresky_1k.hdr",
    "hdri/storm.hdr": "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/approaching_storm_1k.hdr",
    "hdri/night.hdr": "https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/blue_lagoon_night_1k.hdr",
    # Poly Haven 1K CC0 PBR Terrain Textures
    "textures/grass_rock_diff.jpg": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/aerial_grass_rock/aerial_grass_rock_diff_1k.jpg",
    "textures/grass_rock_nor.jpg": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/aerial_grass_rock/aerial_grass_rock_nor_gl_1k.jpg",
    "textures/sand_diff.jpg": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/damp_sand/damp_sand_diff_1k.jpg",
    "textures/sand_nor.jpg": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/damp_sand/damp_sand_nor_gl_1k.jpg",
    "textures/cliff_diff.jpg": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/cliff_side/cliff_side_diff_1k.jpg",
    "textures/cliff_nor.jpg": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/cliff_side/cliff_side_nor_gl_1k.jpg",
    "textures/river_rocks_diff.jpg": "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/river_small_rocks/river_small_rocks_diff_1k.jpg",
}


def download(rel_path, url):
    dest = os.path.join(ROOT, rel_path)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    if os.path.exists(dest) and os.path.getsize(dest) > 1000:
        return rel_path, os.path.getsize(dest), "cached"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = resp.read()
    with open(dest, "wb") as f:
        f.write(data)
    if rel_path.endswith(".glb") and data[:4] != b"glTF":
        raise ValueError(f"{rel_path} is not a valid GLB (magic={data[:8]})")
    return rel_path, len(data), "ok"


def main():
    jobs = {}
    for rel, h in MINT_MODELS.items():
        jobs[rel] = f"https://cdn.mint.gg/owned-artifacts/{h}"
    for rel, url in DIRECT_FILES.items():
        jobs[rel] = url

    ok = 0
    failed = []
    total_bytes = 0
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(download, rel, url): rel for rel, url in jobs.items()}
        for fut in as_completed(futs):
            rel = futs[fut]
            try:
                p, sz, status = fut.result()
                ok += 1
                total_bytes += sz
                print(f"[{status:6s}] {p:38s} {sz/1024/1024:5.2f} MB")
            except Exception as e:
                failed.append((rel, str(e)))
                print(f"[FAIL  ] {rel:38s} {e}")

    print(f"\nDone: {ok}/{len(jobs)} succeeded, total {total_bytes/1024/1024:.2f} MB")
    if failed:
        print("Failures:", failed)


if __name__ == "__main__":
    main()
