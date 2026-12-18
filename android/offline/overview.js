// Regional context only. Keep the device fix separate from street graphs and saved maps.
window.locationOverview = (() => {
    let atlas,cityIndex;
    const wrap=x=>((x+540)%360)-180;
    async function load(){
        if(!atlas){
            const res=await fetch("/shell/start/overview.json");
            if(!res.ok)throw Error("Overview unavailable");
            atlas=await res.json();
            cityIndex=atlas.cities.map(city=>({city,key:localMap.fold(city.slice(2,5).join(" ")),
                town:localMap.fold(city[2]),region:localMap.fold(city[3]||"")}));
        }
    }
    function draw(ctx,w,h,fix,underLabels){
        const {latitude:lat,longitude:lon,accuracy,scale}=fix;
        const dx=fix.dx||Math.max(.15,Math.cos(lat*Math.PI/180))*scale;
        const cx=w/2,cy=h*(fix.background ? .44 : .42);
        ctx.fillStyle="#addbe7";ctx.fillRect(0,0,w,h);
        if(!atlas){underLabels?.();return;}
        const path=([west,south,east,north,points],offset)=>{
            if((east+offset-lon)*dx < -cx || (west+offset-lon)*dx>cx ||
               (lat-north)*scale>h-cy || (lat-south)*scale < -cy)return false;
            for(let i=0;i<points.length;i++){
                const [x,y]=points[i];
                const u=cx+(x+offset-lon)*dx,v=cy+(lat-y)*scale;
                if(!i)ctx.moveTo(u,v);else ctx.lineTo(u,v);
            }
            return true;
        };
        ctx.lineWidth=1.2;
        for(const offset of [-360,0,360]){
            ctx.fillStyle="#e9efdf";ctx.strokeStyle="#88aba2";
            for(const polygon of atlas.land){
                ctx.beginPath();
                if(!path(polygon[0],offset))continue;
                for(const hole of polygon.slice(1))path(hole,offset);
                ctx.fill("evenodd");ctx.stroke();
            }
            ctx.strokeStyle="#aebba2";ctx.beginPath();
            for(const line of atlas.borders)path(line,offset);
            ctx.stroke();
        }
        const labels=underLabels?.()||[];
        ctx.font="600 13px system-ui";ctx.textBaseline="middle";ctx.lineWidth=3;
        for(const [x,y,name] of atlas.cities){
            const u=cx+wrap(x-lon)*dx,v=cy+(lat-y)*scale;
            if(u<4 || v<90 || u>w || v>h-100)continue;
            const end=u+ctx.measureText(name).width+12;
            if(end>w || labels.some(([left,right,top])=>u<right && end>left && Math.abs(top-v)<20))continue;
            labels.push([u,end,v]);
            ctx.fillStyle="#435c54";ctx.strokeStyle="#f5f8ee";
            ctx.strokeText(name,u+6,v);ctx.fillText(name,u+6,v);ctx.fillRect(u-2,v-2,4,4);
        }
        if(fix.background)return;
        ctx.beginPath();ctx.arc(cx,cy,Math.max(18,accuracy/111110*scale),0,2*Math.PI);
        ctx.fillStyle="#1967dc30";ctx.fill();
        ctx.beginPath();ctx.arc(cx,cy,9,0,2*Math.PI);ctx.fillStyle="#1967dc";ctx.fill();ctx.strokeStyle="white";ctx.stroke();
    }
    function cities(text){
        const query=localMap.fold(text);
        if(query.length<2)return [];
        const seen=new Set();
        return (cityIndex||[]).filter(entry=>entry.key.includes(query)).map(entry=>entry.city)
            .filter(([lon,lat,name])=>{
                const id=[name,lat.toFixed(2),lon.toFixed(2)].join("|");
                if(seen.has(id))return false;
                seen.add(id);return true;
            })
            .sort((a,b)=>Number(localMap.fold(b[2])===query)-Number(localMap.fold(a[2])===query)).slice(0,12)
            .map(([lon,lat,city,state,code])=>({name:[city,state===city?null:state,code].filter(Boolean).join(", "),lat,lon}));
    }
    function addressCity(text){
        const q=" "+localMap.fold(text).replace(/ +[0-9]{5}( [0-9]{4})?$/,"");
        const matches=(cityIndex||[]).filter(({city:[,,name,state,country]})=>
            [name+" "+state,name+" "+state+" "+country].some(label=>q.endsWith(" "+localMap.fold(label))));
        matches.sort((a,b)=>b.city[2].length-a.city[2].length);
        if(!matches.length || matches[1]?.key===matches[0].key)return null;
        const [lon,lat]=matches[0].city;
        return {lat,lon};
    }
    // Resolve the longest complete locality suffix. Avoid picking an arbitrary namesake.
    function businessCity(text,latitude,longitude){
        const q=localMap.fold(text),parts=q.split(" ");
        if(parts.length<2)return null;
        const candidates=[];
        const suffixes=new Set(parts.slice(1).map((_,i)=>parts.slice(i+1).join(" ")));
        for(const {city:[lon,lat,,,country],town:city,region,key} of cityIndex||[]){
            if(!q.includes(city))continue;
            const suffix=[key,region && country==="US" && localMap.states[region] && city+" "+localMap.states[region],
                region && city+" "+region,city].find(s=>s && suffixes.has(s));
            if(!suffix)continue;
            const query=q.slice(0,-suffix.length-1).replace(/ in$/,"");
            if(!query)continue;
            const gap=Math.hypot(lat-latitude,(lon-longitude)*Math.cos(latitude*Math.PI/180));
            candidates.push({query,city,region,lon,lat,gap,length:suffix.length});
        }
        candidates.sort((a,b)=>b.length-a.length||a.gap-b.gap);
        return candidates[0]||null;
    }
    function within([w,s,e,n]){
        return (atlas?.cities||[]).filter(([x,y])=>x>=w && x<=e && y>=s && y<=n);
    }
    // The country at a position: the country of the closest listed place within about 150 km, or null. Near a border
    // this can be the neighbour; the caller treats null as unknown.
    function country(lat,lon){
        let best=null,gap=Infinity;
        const k=Math.cos(lat*Math.PI/180);
        for(const [x,y,,,code] of atlas?.cities||[]){
            if(Math.abs(y-lat)>1.4)continue;
            const d=(y-lat)**2+((x-lon)*k)**2;
            if(d<gap){gap=d;best=code;}
        }
        return gap<1.8?best:null;
    }
    return {load,draw,cities,addressCity,businessCity,within,country};
})();
