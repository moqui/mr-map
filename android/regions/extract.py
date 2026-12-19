"""Read selected Overture row groups into a release-specific local cache."""
import io,sys,requests,hashlib
from pathlib import Path
import pyarrow.parquet as pq
from requests.adapters import HTTPAdapter
session=requests.Session()
session.mount('https://',HTTPAdapter(max_retries=2))
from region import release, bounds as box
def fetch(url):
 r=session.get(url,timeout=35); r.raise_for_status(); return r.json()
def intersects(b):
 return b[0]<=box[2] and b[2]>=box[0] and b[1]<=box[3] and b[3]>=box[1]
class Remote(io.RawIOBase):
 def __init__(self,asset):
  self.url=asset['href']; self.size=asset['file:size']; self.pos=0
  self.cache=Path(hashlib.sha256(self.url.encode()).hexdigest()[:18]); self.cache.mkdir(exist_ok=True)
 def seekable(self):return True
 def readable(self):return True
 def tell(self):return self.pos
 def seek(self,n,whence=0):
  self.pos=[0,self.pos,self.size][whence]+n; return self.pos
 def read(self,n=-1):
  end=self.size if n<0 else min(self.size,self.pos+n)
  if end<=self.pos:return b''
  assert end-self.pos<70*1024*1024
  f=self.cache/f'{self.pos}-{end}'
  if not f.exists():
   r=session.get(self.url,headers={'Range':f'bytes={self.pos}-{end-1}'},timeout=45)
   r.raise_for_status()
   assert r.status_code==206 and len(r.content)==end-self.pos,(r.status_code,r.headers)
   f.write_bytes(r.content)
  self.pos=end;return f.read_bytes()
def collect(theme):
 c=fetch('https://stac.overturemaps.org/'+release+'/'+theme+'/collection.json')
 items=[i['href'] for i in c['links'] if i['rel']=='item']
 boxes=c['extent']['spatial']['bbox']
 assert len(boxes)==len(items)+1
 for url,b in zip(items,boxes[1:]):
  if not intersects(b):continue
  item=fetch(url)
  if not intersects(item['bbox']):continue
  print(theme,url,flush=True)
  f=pq.ParquetFile(Remote(item['assets']['aws']))
  print(f.schema_arrow.names,flush=True)
  for i in range(f.num_row_groups):
   g=f.metadata.row_group(i)
   bounds={g.column(j).path_in_schema:g.column(j).statistics for j in range(g.num_columns) if g.column(j).path_in_schema.startswith('bbox.')}
   if not intersects([bounds['bbox.xmin'].min,bounds['bbox.ymin'].min,bounds['bbox.xmax'].max,bounds['bbox.ymax'].max]):continue
   dest=Path(theme.split('/')[1]+url.split('/')[-2]+'-'+str(i)+'.parquet')
   if dest.exists():continue
   cols={'base/water':['bbox','geometry','class','subtype','is_intermittent','names.primary','sources'],'base/land_use':['bbox','geometry','class','names.primary','sources'],'transportation/segment':['id','geometry','bbox','names.primary','connectors','class','subclass','road_surface','subtype','access_restrictions','prohibited_transitions','sources','road_flags'],'addresses/address':['geometry','bbox','street','number','unit','postcode','postal_city','address_levels','country','sources'],'places/place':['geometry','bbox','names.primary','basic_category','sources','brand','taxonomy','addresses','phones','websites','socials','confidence'],'buildings/building':['geometry','bbox','sources']}[theme]
   tab=f.read_row_group(i,columns=cols,use_threads=False)
   import pyarrow as pa
   filtered=tab.filter(pa.array([intersects([p[k] for k in ['xmin','ymin','xmax','ymax']]) for p in tab['bbox'].to_pylist()]))
   print(dest,len(filtered),flush=True)
   temp=dest.with_suffix('.partial')
   pq.write_table(filtered,temp)
   temp.replace(dest)
failed = []
for t in sys.argv[1:]:
 try:collect(t)
 except Exception:
  import traceback
  traceback.print_exc()
  failed.append(t)
if failed:
 raise SystemExit("Incomplete extracts: " + ", ".join(failed))
