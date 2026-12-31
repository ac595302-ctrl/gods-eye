"""Build offline GeoNames paths for the pinned city catalogue. CC BY 4.0.
Run at the project root. This reads the public dump only, never an app profile.
Review input hashes, coverage and the resolver version before replacing a snapshot.
"""
import hashlib
import io
import json
from pathlib import Path
import urllib.request
import zipfile

root = Path('src/features/world-map/runtime/geographic-data/gazetteer')


def fetch(name):
    with urllib.request.urlopen('https://download.geonames.org/export/dump/' + name, timeout=25) as response:
        data = response.read(8_000_001)
        if len(data) > 8_000_000:
            raise ValueError('Unexpected dump size')
        print(name, response.headers.get('Last-Modified'), hashlib.sha256(data).hexdigest())
        return data


def lines(name):
    return (line.split('\t') for line in fetch(name).decode().splitlines() if line and not line.startswith('#'))


def save(name, data):
    output = root / name
    output.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
    print(name, output.stat().st_size)


def subdivisions(name):
    return {r[0]: (int(r[3]), r[1]) for r in lines(name) if len(r) >= 4 and r[3].isdigit() and r[1]}


catalogue = {row[0]: row[4] for row in json.loads((root / 'cities.json').read_text())}
isos = {r[0]: r[1] for r in lines('countryInfo.txt') if len(r[1]) == 3 and r[0] not in ('AN', 'CS')}
regions, districts = subdivisions('admin1CodesASCII.txt'), subdivisions('admin2Codes.txt')
# One-based area references. A region ends with the country code, a district with the region row.
parents, area_rows = {}, []
# Explicit, reviewed alternate spellings. Never use all GeoNames alternate
# names: that includes airports, historical names and common abbreviations.
spellings = {3553478: ['La Habana'], 3687238: ['Cartagena de Indias'], 2867714: ['München'],
             1850147: ['東京'], 1816670: ['北京'], 524901: ['Москва'], 360630: ['القاهرة'],
             1275339: ['मुंबई'], 1835848: ['서울'], 703448: ['Київ']}
aliases, by_id, region_count, district_count = {}, {}, set(), set()
cities = zipfile.ZipFile(io.BytesIO(fetch('cities15000.zip')))
with cities.open('cities15000.txt') as source:
    for line in source:
        r = line.decode().split('\t')
        key, country = int(r[0]), r[8]
        if catalogue.get(key) != country or country not in isos or r[6] != 'P':
            continue
        names = [name for name in spellings.get(key, []) if name in r[3].split(',') and name not in r[1:3]]
        if names:
            aliases[key] = names
        code = country + '.' + r[10]
        if not r[10] or r[10] == '00' or code not in regions:
            continue
        if code not in parents:
            area_rows.append([*regions[code], country])
            parents[code] = len(area_rows)
        parent = parents[code]
        region_count.add(code)
        second = code + '.' + r[11]
        if r[11] and second in districts:
            if second not in parents:
                area_rows.append([*districts[second], parent])
                parents[second] = len(area_rows)
            parent = parents[second]
            district_count.add(second)
        by_id[key] = parent

# Unparsed strings in the lazy city module can stay there after the
# releasable index closes without pinning a second graph of records.
save('countryCodes.json', isos)
save('cityParents.json', {
    'areas': json.dumps(area_rows, ensure_ascii=False, separators=(',', ':')),
    'parents': json.dumps(by_id, separators=(',', ':')),
    'aliases': aliases,
})
print(len(catalogue), len(by_id), len(region_count), len(district_count), aliases)
for key in (3553478, 3557689, 3687238, 5368361, 2520058, 3882428):
    row = area_rows[by_id[key] - 1]
    print(key, row, area_rows[row[2] - 1] if isinstance(row[2], int) else '')
