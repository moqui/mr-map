// OpenStreetMap opening hours for place search, from the signed-in MR Moqui server (MapHoursServices.xml,
// plans/search.md "Opening hours"). The server keeps them by z12 web map tile as rows [name, lon, lat, hours, brand].
// A download keeps the tiles of its area with the section (streetStream.keep, owner = the section), so Open now works
// offline. Search reads them from the device; with Stream map on it also asks the server for missing tiles.
// The request goes through the shell's signed-in same-origin channel: no other host, no query text, no position
// beyond the tile names.
window.placeHours=(()=>{
    const Z=12,N=4096,BATCH=100,REASK=60000;
    const tileX=lon=>Math.min(N-1,Math.max(0,Math.floor((lon+180)/360*N)));
    const tileY=lat=>{
        const r=Math.max(-85.0511,Math.min(85.0511,lat))*Math.PI/180;
        return Math.min(N-1,Math.max(0,Math.floor((1-Math.asinh(Math.tan(r))/Math.PI)/2*N)));
    };
    const keyOf=tile=>"hours/"+Z+"/"+tile;
    // The tiles "x/y" of [west, south, east, north], or null over `cap` tiles.
    function tiles([w,s,e,n],cap=5000){
        const l=tileX(w),r=tileX(e),t=tileY(n),b=tileY(s),out=[];
        if((r-l+1)*(b-t+1)>cap)return null;
        for(let x=l;x<=r;x++)for(let y=t;y<=b;y++)out.push(x+"/"+y);
        return out;
    }
    const tileOf=(lat,lon)=>tileX(lon)+"/"+tileY(lat);
    let state="unknown",attribution="";
    const memory=new Map(),asked=new Map();
    const valid=rows=>Array.isArray(rows) && rows.length<=20000 && rows.every(r=>Array.isArray(r) && r.length===5 &&
        typeof r[0]==="string" && Number.isFinite(r[1]) && Number.isFinite(r[2]) && typeof r[3]==="string" && r[3].length<=400 && typeof r[4]==="string");
    const encode=rows=>new TextEncoder().encode(JSON.stringify(rows));
    const decode=bytes=>{try{const rows=JSON.parse(new TextDecoder().decode(bytes));return valid(rows)?rows:null;}catch(_){return null;}};
    // The server's answer for at most 100 tiles: {tiles, pending, failed}. A signed-out phone or a server without the
    // component sets the state and throws; the caller keeps what it has.
    async function ask(list,request){
        const res=await request("placeHours?"+new URLSearchParams({tiles:list.join(",")}));
        if(res.status===401 || res.status===403 || (res.redirected && !/placeHours/.test(res.url||""))){state="signed-out";throw Error(state);}
        if(res.status===404){state="unavailable";throw Error(state);}
        if(!res.ok || res.headers?.get?.("X-Moqui-Offline")){state=res.status===429?"limit":"offline";throw Error(state);}
        let body;
        try{body=await res.json();}catch(_){state="signed-out";throw Error(state);}
        if(!body || body.error || typeof body.tiles!=="object"){state=body?.error?.code==="notSignedIn"?"signed-out":"unavailable";throw Error(state);}
        state="ok";
        if(typeof body.attribution==="string")attribution=body.attribution.slice(0,200);
        return body;
    }
    const defaultRequest=path=>window.fetch("/apps/Map/"+path,{cache:"no-store",headers:{Accept:"application/json","X-Requested-With":"XMLHttpRequest"}});

    // Keep the hours of a downloaded area with it. `only`: the tiles to ask for (a large region asks only where it has
    // places). Returns {ready, pending, total} and keeps the pending tiles in the section's hours state.
    async function download({id,bounds,only,request=defaultRequest,store=window.streetStream}){
        const all=only||tiles(bounds,20000)||[];
        const stateKey="hours/state/"+id,old=await store.item(stateKey).catch(()=>null);
        let want=old?.want?.length && old.bounds===JSON.stringify(bounds)?old.want:all;
        let pending=old?.want?.length && old.bounds===JSON.stringify(bounds)?old.pending||[]:all.slice();
        const kept=new Set(),left=[];
        for(let i=0;i<pending.length;i+=BATCH){
            const part=pending.slice(i,i+BATCH);
            let body;
            try{body=await ask(part,request);}
            catch(_){left.push(...pending.slice(i));break;}
            for(const [tile,rows] of Object.entries(body.tiles||{})){
                if(!valid(rows))continue;
                await store.keep(keyOf(tile),encode(rows),id);
                memory.set(tile,rows);kept.add(tile);
            }
            for(const tile of part)if(!kept.has(tile))left.push(tile);
        }
        const next={owners:[id],bounds:JSON.stringify(bounds),want,pending:left,at:Date.now(),attribution};
        await store.put(stateKey,next);
        return {ready:want.length-left.length,pending:left.length,total:want.length,state};
    }
    // Every installed section: fetch the hours it has none of yet and the tiles still pending on the server.
    // `sections`: [{id, bounds, only?}]. Stops at the first refusal (signed out, offline, limit).
    async function sweep(sections,{request=defaultRequest,store=window.streetStream}={}){
        let pending=0,ready=0;
        for(const section of sections){
            const old=await store.item("hours/state/"+section.id).catch(()=>null);
            if(old && !old.pending?.length && old.bounds===JSON.stringify(section.bounds))continue;
            const only=old?undefined:typeof section.only==="function"?await section.only():section.only;
            const out=await download({...section,only,request,store});
            pending+=out.pending;ready+=out.ready;
            if(state!=="ok")break;
        }
        return {pending,ready,state};
    }
    // The hours rows of the tiles around `points`, from memory, the device and, when `online`, the server (the
    // missing tiles only, at most 100, asked again after a minute when pending).
    async function rowsFor(list,{online=false,request=defaultRequest,store=window.streetStream}={}){
        const out=new Map(),missing=[];
        for(const tile of list){
            if(memory.has(tile)){out.set(tile,memory.get(tile));continue;}
            let item=null;
            try{item=await store.stored(keyOf(tile));}catch(_){}
            const rows=item?.bytes?decode(item.bytes):null;
            if(rows){memory.set(tile,rows);out.set(tile,rows);continue;}
            if(!(Date.now()-(asked.get(tile)||0)<REASK))missing.push(tile);
        }
        if(online && missing.length && state!=="signed-out" && state!=="unavailable"){
            const part=missing.slice(0,BATCH);
            for(const tile of part)asked.set(tile,Date.now());
            try{
                const body=await ask(part,request);
                for(const [tile,rows] of Object.entries(body.tiles||{})){
                    if(!valid(rows))continue;
                    memory.set(tile,rows);out.set(tile,rows);
                    try{await store.save(keyOf(tile),encode(rows));}catch(_){}
                }
            }catch(_){}
        }
        return out;
    }
    // Join the hours to `points` (local metres of the open map; `degrees` and `project` convert): each place takes the
    // hours of the closest OSM feature within 80 m whose name or brand matches (placeSearch.joinHours). Returns the
    // number joined.
    async function join(points,{degrees,project,online=false,request,store}={}){
        const need=points.filter(p=>p && !p.meta?.h && p.kind!=="Address" && Array.isArray(p.point));
        if(!need.length || !window.placeSearch)return 0;
        const byTile=new Set();
        for(const p of need){
            const [lat,lon]=degrees(p.point);
            if(Number.isFinite(lat) && Number.isFinite(lon))byTile.add(tileOf(lat,lon));
            if(byTile.size>=400)break;
        }
        const found=await rowsFor([...byTile],{online,request,store});
        const rows=[];
        for(const list of found.values())for(const [name,lon,lat,text,brand] of list)rows.push([name,...project(lat,lon),text,brand]);
        return rows.length?placeSearch.joinHours(need,rows):0;
    }
    // The card line for a place without hours, by what the phone knows.
    function missing(){
        if(state==="signed-out")return "Hours: sign in to your server to add OpenStreetMap hours. Check before you go.";
        return "Hours: not in OpenStreetMap for this place. Check before you go.";
    }
    return {tiles,tileOf,download,sweep,rowsFor,join,missing,keyOf,
        get state(){return state;},get attribution(){return attribution;},reset(){memory.clear();asked.clear();state="unknown";}};
})();
