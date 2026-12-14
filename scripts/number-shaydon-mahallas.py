"""Number Shaydon's houses mahalla by mahalla: each mahalla counts from 1.

A mahalla is a compact group of at most LIMIT neighbouring houses (rectangles found once, by cutting
the town in halves, and kept in public/shaydon-buildings.json as `mahallas`). Inside one, houses are
numbered street after street from the north, so neighbours get neighbouring numbers.

Numbers already given never change. A house that appears later takes the number of the nearest
numbered house of its mahalla with a letter: 5, then 5А, 5Б. So run this again after adding houses
(add-shaydon-buildings.py, or new entries in public/cavi-buildings.json).

Both house sources are numbered: the Microsoft footprints (`number`, `street` = mahalla, `letter`)
and the houses Cavi Maps traced itself (cavi-buildings.json: `number`, `street`).

    python scripts/number-shaydon-mahallas.py
"""
import importlib.util
import json
import math
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location('by_street', HERE / 'number-shaydon-houses.py')
by_street = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(by_street)

PUBLIC = HERE.parent / 'public'
LIMIT = 150
LETTERS = 'АБВГДЕЖИКЛМНОПРСТУФХ'
EAST = math.cos(math.radians(40.66))
FAR = 1000.0
# A traced outline this large is a workshop or a hall, not a house.
LARGEST_HOUSE_SQM = 900


def middle(ring):
    return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)


def area_sqm(ring):
    pairs = zip(ring, ring[1:] + ring[:1])
    return abs(sum(ax * by - bx * ay for (ax, ay), (bx, by) in pairs)) / 2 * 111_320 ** 2 * EAST


def cut(points, box):
    """Halve along the longer side until no part holds more than LIMIT houses."""
    if len(points) <= LIMIT:
        return [box]
    wide = (max(p[0] for p in points) - min(p[0] for p in points)) * EAST
    tall = max(p[1] for p in points) - min(p[1] for p in points)
    axis = 0 if wide > tall else 1
    ordered = sorted(points, key=lambda p: p[axis])
    half = len(ordered) // 2
    line = round((ordered[half - 1][axis] + ordered[half][axis]) / 2, 6)
    first, second = list(box), list(box)
    first[2 + axis], second[axis] = line, line
    return cut([p for p in points if p[axis] < line], first) + cut([p for p in points if p[axis] >= line], second)


def holding(boxes, point):
    for slot, (west, south, east, north) in enumerate(boxes):
        if west <= point[0] < east and south <= point[1] < north:
            return slot
    raise ValueError(f'no mahalla holds {point}')


def walking_order(houses):
    """Sort keys that walk the streets: by street from the north, then along each street."""
    lons, lats = [h['at'][0] for h in houses], [h['at'][1] for h in houses]
    roads = by_street.load_roads((min(lons) - .004, min(lats) - .004, max(lons) + .004, max(lats) + .004))
    grid, store = by_street.index(roads)
    for house in houses:
        cx, cy = int(house['at'][0] / by_street.CELL), int(house['at'][1] / by_street.CELL)
        best = None
        for reach in (1, 3, 8):
            for dx in range(-reach, reach + 1):
                for dy in range(-reach, reach + 1):
                    for slot in grid.get((cx + dx, cy + dy), ()):
                        road, start, end = store[slot]
                        gap, t = by_street.project(house['at'], start, end, EAST)
                        if best is None or gap < best[0]:
                            along = start[0] + (end[0] - start[0]) * t - (start[1] + (end[1] - start[1]) * t)
                            best = (gap, road, along)
            if best:
                break
        road = best[1]
        north = max(p[1] for p in road['points'])
        house['walk'] = (-north, str(road['id']), best[2], -house['at'][1])


def main():
    target, traced_file = PUBLIC / 'shaydon-buildings.json', PUBLIC / 'cavi-buildings.json'
    data = json.loads(target.read_text(encoding='utf-8'))
    traced = json.loads(traced_file.read_text(encoding='utf-8'))
    removed = set(data.get('removed', []))
    fresh = 'mahallas' not in data
    rings = by_street.decode(data)
    count = len(rings)
    number = [0] * count if fresh else data['number']
    street = [-1] * count if fresh else data['street']
    number += [0] * (count - len(number))
    street += [-1] * (count - len(street))
    letter = {} if fresh else data.get('letter', {})

    houses = []
    for i, ring in enumerate(rings):
        if i in removed:
            number[i], street[i] = 0, -1
            continue
        houses.append({'ms': i, 'at': middle(ring), 'number': number[i], 'slot': street[i], 'letter': letter.get(str(i), '')})
    for entry in traced['buildings']:
        if not entry['id'].startswith('cavi-osm-') or entry.get('name'):
            continue
        ring = entry['geometry']['coordinates'][0][:-1]
        if area_sqm(ring) > LARGEST_HOUSE_SQM:
            continue
        given = '' if fresh else str(entry.get('number', ''))
        digits = ''.join(c for c in given if c.isdigit())
        houses.append({'entry': entry, 'at': middle(ring), 'number': int(digits or 0), 'letter': given[len(digits):],
                       'slot': int(entry['street'].split()[-1]) - 1 if digits else -1})

    if fresh:
        boxes = cut([h['at'] for h in houses], [-FAR, -FAR, FAR, FAR])
        # Mahalla 1 is the northernmost, as with the streets and microdistricts.
        def place(box):
            inside = [h['at'] for h in houses if box[0] <= h['at'][0] < box[2] and box[1] <= h['at'][1] < box[3]]
            return -sum(p[1] for p in inside) / len(inside), sum(p[0] for p in inside) / len(inside)
        boxes.sort(key=place)
    else:
        boxes = data['mahallas']

    walking_order(houses)
    later = 0
    for slot in range(len(boxes)):
        members = [h for h in houses if (h['slot'] if h['number'] else holding(boxes, h['at'])) == slot]
        done = [h for h in members if h['number']]
        waiting = sorted((h for h in members if not h['number']), key=lambda h: h['walk'])
        if not done:
            for n, house in enumerate(waiting, start=1):
                house['number'], house['slot'] = n, slot
            continue
        for house in waiting:
            near = min(done, key=lambda h: math.hypot((h['at'][0] - house['at'][0]) * EAST, h['at'][1] - house['at'][1]))
            taken = {h['letter'] for h in done if h['number'] == near['number']}
            house['letter'] = next(a + b for a in [''] + list(LETTERS) for b in LETTERS if a + b not in taken)
            house['number'], house['slot'] = near['number'], slot
            done.append(house)
            later += 1

    names = [f'Махалля {n}' for n in range(1, len(boxes) + 1)]
    letter = {}
    for house in houses:
        if 'ms' in house:
            number[house['ms']], street[house['ms']] = house['number'], house['slot']
            if house['letter']:
                letter[str(house['ms'])] = house['letter']
        else:
            house['entry']['number'] = f"{house['number']}{house['letter']}" if house['letter'] else house['number']
            house['entry']['street'] = names[house['slot']]
    data.update({'number': number, 'street': street, 'streets': names, 'mahallas': boxes, 'letter': letter})
    target.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    # Kept in its own layout, so the difference in git is only what changed.
    before = traced_file.read_bytes().decode('utf-8')
    text = json.dumps(traced, ensure_ascii=False, indent=1)
    if '\r\n' in before:
        text = text.replace('\n', '\r\n')
    traced_file.write_bytes((text + before[len(before.rstrip()):]).encode('utf-8'))
    sizes = [sum(1 for h in houses if h['slot'] == slot) for slot in range(len(boxes))]
    print(f'{len(houses)} houses in {len(boxes)} mahallas of {min(sizes)}-{max(sizes)}; lettered as later additions: {later}')


if __name__ == '__main__':
    main()
