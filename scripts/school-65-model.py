"""Approximate 3D model of school MTMU No.65 in Shaydon, written to public/cavi-buildings.json.

Drawn from a photo of the school (not a survey): a three-storey main wing with hipped roof and a
columned porch under a pediment, a north wing and a lower two-storey hall that run back from its ends
around a yard, and an octagonal garden gazebo in front. Cream walls, maroon roofs.

The school stands in the block south-east of the street way/628123306 (called A here) and south-west
of way/628123290 (B), which meet at the block's north corner. Parts are given in metres in that
block: `along` runs down street A from the corner, `inward` runs into the block away from street A.
The front faces street A, behind a garden.
"""
import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LAT0, LON0 = 40.6542934, 70.3807474  # the school's OpenStreetMap point (node/12641681978)
KX = 111320 * math.cos(math.radians(LAT0))
KY = 110540

CORNER_M = (13.0, 63.0)        # the block's north corner, metres east/north of the school point
ALONG = (-0.685, -0.729)       # down street A (south-west)
INWARD = (0.740, -0.673)       # into the block, along street B (south-east)

WALL = "#ead9b8"    # cream
ROOF = "#7a2e3a"    # maroon
WOOD = "#8b6a4e"
WOOD_ROOF = "#6b3a3a"


def at(along: float, inward: float) -> list[float]:
    x = CORNER_M[0] + along * ALONG[0] + inward * INWARD[0]
    y = CORNER_M[1] + along * ALONG[1] + inward * INWARD[1]
    return [round(LON0 + x / KX, 7), round(LAT0 + y / KY, 7)]


def box(a0, a1, i0, i1):
    ring = [at(a0, i0), at(a1, i0), at(a1, i1), at(a0, i1)]
    return ring + [ring[0]]


def octagon(a, i, r):
    ring = [at(a + r * math.cos(math.pi / 8 + k * math.pi / 4), i + r * math.sin(math.pi / 8 + k * math.pi / 4)) for k in range(8)]
    return ring + [ring[0]]


COLUMN = "#f4efe6"   # white columns and trim


def part(name, ring, **fields):
    """One building: `height` (m) or `levels`, `roof`, `roofPitch` (deg), `base` (m), `style`, colours."""
    return {"name": name, "ring": ring, **fields}


# Layout from a top view and a photo: the main wing faces street A behind a garden; a wing runs back
# from each end (the north wing and the hall), so the three enclose a yard with a sports court.
FRONT = 28                        # inward: the main wing's facade
# Seen from the garden there are three buildings side by side: the north wing on the left, the main
# wing in the middle and the hall on the right. The main wing alone has 17 window bays a floor; on
# the ground floor the middle bay is the main door under the porch and the two end bays are side
# doors: door, 7 windows, door, 7 windows, door.
BAYS, BAY = 17, 3.0
NORTH = (12, 26)                  # along: the north wing's front
MAIN = (NORTH[1], NORTH[1] + BAYS * BAY)
HALL = (MAIN[1], MAIN[1] + 26)
# Ground-floor doors on the garden side (bay centres, after a 0.25 m trim at each wall end): the main
# wing's two end doors and the hall's door in its third bay. A tiled path runs to each; the gazebo
# stands on the hall's path.
_main_bay = (MAIN[1] - MAIN[0] - 0.5) / BAYS
LEFT_DOOR = MAIN[0] + 0.25 + 0.5 * _main_bay
RIGHT_DOOR = MAIN[0] + 0.25 + (BAYS - 0.5) * _main_bay
HALL_DOOR = HALL[0] + 0.25 + 2.5 * (HALL[1] - HALL[0] - 0.5) / 6
GAZEBO = (HALL_DOOR, FRONT - 13)
# The left wing's front has four bays with a door in the last, at its right corner, beside the main
# wing's left door; the left side's one path comes from it.
NORTH_BAYS = 4
NORTH_DOOR = NORTH[0] + 0.25 + (NORTH_BAYS - 0.5) * (NORTH[1] - NORTH[0] - 0.5) / NORTH_BAYS
# Two gazebos, one on each side, where the left wing's and the hall's paths meet the cross path.
GAZEBOS = [(NORTH_DOOR, FRONT - 13), GAZEBO]
MIDDLE = (MAIN[0] + MAIN[1]) / 2
PORTICO = (MIDDLE - 5.5, MIDDLE + 5.5)
COLUMNS = 6
def strip(p, q, thick):
    """A thin wall footprint from point p to q (along, inward), `thick` metres across."""
    da, di = q[0] - p[0], q[1] - p[1]
    length = math.hypot(da, di)
    na, ni = -di / length * thick / 2, da / length * thick / 2
    ring = [at(p[0] + na, p[1] + ni), at(q[0] + na, q[1] + ni), at(q[0] - na, q[1] - ni), at(p[0] - na, p[1] - ni)]
    return ring + [ring[0]]


def gazebo(n, centre):
    """An open octagonal gazebo as in the photo: a stone base, eight wooden posts, a waist-high lattice
    rail on six sides (the two facing the path stay open as doorways) and a roof on the posts."""
    a, i = centre
    corner = lambda k, r: (a + r * math.cos(math.pi / 8 + k * math.pi / 4), i + r * math.sin(math.pi / 8 + k * math.pi / 4))
    out = [part(f"МТМУ №65 — беседка {n}: основание", octagon(a, i, 3.0), height=0.3, colour="#cdbfa5", style="none")]
    for k in range(8):
        pa, pi = corner(k, 2.5)
        out.append(part(f"МТМУ №65 — беседка {n}: столб {k + 1}", box(pa - 0.11, pa + 0.11, pi - 0.11, pi + 0.11),
                        height=2.55, colour=WOOD, style="none"))
    # Side k runs from corner k to k + 1 and faces (k + 1) * 45° from `along`; sides 1 and 5 face the path.
    for k in range(8):
        if k in (1, 5):
            continue
        out.append(part(f"МТМУ №65 — беседка {n}: решётка {k + 1}", strip(corner(k, 2.5), corner(k + 1, 2.5), 0.08),
                        height=1.0, colour="#a4835f", style="none"))
    # The roof: an eave on the posts, overhanging them, under a steep pyramid.
    out.append(part(f"МТМУ №65 — беседка {n}", octagon(a, i, 3.1), height=2.85, base=2.55, roof="pyramidal",
                    roofPitch=38, colour=WOOD, roofColour=WOOD_ROOF, style="none"))
    return out


PARTS = [
    # The middle building: 17 bays, three storeys, a low hipped roof.
    part("МТМУ №65 — главный корпус", box(MAIN[0], MAIN[1], FRONT, FRONT + 15), levels=3, roof="hipped", roofPitch=22,
         colour=WALL, roofColour=ROOF, style="block", bays=BAYS, doors=[0, BAYS // 2, BAYS - 1], doorEdge=0),
    # The left building: the north wing, its front a little ahead of the main wing's, running back to the yard.
    part("МТМУ №65 — северный корпус", box(NORTH[0], NORTH[1], FRONT - 1, FRONT + 52), levels=3, roof="hipped", roofPitch=22,
         colour=WALL, roofColour=ROOF, style="block", bays=NORTH_BAYS, doors=[NORTH_BAYS - 1], doorEdge=0),
    # The right wing, in two parts. Its front block carries on the main wing's facade, level with it and
    # a little lower: two rows of tall windows, six bays with a door in the third, a low maroon roof ...
    part("МТМУ №65 — правое крыло", box(HALL[0], HALL[1], FRONT, FRONT + 8), height=8, roof="hipped",
         roofPitch=8, colour=WALL, roofColour=ROOF, style="block", bays=6, doors=[2], doorEdge=0),
    # ... and behind it the hall, under a big pitched roof whose gable looks over the front block to the
    # garden; a long row of windows along its south side.
    part("МТМУ №65 — актовый и спортивный зал", box(HALL[0] + 0.5, HALL[1] - 0.5, FRONT + 8, FRONT + 40), height=8.5,
         roof="gabled", roofPitch=18, colour=WALL, roofColour=ROOF, style="block", bays=8, doors=[], doorEdge=1),
    # Steps up to the doors, under the porch.
    part("МТМУ №65 — крыльцо", box(PORTICO[0] - 1, PORTICO[1] + 1, FRONT - 5, FRONT), height=1.2, colour="#d9c9a8", style="none"),
    # Six white columns two storeys and a half tall ...
    *[part(f"МТМУ №65 — колонна {k + 1}",
           box(PORTICO[0] + 0.6 + k * ((PORTICO[1] - PORTICO[0] - 1.8) / (COLUMNS - 1)),
               PORTICO[0] + 1.2 + k * ((PORTICO[1] - PORTICO[0] - 1.8) / (COLUMNS - 1)), FRONT - 3.8, FRONT - 3.2),
           height=10.2, colour=COLUMN, style="none")
      for k in range(COLUMNS)],
    # ... carrying the entablature and a pediment facing the garden (ridge front to back).
    part("МТМУ №65 — портик", box(PORTICO[0], PORTICO[1], FRONT - 4.2, FRONT + 8), height=11.6, base=10.2,
         roof="gabled", roofPitch=24, colour=COLUMN, roofColour=ROOF),
    # The gazebo stands in the garden in front of the hall's corner.
    *[piece for n, centre in enumerate(GAZEBOS, 1) for piece in gazebo(n, centre)],
]



# The grounds. The whole block is the school's: a wire-mesh fence 2 m tall stands 6 m in from the
# streets (along 0 and 115, inward 0; the yard runs back to inward 193), with a gate on the main
# door's axis. In front, a garden of lawns cut by tiled paths; behind, a sports court in the yard.
def line(*points):
    return [at(a, i) for a, i in points]


def point(a, i):
    return at(a, i)


GATE = (MIDDLE - 3, MIDDLE + 3)
FENCE_NEAR, FENCE_FAR, FENCE_END = 6, 109, 187
PLAZA = (PORTICO[0] - 6, PORTICO[1] + 6)   # along: the tiled square before the porch
LAWNS = [
    # (along, inward) rectangles between the paths.
    ((8, GATE[0] - 1), (8, 12.5)),
    ((GATE[1] + 1, 107), (8, 12.5)),
    ((PLAZA[1] + 1, RIGHT_DOOR - 1.5), (15.5, 23)), ((RIGHT_DOOR + 1.5, HALL_DOOR - 1.5), (15.5, 23)),
    ((HALL_DOOR + 1.5, 107), (15.5, 23)),
    # Left of the porch square, lawns like the right side's, split by the left wing's path.
    ((8, NORTH_DOOR - 1.5), (15.5, 23)), ((NORTH_DOOR + 1.5, PLAZA[0] - 1), (15.5, 23)),
]


def city_objects():
    import random
    rng = random.Random(65)            # the same scatter of firs every run
    objects = []

    def add(kind, geometry, **fields):
        objects.append({"id": f"cavi-school-65-{kind}-{len(objects) + 1}", "kind": kind, **fields, "geometry": geometry})

    # The fence, from one side of the gate round the grounds to the other.
    add("fence", {"type": "LineString", "coordinates": line(
        (GATE[1], FENCE_NEAR), (FENCE_FAR, FENCE_NEAR), (FENCE_FAR, FENCE_END), (FENCE_NEAR, FENCE_END),
        (FENCE_NEAR, FENCE_NEAR), (GATE[0], FENCE_NEAR))}, height=2)
    # Tiles: the gate path, a broad square before the porch reaching out to the left, a path along the
    # facade, one across the garden and two side paths to the facade.
    add("square", {"type": "Polygon", "coordinates": [box(GATE[0], GATE[1], FENCE_NEAR - 1, FRONT - 4)]}, surface="tiles")
    add("square", {"type": "Polygon", "coordinates": [box(PLAZA[0], PLAZA[1], 15.5, FRONT - 4)]}, surface="tiles")
    add("path", {"type": "LineString", "coordinates": line((NORTH[0], FRONT - 2), (HALL[1], FRONT - 2))}, width=3.5, surface="tiles")
    add("path", {"type": "LineString", "coordinates": line((FENCE_NEAR + 2, 14), (FENCE_FAR - 2, 14))}, width=3, surface="tiles")
    # On the left, one path from the left wing's door to the cross path. On the right, the paths from the main wing's end door and from the hall's door run only to the
    # cross path; the gazebo stands where the hall's meets it.
    add("path", {"type": "LineString", "coordinates": line((NORTH_DOOR, 14), (NORTH_DOOR, FRONT - 3))}, width=3, surface="tiles")
    for a in (RIGHT_DOOR, HALL_DOOR):
        add("path", {"type": "LineString", "coordinates": line((a, 14), (a, FRONT - 2))}, width=3, surface="tiles")
    # Lawns, each with a round bed of red and violet flowers in the middle and young firs scattered round it.
    for (a0, a1), (i0, i1) in LAWNS:
        add("lawn", {"type": "Polygon", "coordinates": [box(a0, a1, i0, i1)]})
        ca, ci = (a0 + a1) / 2, (i0 + i1) / 2
        radius = min(1.8, (i1 - i0) / 2 - 0.8)
        if radius >= 1:
            add("flowerbed", {"type": "Polygon", "coordinates": [octagon(ca, ci, radius)]})
        placed = []
        for _ in range(int((a1 - a0) * (i1 - i0) / 22)):
            for _try in range(20):
                a, i = rng.uniform(a0 + 0.8, a1 - 0.8), rng.uniform(i0 + 0.8, i1 - 0.8)
                if (a - ca) ** 2 + (i - ci) ** 2 < (radius + 1.4) ** 2:
                    continue
                if any((a - ga) ** 2 + (i - gi) ** 2 < 4.5 ** 2 for ga, gi in GAZEBOS):   # clear of the gazebos
                    continue
                if any((a - pa) ** 2 + (i - pi) ** 2 < 2.6 ** 2 for pa, pi in placed):
                    continue
                placed.append((a, i))
                add("tree", {"type": "Point", "coordinates": point(a, i)}, height=round(rng.uniform(2.5, 4.5), 1))
                break
    # Lamps along the gate path, benches by the gazebo.
    for i in (9, 15, 21):
        for a in (GATE[0] - 0.6, GATE[1] + 0.6):
            add("lamp", {"type": "Point", "coordinates": point(a, i)})
    for ga, gi in GAZEBOS:
        for a in (ga - 4.5, ga + 4.5):
            add("bench", {"type": "Point", "coordinates": point(a, gi)}, rotation=0)
    # The flag flies from the roof of the left wing: a 16 m pole standing up through it.
    add("flag", {"type": "Point", "coordinates": point((NORTH[0] + NORTH[1]) / 2, FRONT + 4)}, height=16, length=2.6)
    # The yard between the wings: an asphalt sports court with a path round it.
    add("square", {"type": "Polygon", "coordinates": [box(NORTH[1] + 6, HALL[0] - 6, FRONT + 21, FRONT + 45)]}, surface="asphalt")
    return objects


def main():
    buildings = []
    for i, p in enumerate(PARTS, 1):
        building = {"id": f"cavi-school-65-{i}", "name": p["name"]}
        building.update({k: v for k, v in p.items() if k not in ("name", "ring")})
        building["geometry"] = {"type": "Polygon", "coordinates": [p["ring"]]}
        buildings.append(building)
    out = {
        "source": "Cavi Maps model",
        "note": "Approximate models drawn by Cavi Maps from photos; not surveyed.",
        "buildings": buildings,
    }
    path = ROOT / "public" / "cavi-buildings.json"
    path.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print("wrote", path, len(buildings), "buildings")
    objects = city_objects()
    city = {"source": "Cavi Maps model", "note": "Landscaping drawn by Cavi Maps from photos; not surveyed.", "objects": objects}
    path = ROOT / "public" / "cavi-city.json"
    path.write_text(json.dumps(city, ensure_ascii=False, indent=1), encoding="utf-8")
    print("wrote", path, len(objects), "objects")


if __name__ == "__main__":
    main()
