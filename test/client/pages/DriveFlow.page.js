// The drive flow on the map: Directions → the Drive sheet with alternatives and avoid options → Start → the driving
// view at car speed → a missed turn and a reroute in the car's direction → arrival with parking. Synthetic streets
// near 0.5°S 20.5°E (no real place), served as fake z14 tiles; synthetic GPS.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
function waitFor(check,ms=6000){
    if(check())return Promise.resolve();
    return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{watch.disconnect();clearInterval(poll);reject(Error("Still waiting: "+get(".content")?.textContent));},ms);
        const done=()=>{if(check()){clearTimeout(timer);watch.disconnect();clearInterval(poll);resolve();}};
        const watch=new MutationObserver(done);
        const poll=setInterval(done,100);
        watch.observe(field,{childList:true,subtree:true,characterData:true});
    });
}
const n=16384,tileY=v=>(1-Math.asinh(Math.tan(v*Math.PI/180))/Math.PI)*n/2,tileX=v=>(v+180)*n/360;
const LAT=-0.5,LON=20.5,D=0.0045;
// A 6 × 6 grid of 500 m blocks: east–west streets, north–south avenues, one faster primary road on the south edge.
function gridTiles(){
    const decode=bytes=>{
        const [x,y]=new Uint32Array(bytes),e=4096,features=[];
        const local=(lat,lon)=>({x:Math.round((tileX(lon)-x)*e),y:Math.round((tileY(lat)-y)*e)});
        const line=(id,name,cls,points)=>features.push({type:2,extent:e,properties:{id,"@name":name,class:cls,subtype:"road"},
            loadGeometry:()=>[points.map(([la,lo])=>local(la,lo))]});
        for(let i=0;i<=5;i++){
            // A vertex at every crossing: streets meet there, as Overture connectors do.
            line("st"+i,"Street "+i,i===0?"primary":"residential",[0,1,2,3,4,5].map(j=>[LAT-i*D,LON+j*D]));
            line("av"+i,"Avenue "+i,"residential",[0,1,2,3,4,5].map(j=>[LAT-j*D,LON+i*D]));
        }
        // One place, a fuel station at the far corner of the grid.
        const pt=local(LAT-4*D,LON+4*D),places=[{type:1,extent:e,properties:{"@name":"Synthetic Fuel","basic_category":"gas_station"},loadGeometry:()=>[[pt]]}];
        const inTile=pt.x>=0 && pt.y>=0 && pt.x<=e && pt.y<=e;
        return {segment:{length:features.length,feature:i=>features[i]},place:{length:inTile?1:0,feature:i=>places[i]}};
    };
    const PM=class{async getZxy(z,x,y){return {data:new Uint32Array([x,y]).buffer};}};
    return {PM,decode};
}
let fixes=null;
const geo={getCurrentPosition(ok){ok({coords:{latitude:LAT,longitude:LON,accuracy:5}});},
    watchPosition(ok){fixes=ok;return 7;},clearWatch(){fixes=null;}};
const fix=(lat,lon,speed,heading,t)=>fixes?.({coords:{latitude:lat,longitude:lon,accuracy:5,speed,heading},timestamp:t});
test("Directions to a place 2.5 km away open the Drive sheet with up to three routes and avoid options",async()=>{
    await waitFor(()=>get("canvas"));
    const fake=gridTiles();
    vectorMaps.PMTiles=fake.PM;vectorMaps.decode=fake.decode;
    window.moquiDesktop={packages:{overture:()=>{throw Error("not used");}}};
    Object.defineProperty(navigator,"geolocation",{configurable:true,value:geo});
    // The chips for driving.
    for(const chip of ["Gas","Food","Coffee","Grocery","Parking","EV charging"])assert.ok(get('[data-act="find-'+chip+'"]'),chip);
    const input=get("input");
    input.value=(LAT-5*D)+", "+(LON+5*D);input.dispatchEvent(new Event("input"));
    get('[data-act="pick0"]').click();
    get('[data-act="directions"]').click();
    await waitFor(()=>get('[data-act="guide"]'));
    // The road information answer can come after the first plan; the sheet is drawn again when it comes.
    await waitFor(()=>!get(".content").textContent.includes("Checking traffic"));
    assert.ok(get('[data-act="mode-drive"]').getAttribute("aria-selected")==="true","drive is the default");
    assert.equal(get("h2").textContent,"Drive");
    assert.ok(/^\d+ min$/.test(get(".sum b").textContent),get(".sum").textContent);
    assert.ok(/^Arrive .* · via /.test(get(".sum").textContent.replace(/^\d+ min/,"")),get(".sum").textContent);
    // The fastest route is there at once; the others come a moment later.
    await waitFor(()=>field.querySelectorAll('[data-act^="alt-"]').length>1);
    const alts=field.querySelectorAll('[data-act^="alt-"]');
    assert.ok(alts.length>=2 && alts.length<=3,"routes "+alts.length);
    for(const k of ["highways","tolls","unpaved"])assert.ok(get('[data-act="avoid-'+k+'"]'),k);
    // The sheet draws before the server's road answer comes ("Checking traffic…"), then says what the times use.
    await waitFor(()=>!get(".content").textContent.includes("Checking traffic"));
    assert.ok(get(".content").textContent.includes("Times use road speeds"),"honest traffic state: "+get(".content").textContent);
    get('[data-act="alt-1"]').click();
    assert.equal(get('[data-act="alt-1"]').getAttribute("aria-pressed"),"true");
    get('[data-act="alt-0"]').click();
    get('[data-act="avoid-tolls"]').click();
    await waitFor(()=>get('[data-act="guide"]'));
    assert.ok(get(".content").textContent.includes("Toll roads are not marked"),get(".content").textContent);
    get('[data-act="avoid-tolls"]').click();
    await waitFor(()=>get('[data-act="guide"]'));
});
test("Start: the turn, the speed and the arrival show; cues come 4-30 s before the turn; a missed turn reroutes forward within 3 s",async()=>{
    const logs=[],observer=window.onDriveEvent;
    window.onDriveEvent=e=>logs.push(e);
    try{
        get('[data-act="close"]')?.click();
        const input=get("input");
        // Street 0 (the fast road) east for 1 km, then right onto Avenue 2.
        input.value=(LAT-5*D)+", "+(LON+2*D);input.dispatchEvent(new Event("input"));
        get('[data-act="pick0"]').click();
        get('[data-act="directions"]').click();
        await waitFor(()=>get('[data-act="guide"]'));
        get('[data-act="guide"]').click();
        await waitFor(()=>fixes && get(".nav-banner.drive"));
        assert.ok(field.classList.contains("driving"));
        assert.ok(get('[data-act="stop-guide"]') && get('[data-act="report"]') && get('[data-act="along"]') && get('[data-act="overview"]'));
        const t0=Date.now(),turnAt=2*D*111320/15;
        let t=0;
        for(;t<Math.ceil(turnAt)+5;t++)fix(LAT,LON+(15*t)/111320,15,90,t0+t*1000);
        assert.ok(/^\d+$/.test(get(".speedo .speed b").textContent) && get(".speedo").textContent.includes("km/h"),get(".speedo").textContent);
        // No position any more: no old speed, and the banner says why. The next position brings it back.
        window.mapGpsLost=1;
        await waitFor(()=>/GPS signal lost/.test(get(".nav-banner").textContent));
        delete window.mapGpsLost;
        assert.equal(get(".speedo .speed b").textContent,"--");
        fix(LAT,LON+(15*t)/111320,15,90,t0+t*1000);
        assert.ok(!/GPS signal lost/.test(get(".nav-banner").textContent) && /^\d+$/.test(get(".speedo .speed b").textContent));
        const cues=logs.filter(e=>e.type==="cue");
        const first=cues.find(c=>c.kind==="first"),now=cues.find(c=>c.kind==="now");
        assert.ok(first && /^In \d+ meters, turn right onto Avenue 2\.$/.test(first.text),JSON.stringify(cues));
        assert.ok(now && now.text.startsWith("Turn right onto Avenue 2"),JSON.stringify(cues));
        for(const c of [first,now]){
            const lead=(2*D*111320-c.along)/15-driveGuide.LEAD;
            assert.ok(lead>=4 && lead<=30,c.kind+" "+lead.toFixed(1)+" s before the turn");
        }
        // The car went on east past Avenue 2: rerouted within 3 fixes, going on east (no U-turn).
        const passed=logs.filter(e=>e.type==="reroute");
        assert.ok(passed.length>=1,logs.join("\n"));
        assert.ok(passed[0].t-t0<=(turnAt+4)*1000+1000,"late reroute");
        assert.ok(Math.abs(passed[0].heading-90)<30,"rerouted heading "+JSON.stringify(passed[0]));
        assert.ok(passed[0].ms<3000,"reroute took "+passed[0].ms+" ms");
        get('[data-act="stop-guide"]').click();
        assert.ok(!field.classList.contains("driving"));
    }finally{window.onDriveEvent=observer;}
});
test("Arrival: the side of the destination, then Parking nearby",async()=>{
    get('[data-act="close"]')?.click();
    const input=get("input");
    input.value=LAT+", "+(LON+5*D);input.dispatchEvent(new Event("input"));
    get('[data-act="pick0"]').click();
    get('[data-act="directions"]').click();
    await waitFor(()=>get('[data-act="guide"]'));
    get('[data-act="guide"]').click();
    await waitFor(()=>fixes && get(".nav-banner.drive"));
    const t0=Date.now(),metres=5*D*111320;
    for(let t=0;t*15<=metres+30;t++)fix(LAT,LON+Math.min(metres,15*t)/111320,15,90,t0+t*1000);
    await waitFor(()=>get("h2")?.textContent==="You have arrived");
    assert.ok(/Your destination is (ahead|on the (left|right))/.test(get(".content small").textContent),get(".content small").textContent);
    assert.ok(get('[data-act="arrive-parking"]'));
});
test("Traffic and reports from the server: route colors and times, police activity with its source, one-tap reporting",async()=>{
    const real=window.fetch,posts=[];
    window.fetch=async(path,opt)=>{
        if(String(path).startsWith("/apps/Map/roadInfo"))return new Response(JSON.stringify({speeds:[{seg:"st0",kmh:12,samples:4,ageMinutes:2}],
            reports:[{id:"r1",type:"police",lat:LAT,lon:LON+0.5*D,source:"feed",ageMinutes:5,attribution:"Test city open data"},
                {id:"r2",type:"crash",lat:LAT-D,lon:LON+D,source:"crowd",ageMinutes:3,confirmations:2}],sources:[]}),{status:200});
        if(String(path).startsWith("/apps/Map/roadReport")){posts.push(String(opt?.body));return new Response(JSON.stringify({report:{id:"r3",type:"hazard",lat:LAT,lon:LON}}),{status:200});}
        return real(path,opt);
    };
    try{
        get('[data-act="close"]')?.click();
        const input=get("input");
        input.value=(LAT-D)+", "+(LON+2*D);input.dispatchEvent(new Event("input"));
        get('[data-act="pick0"]').click();
        get('[data-act="directions"]').click();
        await waitFor(()=>get('[data-act="guide"]') && get(".content").textContent.includes("Traffic from MR Map drivers"));
        // Street 0 at 12 km/h: the fastest route now avoids it.
        const text=get(".content").textContent;
        assert.ok(/Police activity · 5 min ago · Test city open data/.test(text) || !text.includes("Street 0"),text);
        get('[data-act="guide"]').click();
        await waitFor(()=>fixes && get(".nav-banner.drive"));
        get('[data-act="report"]').click();
        assert.equal(field.querySelectorAll(".report-grid .big").length,5);
        get('[data-act="send-hazard"]').click();
        await waitFor(()=>posts.length>0);
        assert.ok(posts[0].includes("operation=create") && posts[0].includes("type=hazard"),posts[0]);
        await waitFor(()=>get('[data-act="stop-guide"]'));
        get('[data-act="stop-guide"]').click();
        assert.ok(!field.classList.contains("driving"));
    }finally{window.fetch=real;}
});
test("Search along the route: a place near the route ahead with the time it adds, then Add stop keeps guidance on",async()=>{
    get('[data-act="stop-guide"]')?.click();
    get('[data-act="close"]')?.click();
    const input=get("input");
    input.value=(LAT-5*D)+", "+(LON+5*D);input.dispatchEvent(new Event("input"));
    get('[data-act="pick0"]').click();
    get('[data-act="directions"]').click();
    await waitFor(()=>get('[data-act="guide"]'));
    get('[data-act="guide"]').click();
    await waitFor(()=>fixes && get(".nav-banner.drive"));
    const t0=Date.now();
    for(let t=0;t<3;t++)fix(LAT,LON+(15*t)/111320,15,90,t0+t*1000);
    get('[data-act="along"]').click();
    get('[data-act="along-Gas"]').click();
    await waitFor(()=>get('[data-act="alongpick-0"]'),8000);
    // The sheet stays while fixes come in.
    fix(LAT,LON+45/111320,15,90,t0+3000);
    const row=get('[data-act="alongpick-0"]');
    assert.ok(row && /Synthetic Fuel/.test(row.textContent) && /\+\d+ min/.test(row.textContent),row?.textContent||get(".content").textContent);
    row.click();
    get('[data-act="add-stop"]').click();
    assert.ok(field.classList.contains("driving"),"guidance ended");
    assert.ok(get(".notice").textContent.includes("Stop added"),get(".notice").textContent);
    get('[data-act="stop-guide"]')?.click();
});
