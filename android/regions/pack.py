"""Compile the regional map from the local Overture extracts."""
import glob
import json
import sys
from collections import Counter
from pathlib import Path

import pyarrow.parquet as pq
from shapely import box, from_wkb
from pyproj import Geod
from itertools import accumulate
from bisect import bisect_left

geod = Geod(ellps="WGS84")

def split_edges(line, links):
    # Overture measures connector fractions on the ellipsoid. Match original vertices.
    coords = list(line.coords)
    distances = list(accumulate(geod.line_lengths(*line.xy), initial=0))
    def vertex(fraction):
        target = fraction*distances[-1]
        i = min(len(coords)-1,bisect_left(distances,target))
        if i and target-distances[i-1] < distances[i]-target:
            i -= 1
        return i if abs(distances[i]-target) < 0.5 else None
    for a,b in zip(links,links[1:]):
        i,j=vertex(a['at']),vertex(b['at'])
        if i is not None and j is not None and i<j:
            yield a,b,type(line)(coords[i:j+1])


from region import region as metadata, custom, bounds, west, north, scale, release
region = box(*bounds)
def points(line):
    return [[round((x-west)*scale, 1), round((north-y)*111110, 1)] for x,y,*_ in line.coords]

def records(name):
    files = sorted(glob.glob(name+'*.parquet'))
    if not files and custom and name in ('water','land_use','building','address','place'):
        return
    if not files:
        raise ValueError('Missing extract for '+name)
    for path in files:
        for row in pq.read_table(path).to_pylist():
            geom = from_wkb(row['geometry'])
            if region.intersects(geom):
                yield row, geom

result = {'release':release, 'land':[], 'roads':[], 'edges':[], 'places':[]}

def details(r):
    """Business details as android/offline/places.js details(): brand, category words, address, phone, website, socials."""
    out, brand, tax = {}, r.get('brand') or {}, r.get('taxonomy') or {}
    if (brand.get('names') or {}).get('primary'): out['b'] = brand['names']['primary'][:80]
    if brand.get('wikidata'): out['w'] = brand['wikidata'][:20]
    words = list(dict.fromkeys(w.replace('_',' ') for w in [*(tax.get('hierarchy') or []), tax.get('primary'), r.get('basic_category')] if w))
    if words: out['c'] = ' '.join(words)[:200]
    a = (r.get('addresses') or [{}])[0] or {}
    for key, field, size in (('a','freeform',120),('l','locality',60),('r','region',10),('n','country',4),('o','postcode',12)):
        if a.get(field): out[key] = a[field][:size]
    phone = next((p for p in r.get('phones') or [] if p), '')
    web = next((w for w in r.get('websites') or [] if w), '')
    if 5 <= len(phone) <= 24: out['p'] = phone
    if web.startswith(('http://','https://')) and ' ' not in web: out['u'] = web[:200]
    socials = [u[:200] for u in r.get('socials') or [] if u and u.startswith('https://')][:3]
    if socials: out['s'] = socials
    if isinstance(r.get('confidence'), float): out['f'] = round(r['confidence'], 2)
    return out
# The water kinds of android/offline/download.js waterKind.
WATER_KINDS = {'spring':'spring','hot_spring':'hot spring','stream':'stream','river':'river','lake':'lake','oxbow':'lake',
    'lagoon':'lake','pond':'pond','reservoir':'reservoir','basin':'reservoir','water_storage':'reservoir','waterfall':'waterfall',
    'canal':'canal','ditch':'ditch','drain':'drain','water':'water'}
POINT_WATER = {'spring','seasonal spring','hot spring','waterfall'}
def water_kind(r):
    if r.get('subtype') in ('ocean','human_made','wastewater'): return None
    kind = WATER_KINDS.get(r.get('class')) or WATER_KINDS.get(r.get('subtype'))
    if kind and r.get('is_intermittent') and kind in ('stream','river','spring','lake','pond'): kind = 'seasonal ' + kind
    return kind
if custom:
    if metadata.get("includeAddresses") and not metadata.get("networkOnly"):
        notices = (Path(__file__).resolve().parents[1]/"offline/credits.txt").read_text()
        metadata["credits"] += "\nPlaces\n" + notices.split("\nPlaces\n",1)[1]
    result["region"] = {"name":metadata["name"], "bounds":bounds, "scale":scale, "credits":metadata["credits"]}
network_only = metadata.get('networkOnly', False)
for theme in ([] if network_only else ['land_use','water','building']):
    for r,g in records(theme):
        typ = r.get('class')
        if theme == 'land_use' and typ not in ['park','garden','grass','flowerbed','plaza','pedestrian']: continue
        key = 'square' if typ in ['plaza','pedestrian'] else theme
        kind = water_kind(r) if theme == 'water' else None
        name = (r.get('names') or {}).get('primary') if isinstance(r.get('names'), dict) else r.get('names.primary')
        area = g.intersection(region).simplify(.000008)
        for part in getattr(area,'geoms',[area]):
            if part.geom_type == 'Polygon':
                result['land'].append([key,points(part.exterior),*[points(h) for h in part.interiors]])
            elif part.geom_type == 'LineString' and kind:
                result.setdefault('waterways', []).append([kind, name or '', points(part)])
            elif part.geom_type == 'Point' and kind and (name or kind in POINT_WATER):
                x, y = points(part)[0]
                result['places'].append([name or kind.capitalize(), kind, x, y])
        # As android/offline/download.js: named water is searchable by its kind.
        if kind and name and not area.is_empty and g.geom_type != 'Point':
            x, y = points(area.representative_point())[0]
            result['places'].append([name, kind, x, y])

# Organic Maps' pedestrian classes (routing_common/pedestrian_model.cpp, AllAllowed), in Overture names.
WALK_CLASSES = {'footway','pedestrian','path','track','living_street','service','unclassified','residential',
    'tertiary','unknown','cycleway','secondary','steps','primary','trunk','bridleway'}
def surface(r):
    best, span = '', -1
    for s in r.get('road_surface') or []:
        a, b = s.get('between') or [0, 1]
        if b-a > span and s.get('value'):
            best, span = s['value'], b-a
    return best

nodes={}
def node(item):
    return nodes.setdefault(item['connector_id'],len(nodes))
w0,s0,e0,n0 = bounds
reach = box(w0-2500/scale, s0-2500/111110, e0+2500/scale, n0+2500/111110)
inner = box(w0+300/scale, s0+300/111110, e0-300/scale, n0-300/111110)
named = set()
result['connectors'] = []
def connect(item, xy):
    from shapely import Point
    i = node(item)
    if i not in named and not inner.contains(Point(*xy[:2])) and len(item['connector_id']) <= 64:
        named.add(i)
        result['connectors'].append([i, item['connector_id']])
    return i
for r,line in records('segment'):
    if r['subtype'] != 'road' or line.geom_type!='LineString': continue
    name=(r['names'] or {}).get('primary') or ''
    result['roads'].append([r['class'],name,points(line)])
    # The same walking rules as android/offline/download.js: every class a person may walk, after access rules.
    permit = any(
        rule['access_type'] in ('allowed','designated') and not rule.get('between')
        and 'foot' in ((rule['when'] or {}).get('mode') or [])
        and not any(value for key,value in (rule['when'] or {}).items() if key!='mode')
        for rule in r['access_restrictions'] or [])
    if not permit and (r['class'] or 'unknown') not in WALK_CLASSES:continue
    if any('is_indoor' in f['values'] for f in r['road_flags'] or []):continue
    directions={'forward','backward'}
    for rule in r['access_restrictions'] or []:
        when=rule['when'] or {}
        if set(when.get('using') or []) & {'at_destination','as_customer'}:continue
        if rule['access_type']=='denied' and (not when.get('mode') or 'foot' in when.get('mode')):
            if when.get('heading'): directions.discard(when.get('heading'))
            else: directions.clear()
    if not directions: continue
    links=sorted(r['connectors'] or [],key=lambda c:c['at'])
    for a,b,part in split_edges(line,links):
        # As android/offline/download.js: keep up to 2.5 km past the edge and name border connectors.
        if not reach.covers(part):continue
        result['edges'].append([connect(a,part.coords[0]),connect(b,part.coords[-1]),int('forward' in directions)+2*int('backward' in directions),name or r['class'],points(part),
            [r['class'] or 'unknown',r.get('subclass') or '',surface(r)]])

seen=set()
if custom:
    for kind,name,shape in result['roads']:
        if not name: continue
        x,y = shape[len(shape)//2]
        if not (0 <= x <= (bounds[2]-west)*scale and 0 <= y <= (north-bounds[1])*111110): continue
        key=(name.casefold(),int(x/300),int(y/300))
        if key in seen: continue
        seen.add(key)
        result['places'].append([name, 'Path' if kind in ('footway','path','cycleway','track','bridleway') else 'Road',x,y])
    seen.clear()
themes = ['address','place'] if not network_only else (['address'] if metadata.get('includeAddresses') else [])
for theme in themes:
    for r,g in records(theme):
        x,y=points(g)[0]
        if theme=='address':
            if metadata.get('includeAddresses') and (not r.get("sources") or any(
                s.get("license")!="LicenseRef-Public-Domain-US" or s.get("dataset")!="National Address Database"
                for s in r["sources"])):
                raise ValueError("Review address sources before adding them to this transport extract")
            title=' '.join(filter(None,[(r['street'] or '').title(),r['number'],r['unit']]))
            category='Address'
        else:
            title=(r['names'] or {}).get('primary')
            category=(r['basic_category'] or 'Place').replace('_',' ').capitalize()
        if not title or (title.casefold(),x,y) in seen:continue
        seen.add((title.casefold(),x,y))
        place=[title,category,x,y]
        if theme=='place' and (extra:=details(r)):
            place.append(extra)
        if theme=='address' and 'postcode' in r:
            levels=[v.get('value') or '' for v in r.get('address_levels') or []]
            place.append([r.get('street') or '',r.get('number') or '',r.get('unit') or '',
                          r.get('postal_city') or (levels[-1] if len(levels)>1 else ''),
                          levels[0] if levels else '',r.get('postcode') or '',r.get('country') or ''])
        result['places'].append(place)
# OpenStreetMap opening hours (ODbL) for the phone to join by distance and name: region.json "hours" names an
# Overpass JSON file, for example the answer to [out:json];nwr["opening_hours"]["name"](S,W,N,E);out center tags;
if custom and metadata.get('hours'):
    for e in json.loads(Path(metadata['hours']).read_text()).get('elements', []):
        tags, at = e.get('tags') or {}, e.get('center') or e
        if not tags.get('name') or not tags.get('opening_hours') or 'lat' not in at: continue
        if not (west <= at['lon'] <= east and south <= at['lat'] <= north): continue
        x, y = round((at['lon']-west)*scale, 1), round((north-at['lat'])*111110, 1)
        result.setdefault('hours', []).append([tags['name'][:200], x, y, tags['opening_hours'][:400], (tags.get('brand') or '')[:200]])
if custom and metadata.get('timeZone'):
    result['region']['timeZone'] = metadata['timeZone']
print({k:len(v) for k,v in result.items()},Counter(p[1] for p in result['places']).most_common(4))
if not result['edges'] or not result['places']:
    raise ValueError('No walking graph or search entries in this area')
Path(sys.argv[1]).write_text(json.dumps(result,ensure_ascii=False,separators=(',',':')))
