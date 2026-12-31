"""Reproducible offline city index; source data retained with hashes, no runtime web geocoding."""
from pathlib import Path
import urllib.request,zipfile,io,json,hashlib,datetime
root=Path('src/features/world-map/runtime/geographic-data/gazetteer');raw=Path('artifacts/refinement-oct12-evening/geonames');raw.mkdir(parents=True,exist_ok=True)
def download(name):
 data=urllib.request.urlopen('https://download.geonames.org/export/dump/'+name,timeout=35).read();(raw/name).write_bytes(data);return data
cities=download('cities15000.zip');info=download('countryInfo.txt');readme=download('readme.txt');admins=download('admin1CodesASCII.txt')
countries={row.split('\t')[0]:row.split('\t')[4] for row in info.decode().splitlines() if row and not row.startswith('#')};regions={r.split('\t')[0]:r.split('\t')[2] for r in admins.decode().splitlines() if r}
rows=[]
for line in zipfile.ZipFile(io.BytesIO(cities)).read('cities15000.txt').decode().splitlines():
 r=line.split('\t');population=int(r[14] or 0)
 # Cities, national capitals and first-order administrative seats; no neighbourhood proxies.
 if r[7] not in ['PPL','PPLA','PPLC','PPLA2','PPLA3','PPLA4']:continue
 names=list(dict.fromkeys([r[1],r[2]]));rows.append([int(r[0]),names,round(float(r[4]),5),round(float(r[5]),5),r[8],regions.get(r[8]+'.'+r[10],''),population])
(root/'cities.json').write_text(json.dumps(rows,ensure_ascii=False,separators=(',',':')))
(root/'countries.json').write_text(json.dumps(countries,ensure_ascii=False,separators=(',',':')))
# Retain separately sourced Natural Earth and GeoNames extensions on refresh.
provenance = root/'PROVENANCE.md'
extensions = provenance.read_text().partition('\n## ') if provenance.exists() else ('','','')
provenance.write_text('# Offline city gazetteer\n\nSource: [GeoNames](https://download.geonames.org/export/dump/), CC BY 4.0. WGS84 populated-place points are representative city coordinates, not reported incident locations or geographic boundaries.\n\nCaptured '+datetime.datetime.now(datetime.timezone.utc).isoformat()+'. Runtime does not fetch or infer a missing city. Original ZIP/TXT captures are preserved in artifacts/refinement-oct12-evening/geonames.\n\n'+json.dumps({name:hashlib.sha256((raw/name).read_bytes()).hexdigest() for name in ['cities15000.zip','countryInfo.txt','admin1CodesASCII.txt','readme.txt']},indent=2)+'\n\nFields: GeoNames ID, native/ASCII names, latitude, longitude, ISO country, administrative region, population. PPL/PPLA/PPLC variants retained; neighbourhood proxies excluded. Population is used only to identify dominant well-known homonyms with explicit location syntax, never evidence of an event.\n' + extensions[1] + extensions[2])
(root/'LICENSE-README.txt').write_text('\n'.join(line.rstrip() for line in readme.decode().splitlines()).rstrip()+'\n');print({'cities':len(rows),'countries':len(countries),'bytes':(root/'cities.json').stat().st_size})
