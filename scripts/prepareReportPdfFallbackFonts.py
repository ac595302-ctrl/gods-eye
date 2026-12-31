"""Prepare licensed static Noto fonts from pinned upstream files; never runs in app/CI."""
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from pathlib import Path
import urllib.request, urllib.parse, hashlib, json, argparse
REVISION='66928797f271fed5ee428544e7229685e2d90127'
root=Path('public/fonts/noto-pdf'); root.mkdir(parents=True,exist_ok=True)
raw=Path('artifacts/refinement-oct12-report/font-source'); raw.mkdir(parents=True,exist_ok=True)
parser=argparse.ArgumentParser();parser.add_argument('--only',choices=['notosansjp','notosansarabic','notosanssc']);args=parser.parse_args()
records=[]
if args.only and (root/'PROVENANCE.md').exists():
    text=(root/'PROVENANCE.md').read_text();records=json.loads(text[text.index('[\n'):])
for folder,name,target,axes in [('notosansjp','NotoSansJP[wght].ttf','GodsEyeJapanese.ttf',{'wght':400}),('notosansarabic','NotoSansArabic[wdth,wght].ttf','GodsEyeArabic.ttf',{'wdth':100,'wght':400}),('notosanssc','NotoSansSC[wght].ttf','GodsEyeChinese.ttf',{'wght':400})]:
    if args.only and folder!=args.only: continue
    base='https://raw.githubusercontent.com/google/fonts/'+REVISION+'/ofl/'+folder+'/'
    data=urllib.request.urlopen(base+urllib.parse.quote(name),timeout=30).read(); (raw/name).write_bytes(data)
    license=urllib.request.urlopen(base+'OFL.txt',timeout=30).read(); (root/(folder+'-OFL.txt')).write_bytes(license)
    font=instantiateVariableFont(TTFont(raw/name),axes,inplace=True);font.recalcTimestamp=False;font.save(root/target)
    saved=(root/target).read_bytes()
    records=[record for record in records if record['file']!=target]
    records.append({'file':target,'upstream':base+urllib.parse.quote(name),'upstreamSha256':hashlib.sha256(data).hexdigest(),'sha256':hashlib.sha256(saved).hexdigest(),'bytes':len(saved),'operation':'Static instance at '+str(axes)+', full outlines and glyph coverage preserved'})
(root/'PROVENANCE.md').write_text('# Noto publication fallback fonts\n\nSource: Google Fonts, pinned revision '+REVISION+'. Licensed under SIL OFL 1.1; see included licenses. Static weight/width instances generated with fontTools; original Noto family names are retained. These fonts are loaded only for scripts absent from Source Serif.\n\n'+json.dumps(records,indent=2)+'\n')
print(json.dumps(records,indent=2))
