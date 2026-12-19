// Search records independently of displayed tiles. External search requires an explicit endpoint.
window.discovery=(()=>{
    const aliases={west:"w",east:"e",north:"n",south:"s",drive:"dr",road:"rd",street:"st",avenue:"ave",boulevard:"blvd",terrace:"ter",lane:"ln",court:"ct",parkway:"pkwy",highway:"hwy",northeast:"ne",northwest:"nw",southeast:"se",southwest:"sw"};
    const normalize=s=>String(s||"").normalize("NFKD").toLowerCase().replace(/\p{M}/gu,"").replace(/[^\p{L}\p{N}]+/gu," ").trim().split(" ").map(x=>aliases[x]||x).join(" ");
    function close(a,b){
        if(a.length<5 || Math.abs(a.length-b.length)>1 || /\d/.test(a+b))return false;
        let i=0;while(i<a.length && a[i]===b[i])i++;
        return a.length===b.length ? a.slice(i+1)===b.slice(i+1) || a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2)
            : a.length>b.length?a.slice(i+1)===b.slice(i):a.slice(i)===b.slice(i+1);
    }
    function index(rows){
        return rows.map(row=>{
            const [name,kind,,,city,state,address]=row;
            const label=normalize(name+" "+kind), street=normalize(address);
            return {row,label,street,words:new Set((label+" "+street+" "+normalize([city,state].filter(Boolean).join(" "))).split(" "))};
        });
    }
    function lookup(records,text,[lat,lon]){
        const q=normalize(text),terms=q.split(" "),hits=[];
        if(q.length<3)return hits;
        // A number in the address must match the house number, not a route or ZIP code.
        const house=/^([0-9]+) /.exec(q)?.[1];
        for(const {row,label,street,words} of records){
            if(house && /^\d+ /.test(street) && !street.startsWith(house+" ") && !label.startsWith(q))continue;
            let score=label===q||street===q?0:label.startsWith(q+" ")||street.startsWith(q+" ")?1:2;
            if(score===2){
                for(const term of terms){
                    if(words.has(term))continue;
                    if(![...words].some(w=>close(term,w))){score=99;break;}
                    score++;
                }
                if(score>3)continue;
            }
            const distance=Math.hypot((row[2]-lat)*111,(row[3]-lon)*111*Math.cos(lat*Math.PI/180));
            hits.push({row,score,distance});
        }
        return hits.sort((a,b)=>a.score-b.score||a.distance-b.distance).slice(0,12);
    }
    // Build only after a submitted query misses the smaller local indexes.
    async function places(rows,current){
        const words=new Map();
        for(let i=0;i<rows.length;i++){
            if(i%500===0){
                await new Promise(resolve=>requestAnimationFrame(resolve));
                if(!current())return null;
            }
            const [name,kind,,,town,state,address]=rows[i];
            for(const token of new Set(normalize([name,kind,town,state,address].join(" ")).split(" "))){
                if(!words.has(token))words.set(token,[]);
                words.get(token).push(rows[i]);
            }
        }
        return words;
    }
    function matches(words,text,point){
        const lists=normalize(text).split(" ").map(t=>words.get(t)).filter(Boolean);
        if(!lists.length)return [];
        const rows=lists.sort((a,b)=>a.length-b.length)[0];
        return lookup(index(rows),text,point);
    }
    function trafficStatus(route, trip){
        if(trip.trafficAt && coverage(route)!=="Estimated without live traffic")
            return coverage(route)+" · "+new Date(trip.trafficAt).toLocaleTimeString([], {hour:"numeric",minute:"2-digit",hour12:window.mapClockHour12?.()});
        return "Estimated without live traffic · "+(trip.trafficNote||"No traffic data");
    }
    function provider(value){
        if(!value)return null;
        try{
            const url=new URL(value);
            if(url.protocol==="https:" && !url.username && !url.password && !url.search && !url.hash)return url;
        }catch(_){}
        return null;
    }
    async function request(url,params,signal){
        for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
        const response=await fetch(url,{credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",signal,cache:"no-store"});
        if(!response.ok || Number(response.headers.get("content-length"))>1048576)throw Error("Unavailable");
        const reader=response.body.getReader(),decoder=new TextDecoder();
        let body="",size=0;
        for(;;){
            const {done,value}=await reader.read();
            if(done)break;
            if((size+=value.byteLength)>1048576){await reader.cancel();throw Error("Response too large");}
            body+=decoder.decode(value,{stream:true});
        }
        return JSON.parse(body+decoder.decode());
    }
    async function search(url,text,signal){
        const result=await request(url,{text:text.slice(0,200),size:12},signal);
        if(!Array.isArray(result?.features))throw Error("Expected a feature collection");
        return result.features.slice(0,12).flatMap(f=>{
            if(!Array.isArray(f?.geometry?.coordinates)||f.geometry.type!=="Point")return [];
            const [lon,lat]=f.geometry?.coordinates||[],p=f.properties||{};
            if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>85||Math.abs(lon)>180||typeof p.label!=="string"||!p.label.trim())return [];
            return [[p.label.slice(0,160),String(p.layer||"Place").slice(0,40),lat,lon]];
        });
    }
    const defaults=new WeakMap();
    function clearTraffic(graph){
        for(const e of graph.edges)if(defaults.has(e)){
            e.speeds.drive=defaults.get(e);
            defaults.delete(e);
        }
    }
    function applyTraffic(graph,snapshot,now=Date.now(),release){
        clearTraffic(graph);
        if(!snapshot || (release!==undefined && snapshot.release!==release) ||
            !snapshot.speeds || typeof snapshot.speeds!=="object" || Array.isArray(snapshot.speeds))return 0;
        if(!Number.isFinite(snapshot.at)||snapshot.at>now||now-snapshot.at>300000)return 0;
        let applied=0;
        for(const e of graph.edges){
            const speed=snapshot.speeds?.[e.seg];
            if(!e.seg||!Number.isFinite(speed)||speed<=0||speed>160||!e.rules.drive.mask)continue;
            defaults.set(e,e.speeds.drive);
            e.speeds.drive=Math.min(e.speeds.drive,speed);
            applied++;
        }
        return applied;
    }
    function coverage(route){
        const roads=(route.segments||[]).filter(Boolean);
        const count=roads.filter(e=>defaults.has(e)).length;
        return count===0?"Estimated without live traffic":(count===roads.length?"Traffic snapshot":"Partial traffic snapshot");
    }
    function downloadMode(route){return route.trail||route.plan||route.track?"hike":route.mode||"walk";}
    // Use overlapping grid cells so return paths and shared trail approaches reuse tiles.
    function tripSections(points,mode){
        const cells=new Map(),elevation=mode==="hike",step=.04;
        function add(lat,lon){
            if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>85||Math.abs(lon)>180)throw Error("Outside supported map bounds");
            const x=Math.min(4499,Math.floor(lon/step)),y=Math.floor(lat/step);
            const id="trip-"+(elevation?"hill":"road")+"-"+x+"-"+y;
            const pad=elevation?.012:.004;
            const bounds=[Math.max(-180,x*step-pad),y*step-pad,Math.min(180,(x+1)*step+pad),(y+1)*step+pad];
            cells.set(id,{id,bounds,elevation,name:(elevation?"Hike":"Route")+" · "+(y*step).toFixed(2)+", "+(x*step).toFixed(2)});
            if(cells.size>64)throw Error("Divide this trip into shorter offline sections.");
        }
        for(let i=0;i<points.length;i++){
            const [a,b]=points[i], [c,d]=points[i+1]||points[i];
            if(Math.abs(d-b)>180)throw Error("Split this route at the date line.");
            const count=Math.max(1,Math.ceil(Math.max(Math.abs(a-c),Math.abs(b-d))/.005));
            for(let n=0;n<count;n++)add(a+(c-a)*n/count,b+(d-b)*n/count);
        }
        return [...cells.values()];
    }
    return {tripSections,index,lookup,places,matches,provider,request,search,applyTraffic,clearTraffic,coverage,trafficStatus,downloadMode};
})();
