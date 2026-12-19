// Only the visible Overture tiles pass through the native range reader. Keep trip packs separate.
window.streetStream=(()=>{
    const maxBytes=250*1024*1024;
    let database;
    function store(mode,operation){
        database??=new Promise((resolve,reject)=>{
            const req=indexedDB.open("map.browse",1);
            req.onupgradeneeded=()=>req.result.createObjectStore("tiles").createIndex("age","age");
            req.onerror=()=>reject(req.error);
            req.onsuccess=()=>resolve(req.result);
        });
        return database.then(db=>new Promise((resolve,reject)=>{
            const tx=db.transaction("tiles",mode);
            const result=operation(tx.objectStore("tiles"));
            tx.oncomplete=()=>resolve(result?.result);
            tx.onabort=()=>reject(tx.error);
        }));
    }
    function save(key,bytes){
        return store("readwrite",table=>{
            const previous=table.get(key),count=table.get("size");
            count.onsuccess=()=>{
                let total=(count.result||0)+bytes.byteLength-(previous.result?.bytes?.byteLength||0);
                table.put({age:Date.now(),bytes},key);
                if(total<=maxBytes){table.put(total,"size");return;}
                const oldest=table.index("age").openCursor();
                oldest.onsuccess=()=>{
                    const cursor=oldest.result;
                    if(!cursor || total<=maxBytes){table.put(total,"size");return;}
                    total-=cursor.value.bytes.byteLength;
                    cursor.delete();cursor.continue();
                };
            };
        });
    }
    function archive(theme,read){
        const url="https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/"+areaDownload.release+"/"+theme+".pmtiles";
        return new vectorMaps.PMTiles({getKey:()=>url,async getBytes(offset,length){
            if(length>16777216)throw Error("Tile too large");
            const data=new Uint8Array(length);
            for(let i=0;i<length;i+=2097152){
                const end=Math.min(length,i+2097152);
                const r=await read(url,offset+i,offset+end);
                if(r.status!==206)throw Error("Tile server unavailable");
                if(r.bytes){
                    if(r.bytes.byteLength!==end-i)throw Error("Incomplete tile");
                    data.set(r.bytes,i);
                    continue;
                }
                const chunk=atob(r.bodyBase64);
                if(chunk.length!==end-i)throw Error("Incomplete tile");
                for(let j=0;j<chunk.length;j++)data[i+j]=chunk.charCodeAt(j);
            }
            return {data:data.buffer};
        }});
    }
    const lon=(x,n)=>x/n*360-180;
    const lat=(y,n)=>Math.atan(Math.sinh(Math.PI*(1-2*y/n)))*180/Math.PI;
    const tileY=(v,n)=>(1-Math.asinh(Math.tan(Math.min(85.0511,Math.max(-85.0511,v))*Math.PI/180))/Math.PI)*n/2;
    function visible([west,south,east,north],w){
        const tiles=[];
        for(const theme of ["transportation","base"]){
            const max=theme==="base"?13:14;
            const z=Math.min(max,Math.max(0,Math.round(Math.log2(w*360/((east-west)*360)))));
            if(theme==="transportation" && z<4)continue;
            const n=2**z;
            const left=Math.floor((west+180)*n/360),right=Math.floor((east+180)*n/360);
            const top=Math.floor(tileY(north,n)),bottom=Math.floor(tileY(south,n));
            for(let x=Math.max(0,left);x<=Math.min(n-1,right);x++)for(let y=top;y<=bottom;y++){
                const key=[areaDownload.release,theme,z,x,y].join("/");
                tiles.push({theme,z,x,y,n,key,rank:Math.hypot(x-(left+right)/2,y-(top+bottom)/2)});
            }
        }
        return tiles.sort((a,b)=>a.rank-b.rank).slice(0,32);
    }
    function parse(bytes,tile){
        const layers=vectorMaps.decode(bytes),shapes=[];
        for(const name of ["land_use","water","segment","infrastructure"]){
            const layer=layers[name];if(!layer)continue;
            for(let i=0;i<layer.length;i++){
                const f=layer.feature(i),p=f.properties;
                // Springs, waterfalls and drinking water are points. Keep them for drawing and water search.
                const water=(name==="water" || name==="infrastructure") && areaDownload.waterKind(name==="water"?"base/water":"base/infrastructure",p);
                if(f.type===1 && water && ["spring","seasonal spring","hot spring","waterfall","drinking water"].includes(water)){
                    const pt=f.loadGeometry()[0]?.[0];
                    if(pt)shapes.push({kind:"waterpoint",cls:water,label:p["@name"]||water[0].toUpperCase()+water.slice(1),
                        points:[[lat(tile.y+pt.y/f.extent,tile.n),lon(tile.x+pt.x/f.extent,tile.n)]]});
                    continue;
                }
                if(name==="infrastructure")continue;
                if(name==="land_use" && !["park","grass","garden","forest"].includes(p.class))continue;
                if(name==="segment" && p.subtype && p.subtype!=="road")continue;
                const major=["motorway","trunk","primary","secondary","tertiary"].includes(p.class);
                // Generalized transportation lines often have no class at regional zooms.
                if(f.type===1 || (name==="land_use" && f.type!==3))continue;
                const trail=["path","footway","track","bridleway","steps","cycleway","pedestrian"].includes(p.class);
                const kind=name==="segment"?(major?"main":trail?"trail":"road"):name==="water" && f.type===2?"river":name;
                const rings=[];
                for(const path of f.loadGeometry()){
                    if(path.length<2)continue;
                    const points=path.map(pt=>[lat(tile.y+pt.y/f.extent,tile.n),lon(tile.x+pt.x/f.extent,tile.n)]);
                    if(f.type===3)rings.push(points);
                    else shapes.push({kind,points,label:p["@name"],cls:kind==="river"?water||"stream":p.class});
                }
                if(rings.length)shapes.push({kind,points:rings[0],holes:rings.slice(1)});
            }
        }
        return shapes;
    }
    function searchTiles([west,south,east,north],theme){
        const n=16384, left=Math.max(0,Math.floor((west+180)*n/360)),right=Math.min(n-1,Math.floor((east+180)*n/360));
        const top=Math.max(0,Math.floor(tileY(north,n))),bottom=Math.min(n-1,Math.floor(tileY(south,n)));
        const tiles=[],keys=new Set();
        function add(x,y){
            const key=[areaDownload.release,theme,14,x,y].join("/");
            if(keys.has(key) || x<left || x>right || y<top || y>bottom)return;
            keys.add(key);tiles.push({x,y,n,key});
        }
        if((right-left+1)*(bottom-top+1)>64){
            // Place tiles only exist at z14. Spread a bounded request budget across the view.
            if(theme!=="places")return null;
            tiles.partial=true;
            const cities=window.locationOverview?.within?.([west,south,east,north])||[];
            for(const [lon,lat] of cities){
                add(Math.floor((lon+180)*n/360),Math.floor(tileY(lat,n)));
                if(tiles.length>=20)break;
            }
            for(let i=0;i<6;i++)for(let j=0;j<6;j++)
                add(Math.floor(left+(right-left+1)*(i+.5)/6),Math.floor(top+(bottom-top+1)*(j+.5)/6));
            add(Math.floor((left+right)/2),Math.floor((top+bottom)/2));
            tiles.cached=async()=>{
                for(const prefix of await prefixes(theme))
                for(const source of [()=>store("readonly",s=>s.getAllKeys(IDBKeyRange.bound(prefix,prefix+"\uffff"))),()=>offline("tiles","readonly",s=>s.getAllKeys(IDBKeyRange.bound(prefix,prefix+"\uffff")))]){
                    const rows=await source();
                    for(const key of rows){
                        const [, , ,x,y]=key.split("/");
                        add(+x,+y);
                        if(tiles.length>=320)return;
                    }
                }
            };
        }else for(let x=left;x<=right;x++)for(let y=top;y<=bottom;y++)add(x,y);
        return tiles.sort((a,b)=>Math.hypot(a.x-(left+right)/2,a.y-(top+bottom)/2)-Math.hypot(b.x-(left+right)/2,b.y-(top+bottom)/2));
    }
    // The z14 tiles of `bounds`, nearest to its center first, less those in `done`. With `stored`, only the tiles
    // on the device (installed sections and the browsing cache), for squares too large to read from the network.
    async function nearTiles([west,south,east,north],theme,done=new Set(),stored=false){
        const n=16384,left=Math.max(0,Math.floor((west+180)*n/360)),right=Math.min(n-1,Math.floor((east+180)*n/360));
        const top=Math.max(0,Math.floor(tileY(north,n))),bottom=Math.min(n-1,Math.floor(tileY(south,n)));
        const cx=(left+right)/2,cy=(top+bottom)/2,tiles=[],keys=new Set();
        const add=(x,y)=>{
            const key=[areaDownload.release,theme,14,x,y].join("/");
            if(x<left || x>right || y<top || y>bottom || keys.has(key) || done.has(key))return;
            keys.add(key);tiles.push({x,y,n,key});
        };
        if(stored){
            for(const prefix of await prefixes(theme))
            for(const source of [()=>store("readonly",t=>t.getAllKeys(IDBKeyRange.bound(prefix,prefix+"\uffff"))),()=>offline("tiles","readonly",t=>t.getAllKeys(IDBKeyRange.bound(prefix,prefix+"\uffff")))]){
                try{for(const key of await source()||[]){const [, , ,x,y]=String(key).split("/");add(+x,+y);}}catch(_){}
            }
        }else if((right-left+1)*(bottom-top+1)<=400)for(let x=left;x<=right;x++)for(let y=top;y<=bottom;y++)add(x,y);
        return tiles.sort((a,b)=>Math.hypot(a.x-cx,a.y-cy)-Math.hypot(b.x-cx,b.y-cy));
    }
    function searchPoints(bytes,tile,theme,project,box){
        const address=theme==="addresses",layer=vectorMaps.decode(bytes)[address?"address":"place"],places=[];
        for(let i=0;i<(layer?.length||0);i++){
            const f=layer.feature(i),p=f.properties,pt=f.loadGeometry()[0]?.[0];
            if(!pt || f.type!==1 || p.operating_status==="permanently_closed")continue;
            const [x,y]=project(lat(tile.y+pt.y/f.extent,tile.n),lon(tile.x+pt.x/f.extent,tile.n));
            if(x<box[0]||y<box[1]||x>box[2]||y>box[3])continue;
            if(address && p.street && p.number){
                let levels=[];
                try{levels=JSON.parse(p.address_levels||"[]")||[];}catch(_){}
                const tidy=window.placeSearch?.tidy||(v=>v);
                const fields=[tidy(p.street),p.number,p.unit,tidy(p.postal_city||(levels.length>1?levels.at(-1)?.value:"")),
                    levels[0]?.value,p.postcode,p.country].map(v=>String(v||""));
                places.push([fields.slice(0,3).filter(Boolean).join(" "),"Address",x,y,fields]);
            }else if(!address && p["@name"]){
                let address;
                try{address=JSON.parse(p.addresses||"[]")?.[0];}catch(_){}
                // Brand, category words, phone, website and socials go last, for the place card and the ranking.
                places.push([p["@name"],(p.basic_category||"Place").replaceAll("_"," "),x,y,null,
                    window.placeSearch?.tidy(address?.locality||"")??address?.locality??"",(address?.region||"").split("-").at(-1),
                    window.placeSearch?.tidy(address?.freeform||"")??address?.freeform??"",
                    ...(window.placeSearch?[window.placeSearch.details(p)]:[])]);
                for(const fields of areaDownload.venueAddresses(p.addresses))
                    places.push([p["@name"]+" · "+fields[1]+" "+fields[0],"Address",x,y,fields]);
            }
        }
        return places;
    }
    // Permanent regional tiles are independent of the bounded browsing cache.
    let offlineDB;
    function offline(table,mode,operation){
        offlineDB??=new Promise((resolve,reject)=>{
            const req=indexedDB.open("map.sections",1);
            req.onupgradeneeded=()=>{
                req.result.createObjectStore("sections");
                req.result.createObjectStore("tiles");
            };
            req.onerror=()=>reject(req.error);
            req.onsuccess=()=>resolve(req.result);
        });
        return offlineDB.then(db=>new Promise((resolve,reject)=>{
            const tx=db.transaction(table,mode),request=operation(tx.objectStore(table));
            tx.oncomplete=()=>resolve(request?.result);
            tx.onabort=()=>reject(tx.error);
        }));
    }
    const sections=()=>offline("sections","readonly",s=>s.getAll());
    // A record Chromium cannot read back (a large value whose file is gone) counts as missing, so a download
    // fetches it again and overwrites it, and the map streams it.
    const permanent=key=>offline("tiles","readonly",s=>s.get(key)).catch(()=>undefined);
    // Map updates (Organic Maps libs/storage/storage.cpp: an outdated map stays until its new version is complete).
    // A section downloaded from an older catalog release keeps its tiles under that release; reads fall back to them
    // until the update of that section is complete.
    let olderReleases=null;
    const older=()=>olderReleases??=sections().then(list=>[...new Set(list.filter(x=>x.release && x.release!==areaDownload.release && x.done===x.total)
        .map(x=>x.release))]).catch(()=>[]);
    const forget=()=>{olderReleases=null;};
    // The tile of `key` (a current-release key) on the device: this release's first, else an older release's.
    async function kept(key){
        const local=await permanent(key);
        if(local)return local;
        const current=areaDownload.release+"/";
        if(!String(key).startsWith(current))return undefined;
        for(const r of await older()){const old=await permanent(r+"/"+key.slice(current.length));if(old)return old;}
        return undefined;
    }
    // The key prefixes to list stored tiles of a theme: this release, then older ones.
    async function prefixes(theme){return [areaDownload.release,...await older()].map(r=>[r,theme,14,""].join("/"));}
    async function stored(key){
        const local=await kept(key);
        if(!local)return store("readonly",t=>t.get(key));
        if(!local.compressed)return local;
        const bytes=await new Response(new Blob([local.bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
        return {bytes};
    }
    function ranges([west,south,east,north]){
        const out=[];
        for(const theme of ["base","transportation","places","addresses"]){
            const max=theme==="base"?13:14;
            // World base tiles below z6 exceed 8 MB (z0 is 17 MB). The bundled overview draws those zooms.
            for(let z=theme==="base"?6:theme==="transportation"?4:14;z<=max;z++){
                const n=2**z, x=v=>Math.max(0,Math.min(n-1,Math.floor((v+180)*n/360)));
                const l=x(west),r=x(east),t=Math.max(0,Math.floor(tileY(north,n))),b=Math.min(n-1,Math.floor(tileY(south,n)));
                out.push({theme,z,l,t,width:r-l+1,count:(r-l+1)*(b-t+1)});
            }
        }
        return out;
    }
    function tileAt(ranges,offset){
        for(const {theme,z,l,t,width,count} of ranges){
            if(offset>=count){offset-=count;continue;}
            const x=l+offset%width,y=t+Math.floor(offset/width);
            return {theme,x,y,z,key:[areaDownload.release,theme,z,x,y].join("/")};
        }
    }
    async function install(section,read,progress,signal){
        const bins=ranges(section.bounds),id=section.id;
        const previous=await offline("sections","readonly",s=>s.get(id));
        if(outdated(previous))return update(previous,bins,read,progress,signal);
        // Resume only a plan with the same tiles. A changed plan starts again; shared tiles are reused.
        const state=previous?.release===areaDownload.release && JSON.stringify(previous.bounds)===JSON.stringify(section.bounds) && previous.total===bins.reduce((sum,b)=>sum+b.count,0)?previous:
            {...section,release:areaDownload.release,done:0,total:bins.reduce((sum,b)=>sum+b.count,0),bytes:0};
        const sources={};
        await offline("sections","readwrite",s=>s.put(state,id));
        while(state.done<state.total){
            if(signal.aborted)return;
            const batch=Array.from({length:Math.min(8,state.total-state.done)},(_,i)=>tileAt(bins,state.done+i));
            const writes=await Promise.allSettled(batch.map(async tile=>{
                const {key,theme,z,x,y}=tile;
                const kept=await permanent(key);
                if(kept?.owners.includes(id))return kept.bytes.byteLength;
                let item=kept;
                if(!item){
                    let bytes=(await store("readonly",s=>s.get(key)))?.bytes;
                    if(!bytes){
                        const pm=sources[theme]??=archive(theme,read);
                        bytes=(await pm.getZxy(z,x,y))?.data||new ArrayBuffer(0);
                    }
                    // Never count a skipped tile as a complete section.
                    if(bytes.byteLength>8388608)throw Error("Required map tile exceeds the device limit");
                    const compressed=bytes.byteLength>2048 && !!window.CompressionStream && !!window.DecompressionStream;
                    if(compressed)bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
                    item={bytes,compressed,owners:[]};
                }
                item.owners.push(id);
                await offline("tiles","readwrite",s=>s.put(item,key));
                return item.bytes.byteLength;
            }));
            const failure=writes.find(w=>w.status==="rejected");
            if(failure)throw failure.reason;
            for(const w of writes)state.bytes+=w.value;
            state.done+=batch.length;
            await offline("sections","readwrite",s=>s.put(state,id));
            progress(state);
        }
        if(section.elevation!==false && window.demReader)await installElevation(state,read,progress,signal);
        // A section that was not complete on an older release: its old tiles go once the new ones are in.
        if(previous?.release && previous.release!==state.release && complete(state))await dropRelease(id,previous.release);
        return state;
    }
    // An outdated section: the tiles of this release go in beside the old ones (state.update) and the section stays
    // complete on its old release. When all are in, it moves to this release and its old tiles go.
    async function update(state,bins,read,progress,signal){
        const id=state.id,total=bins.reduce((sum,b)=>sum+b.count,0);
        if(state.update?.release!==areaDownload.release || state.update.total!==total)state.update={release:areaDownload.release,done:0,total,bytes:0};
        const job=state.update,sources={};
        await offline("sections","readwrite",s=>s.put(state,id));
        while(job.done<job.total){
            if(signal.aborted)return state;
            const batch=Array.from({length:Math.min(8,job.total-job.done)},(_,i)=>tileAt(bins,job.done+i));
            const writes=await Promise.allSettled(batch.map(async({key,theme,z,x,y})=>{
                const have=await permanent(key);
                if(have?.owners.includes(id))return have.bytes.byteLength;
                let item=have;
                if(!item){
                    let bytes=(await store("readonly",s=>s.get(key)))?.bytes;
                    if(!bytes)bytes=(await (sources[theme]??=archive(theme,read)).getZxy(z,x,y))?.data||new ArrayBuffer(0);
                    if(bytes.byteLength>8388608)throw Error("Required map tile exceeds the device limit");
                    const compressed=bytes.byteLength>2048 && !!window.CompressionStream && !!window.DecompressionStream;
                    if(compressed)bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
                    item={bytes,compressed,owners:[]};
                }
                item.owners.push(id);
                await offline("tiles","readwrite",s=>s.put(item,key));
                return item.bytes.byteLength;
            }));
            const failure=writes.find(w=>w.status==="rejected");
            if(failure)throw failure.reason;
            for(const w of writes)job.bytes+=w.value;
            job.done+=batch.length;
            await offline("sections","readwrite",s=>s.put(state,id));
            progress(state);
        }
        const old=state.release;
        state.release=job.release;state.done=job.total;state.total=job.total;state.bytes=job.bytes;state.updatedAt=Date.now();delete state.update;
        await offline("sections","readwrite",s=>s.put(state,id));
        forget();
        await dropRelease(id,old);
        progress(state);
        return state;
    }
    // The tiles of one release that a section owns leave it; a tile no other section owns goes.
    async function dropRelease(id,release){
        if(!release || release===areaDownload.release)return;
        const keys=await offline("tiles","readonly",s=>s.getAllKeys(IDBKeyRange.bound(release+"/",release+"/\uffff")));
        for(let i=0;i<keys.length;i+=256){
            const found=await readTiles(keys.slice(i,i+256));
            await offline("tiles","readwrite",table=>{
                for(const [key,item] of found){
                    if(item===unreadable){table.delete(key);continue;}
                    if(!Array.isArray(item?.owners) || !item.owners.includes(id))continue;
                    item.owners=item.owners.filter(owner=>owner!==id);
                    if(item.owners.length)table.put(item,key);else table.delete(key);
                }
            });
        }
    }
    // Copernicus GLO-30 for the region, after its map tiles. Tiles are kept as the source stores them and shared
    // between regions like map tiles. Open sea has no source file and no tile.
    async function elevationPlan(bounds,read){
        return demReader.plan(bounds,read,async cell=>(await permanent("dem/"+cell+"/h"))?.header,
            async(cell,header)=>{
                const kept=await permanent("dem/"+cell+"/h");
                await offline("tiles","readwrite",s=>s.put({header,owners:kept?.owners||[]},"dem/"+cell+"/h"));
            });
    }
    async function installElevation(state,read,progress,signal){
        const id=state.id,plan=await elevationPlan(state.bounds,read);
        if(state.dem?.total!==plan.tiles.length)state.dem={done:0,total:plan.tiles.length,bytes:0,size:plan.bytes};
        for(const h of plan.headers){
            const key="dem/"+h.cell+"/h",kept=await permanent(key);
            if(kept && !kept.owners.includes(id)){kept.owners.push(id);await offline("tiles","readwrite",s=>s.put(kept,key));}
        }
        const headers=new Map(plan.headers.map(h=>[h.cell,h]));
        while(state.dem.done<state.dem.total){
            if(signal.aborted)return;
            const batch=plan.tiles.slice(state.dem.done,state.dem.done+4);
            const writes=await Promise.allSettled(batch.map(async t=>{
                const kept=await permanent(t.key);
                if(kept?.owners.includes(id))return kept.bytes.byteLength;
                let item=kept;
                if(!item){
                    const h=headers.get(t.cell),start=h.offsets[t.index];
                    const bytes=await demReader.bytes(read,h.url,start,start+h.counts[t.index]);
                    item={bytes:bytes?bytes.buffer:new ArrayBuffer(0),compressed:false,owners:[]};
                }
                item.owners.push(id);
                await offline("tiles","readwrite",s=>s.put(item,t.key));
                return item.bytes.byteLength;
            }));
            const failure=writes.find(w=>w.status==="rejected");
            if(failure)throw failure.reason;
            for(const w of writes)state.dem.bytes+=w.value;
            state.dem.done+=batch.length;
            await offline("sections","readwrite",s=>s.put(state,id));
            progress(state);
        }
    }
    // A routing map for one trip from z14 transportation tiles along the straight line between its ends.
    // Tiles come from the device first (regions, then the browsing cache), then from the network when allowed.
    // The tiles keep Overture's attributes: class, names, access, flags and connectors. Clipped pieces of one
    // segment meet at the same tile-grid points, so a shared grid point is a junction.
    function corridorTiles(start,end,km,band=null){
        const n=16384,[la1,lo1]=start,[la2,lo2]=end;
        const midLat=(la1+la2)/2,kx=111320*Math.cos(midLat*Math.PI/180);
        const length=Math.hypot((lo2-lo1)*kx,(la2-la1)*111110);
        const width=band??Math.max(900,length*.35);
        const half=km*500,cx=(lo1+lo2)/2,cy=midLat;
        const west=cx-half/kx,east=cx+half/kx,south=cy-half/111110,north=cy+half/111110;
        const l=Math.floor((west+180)*n/360),r=Math.floor((east+180)*n/360),t=Math.floor(tileY(north,n)),b=Math.floor(tileY(south,n));
        const tiles=[];
        for(let x=l;x<=r;x++)for(let y=t;y<=b;y++){
            // Distance from the tile centre to the segment start–end, in metres, against the corridor and tile size.
            const clon=lon(x+.5,n),clat=lat(y+.5,n),px=(clon-lo1)*kx,py=(clat-la1)*111110;
            const dx=(lo2-lo1)*kx,dy=(la2-la1)*111110,len2=dx*dx+dy*dy;
            const u=len2?Math.max(0,Math.min(1,(px*dx+py*dy)/len2)):0;
            const gap=Math.hypot(px-u*dx,py-u*dy),size=40075016*Math.cos(clat*Math.PI/180)/n;
            if(gap<=width+size*.75)tiles.push({x,y,n,key:[areaDownload.release,"transportation",14,x,y].join("/")});
        }
        return tiles;
    }
    async function corridor(start,end,{km,band=null,read,online=true,progress=()=>{},signal,limit=10000,maxTiles=600}={}){
        const tiles=corridorTiles(start,end,km,band),pieces=[];
        if(tiles.length>maxTiles)throw Error("This trip is too long for directions from street tiles. Choose a closer destination.");
        // A walking map file only fits the section sizes. Longer trips route in memory (modes.js).
        const area=[3,6,12,24].includes(km)?areaDownload.create("Route map",(start[0]+end[0])/2,(start[1]+end[1])/2,km):null;
        let pm=null,done=0,missing=0,fetched=0;
        const queue=tiles.slice();
        async function worker(){
          while(queue.length){
            const tile=queue.shift();
            if(signal?.aborted)throw Error("Cancelled");
            let bytes=null;
            try{bytes=(await stored(tile.key))?.bytes||null;}catch(_){}
            if(!bytes && online && read){
                pm??=archive("transportation",read);
                let wait;
                try{
                    const result=await Promise.race([pm.getZxy(14,tile.x,tile.y),
                        new Promise((_,reject)=>{wait=setTimeout(()=>reject(Error("timeout")),limit);})]);
                    bytes=result?.data||new ArrayBuffer(0);
                    fetched++;
                    try{await save(tile.key,bytes);}catch(_){}
                }catch(_){bytes=null;}finally{clearTimeout(wait);}
            }
            if(!bytes)missing++;
            else if(bytes.byteLength)try{pieces.push(...segmentPieces(bytes,tile));}catch(_){missing++;}
            progress(++done,tiles.length,fetched);
          }
        }
        await Promise.all([worker(),worker(),worker(),worker()]);
        // A vertex used by two pieces, or a piece end, is a junction.
        const uses=new Map();
        for(const p of pieces)for(const [i,k] of p.keys.entries()){
            if(i===0 || i===p.keys.length-1)uses.set(k,(uses.get(k)||0)+2);
            else uses.set(k,(uses.get(k)||0)+1);
        }
        // The two pieces of a segment cut at a tile edge share one key, but each tile computes its own cut point.
        // Each junction key keeps one position, so the nodes of the route map agree (regionFiles.validate).
        const placed=new Map();
        for(const p of pieces)p.keys.forEach((k,i)=>{
            if(uses.get(k)<2)return;
            const c=placed.get(k);
            if(c)p.coords[i]=c;else placed.set(k,p.coords[i]);
        });
        const parse=v=>{if(typeof v!=="string")return v;try{return JSON.parse(v);}catch(_){return undefined;}};
        for(const p of area?pieces:[]){
            const coords=p.coords,props=p.props;
            let total=0;
            const at=coords.map((c,i)=>i?total+=areaDownload.length(coords[i-1],c):0);
            if(!total)continue;
            const connectors=[];
            p.keys.forEach((k,i)=>{if(uses.get(k)>=2)connectors.push({connector_id:"t"+k,at:at[i]/total});});
            const xs=coords.map(c=>c[0]),ys=coords.map(c=>c[1]);
            try{
                area.accept("transportation/segment",{subtype:props.subtype||"road",class:props.class,subclass:props.subclass,
                    names:parse(props.names)||{primary:props["@name"]||""},access_restrictions:parse(props.access_restrictions),
                    road_surface:parse(props.road_surface),road_flags:parse(props.road_flags),
                    speed_limits:parse(props.speed_limits),prohibited_transitions:parse(props.prohibited_transitions),
                    geometry:{type:"LineString",coordinates:coords},connectors,
                    bbox:{xmin:Math.min(...xs),xmax:Math.max(...xs),ymin:Math.min(...ys),ymax:Math.max(...ys)}});
            }catch(error){if(/too dense/.test(error.message))throw error;}
        }
        return {area,pieces,tiles:tiles.length,missing,fetched};
    }
    // Road pieces of one tile, as degrees with their global tile-grid keys. Each line is cut at the tile edge, so
    // that the two pieces of a segment that crosses it end at one shared key: the segment ID and the edge.
    function segmentPieces(bytes,tile){
        const layer=vectorMaps.decode(bytes).segment,out=[];
        for(let i=0;i<(layer?.length||0);i++){
            const f=layer.feature(i),p=f.properties;
            if(f.type!==2 || (p.subtype && p.subtype!=="road"))continue;
            const e=f.extent,ox=tile.x*e,oy=tile.y*e;
            const edgeKey=(x,y)=>{
                const id=p.id||"";
                if(x===0 || x===e)return "e:"+id+":x"+(ox+x)+":"+Math.round((oy+y)/256);
                return "e:"+id+":y"+(oy+y)+":"+Math.round((ox+x)/256);
            };
            for(const line of f.loadGeometry()){
                let run=null;
                const finish=()=>{if(run && run.keys.length>=2)out.push(run);run=null;};
                const add=(x,y,key)=>{
                    run??={props:p,keys:[],coords:[]};
                    if(run.keys.at(-1)===key)return;
                    run.keys.push(key);run.coords.push([lon((ox+x)/e,tile.n),lat((oy+y)/e,tile.n)]);
                };
                const inside=q=>q.x>=0 && q.x<=e && q.y>=0 && q.y<=e;
                for(let j=0;j<line.length;j++){
                    const a=line[j-1],b=line[j];
                    if(!a){if(inside(b))add(b.x,b.y,(ox+b.x)+":"+(oy+b.y));continue;}
                    // Liang–Barsky: the part of a→b inside the tile.
                    let t0=0,t1=1;const dx=b.x-a.x,dy=b.y-a.y;
                    const clip=(pp,qq)=>{if(pp===0)return qq>=0;const r=qq/pp;if(pp<0){if(r>t1)return false;if(r>t0)t0=r;}else{if(r<t0)return false;if(r<t1)t1=r;}return true;};
                    if(!(clip(-dx,a.x) && clip(dx,e-a.x) && clip(-dy,a.y) && clip(dy,e-a.y))){finish();continue;}
                    const ax=a.x+t0*dx,ay=a.y+t0*dy,bx=a.x+t1*dx,by=a.y+t1*dy;
                    if(t0>0){finish();add(ax,ay,edgeKey(Math.round(ax),Math.round(ay)));}
                    else if(!run)add(ax,ay,(ox+ax)+":"+(oy+ay));
                    if(t1<1){add(bx,by,edgeKey(Math.round(bx),Math.round(by)));finish();}
                    else add(bx,by,(ox+bx)+":"+(oy+by));
                }
                finish();
            }
        }
        return out;
    }
    // A section is complete when its map tiles and, for new downloads, its elevation are saved. One from an older
    // catalog release is still complete (its tiles stay until its update is complete), and outdated.
    const complete=s=>!!s && !!s.release && s.done===s.total && (s.elevation===false || (!!s.dem && s.dem.done===s.dem.total));
    const outdated=s=>complete(s) && s.release!==areaDownload.release;
    function describe(s){
        if(s.update){const percent=100*s.update.done/Math.max(1,s.update.total);return {label:"Update · "+percent.toFixed(1)+"% · "+(s.update.bytes/1048576).toFixed(1)+" MB",percent};}
        if(s.done<s.total){const percent=100*s.done/s.total;return {label:"Map · "+percent.toFixed(1)+"% · "+(s.bytes/1048576).toFixed(1)+" MB",percent};}
        const d=s.dem||{done:0,total:0,bytes:0},percent=d.total?100*d.done/d.total:100;
        return {label:"Elevation · "+percent.toFixed(1)+"% · "+(d.bytes/1048576).toFixed(1)+" of "+((d.size||0)/1048576).toFixed(0)+" MB",percent};
    }
    // Tiles are read in batches and written without reads. A record Chromium cannot read back (a large value whose
    // file is gone) aborts its whole read with UnknownError, so that batch is read again one tile at a time and the
    // unreadable records are deleted: nothing can show them, and one bad record never keeps a section on the device.
    const unreadable=Symbol("unreadable");
    async function readTiles(keys){
        try{
            return await offline("tiles","readonly",s=>{
                const out=new Map();
                for(const key of keys){const read=s.get(key);read.onsuccess=()=>out.set(key,read.result);}
                return {result:out};
            });
        }catch(_){
            const out=new Map();
            for(const key of keys)out.set(key,await offline("tiles","readonly",s=>s.get(key)).catch(()=>unreadable));
            return out;
        }
    }
    async function removeSection(id){
        const keys=await offline("tiles","readonly",s=>s.getAllKeys());
        for(let i=0;i<keys.length;i+=256){
            const found=await readTiles(keys.slice(i,i+256));
            await offline("tiles","readwrite",table=>{
                for(const [key,item] of found){
                    if(item===unreadable){table.delete(key);continue;}
                    if(!Array.isArray(item?.owners) || !item.owners.includes(id))continue;
                    item.owners=item.owners.filter(owner=>owner!==id);
                    if(item.owners.length)table.put(item,key);else table.delete(key);
                }
            });
        }
        await offline("sections","readwrite",s=>s.delete(id));
        forget();
    }
    function create(read,redraw){
        const archives={},ready=new Map(),loading=new Set(),failed=new Map();
        let current=[],timer,active=0,network=false,generation=0,storageFull=false;
        async function load(tile){
            const {theme,key,x,y,z}=tile,token=generation;
            let bytes;
            try{bytes=(await stored(key))?.bytes;}catch(_){}
            if(!bytes){
                if(!network || !read || !current.some(t=>t.key===key))return;
                const pm=archives[theme]??=archive(theme,read);
                const found=await pm.getZxy(z,x,y);
                bytes=found?.data||new ArrayBuffer(0);
                if(bytes.byteLength>8388608)throw Error("Large map tile");
                if(token!==generation)return;
                try{await save(key,bytes);}catch(_){storageFull=true;}
            }
            if(token!==generation)return;
            const shapes=bytes.byteLength?parse(bytes,tile):[];
            ready.set(key,shapes);
            while(ready.size>40)ready.delete(ready.keys().next().value);
            failed.delete(key);redraw();
        }
        function pump(){
            for(const tile of current){
                if(active>=3)break;
                const key=tile.key;
                if(ready.has(key)||loading.has(key)||failed.get(key)>Date.now())continue;
                loading.add(key);active++;
                load(tile).then(()=>{
                    if(!ready.has(key) && current.some(t=>t.key===key)){failed.set(key,Infinity);redraw();}
                }).catch(()=>{
                    delete archives[tile.theme];failed.set(key,Date.now()+30000);redraw();
                }).finally(()=>{active--;loading.delete(key);pump();});
            }
        }
        function draw(ctx,bounds,w,screen,enabled,roadCoverage){
            if(enabled!==network){failed.clear();network=enabled;}
            current=visible(bounds,w);
            clearTimeout(timer);timer=setTimeout(pump,180);
            const labels=[],seen=new Set();
            for(const theme of ["base","transportation"])for(const tile of current){
                const shapes=ready.get(tile.key);
                if(!shapes || theme!==tile.theme)continue;
                const [u,v]=screen(lat(tile.y,tile.n),lon(tile.x,tile.n));
                const [r,b]=screen(lat(tile.y+1,tile.n),lon(tile.x+1,tile.n));
                // A cached empty tile must not hide an installed street. Tile interiors do not overlap.
                if(theme==="transportation" && roadCoverage && shapes.some(s=>["road","main","trail"].includes(s.kind)))
                    roadCoverage.push([u,v,r,b]);
                // Clip to the tile's four corners, so a turned map (heading up while driving) keeps whole tiles.
                const ne=screen(lat(tile.y,tile.n),lon(tile.x+1,tile.n)),sw=screen(lat(tile.y+1,tile.n),lon(tile.x,tile.n));
                ctx.save();ctx.beginPath();ctx.moveTo(u,v);ctx.lineTo(...ne);ctx.lineTo(r,b);ctx.lineTo(...sw);ctx.closePath();ctx.clip();
                ctx.lineCap=ctx.lineJoin="round";
                for(const {kind,points,label,holes,cls} of shapes){
                    if(kind==="waterpoint"){
                        if(tile.z<12)continue;
                        const [x,y]=screen(...points[0]);
                        ctx.beginPath();ctx.arc(x,y,4.5,0,Math.PI*2);
                        ctx.fillStyle=cls==="drinking water"?"#0b5fa5":"#2f8fd0";ctx.fill();
                        ctx.lineWidth=1.5;ctx.strokeStyle="white";ctx.stroke();
                        continue;
                    }
                    ctx.beginPath();
                    for(const p of points)ctx.lineTo(...screen(...p));
                    if(kind==="river"){
                        // Seasonal streams are dashed, as on a topographic map.
                        if(cls?.startsWith("seasonal"))ctx.setLineDash([5,3]);
                        ctx.strokeStyle="#4aa3d8";ctx.lineWidth=/river|canal/.test(cls||"")?2.2:1.4;ctx.stroke();
                        ctx.setLineDash([]);
                    }else if(kind==="trail"){
                        // Trails and tracks are dashed, as on a topographic map.
                        ctx.setLineDash(cls==="track"?[6,3]:[3,3]);
                        ctx.strokeStyle=cls==="track"?"#8a6a3b":"#a0522d";ctx.lineWidth=tile.z<13?1:1.6;ctx.stroke();
                        ctx.setLineDash([]);
                    }else if(kind==="road"||kind==="main"){
                        ctx.strokeStyle=kind==="main"?"#e1be86":tile.z<12?"#d3bd96":"#fff";
                        ctx.lineWidth=kind==="main"?2.6:tile.z<12?1.2:1.6;ctx.stroke();
                        if(label && kind==="main" && !seen.has(label) && labels.length<12){
                            const [x,y]=screen(...points[points.length>>1]);
                            if(x>30 && x<w-30 && y>130 && y<ctx.canvas.clientHeight-140 &&
                                !labels.some(([a,b])=>Math.abs(x-a)<105 && Math.abs(y-b)<22)){
                                labels.push([x,y,label]);seen.add(label);
                            }
                        }
                    }else{
                        for(const ring of holes){
                            ctx.moveTo(...screen(...ring[0]));
                            for(const p of ring)ctx.lineTo(...screen(...p));
                        }
                        ctx.fillStyle=kind==="water"?"#82cce4":"#b9deba";ctx.fill("evenodd");
                    }
                }
                ctx.restore();
            }
            ctx.save();ctx.font="600 11px system-ui";ctx.textAlign="center";
            for(const [x,y,label] of labels){
                ctx.strokeStyle="white";ctx.lineWidth=3;ctx.strokeText(label,x,y);
                ctx.fillStyle="#506560";ctx.fillText(label,x,y);
            }
            ctx.restore();
            return labels.map(([x,y,name])=>[x-name.length*3.2,x+name.length*3.2,y]);
        }
        // Search uses the same disk budget as browsing. Do not send the search string.
        // `given`: the tiles to read (nearTiles), instead of the tiles of `bounds`.
        async function search(bounds,theme,project,box,online,valid,accept,given){
            const token=generation,tiles=given||searchTiles(bounds,theme),missing=[];
            if(!tiles)return "Partial coverage";
            const summary=tiles.partial?"Sample of this area":"";
            if(tiles.cached)try{await tiles.cached();}catch(_){}

            const live=()=>token===generation && valid();
            function decode(tile,bytes){
                if(bytes.byteLength && live())accept(searchPoints(bytes,tile,theme,project,box));
            }
            for(const tile of tiles){
                if(!live())return;
                try{
                    const cached=await stored(tile.key);
                    if(cached){decode(tile,cached.bytes);continue;}
                }catch(_){}
                missing.push(tile);
            }
            if(!missing.length)return summary;
            if(!online || !read)return "Partial offline coverage";
            const pm=archives[theme]??=archive(theme,read);
            let incomplete=false;
            async function worker(){
                while(live() && missing.length){
                    const tile=missing.shift();
                    try{
                        // A network read without an answer must not hold the search.
                        let wait;
                        const result=await Promise.race([pm.getZxy(14,tile.x,tile.y),
                            new Promise((_,reject)=>{wait=setTimeout(()=>reject(Error("Tile read timed out")),window.mapTileLimit||10000);})])
                            .finally(()=>clearTimeout(wait));
                        if(!live())return;
                        const bytes=result?.data||new ArrayBuffer(0);
                        if(bytes.byteLength>8388608)throw Error("Large search tile");
                        decode(tile,bytes);
                        try{await save(tile.key,bytes);}catch(_){storageFull=true;}
                    }catch(_){incomplete=true;}
                }
            }
            await Promise.all([worker(),worker(),worker()]);
            if(incomplete){delete archives[theme];return "Partial coverage · Retry when online";}
            return summary;
        }
        window.addEventListener("online",()=>{failed.clear();redraw();});
        function status(){
            if(storageFull)return "Storage full · View only";
            const count=current.filter(t=>ready.has(t.key)).length;
            if(current.some(t=>failed.has(t.key)))return count?"Partial coverage":"Overview only";
            if(count<current.length)return network?"Loading map…":"Reading cache…";
            return count?"Map cached":"";
        }
        function stop(){network=false;current=[];clearTimeout(timer);}
        async function clear(){
            stop();generation++;ready.clear();failed.clear();storageFull=false;
            await store("readwrite",table=>table.clear());
        }
        // Water in the loaded base tiles of the view: springs and drinking water as places, streams as lines.
        function water(project){
            const places=[],waterways=[];
            for(const tile of current){
                if(tile.theme!=="base")continue;
                for(const s of ready.get(tile.key)||[]){
                    if(s.kind==="waterpoint")places.push([s.label,s.cls,...project(...s.points[0])]);
                    else if(s.kind==="river" && s.points.length>1)waterways.push([s.cls||"stream",s.label||"",s.points.map(p=>project(...p))]);
                }
            }
            return {places,waterways};
        }
        return {draw,stop,ready,status,clear,search,water};
    }
    // Opening hours tiles (hours.js): kept with a section like a map tile (owners), or in the browsing cache.
    async function keep(key,bytes,owner){
        const kept=await permanent(key);
        const owners=[...new Set([...(kept?.owners||[]),owner])];
        await offline("tiles","readwrite",s=>s.put({bytes,compressed:false,owners},key));
    }
    const put=(key,value)=>offline("tiles","readwrite",s=>s.put(value,key));
    // The z12 tiles "x/y" of `bounds` whose z14 place tiles on the device hold places: a large region asks for the
    // hours of its towns only.
    async function placeAreas([west,south,east,north]){
        const n=16384,left=Math.max(0,Math.floor((west+180)*n/360)),right=Math.min(n-1,Math.floor((east+180)*n/360));
        const top=Math.max(0,Math.floor(tileY(north,n))),bottom=Math.min(n-1,Math.floor(tileY(south,n)));
        const keys=[],out=new Set();
        for(const release of [areaDownload.release,...await older()])
            for(let x=left;x<=right;x++)for(let y=top;y<=bottom;y++)keys.push([release,"places",14,x,y].join("/"));
        for(let i=0;i<keys.length;i+=256){
            for(const [key,item] of await readTiles(keys.slice(i,i+256))){
                if(!item?.bytes?.byteLength)continue;
                const [, , ,x,y]=key.split("/");
                out.add((+x>>2)+"/"+(+y>>2));
            }
        }
        return [...out];
    }
    return {create,visible,archive,parse,searchTiles,nearTiles,searchPoints,sections,install,removeSection,ranges,
        elevationPlan,complete,outdated,describe,item:permanent,corridor,corridorTiles,segmentPieces,stored,save,keep,put,placeAreas};
})();
