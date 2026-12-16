"""3D model of the Farhang culture house (Shaydon), merged into public/cavi-buildings.json.

The three building parts were traced on Bing aerial imagery in the OpenStreetMap editor (changeset
193360279, ways 1594806766-8) under the building outline way/1551050506. The shapes below are those
ways' rings, so the model follows what is mapped there. Heights and floors are estimates from the
imagery (the hall is a four-floor block under a pyramidal roof; the wings round it are lower), not
a survey.

    python scripts/farhang-model.py

Only the entries with ids `cavi-farhang-*` are replaced; the rest of the file is left alone.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WALL = "#d9c4a6"       # sand
ROOF_FLAT = "#8a5a48"  # brick red
ROOF_HALL = "#7d858d"  # grey metal (a little lighter than the imagery so the pyramid faces read)

PARTS = [
    {   # the main hall: four floors, 14 m of wall under a 6 m pyramid (OSM: height=20, roof:height=6)
        "id": "cavi-farhang-hall", "name": "Фарханг — зал", "ring": [
            [70.3571065, 40.6654929], [70.3572621, 40.6653139], [70.3570207, 40.665143],
            [70.3568168, 40.6653586], [70.3571065, 40.6654929]],
        "height": 14, "levels": 4, "roof": "pyramidal", "roofPitch": 28, "colour": WALL, "roofColour": ROOF_HALL,
    },
    {   # the lower foyer wing on the south side (two floors, 10 m)
        "id": "cavi-farhang-south", "name": "Фарханг — фойе", "ring": [
            [70.3567067, 40.6653578], [70.3568168, 40.6653586], [70.3570207, 40.665143],
            [70.3572621, 40.6653139], [70.3574129, 40.665327], [70.3571633, 40.6650437],
            [70.3569864, 40.6650621], [70.3566714, 40.6652021], [70.3567067, 40.6653578]],
        "height": 10, "levels": 2, "colour": WALL, "roofColour": ROOF_FLAT,
    },
    {   # the north side, behind the hall (three floors, 14 m)
        "id": "cavi-farhang-north", "name": "Фарханг — сцена", "ring": [
            [70.3567067, 40.6653578], [70.3568306, 40.6654518], [70.3571031, 40.6655806],
            [70.3574129, 40.665327], [70.3572621, 40.6653139], [70.3571065, 40.6654929],
            [70.3568168, 40.6653586], [70.3567067, 40.6653578]],
        "height": 14, "levels": 3, "colour": WALL, "roofColour": ROOF_FLAT,
    },
]


def main():
    path = ROOT / "public" / "cavi-buildings.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    kept = [b for b in data["buildings"] if not str(b.get("id", "")).startswith("cavi-farhang-")]
    for part in PARTS:
        building = {k: v for k, v in part.items() if k != "ring"}
        building["geometry"] = {"type": "Polygon", "coordinates": [part["ring"]]}
        kept.append(building)
    data["buildings"] = kept
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print("wrote", path, len(kept), "buildings")


if __name__ == "__main__":
    main()
