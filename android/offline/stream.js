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
    // The bytes one tile takes on the device after a download: from the device, else read and packed.
    async function packedSize(theme,z,x,y,read){
        const key=[areaDownload.release,theme,z,x,y].join("/"),kept=await permanent(key);
        if(kept)return kept.bytes.byteLength;
        let bytes=(await store("readonly",s=>s.get(key)).catch(()=>null))?.bytes;
        if(!bytes){if(!read)return null;bytes=(await archive(theme,read).getZxy(z,x,y))?.data||new ArrayBuffer(0);save(key,bytes).catch(()=>{});}
        if(bytes.byteLength<2048 || !window.CompressionStream)return bytes.byteLength;
        return (await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()).byteLength;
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
    // `word`: only the points with this word in their address, for an address search. A city tile has thousands of points, and
    // reading the parts of each one took seconds on a phone.
    function searchPoints(bytes,tile,theme,project,box,word=""){
        const has=text=>!word || (/[^\x00-\x7f]|\\u/.test(text)?window.localMap.fold(text.replace(/\\u([0-9a-f]{4})/gi,(_,h)=>String.fromCharCode(parseInt(h,16)))):text.toLowerCase()).includes(word);
        const address=theme==="addresses",layer=vectorMaps.decode(bytes)[address?"address":"place"],places=[];
        for(let i=0;i<(layer?.length||0);i++){
            const f=layer.feature(i),p=f.properties,pt=f.loadGeometry()[0]?.[0];
            if(!pt || f.type!==1 || p.operating_status==="permanently_closed" || !has(address?String(p.street||""):String(p.addresses||"")))continue;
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
    let olderReleases=null,olderFor="";
    const older=()=>{
        if(olderFor!==areaDownload.release){olderFor=areaDownload.release;olderReleases=null;}
        return olderReleases??=olderRead();
    };
    const olderRead=()=>sections().then(list=>[...new Set(list.filter(x=>x.release && x.release!==areaDownload.release && x.done===x.total)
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
        if(complete(state)){state.updatedAt=Date.now();await offline("sections","readwrite",s=>s.put(state,id));}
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
    // One archive per reader keeps its directory cache between reads.
    const archives=new WeakMap();
    // The road pieces of z14 tiles, by tile key: from the device first (regions, then the browsing cache), then from
    // the network when allowed. `keep(props)` chooses the pieces to keep. Four reads at a time.
    async function tilePieces(tiles,{read,online=true,progress=()=>{},signal,limit=10000,keep=null,counts={done:0,missing:0,fetched:0},total=tiles.length}={}){
        const out=new Map(),queue=tiles.slice();
        async function worker(){
          while(queue.length){
            const tile=queue.shift();
            if(signal?.aborted)throw Error("Cancelled");
            let bytes=null;
            try{bytes=(await stored(tile.key))?.bytes||null;}catch(_){}
            if(!bytes && online && read){
                const pm=archives.get(read) || archives.set(read,archive("transportation",read)).get(read);
                let wait;
                try{
                    const result=await Promise.race([pm.getZxy(14,tile.x,tile.y),
                        new Promise((_,reject)=>{wait=setTimeout(()=>reject(Error("timeout")),limit);})]);
                    bytes=result?.data||new ArrayBuffer(0);
                    counts.fetched++;
                    save(tile.key,bytes).catch(()=>{});   // the route does not wait for the cache
                }catch(_){bytes=null;}finally{clearTimeout(wait);}
            }
            let pieces=[];
            if(!bytes)counts.missing++;
            else if(bytes.byteLength)try{pieces=joinEnds(segmentPieces(bytes,tile,keep));}catch(_){counts.missing++;}
            out.set(tile.key,{tile,pieces,read:!!bytes});
            progress(++counts.done,total,counts.fetched);
          }
        }
        await Promise.all(Array.from({length:Math.min(16,tiles.length)},worker));
        return out;
    }
    // The z14 tiles drop the shortest segments (a few metres), so a path can end a few metres from the way it
    // meets; they also drop the junction point from a straight line. Within one tile, a piece end that meets nothing
    // joins the closest point of another piece within 9 tile pixels (about 4 m), or the middle of a line within 6,
    // except on a bridge or in a tunnel (another level).
    // `at`: the pixel of each point beside its key (segmentPieces), dropped at the end; without it, read from the key.
    function joinEnds(pieces){
        try{return joinedEnds(pieces);}finally{for(const p of pieces)delete p.at;}
    }
    function joinedEnds(pieces){
        const uses=new Map(),parsed=new Map();
        for(const p of pieces)for(const [i,k] of p.keys.entries())uses.set(k,(uses.get(k)||0)+(i===0 || i===p.keys.length-1?2:1));
        const pixel=k=>{if(k.startsWith("e:"))return null;let q=parsed.get(k);if(!q){q=k.split(":").map(Number);parsed.set(k,q);}return q;};
        for(const p of pieces)p.at??=p.keys.map(pixel);
        const level=p=>/is_bridge|is_tunnel/.test(String(p.props.road_flags||""));
        // A cell as one number: 2^22 cells of 32 pixels each way at zoom 14.
        const cell=32,id=(cx,cy)=>cx*4194304+cy,cellOf=(x,y)=>id(Math.floor(x/cell),Math.floor(y/cell));
        // The ends that meet nothing, and the cells around them: only lines and points there are looked at.
        const ends=[],near=new Set();
        for(const p of pieces){
            if(level(p))continue;
            for(const i of [0,p.keys.length-1]){
                const q=p.at[i];
                if(!q || uses.get(p.keys[i])!==2)continue;
                ends.push([p,i]);
                const cx=Math.floor(q[0]/cell),cy=Math.floor(q[1]/cell);
                for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)near.add(id(cx+dx,cy+dy));
            }
        }
        if(!ends.length)return pieces;
        const points=new Map(),lines=new Map();
        const put=(map,c,v)=>{if(!near.has(c))return;if(!map.has(c))map.set(c,[]);map.get(c).push(v);};
        const indexLines=p=>{
            for(let j=0;j+1<p.keys.length;j++){
                const u=p.at[j],v=p.at[j+1];
                if(!u || !v)continue;
                const wx=v[0]-u[0],wy=v[1]-u[1],steps=Math.max(1,Math.ceil(Math.sqrt(wx*wx+wy*wy)/cell));
                let last=-1;
                for(let s=0;s<=steps;s++){
                    const c=cellOf(u[0]+wx*s/steps,u[1]+wy*s/steps);
                    if(c!==last)put(lines,c,[p,j]);
                    last=c;
                }
            }
        };
        for(const p of pieces){
            if(level(p))continue;
            for(let j=0;j<p.keys.length;j++){const q=p.at[j];if(q){const c=cellOf(q[0],q[1]);if(near.has(c))put(points,c,[q,p.keys[j],p,p.coords[j]]);}}
            indexLines(p);
        }
        const around=(map,q,f)=>{const cx=Math.floor(q[0]/cell),cy=Math.floor(q[1]/cell);for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const v of map.get(id(cx+dx,cy+dy))||[])f(v);};
        for(const [p,i] of ends){
            const k=p.keys[i],q=p.at[i];
            if(uses.get(k)!==2)continue;
            let best=null;
            around(points,q,([r,key,other,at])=>{
                if(other===p || key===k || key===p.keys[p.keys.length-1-i])return;
                const d=Math.hypot(r[0]-q[0],r[1]-q[1]);
                if(d<=9 && (!best || d<best.d))best={d,key,at,r};
            });
            if(best){p.keys[i]=best.key;p.coords[i]=best.at;p.at[i]=best.r;continue;}
            // The tiles also drop the junction point from a straight road: the end then meets the middle of a line
            // of another piece. That line gets a point there, with the end's key.
            let hit=null;
            around(lines,q,([other,j])=>{
                if(other===p)return;
                const u=other.at[j],v=other.at[j+1];
                if(!u || !v)return;
                const ex=v[0]-u[0],ey=v[1]-u[1],len=ex*ex+ey*ey;
                if(!len)return;
                const t=((q[0]-u[0])*ex+(q[1]-u[1])*ey)/len;
                if(t<=0 || t>=1)return;
                const d=Math.hypot(u[0]+t*ex-q[0],u[1]+t*ey-q[1]);
                if(d<=6 && (!hit || d<hit.d))hit={d,other,j,t};
            });
            if(!hit)continue;
            const o=hit.other,c0=o.coords[hit.j],c1=o.coords[hit.j+1];
            o.keys.splice(hit.j+1,0,k);o.at.splice(hit.j+1,0,q);
            o.coords.splice(hit.j+1,0,[c0[0]+(c1[0]-c0[0])*hit.t,c0[1]+(c1[1]-c0[1])*hit.t]);
            p.coords[i]=o.coords[hit.j+1];
            uses.set(k,3);
            indexLines(o);
        }
        return pieces;
    }
    // The two pieces of a segment cut at a tile edge share one key, but each tile computes its own cut point.
    // Each junction key keeps one position, so the nodes of the route map agree (regionFiles.validate).
    function joinPieces(pieces){
        const uses=new Map();
        for(const p of pieces)for(const [i,k] of p.keys.entries()){
            if(i===0 || i===p.keys.length-1)uses.set(k,(uses.get(k)||0)+2);
            else uses.set(k,(uses.get(k)||0)+1);
        }
        const placed=new Map();
        for(const p of pieces)p.keys.forEach((k,i)=>{
            if(uses.get(k)<2)return;
            const c=placed.get(k);
            if(c)p.coords[i]=c;else placed.set(k,p.coords[i]);
        });
        return uses;
    }
    // Walks and rides: the tiles leave out the shortest links (a crossing, the few metres from a street to a trail), so a
    // path ends beside the way it meets and a walk took a 1 km detour (Ensign Peak: 2.1 km for 1.1 km). A path end
    // that meets nothing gets a link to the closest way within 20 m, and the end of a small street to the closest path, never to a motorway, a bridge or a tunnel.
    const walked=new Set(["footway","path","steps","pedestrian","cycleway","bridleway","track"]);
    function stitch(pieces,reach=20){
        const uses=new Map(),level=p=>/is_bridge|is_tunnel/.test(String(p.props.road_flags||""));
        for(const p of pieces)p.keys.forEach((k,i)=>uses.set(k,(uses.get(k)||0)+(i===0 || i===p.keys.length-1?2:1)));
        const la0=pieces[0]?.coords[0]?.[1]||0,kx=111320*Math.cos(la0*Math.PI/180),xy=c=>[c[0]*kx,c[1]*111110],size=60;
        const cells=new Map(),put=(p,j)=>{
            const a=xy(p.coords[j]),b=xy(p.coords[j+1]);
            for(let cx=Math.floor(Math.min(a[0],b[0])/size);cx<=Math.floor(Math.max(a[0],b[0])/size);cx++)for(let cy=Math.floor(Math.min(a[1],b[1])/size);cy<=Math.floor(Math.max(a[1],b[1])/size);cy++){
                const c=cx+":"+cy;if(!cells.has(c))cells.set(c,[]);cells.get(c).push([p,p.keys[j],p.keys[j+1]]);
            }
        };
        const targets=pieces.filter(p=>!level(p) && !/^(motorway|trunk)$/.test(p.props.class));
        for(const p of targets)for(let j=0;j+1<p.keys.length;j++)put(p,j);
        const links=[];
        for(const p of pieces){
            const foot=walked.has(p.props.class);
            if(level(p) || !(foot || /^(service|residential|living_street|unclassified)$/.test(p.props.class)))continue;
            for(const i of [0,p.keys.length-1]){
                const k=p.keys[i];
                if(k.startsWith("e:") || uses.get(k)!==2)continue;
                const q=xy(p.coords[i]);
                let best=null;
                for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const [o,ka,kb] of cells.get((Math.floor(q[0]/size)+dx)+":"+(Math.floor(q[1]/size)+dy))||[]){
                    if(o===p || (!foot && !walked.has(o.props.class)))continue;
                    const j=o.keys.indexOf(ka);
                    if(j<0 || o.keys[j+1]!==kb)continue;
                    const a=xy(o.coords[j]),b=xy(o.coords[j+1]),ex=b[0]-a[0],ey=b[1]-a[1],l=ex*ex+ey*ey,t=l?Math.max(0,Math.min(1,((q[0]-a[0])*ex+(q[1]-a[1])*ey)/l)):0;
                    const d=Math.hypot(a[0]+t*ex-q[0],a[1]+t*ey-q[1]);
                    if(d<=reach && (!best || d<best.d))best={d,o,j,t};
                }
                if(!best)continue;
                const {o,j,t}=best;
                let key=t<.02?o.keys[j]:t>.98?o.keys[j+1]:null,at=t<.02?o.coords[j]:t>.98?o.coords[j+1]:null;
                if(!key){
                    key="s:"+links.length+":"+k;at=[o.coords[j][0]+(o.coords[j+1][0]-o.coords[j][0])*t,o.coords[j][1]+(o.coords[j+1][1]-o.coords[j][1])*t];
                    o.keys.splice(j+1,0,key);o.coords.splice(j+1,0,at);uses.set(key,1);
                    put(o,j);put(o,j+1);
                }
                if(key===k)continue;
                uses.set(k,4);uses.set(key,(uses.get(key)||0)+2);
                links.push({props:{class:"footway",subtype:"road",id:"link"+links.length},keys:[k,key],coords:[p.coords[i],at]});
            }
        }
        pieces.push(...links);
        return links.length;
    }
    async function corridor(start,end,{km,band=null,read,online=true,progress=()=>{},signal,limit=10000,maxTiles=600}={}){
        const tiles=corridorTiles(start,end,km,band);
        if(tiles.length>maxTiles)throw Error("This trip is too long for directions from street tiles. Choose a closer destination.");
        // A walking map file only fits the section sizes. Longer trips route in memory (modes.js).
        const area=[3,6,12,24].includes(km)?areaDownload.create("Route map",(start[0]+end[0])/2,(start[1]+end[1])/2,km):null;
        const counts={done:0,missing:0,fetched:0};
        const read_=await tilePieces(tiles,{read,online,progress,signal,limit,counts});
        const pieces=[...read_.values()].flatMap(t=>t.pieces);
        const missing=counts.missing,fetched=counts.fetched;
        if(area)stitch(pieces);
        // A vertex used by two pieces, or a piece end, is a junction.
        const uses=joinPieces(pieces);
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
    // The road pieces for a drive between points (start, stops, end), chosen with a road hierarchy as Organic Maps
    // (index_graph_starter, cross-mwm leaps) and OSRM do. Three levels of tiles:
    //   every road: within 3 km of each point, and along the straight line of a leg up to 15 km;
    //   main roads (motorway to tertiary and their links): along the straight line of a leg of 15 to 150 km (1.5 to 4 km);
    //   fast roads (motorways and trunk roads and their links, and within 12 km of the ends the primary roads that lead
    //   to them): where the search needs them, up to 8 km or a quarter of the leg from the straight line.
    // The search (modeRouter.frontier, an A* over the roads read so far) chooses these tiles: when it reaches a
    // fast or primary road at the edge of the tiles read, at a time that could still give a faster route, the tile
    // beyond is read and the search runs again. So a freeway far from the straight line is in the graph, and a long
    // trip reads few tiles. At the end, the tiles the best route crosses are read with every road, for a reroute.
    const roadLevels={motorway:1,trunk:1,primary:2,secondary:3,tertiary:3};
    // `guide(z, x, y)`: the drawn map's small tiles. At zoom 12 they hold every main road and ramp in about 40 KB for 16
    // of the detailed tiles (370 KB each), but no speed limits, bans or names. A trial route on them says which detailed
    // tiles the trip needs; the real route is found on those. Without it (no network, a spec) the search below chooses.
    // `source(tiles, keep)` replaces the tile reader in a spec (a synthetic network): it answers a Map of tile key to
    // {tile, pieces}.
    // `car`: only the ways a car may use, for a drive: sidewalks and paths are over half of the pieces in a town.
    const guideRoads=new Set(["motorway","trunk","primary","secondary","tertiary"]);
    async function guided(a,b,guide,project,degrees){
        const z=12,n=4096,k=111320*Math.cos((a[0]+b[0])/2*Math.PI/180),leg=Math.hypot((b[1]-a[1])*k,(b[0]-a[0])*111110),pad=Math.max(8000,Math.min(30000,leg*.28));
        const X=lo=>Math.floor((lo+180)*n/360),Y=la=>Math.floor(tileY(la,n)),list=[];
        for(let x=X(Math.min(a[1],b[1])-pad/k);x<=X(Math.max(a[1],b[1])+pad/k);x++)for(let y=Y(Math.max(a[0],b[0])+pad/111110);y<=Y(Math.min(a[0],b[0])-pad/111110);y++){
            // Tiles far from the straight line hold no road of this trip.
            const la=lat(y+.5,n),lo=lon(x+.5,n),px=(lo-a[1])*k,py=(la-a[0])*111110,dx=(b[1]-a[1])*k,dy=(b[0]-a[0])*111110,u=Math.max(0,Math.min(1,(px*dx+py*dy)/(dx*dx+dy*dy||1)));
            if(Math.hypot(px-u*dx,py-u*dy)<=pad+4500)list.push([x,y]);
        }
        if(list.length>160)return null;
        const pieces=[],cuts=new Map();let got=0,next=0,number=0;
        // One key for the two halves of a road at a tile edge: the same edge, at most 6 m apart.
        const meet=(side,at)=>{const near=cuts.get(side)||cuts.set(side,[]).get(side),same=near.find(c=>Math.abs(c[0]-at)<=3.5);if(same)return same[1];const key="e:"+side+":"+near.length;near.push([at,key]);return key;};
        await Promise.all(Array.from({length:12},async()=>{
            while(next<list.length){
                const [x,y]=list[next++];
                let layer=null;
                try{const bytes=await guide(z,x,y);if(bytes?.byteLength){layer=vectorMaps.decode(bytes).transportation;got++;}}catch(_){}
                const own=[];
                for(let i=0;i<(layer?.length||0);i++){
                    const f=layer.feature(i),p=f.properties;
                    if(f.type!==2 || !guideRoads.has(p.class))continue;
                    const e=f.extent,ox=x*e,oy=y*e,props={id:"g"+number++,subtype:"road",class:p.class,...(p.ramp?{subclass:"link"}:{}),
                        // Many trunk roads outside towns are as good as a freeway: let the trial try them.
                        ...(p.class==="trunk" && !p.ramp?{speed_limits:'[{"max_speed":{"value":105,"unit":"km/h"}}]'}:{}),...(p.brunnel==="bridge"||p.brunnel==="tunnel"?{road_flags:'["is_bridge"]'}:{}),
                        ...(p.oneway===1||p.oneway===-1?{access_restrictions:'[{"access_type":"denied","when":{"heading":"'+(p.oneway===1?"backward":"forward")+'"}}]'}:{})};
                    for(const line of f.loadGeometry()){
                        let run=null;const end=()=>{if(run && run.keys.length>1)own.push(run);run=null;};
                        const add=(px,py,key)=>{run??={props,keys:[],coords:[],at:[]};if(run.keys.at(-1)===key)return;run.at.push(key[0]==="e"?null:[ox+px,oy+py]);run.keys.push(key);run.coords.push([lon((ox+px)/e,n),lat((oy+py)/e,n)]);};
                        const inside=q=>q.x>=0 && q.x<=e && q.y>=0 && q.y<=e;
                        // The key of a cut at the tile edge: the same place, within 6 m, in both tiles.
                        const cut=(x1,y1)=>{const cx=Math.round(x1),cy=Math.round(y1),across=cx===0||cx===e;return [x1,y1,meet(props.class+(across?"x"+(ox+cx):"y"+(oy+cy)),across?oy+y1:ox+x1)];};
                        for(let j=0;j<line.length;j++){
                            const p0=line[j-1],p1=line[j];
                            if(!p0){if(inside(p1))add(p1.x,p1.y,(ox+p1.x)+":"+(oy+p1.y));continue;}
                            // Liang–Barsky: the part of p0→p1 inside the tile, also when neither point is.
                            let t0=0,t1=1;const dx=p1.x-p0.x,dy=p1.y-p0.y;
                            const clip=(pp,qq)=>{if(pp===0)return qq>=0;const r=qq/pp;if(pp<0){if(r>t1)return false;if(r>t0)t0=r;}else{if(r<t0)return false;if(r<t1)t1=r;}return true;};
                            if(!(clip(-dx,p0.x) && clip(dx,e-p0.x) && clip(-dy,p0.y) && clip(dy,e-p0.y))){end();continue;}
                            if(t0>0){end();add(...cut(p0.x+t0*dx,p0.y+t0*dy));}
                            if(t1<1){add(...cut(p0.x+t1*dx,p0.y+t1*dy));end();}else add(p1.x,p1.y,(ox+p1.x)+":"+(oy+p1.y));
                        }
                        end();
                    }
                }
                try{pieces.push(...joinEnds(own));}catch(_){pieces.push(...own);}
            }
        }));
        if(got<list.length*.8)return null;
        joinPieces(pieces);
        const graph=modeRouter.build(pieces,project,["drive"]);
        // The fastest way, then ways that leave it: also one that shares most of it, because its other part may be better.
        const found=[],penalty=new Map();
        for(let i=0;i<5;i++){
            const r=modeRouter.route(graph,"drive",project(...a),project(...b),{limit:4000,penalty});
            if(!r)break;
            const real=r.parts.reduce((t,p)=>t+(p.edge?p.length/(p.edge.speeds.drive/3.6):0),0);
            if(!i || real<=found[0].real*1.25)found.push({...r,real});
            for(const p of r.parts)if(p.edge)penalty.set(p.edge,(penalty.get(p.edge)||1)*1.35);
        }
        return found.map(r=>({seconds:r.seconds,line:r.line.map(p=>degrees(p))}));
    }
    const footOnly=new Set(["footway","path","steps","pedestrian","cycleway","bridleway"]);
    async function trip(points,{project,degrees,read,online=true,signal,limit=8000,progress=()=>{},maxTiles=700,batch=96,source=null,log=null,car=false,guide=null}={}){
        const n=16384,tiles=new Map(),level=new Map(),counts={done:0,missing:0,fetched:0};
        const tileAt=(x,y)=>({x,y,n,key:[areaDownload.release,"transportation",14,x,y].join("/")});
        const around=(p,r)=>{
            const [la,lo]=p,dx=r/(111320*Math.cos(la*Math.PI/180)),dy=r/111110,out=[];
            const l=Math.floor((lo-dx+180)*n/360),rr=Math.floor((lo+dx+180)*n/360),t=Math.floor(tileY(la+dy,n)),b=Math.floor(tileY(la-dy,n));
            for(let x=l;x<=rr;x++)for(let y=t;y<=b;y++){
                const clon=lon(x+.5,n),clat=lat(y+.5,n),size=40075016*Math.cos(clat*Math.PI/180)/n;
                if(Math.hypot((clon-lo)*111320*Math.cos(clat*Math.PI/180),(clat-la)*111110)<=r+size*.75)out.push(tileAt(x,y));
            }
            return out;
        };
        // Read tiles at a level (4 every road, 3 main roads, 2 primary and fast roads, 1 fast roads); a tile read at a
        // lower level is read again.
        async function load(list,at){
            const want=[...new Map(list.filter(t=>(level.get(t.key)||0)<at).map(t=>[t.key,t])).values()];
            if(!want.length)return;
            for(const t of want)level.set(t.key,at);
            const keep=at>=4?(car?p=>!footOnly.has(p.class):null):p=>(roadLevels[p.class]||9)<=at;
            const got=source?await source(want,keep):await tilePieces(want,{read,online,signal,limit,counts,total:counts.done+want.length,progress,keep});
            for(const [k,v] of got)tiles.set(k,v);
            graph=null;
        }
        const metres=(a,b)=>Math.hypot((b[1]-a[1])*111320*Math.cos(a[0]*Math.PI/180),(b[0]-a[0])*111110);
        // How far from the straight line a fast road may be: 8 km, or a quarter of the leg (at most 30 km).
        const reach=leg=>Math.max(8000,Math.min(30000,leg/4));
        const lineGap=(p,a,b)=>{
            const k=111320*Math.cos(a[0]*Math.PI/180),px=(p[1]-a[1])*k,py=(p[0]-a[0])*111110,dx=(b[1]-a[1])*k,dy=(b[0]-a[0])*111110,q=dx*dx+dy*dy;
            const u=q?Math.max(0,Math.min(1,(px*dx+py*dy)/q)):0;
            return Math.hypot(px-u*dx,py-u*dy);
        };
        let rounds=0,graph=null;
        const legs=points.slice(1).map((b,i)=>[points[i],b]);
        // A drive in town needs the streets near its ends, not 3 km around each: half the leg, 1.5 km at least.
        const near=Math.min(3000,Math.max(1500,Math.max(...legs.map(([a,b])=>metres(a,b)))*.5));
        await load(points.flatMap(p=>around(p,car?near:3000)),4);
        // The z14 tiles a line in degrees crosses.
        const crossing=line=>{
            const out=new Map();
            for(let i=0;i<line.length;i++){
                const p=line[i],q=line[i+1]||p,steps=Math.max(1,Math.ceil(metres(p,q)/150));
                for(let s=0;s<steps;s++){
                    const x=(p[1]+(q[1]-p[1])*s/steps+180)*n/360,y=tileY(p[0]+(q[0]-p[0])*s/steps,n);
                    // The line is a little rough: near the edge of a tile, the tile beside it too.
                    for(const dx of [-.05,.05])for(const dy of [-.05,.05]){const t=tileAt(Math.floor(x+dx),Math.floor(y+dy));out.set(t.key,t);}
                }
            }
            return [...out.values()];
        };
        let led=0,way=null;   // `way`: the route found on the final graph, for the caller (no second search)
        for(const [a,b] of legs){
            const leg=metres(a,b);
            if(car && guide && online && leg>12000 && leg<=400000){
                const ways=await guided(a,b,guide,project,degrees).catch(error=>{log?.({guide:String(error?.message||error)});return null;});
                log?.({guide:ways?.map(w=>[Math.round(w.seconds),w.line.length])});
                if(ways?.length){
                    await load(ways.flatMap(w=>crossing(w.line)),4);
                    // Enough when the detailed roads give a way about as fast as the trial said (its speeds are only the usual ones).
                    const r=modeRouter.route(graph??=modeRouter.build(pieces(),project,["drive"]),"drive",project(...a),project(...b));
                    log?.({led:r&&Math.round(r.seconds),tiles:tiles.size});
                    if(r && r.seconds<ways[0].seconds*1.35){led++;way={graph,route:r};continue;}
                }
            }
            if(leg<=15000)await load(corridorTiles(a,b,Math.ceil(leg/1000)+4,Math.max(1200,leg*.25)),4);
            // Over 150 km, the main roads come only near the points and along the fast roads the search reads.
            else if(leg<=150000)await load(corridorTiles(a,b,Math.ceil(leg/1000)+8,Math.max(1500,Math.min(4000,leg*.06))),3);
        }
        function pieces(){const out=[...tiles.values()].flatMap(t=>t.pieces);joinPieces(out);return out;}
        const built=()=>graph??=modeRouter.build(pieces(),project,car?["drive"]:undefined);
        // A leg under 8 km lies in the tiles read above: no freeway farther away can be faster.
        // The first round has the time of a real route as its limit. The later rounds take the search's own time, longer by
        // the same share for turns and waits: a real route needs seconds on a graph of 70 km.
        const share=new Map(),joined=new Set();
        while(led<legs.length && tiles.size<maxTiles && !(car && legs.every(([a,b])=>metres(a,b)<8000))){
            rounds++;
            built();
            const open=new Map();
            for(const [a,b] of legs){
                const now=share.has(a) || rounds>1 && !joined.has(a)?null:modeRouter.route(graph,"drive",project(...a),project(...b));
                // Only a way that could save over 3 % of the time is worth more tiles (the journey check allows 5 %).
                const seen=modeRouter.frontier(graph,"drive",project(...a),project(...b),share.has(a)?{slack:share.get(a)}:{bound:now?now.seconds*.97:undefined});
                // The first round whose search gets to the end: one real route gives the time to beat from then on.
                if(!now && !joined.has(a) && Number.isFinite(seen.end)){joined.add(a);open.set("again",null);}
                if(now && Number.isFinite(seen.end))share.set(a,Math.max(1,now.seconds/seen.end)*.97);
                for(const o of seen.open){
                    // Only a fast road (motorway, trunk) or a primary road that leaves the tiles read leads on: into a
                    // tile of fast roads, or of primary and fast roads.
                    const e=graph.at[o.node]?.filter(e=>roadLevels[e.cls]<=2).sort((x,y)=>roadLevels[y.cls]-roadLevels[x.cls])[0];
                    if(!e)continue;
                    const want=roadLevels[e.cls],[lo,la]=graph.places[o.node];
                    if(lineGap([la,lo],a,b)>reach(metres(a,b)))continue;
                    // A primary road leads on only near the ends of the leg: there it may join a far freeway.
                    if(want===2 && Math.min(metres([la,lo],a),metres([la,lo],b))>12000)continue;
                    // The tile beyond the edge, and the next ones in the road's direction: a freeway goes on.
                    const from=graph.places[e.a===o.node?e.b:e.a];
                    const fx=(lo+180)*n/360,fy=tileY(la,n),gx=fx-((from[0]+180)*n/360),gy=fy-tileY(from[1],n),g=Math.hypot(gx,gy)||1;
                    const add=(x,y)=>{
                        const t=tileAt(x,y),now=open.get(t.key);
                        if((level.get(t.key)||0)>=want)return;
                        if(!now || now.f>o.f || now.at<want)open.set(t.key,{t,f:Math.min(o.f,now?.f??Infinity),at:Math.max(want,now?.at||0)});
                    };
                    for(const x of new Set([Math.floor(fx-1e-6),Math.floor(fx+1e-6)]))for(const y of new Set([Math.floor(fy-1e-6),Math.floor(fy+1e-6)]))add(x,y);
                    add(Math.floor(fx+gx/g*1.2),Math.floor(fy+gy/g*1.2));
                    // Not at the end yet: a freeway is read 8 tiles ahead at once instead of 5, for fewer rounds.
                    if(want===1)for(let k=2.2;k<(Number.isFinite(seen.end)?6:9);k++)add(Math.floor(fx+gx/g*k),Math.floor(fy+gy/g*k));
                }
            }
            log?.({round:rounds,open:open.size,tiles:tiles.size});
            const again=open.delete("again");
            if(!open.size){if(again)continue;break;}
            const next=[...open.values()].sort((x,y)=>x.f-y.f).slice(0,Math.max(1,Math.min(batch,maxTiles-tiles.size)));
            await load(next.filter(o=>o.at===1).map(o=>o.t),1);
            await load(next.filter(o=>o.at===2).map(o=>o.t),2);
        }
        // The tiles the best route of each leg crosses, with every road in them.
        built();
        const crossed=new Map();
        // Every tile has every road already: nothing to add.
        if([...level.values()].some(l=>l<4))for(const [a,b] of legs){
            const r=modeRouter.route(graph,"drive",project(...a),project(...b));
            for(let i=0;r && i<r.line.length;i++){
                const p=r.line[i],q=r.line[i+1]||p,steps=Math.max(1,Math.ceil(Math.hypot(q[0]-p[0],q[1]-p[1])/400));
                for(let s=0;s<steps;s++){
                    const [la,lo]=degrees([p[0]+(q[0]-p[0])*s/steps,p[1]+(q[1]-p[1])*s/steps]);
                    const t=tileAt(Math.floor((lo+180)*n/360),Math.floor(tileY(la,n)));
                    crossed.set(t.key,t);
                }
            }
        }
        await load([...crossed.values()],4);
        const levels=[...level.values()];
        return {pieces:pieces(),graph:built(),route:legs.length===1 && way?.graph===graph?way.route:null,tiles:tiles.size,full:levels.filter(l=>l===4).length,main:levels.filter(l=>l===3).length,
            fast:levels.filter(l=>l<=2).length,rounds,missing:counts.missing,fetched:counts.fetched};
    }
    // Road pieces of one tile, as degrees with their global tile-grid keys. Each line is cut at the tile edge, so
    // that the two pieces of a segment that crosses it end at one shared key: the segment ID and the edge.
    // `keep(props)` skips a feature before its geometry is read (a tile of main roads reads only those).
    // The road features of a tile, read straight from its bytes (Mapbox Vector Tile 2.1): a long trip wants the few fast
    // roads of a hundred tiles, and the general reader decodes every name in each. A feature that `keep` refuses costs its
    // class and nothing else.
    const plainDecode=vectorMaps.decode,textReader=new TextDecoder();
    function roadLayer(bytes,keep){
        const b=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes),view=new DataView(b.buffer,b.byteOffset,b.byteLength);let at=0;
        const varint=()=>{let v=0,k=1,c;do{c=b[at++];v+=(c&127)*k;k*=128;}while(c>127);return v;};
        const skip=wire=>{if(wire===0)varint();else if(wire===1)at+=8;else if(wire===2){const n=varint();at+=n;}else if(wire===5)at+=4;else throw Error("Bad tile");};
        const text=(from,to)=>{
            if(to-from>40)return textReader.decode(b.subarray(from,to));
            let out="";for(let i=from;i<to;i++){if(b[i]>127)return textReader.decode(b.subarray(from,to));out+=String.fromCharCode(b[i]);}return out;
        };
        const list=[];
        while(at<b.length){
            const tag=varint();
            if(tag!==26){skip(tag&7);continue;}                       // Tile.layers
            const size=varint(),end=at+size,keys=[],values=[],features=[];let name="",extent=4096;
            while(at<end){
                const t=varint(),field=t>>>3,wire=t&7;
                if(field===5 && wire===0){extent=varint();continue;}
                if(wire!==2 || field>4){skip(wire);continue;}
                const n=varint(),from=at;at+=n;
                if(field===1)name=text(from,at);else if(field===3)keys.push(text(from,at));else if(field===4)values.push([from,at]);else if(field===2)features.push(from,at);
                if(field===1 && name!=="segment"){at=end;break;}
            }
            at=end;
            if(name!=="segment")continue;
            const seen=new Array(values.length);
            const value=i=>{
                if(i in seen)return seen[i];
                let [p,e]=values[i],v=null;at=p;
                while(at<e){
                    const t=varint(),f=t>>>3;
                    if(f===1){const n=varint();v=text(at,at+n);at+=n;}
                    else if(f===2){v=view.getFloat32(at,true);at+=4;}
                    else if(f===3){v=view.getFloat64(at,true);at+=8;}
                    else if(f===6){const z=varint();v=z%2?-(z+1)/2:z/2;}
                    else if(f===7)v=!!varint();
                    else if(f===4||f===5)v=varint();
                    else skip(t&7);
                }
                return seen[i]=v;
            };
            const cls=keys.indexOf("class"),sub=keys.indexOf("subtype");
            for(let i=0;i<features.length;i+=2){
                at=features[i];const e=features[i+1],tags=[];let type=0,geometry=0,stop=0;
                while(at<e){
                    const t=varint(),f=t>>>3;
                    if(f===2){const n=varint(),z=at+n;while(at<z)tags.push(varint());}
                    else if(f===3)type=varint();
                    else if(f===4){const n=varint();geometry=at;at+=n;stop=at;}
                    else skip(t&7);
                }
                if(type!==2)continue;
                let c,st;for(let j=0;j<tags.length;j+=2){if(tags[j]===cls)c=value(tags[j+1]);else if(tags[j]===sub)st=value(tags[j+1]);}
                if((st && st!=="road") || (keep && !keep({class:c,subtype:st})))continue;
                const properties={};for(let j=0;j<tags.length;j+=2)properties[keys[tags[j]]]=value(tags[j+1]);
                list.push({type,extent,properties,loadGeometry(){
                    const lines=[];let line=null,x=0,y=0;at=geometry;
                    const step=()=>{const z=varint();return z%2?-(z+1)/2:z/2;};
                    while(at<stop){
                        const word=varint(),op=word&7;let n=Math.floor(word/8);
                        while(n-->0 && op<3){x+=step();y+=step();if(op===1)lines.push(line=[]);line.push({x,y});}
                    }
                    return lines;
                }});
            }
            at=end;
        }
        return {length:list.length,feature:i=>list[i]};
    }
    function segmentPieces(bytes,tile,keep=null){
        // A spec puts its own tiles behind vectorMaps.decode.
        const layer=vectorMaps.decode===plainDecode?roadLayer(bytes,keep):vectorMaps.decode(bytes).segment,out=[];
        for(let i=0;i<(layer?.length||0);i++){
            const f=layer.feature(i),p=f.properties;
            if(f.type!==2 || (p.subtype && p.subtype!=="road") || (keep && !keep(p)))continue;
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
                    run??={props:p,keys:[],coords:[],at:[]};
                    if(run.keys.at(-1)===key)return;
                    run.at.push(key[0]==="e"?null:[ox+x,oy+y]);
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
        async function search(bounds,theme,project,box,online,valid,accept,given,word=""){
            const token=generation,tiles=given||searchTiles(bounds,theme),missing=[];
            if(!tiles)return "Partial coverage";
            const summary=tiles.partial?"Sample of this area":"";
            if(tiles.cached)try{await tiles.cached();}catch(_){}

            const live=()=>token===generation && valid();
            function decode(tile,bytes){
                if(bytes.byteLength && live())accept(searchPoints(bytes,tile,theme,project,box,word));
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
            await Promise.all(Array.from({length:Math.min(8,missing.length)},worker));
            if(incomplete){delete archives[theme];return "Partial coverage · Retry when online";}
            return summary;
        }
        // The boundary of a town (Overture divisions): its lines at zoom 10, tile by tile, without the edges that only
        // come from cutting the shape into tiles. Kept with the browsed tiles.
        async function outline(name,la,lo,online=true){
            const z=10,n=1024,fold=window.localMap.fold,first=[Math.floor((lo+180)*n/360),Math.floor(tileY(la,n))],todo=[first],seen=new Set(),lines=[];
            let id=null;
            while(todo.length && seen.size<12){
                const [x,y]=todo.shift(),key=[areaDownload.release,"divisions",z,x,y].join("/");
                if(seen.has(key))continue;
                seen.add(key);
                let bytes=(await stored(key).catch(()=>null))?.bytes;
                if(!bytes){
                    if(!online || !read)continue;
                    bytes=(await (archives.divisions??=archive("divisions",read)).getZxy(z,x,y))?.data||new ArrayBuffer(0);
                    save(key,bytes).catch(()=>{});
                }
                const layer=bytes.byteLength?vectorMaps.decode(bytes).division_area:null,found=[];
                for(let i=0;i<(layer?.length||0);i++){
                    const f=layer.feature(i),p=f.properties;
                    if(p.is_land===false || !["locality","localadmin"].includes(p.subtype))continue;
                    if(id?p.division_id===id:fold(p["@name"]||"")===fold(name) || String(p.names||"").toLowerCase().includes('"'+name.toLowerCase()+'"'))found.push(f);
                }
                const f=found.sort((a,b)=>(a.properties.subtype==="locality"?0:1)-(b.properties.subtype==="locality"?0:1))[0];
                if(!f)continue;
                id=f.properties.division_id;
                const e=f.extent,at=p=>[lat(y+p.y/e,n),lon(x+p.x/e,n)],inner=p=>p.x>0 && p.y>0 && p.x<e && p.y<e;
                for(const ring of f.loadGeometry()){
                    let line=[];
                    for(let i=1;i<ring.length;i++){
                        const a=ring[i-1],b=ring[i];
                        if(inner(a)||inner(b)){if(!line.length)line.push(at(a));line.push(at(b));}
                        else if(line.length){lines.push(line);line=[];}
                        for(const p of [a,b]){if(p.x<=0)todo.push([x-1,y]);if(p.x>=e)todo.push([x+1,y]);if(p.y<=0)todo.push([x,y-1]);if(p.y>=e)todo.push([x,y+1]);}
                    }
                    if(line.length)lines.push(line);
                }
            }
            return lines;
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
        return {draw,stop,ready,status,clear,search,water,outline};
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
    return {roadLayer,packedSize,create,visible,archive,parse,searchTiles,nearTiles,searchPoints,sections,install,removeSection,ranges,
        elevationPlan,complete,outdated,describe,item:permanent,corridor,corridorTiles,segmentPieces,trip,tilePieces,joinPieces,joinEnds,stitch,stored,save,keep,put,placeAreas};
})();
