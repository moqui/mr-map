// Overture GeoParquet is organized by spatial row groups. Read only overlapping groups.
window.areaDownload=(()=>{
    const release="2026-11-18.0";
    const themes=[
        ["transportation/segment","Streets",["class","subclass","road_surface","names","subtype","connectors","access_restrictions","road_flags","prohibited_transitions"]],
        ["addresses/address","Addresses",["street","number","unit","postal_city","address_levels","postcode","country"]],
        ["places/place","Places",["names","basic_category","addresses","operating_status"]],
        ["base/water","Water",["names","subtype","class","is_intermittent"]],
        ["base/infrastructure","Drinking water",["names","subtype","class"]]
    ];
    // Overture water classes as place kinds. Oceans and pools are left out: coasts come from the base map.
    const waterKinds={spring:"spring",hot_spring:"hot spring",stream:"stream",river:"river",lake:"lake",oxbow:"lake",
        lagoon:"lake",pond:"pond",reservoir:"reservoir",basin:"reservoir",water_storage:"reservoir",waterfall:"waterfall",
        canal:"canal",ditch:"ditch",drain:"drain",water:"water"};
    function waterKind(theme,row){
        if(theme==="base/infrastructure")return row.subtype==="water" && row.class==="drinking_water"?"drinking water":null;
        if(["ocean","human_made","wastewater"].includes(row.subtype))return null;
        const kind=waterKinds[row.class]||waterKinds[row.subtype];
        return kind && (row.is_intermittent && ["stream","river","spring","lake","pond"].includes(kind)?"seasonal "+kind:kind);
    }
    const rad=Math.PI/180;
    function length(a,b){
        const y=(a[1]+b[1])*rad/2,d=1-.00669438*Math.sin(y)**2;
        return Math.hypot((a[0]-b[0])*Math.cos(y)*6378137/Math.sqrt(d),(a[1]-b[1])*6335439.33/d**1.5)*rad;
    }
    function venueAddresses(addresses){
        if(typeof addresses==="string")try{addresses=JSON.parse(addresses);}catch(_){return [];}
        const rows=[];
        for(const a of Array.isArray(addresses)?addresses:[]){
            const parts=/^(\d+[A-Za-z]?)\s+(.+)$/.exec(a?.freeform?.trim()||"");
            if(!parts || !a.locality)continue;
            rows.push([parts[2],parts[1],"",a.locality,(a.region||"").replace(/^[A-Z]{2}-/,""),a.postcode||"",a.country||""]);
        }
        return rows;
    }
    // Pedestrian weight speeds in km/h follow Organic Maps' pedestrian model (routing_common/pedestrian_model.cpp,
    // AllAllowed). A lower speed only makes the router prefer other ways. Motorways need an explicit foot permit.
    const walkSpeeds={footway:5.5,pedestrian:5.5,path:5,track:5,living_street:5,service:4.5,unclassified:4.5,
        residential:4.5,tertiary:4,unknown:4,cycleway:4,secondary:3,steps:3,primary:2,trunk:1,bridleway:1};
    const footPermit=rules=>rules.some(r=>["allowed","designated"].includes(r.access_type) &&
        !r.between && r.when?.mode?.includes("foot") && !Object.entries(r.when).some(([k,v])=>k!=="mode" && v));
    function directions(row){
        const rules=row.access_restrictions||[];
        if(!walkSpeeds[row.class||"unknown"] && !footPermit(rules))return 0;
        // Turn restrictions bind vehicles. A walker may still use the segment.
        if(row.road_flags?.some(f=>f.values?.includes("is_indoor")))return 0;
        let mask=3;
        for(const r of rules){
            const when=r.when||{};
            if(r.access_type!=="denied" || (when.mode?.length && !when.mode.includes("foot")))continue;
            // Like access=destination: a walker may use it to reach a place on it.
            if(when.using?.some(u=>["at_destination","as_customer"].includes(u)))continue;
            // A one-way street binds vehicles. A walker goes both ways unless the rule names foot (oneway:foot).
            if(when.heading && !when.mode?.includes("foot"))continue;
            mask &= when.heading==="forward"?2:when.heading==="backward"?1:0;
        }
        return mask;
    }
    // The surface of the whole segment, or of its longest part when Overture splits it.
    function surface(row){
        let best="",span=-1;
        for(const s of row.road_surface||[]){
            const [a,b]=s.between||[0,1];
            if(b-a>span && s.value){best=s.value;span=b-a;}
        }
        return best;
    }
    const attributes=row=>[row.class||"unknown",row.subclass||"",surface(row)];
    function create(name,lat,lon,km=3){
        if(![3,6,12,24].includes(km))throw Error("Invalid section size.");
        if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>89.9)throw Error("Select a valid location.");
        const half=.0045*km,s=lat-half,n=lat+half,scale=111320*Math.cos((n+s)*Math.PI/360);
        const w=lon-km*500/scale,e=lon+km*500/scale;
        if(w< -180||e>180)throw Error("Choose an area away from the date line.");
        const region={name:name.slice(0,80),bounds:[w,s,e,n],scale,credits:"© OpenStreetMap contributors · Overture Maps Foundation "+release+
            " · Transportation, addresses, places and water. See https://docs.overturemaps.org/attribution/"};
        const pack={release,region,land:[],roads:[],edges:[],places:[],connectors:[],waterways:[]};
        const nodes=new Map(),seen=new Set(),sources=new Set();
        const intersects=([x,y,r,t])=>x<=e && r>=w && y<=n && t>=s;
        const inside=([x,y])=>x>=w && x<=e && y>=s && y<=n;
        // Within `m` metres of the square. Edges that cross the edge keep their outer part, up to 2.5 km.
        const near=m=>([x,y])=>x>=w-m/scale && x<=e+m/scale && y>=s-m/111110 && y<=n+m/111110;
        const reach=near(2500),border=p=>!inside(p) || !near(-300)(p);
        const named=new Set();
        function connect(link,p){
            const id=node(link);
            if(border(p) && !named.has(id) && link.connector_id.length<=64){named.add(id);pack.connectors.push([id,link.connector_id]);}
            return id;
        }
        const xy=([x,y])=>[Math.round((x-w)*scale*10)/10,Math.round((n-y)*1111100)/10];
        function point(label,kind,p,address){
            if(!label || !inside(p))return;
            const [x,y]=xy(p),key=[label,x,y].join("|");
            if(!seen.has(key)){seen.add(key);pack.places.push(address?[label,kind,x,y,address]:[label,kind,x,y]);}
        }
        function node(link){
            const id=link.connector_id;
            if(!nodes.has(id))nodes.set(id,nodes.size);
            return nodes.get(id);
        }
        // Local points at least 3 m apart, at most 30,000 per line.
        function thin(points){
            const out=[];
            for(const p of points){
                const q=xy(p),last=out.at(-1);
                if(!last || Math.hypot(q[0]-last[0],q[1]-last[1])>=3)out.push(q);
            }
            const stride=Math.ceil(out.length/30000);
            return stride>1?out.filter((_,i)=>i%stride===0):out;
        }
        // Clip a polygon ring to the square (Sutherland–Hodgman).
        function clip(ring){
            let out=ring;
            for(const [axis,limit,keep] of [[0,w,v=>v>=w],[0,e,v=>v<=e],[1,s,v=>v>=s],[1,n,v=>v<=n]]){
                const input=out;out=[];
                for(let i=0;i<input.length;i++){
                    const a=input[i],b=input[(i+1)%input.length],ia=keep(a[axis]),ib=keep(b[axis]);
                    if(ia)out.push(a);
                    if(ia!==ib){
                        const t=(limit-a[axis])/(b[axis]-a[axis]);
                        out.push(axis?[a[0]+t*(b[0]-a[0]),limit]:[limit,a[1]+t*(b[1]-a[1])]);
                    }
                }
                if(!out.length)return [];
            }
            return thin(out);
        }
        // The parts of a line inside the square, each with one point past the edge.
        function runs(line){
            const parts=[];let run=[];
            line.forEach((p,i)=>{
                if(inside(p) || inside(line[i-1]||p) || inside(line[i+1]||p))run.push(p);
                else if(run.length){parts.push(run);run=[];}
            });
            if(run.length)parts.push(run);
            return parts.map(thin).filter(r=>r.length>=2);
        }
        function water(theme,row,title){
            const kind=waterKind(theme,row);
            if(!kind)return;
            const coords=row.geometry.coordinates,type=row.geometry.type;
            const label=title || (["spring","seasonal spring","hot spring","drinking water","waterfall"].includes(kind)?kind[0].toUpperCase()+kind.slice(1):"");
            if(type==="Point")return point(label,kind,coords);
            if(type==="LineString" || type==="MultiLineString"){
                for(const line of type==="LineString"?[coords]:coords){
                    for(const run of runs(line))pack.waterways.push([kind,title,run]);
                    if(title)point(title,kind,line[Math.floor(line.length/2)]);
                }
                return;
            }
            if(type!=="Polygon" && type!=="MultiPolygon")return;
            for(const polygon of type==="Polygon"?[coords]:coords){
                const rings=polygon.map(clip);
                if(rings[0].length<3)continue;
                pack.land.push(["water",...rings.filter(r=>r.length>=3)]);
                if(title){
                    const [x,y]=rings[0].reduce(([a,b],[c,d])=>[a+c/rings[0].length,b+d/rings[0].length],[0,0]);
                    point(title,kind,[w+x/scale,n-y/111110]);
                }
            }
        }
        function accept(theme,row){
            const b=row.bbox;
            if(!b || !intersects([b.xmin,b.ymin,b.xmax,b.ymax]))return;
            if(pack.places.length>180000 || pack.edges.length>160000 || pack.roads.length>100000 || pack.waterways.length>60000)
                throw Error("This section is too dense. Choose a smaller square.");
            const coords=row.geometry?.coordinates;
            if(!coords)throw Error("Unsupported map geometry.");
            for(const src of row.sources||[])sources.add([src.dataset,src.license].filter(Boolean).join(" · "));
            if(theme==="addresses/address"){
                const levels=row.address_levels||[];
                const address=[row.street,row.number,row.unit,row.postal_city||(levels.length>1?levels.at(-1)?.value:""),
                    levels[0]?.value,row.postcode,row.country].map(v=>v||"");
                return point(address.slice(0,3).filter(Boolean).join(" "),"Address",coords,address);
            }
            const title=row.names?.primary||"";
            if(theme.startsWith("base/"))return water(theme,row,title);
            if(theme==="places/place"){
                if(row.operating_status==="permanently_closed")return;
                for(const fields of venueAddresses(row.addresses))point(title+" · "+fields[1]+" "+fields[0],"Address",coords,fields);
                return point(title,(row.basic_category||"Place").replaceAll("_"," "),coords);
            }
            if(row.subtype!=="road" || row.geometry.type!=="LineString" || coords.length<2)return;
            pack.roads.push([row.class||"road",title,coords.map(xy)]);
            point(title,["path","footway","cycleway","track","bridleway"].includes(row.class)?"Path":"Road",coords[Math.floor(coords.length/2)]);
            const mask=directions(row);
            if(!mask || !row.connectors?.length)return;
            let total=0;
            const distances=coords.map((p,i)=>i?total+=length(coords[i-1],p):0);
            let k=0,prev=null;
            for(const c of row.connectors.sort((a,b)=>a.at-b.at)){
                const target=total*c.at;
                while(k+1<coords.length && Math.abs(distances[k+1]-target)<Math.abs(distances[k]-target))k++;
                if(!c.connector_id || !Number.isFinite(target) || Math.abs(distances[k]-target)>.5){prev=null;continue;}
                if(prev && k>prev.k){
                    const path=coords.slice(prev.k,k+1);
                    if(path.every(reach))pack.edges.push([connect(prev.c,path[0]),connect(c,path.at(-1)),mask,title||row.class,path.map(xy),attributes(row)]);
                }
                prev={c,k};
            }
        }
        return {pack,accept,intersects,finish(){
            if(!pack.edges.length || !pack.places.length)throw Error("No searchable walking map here. Choose another center.");
            region.credits+="\n"+[...sources].sort().join("\n");
            regionFiles.validate(pack);
            return pack;
        }};
    }
    function bytes(answer){
        if(answer.bytes)return answer.bytes;
        if(!answer.bodyBase64)return new TextEncoder().encode(answer.body);
        const raw=atob(answer.bodyBase64),out=new Uint8Array(raw.length);
        for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
        return out;
    }
    async function download({name,lat,lon,km=3,signal,progress,streetsOnly=false,read=window.moquiDesktop?.packages?.overture}){
        if(!read)throw Error("This Android version cannot download street data.");
        const area=create(name,lat,lon,km);
        const {parquetMetadataAsync,parquetReadObjects,compressors}=window.regionReader;
        let count=0,status="",queue=Promise.resolve();
        const check=()=>{if(signal.aborted)throw Error("Download canceled.");};
        async function request(url,a,b){
            check();
            const result=await read(url,a,b);
            check();
            if(result.status!==(a===undefined?200:206))throw Error("Map source returned "+result.status+". Try again.");
            const data=bytes(result);
            if(a!==undefined && data.length!==b-a){
                const err=Error("Incomplete map data. Retry the download.");
                err.telemetryReason="incomplete";
                throw err;
            }
            count+=data.length;progress(status,count);
            window.mapTelemetry?.step("mr-map:DownloadRegion/addon");
            return data;
        }
        async function json(url){return JSON.parse(new TextDecoder().decode(await request(url)));}
        function fileFor(asset){
            const byteLength=asset["file:size"];
            return {byteLength,slice(start,end=byteLength){
                // Limit native IPC to one 2 MiB block at a time.
                queue=queue.then(async()=>{
                    check();
                    if(start<0||end>byteLength||end-start>48*1024*1024)throw Error("Map block exceeds device limit.");
                    const buf=new Uint8Array(end-start);
                    for(let i=start;i<end;i+=2097152)buf.set(await request(asset.href,i,Math.min(end,i+2097152)),i-start);
                    return buf.buffer;
                });
                return queue;
            }};
        }
        for(const [theme,label,columns] of themes){
            if(streetsOnly && theme!=="transportation/segment")continue;
            status=label;progress(status,count);
            const catalog=await json("https://stac.overturemaps.org/"+release+"/"+theme+"/collection.json");
            const urls=catalog.links.filter(l=>l.rel==="item").map(l=>l.href);
            const boxes=catalog.extent.spatial.bbox.slice(1);
            if(boxes.length!==urls.length)throw Error("Map catalog changed. Update the app.");
            for(const [i,url] of urls.entries()){
                if(!area.intersects(boxes[i]))continue;
                const item=await json(url);
                if(!area.intersects(item.bbox))continue;
                const file=fileFor(item.assets.aws);
                const metadata=await parquetMetadataAsync(file);
                let rowEnd=0;
                for(const group of metadata.row_groups){
                    const rowStart=rowEnd;
                    rowEnd+=Number(group.num_rows);
                    const stats=group.columns.map(c=>c.meta_data).filter(m=>m.path_in_schema[0]==="bbox");
                    const bounds=["xmin","ymin","xmax","ymax"].map((key,j)=>{
                        const s=stats.find(m=>m.path_in_schema[1]===key)?.statistics;
                        return Number(j<2?s?.min_value??s?.min:s?.max_value??s?.max);
                    });
                    if(!bounds.every(Number.isFinite))throw Error("Missing spatial index.");
                    if(!area.intersects(bounds))continue;
                    check();
                    const rows=await parquetReadObjects({file,metadata,compressors,columns:["bbox","geometry","sources",...columns],rowStart,rowEnd});
                    for(const row of rows)area.accept(theme,row);
                }
            }
        }
        check();
        // Elevation is optional: a section without it still routes. A reader that refuses the host is skipped too.
        if(!streetsOnly && window.demReader){
            status="Elevation";progress(status,count);
            try{
                const dem=await demReader.grid(area.pack.region.bounds,async(url,a,b)=>{
                    check();
                    const answer=await read(url,a,b);
                    if(answer.status===206)count+=b-a;
                    progress(status,count);
                    return answer;
                });
                if(dem){area.pack.dem=dem;area.pack.region.credits+="\n"+dem.credits;delete dem.credits;}
            }catch(error){
                if(signal.aborted)throw error;
                console.warn("Elevation not saved: "+String(error?.message||error).slice(0,120));
            }
        }
        check();
        return area.finish();
    }
    return {download,create,release,venueAddresses,walkSpeeds,waterKind,length,directions};
})();
