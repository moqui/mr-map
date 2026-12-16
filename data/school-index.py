"""Build the offline school name and address index from the state directory."""
import json, urllib.request, urllib.parse, pathlib
base='https://services1.arcgis.com/99lidPhWCzftIe9K/arcgis/rest/services/Schools_PreKto12/FeatureServer/0/query'
params=dict(f='json',outSR=4326,where='1=1',outFields='SchoolName,Address,City,State,SchoolID')
with urllib.request.urlopen(base+'?'+urllib.parse.urlencode(params),timeout=30) as response:
    source=json.load(response)
assert not source.get('exceededTransferLimit')
rows=[]
for entry in source['features']:
    a=entry['attributes']
    p=entry.get('geometry')
    if not p or not a['SchoolName']:continue
    rows.append([a['SchoolName'],'School',round(p['y'],6),round(p['x'],6),a['City'] or '',a['State'] or '',a['Address'] or ''])
assert len(rows)>1000
pathlib.Path(__file__).resolve().parents[1].joinpath('android/offline/schools.json').write_text(json.dumps(sorted(rows),separators=(',',':')))
