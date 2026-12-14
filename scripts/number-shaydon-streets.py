"""Number Shaydon's houses street by street: a street is a mahalla, and each counts from 1.

Houses on both sides of a street are numbered 1, 2, 3 … in the order they are passed walking from
its northern end. Every house belongs to the nearest named street (names the administrator gave,
kept in public/admin-roads.json, win over the shipped ones); pieces of one name are one street.
Houses with no street within REACH metres (outlying clusters) are grouped into «Участок N» of at
most LIMIT neighbours, each counted from 1 as well.

Numbers already given never change. A house that appears later takes the number of the nearest
numbered house on its street with a letter: 5, then 5А, 5Б. So run this again after adding houses
(add-shaydon-buildings.py, or new entries in public/cavi-buildings.json).

Both house sources are numbered: the Microsoft footprints (`number`, `street`, `letter`) and the
houses Cavi Maps traced itself (cavi-buildings.json: `number`, `street`).

    python scripts/number-shaydon-streets.py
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
REACH = 100
OUTLYING = 'Участок'
LIMIT = 120
LETTERS = 'АБВГДЕЖИКЛМНОПРСТУФХ'
EAST = math.cos(math.radians(40.66))
# A traced outline this large is a workshop or a hall, not a house.
LARGEST_HOUSE_SQM = 900


def middle(ring):
    return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)


def area_sqm(ring):
    pairs = zip(ring, ring[1:] + ring[:1])
    return abs(sum(ax * by - bx * ay for (ax, ay), (bx, by) in pairs)) / 2 * 111_320 ** 2 * EAST


def named_streets(houses):
    """The named streets around these houses, with the administrator's names."""
    lons, lats = [h['at'][0] for h in houses], [h['at'][1] for h in houses]
    roads = by_street.load_roads((min(lons) - .004, min(lats) - .004, max(lons) + .004, max(lats) + .004))
    renamed = json.loads((PUBLIC / 'admin-roads.json').read_text(encoding='utf-8'))['roads']
    for road in roads:
        road['name'] = (renamed.get(road['id'], {}).get('name') or road['name'])
    return [road for road in roads if road['name']]


def group_outlying(houses):
    """Cut the streetless houses into compact groups, northern ones first, walked row by row."""
    def cut(group):
        if len(group) <= LIMIT:
            return [group] if group else []
        wide = (max(h['at'][0] for h in group) - min(h['at'][0] for h in group)) * EAST
        tall = max(h['at'][1] for h in group) - min(h['at'][1] for h in group)
        axis = 0 if wide > tall else 1
        ordered = sorted(group, key=lambda h: h['at'][axis])
        return cut(ordered[:len(ordered) // 2]) + cut(ordered[len(ordered) // 2:])
    groups = sorted(cut(houses), key=lambda g: (-sum(h['at'][1] for h in g) / len(g), sum(h['at'][0] for h in g) / len(g)))
    for n, group in enumerate(groups, start=1):
        for house in group:
            house['name'] = f'{OUTLYING} {n}'
            # Rows about 60 m deep from the north, each read from the west.
            house['walk'] = (-round(house['at'][1] / 0.00055), house['at'][0])


def lay_on_streets(houses):
    """Each house's street and how far along that street it stands."""
    roads = named_streets(houses)
    grid, store = by_street.index(roads)
    for house in houses:
        cx, cy = int(house['at'][0] / by_street.CELL), int(house['at'][1] / by_street.CELL)
        best = None
        for reach in (1, 3, 8, 30):
            for dx in range(-reach, reach + 1):
                for dy in range(-reach, reach + 1):
                    for slot in grid.get((cx + dx, cy + dy), ()):
                        road, start, end = store[slot]
                        gap, _ = by_street.project(house['at'], start, end, EAST)
                        if best is None or gap < best[0]:
                            best = (gap, road['name'])
            if best:
                break
        house['name'] = best[1] if best and best[0] <= REACH else ''

    group_outlying([h for h in houses if not h['name']])

    # One direction for the whole street: from north to south, or west to east where it runs that way.
    for name in {h['name'] for h in houses if not h['name'].startswith(OUTLYING)}:
        points = [p for road in roads if road['name'] == name for p in road['points']]
        wide = (max(p[0] for p in points) - min(p[0] for p in points)) * EAST
        tall = max(p[1] for p in points) - min(p[1] for p in points)
        mx, my = middle(points)
        sxx = sum(((p[0] - mx) * EAST) ** 2 for p in points)
        syy = sum((p[1] - my) ** 2 for p in points)
        sxy = sum((p[0] - mx) * EAST * (p[1] - my) for p in points)
        angle = math.atan2(2 * sxy, sxx - syy) / 2 if points else 0.0
        ux, uy = math.cos(angle), math.sin(angle)
        # Point the axis southwards (or eastwards when the street is level).
        if (uy > 0 and tall >= wide) or (ux < 0 and wide > tall):
            ux, uy = -ux, -uy
        for house in houses:
            if house['name'] == name:
                house['walk'] = (house['at'][0] - mx) * EAST * ux + (house['at'][1] - my) * uy


def main():
    target, traced_file = PUBLIC / 'shaydon-buildings.json', PUBLIC / 'cavi-buildings.json'
    data = json.loads(target.read_text(encoding='utf-8'))
    traced = json.loads(traced_file.read_text(encoding='utf-8'))
    removed = set(data.get('removed', []))
    fresh = data.get('numbering') != 'street'
    rings = by_street.decode(data)
    count = len(rings)
    number = [0] * count if fresh else data['number'] + [0] * (count - len(data['number']))
    street = [-1] * count if fresh else data['street'] + [-1] * (count - len(data['street']))
    letter = {} if fresh else data.get('letter', {})
    known = [] if fresh else data['streets']

    houses = []
    for i, ring in enumerate(rings):
        if i in removed:
            number[i], street[i] = 0, -1
            continue
        given = known[street[i]] if number[i] else ''
        houses.append({'ms': i, 'at': middle(ring), 'number': number[i], 'given': given, 'letter': letter.get(str(i), '')})
    for entry in traced['buildings']:
        if fresh:
            entry.pop('number', None)
            entry.pop('street', None)
        # Every plain house of Cavi's own; schools are named, workshops have a style.
        if entry.get('name') or entry.get('style'):
            continue
        ring = entry['geometry']['coordinates'][0][:-1]
        if area_sqm(ring) > LARGEST_HOUSE_SQM:
            continue
        given = '' if fresh else str(entry.get('number', ''))
        digits = ''.join(c for c in given if c.isdigit())
        houses.append({'entry': entry, 'at': middle(ring), 'number': int(digits or 0), 'letter': given[len(digits):],
                       'given': entry['street'] if digits else ''})

    lay_on_streets(houses)
    for house in houses:
        if house['number']:
            house['name'] = house['given']
    later = 0
    for name in sorted({h['name'] for h in houses}):
        members = [h for h in houses if h['name'] == name]
        done = [h for h in members if h['number']]
        waiting = sorted((h for h in members if not h['number']), key=lambda h: h['walk'])
        if not done:
            for n, house in enumerate(waiting, start=1):
                house['number'] = n
            continue
        for house in waiting:
            near = min(done, key=lambda h: math.hypot((h['at'][0] - house['at'][0]) * EAST, h['at'][1] - house['at'][1]))
            taken = {h['letter'] for h in done if h['number'] == near['number']}
            house['letter'] = next(a + b for a in [''] + list(LETTERS) for b in LETTERS if a + b not in taken)
            house['number'] = near['number']
            done.append(house)
            later += 1

    names = sorted({h['name'] for h in houses})

    slots = {name: slot for slot, name in enumerate(names)}
    for house in houses:
        house['slot'] = slots[house['name']]
    letter = {}
    for house in houses:
        if 'ms' in house:
            number[house['ms']], street[house['ms']] = house['number'], house['slot']
            if house['letter']:
                letter[str(house['ms'])] = house['letter']
        else:
            house['entry']['number'] = f"{house['number']}{house['letter']}" if house['letter'] else house['number']
            house['entry']['street'] = house['name']
    data.pop('mahallas', None)
    data.update({'number': number, 'street': street, 'streets': names, 'numbering': 'street', 'letter': letter})
    target.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    # Kept in its own layout, so the difference in git is only what changed.
    before = traced_file.read_bytes().decode('utf-8')
    text = json.dumps(traced, ensure_ascii=False, indent=1)
    if '\r\n' in before:
        text = text.replace('\n', '\r\n')
    traced_file.write_bytes((text + before[len(before.rstrip()):]).encode('utf-8'))
    sizes = [sum(1 for h in houses if h['slot'] == slot) for slot in range(len(names))]
    print(f'{len(houses)} houses on {len(names)} streets, {min(sizes)}-{max(sizes)} each; lettered as later additions: {later}')


if __name__ == '__main__':
    main()
