// Synthetic map near 0°, 0°. No real place or position.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
const click=act=>{const b=get('[data-act="'+act+'"]');assert.ok(b,"No "+act+" in "+field.textContent.slice(0,200));b.click();};
const scale=111320*Math.cos(0.005*Math.PI/180);
const synthetic={region:{name:"Synthetic hills",bounds:[0,0,0.01,0.01],scale,credits:"Test"},release:"test",
    places:[["Hill Trail","Path",300,400],["Spring","spring",320,420],["Clear Lake","lake",700,300]],
    waterways:[["seasonal stream","",[[0,500],[1000,500]]]],land:[["water",[[650,250],[750,250],[750,350],[650,350]]]],roads:[["path","Hill Trail",[[100,100],[300,100],[300,400],[556,556],[800,700]]]],
    edges:[[0,1,3,"Low Trail",[[100,100],[300,100]],["path","",""]],[1,2,3,"Hill Trail",[[300,100],[300,400]],["path","","dirt"]],
        [2,3,3,"Ridge Trail",[[300,400],[556,556]],["track","",""]],[3,4,3,"Ridge Trail",[[556,556],[800,700]],["track","",""]]]};
const {degrees}=localMap.projection(synthetic.region);
function tap(points){
    const canvas=get("canvas"),capture=canvas.setPointerCapture;
    try{
        canvas.setPointerCapture=()=>{};
        for(const [type,x,y] of points)canvas.dispatchEvent(new PointerEvent(type,{pointerId:1,clientX:x,clientY:y}));
    }finally{canvas.setPointerCapture=capture;}
}
const saved=()=>JSON.parse(localStorage.getItem("map.plan.v1")).points;
async function openSynthetic(){
    if(!get("canvas"))await new Promise(resolve=>{
        const observer=new MutationObserver(()=>{if(get("canvas")){observer.disconnect();resolve();}});
        observer.observe(field,{childList:true,subtree:true});
    });
    window.startupFix?.error?.({code:1});
    const id=await regionFiles.install(new File([JSON.stringify(synthetic)],"hills.json"));
    // Reopen a changed file: leave it for the starter map first.
    if(get("canvas").getAttribute("aria-label").includes("Synthetic hills")){
        click("data");
        await new Promise(resolve=>{const look=()=>get('[data-act="starter"]')?resolve():setTimeout(look,20);look();});
        const ask=window.confirm;window.confirm=()=>true;
        try{click("starter");}finally{window.confirm=ask;}
        await new Promise(resolve=>{const look=()=>!get("canvas")?.getAttribute("aria-label")?.includes("Synthetic hills")?resolve():setTimeout(look,20);look();});
    }
    click("data");
    await new Promise(resolve=>{
        const look=()=>{const row=[...field.querySelectorAll('[data-act^="region-"]')].find(b=>b.textContent.includes("Synthetic hills"));
            if(row){row.click();resolve();}else setTimeout(look,20);};
        look();
    });
    await new Promise(resolve=>{const look=()=>get("canvas")?.getAttribute("aria-label")?.includes("Synthetic hills")?resolve():setTimeout(look,20);look();});
    return id;
}

test("Time and climb follow Tobler with heights and Naismith on flat ground",()=>{
    const line=[[0,0],[1000,0]];
    const flat=hikePlan.metrics(line,null);
    assert.equal(Math.round(flat.metres),1000);
    assert.equal(Math.round(flat.seconds),720);
    assert.equal(flat.ascent,null);
    // 100 m of steady climb over 1 km: Tobler gives about 3.4 km/h.
    const up=hikePlan.metrics(line,p=>p[0]/10);
    assert.ok(Math.abs(up.ascent-100)<=5,String(up.ascent));
    assert.equal(up.descent,0);
    assert.ok(up.seconds>1000 && up.seconds<1100,String(up.seconds));
    assert.equal(Math.round(up.naismith),720+600);
    // Noise under 5 m does not count as climbing.
    const noisy=hikePlan.metrics(line,p=>Math.round(p[0]/25)%2*3);
    assert.equal(noisy.ascent,0);
    assert.equal(hikePlan.duration(4000),"1 h 07 min");
});

test("Plan a hike with via points, move a point, keep the plan after a restart and use it as a route",async()=>{
    const id=await openSynthetic();
    try{
        // A plan saved before a restart.
        localStorage.setItem("map.plan.v1",JSON.stringify({points:[degrees([100,100]),degrees([300,100])]}));
        click("hike");
        assert.equal(get("h2").textContent,"Plan a hike");
        assert.ok(/^200 m · 2 min · Climb unknown$/.test(get(".content small").textContent),get(".content small").textContent);
        assert.ok(get('[data-act="hike-start"]'));
        // The plan is fitted to the view: Low Trail runs 6% of the height above the map centre. Tap it to add a point.
        await new Promise(requestAnimationFrame);
        const x=field.clientWidth/2,y=field.clientHeight*.38;
        tap([["pointerdown",x,y],["pointerup",x,y]]);
        assert.equal(saved().length,3);
        assert.ok(get(".content small").textContent.startsWith("300 m"),get(".content small").textContent);
        // Drag the new point east along the trail.
        await new Promise(requestAnimationFrame);
        const before=saved()[2];
        tap([["pointerdown",x,y],["pointermove",x+40,y+20],["pointerup",x+40,y+20]]);
        assert.equal(saved().length,3);
        assert.ok(saved()[2][1]>before[1],"Point did not move east");
        click("hike-undo");
        assert.equal(saved().length,2);
        click("hike-reverse");
        assert.ok(Math.abs(saved()[0][1]-degrees([300,100])[1])<1e-6);
        click("hike-start");
        assert.ok(get('[data-act="guide"]'),get(".panel").textContent);
        assert.ok(get(".content").textContent.includes("Planned hike"));
    }finally{
        localStorage.removeItem("map.plan.v1");
        await regionFiles.remove(id);
    }
});

test("Search water by category with spelling errors and find the nearest point of a stream",()=>{
    const api=localMap.index(synthetic);
    const names=q=>api.nearby(q,[300,400],Number.MAX_VALUE).map(p=>p.name+"|"+p.kind);
    for(const q of ["water","watr","water near me","nearest water"]){
        const hits=names(q);
        assert.ok(hits.includes("Spring|spring") && hits.includes("Clear Lake|lake") && hits.includes("Seasonal stream|Seasonal stream"),q+": "+hits);
    }
    assert.deepEqual(names("sprng"),["Spring|spring"]);
    assert.deepEqual(names("springs"),["Spring|spring"]);
    assert.deepEqual(names("lakes"),["Clear Lake|lake"]);
    const stream=api.nearby("streem",[300,400],Number.MAX_VALUE);
    assert.equal(stream.length,1);
    assert.deepEqual(stream[0].point,[300,500]);
    assert.equal(Math.round(stream[0].gap),100);
    assert.equal(api.nearby("drinking watr",[300,400],Number.MAX_VALUE).length,0);
    assert.equal(localMap.category("drinkng water").title,"Drinking water");
    assert.equal(localMap.category("hot springs").title,"Hot springs");
});

test("The Water chip lists springs and streams and the place card says what is not known",async()=>{
    const id=await openSynthetic();
    try{
        click("find-Water");
        assert.equal(get("h2").textContent,"Water");
        const rows=[...field.querySelectorAll(".item")].map(r=>r.textContent);
        assert.ok(rows.some(r=>r.includes("Spring")) && rows.some(r=>r.includes("Seasonal stream")),rows.join(" / "));
        [...field.querySelectorAll(".item")].find(r=>r.textContent.includes("Seasonal stream")).click();
        const text=get(".content").textContent;
        assert.ok(text.includes("Seasonal: it can be dry.") && text.includes("Treat or filter"),text);
        click("close");
    }finally{await regionFiles.remove(id);}
});

test("A downloaded section keeps springs, drinking water, streams and clipped lakes and drops the ocean",()=>{
    const area=areaDownload.create("Water",40,-111);
    const [w,s,e,n]=area.pack.region.bounds;
    const row=(type,coordinates,extra)=>{
        const flat=type==="Point"?[coordinates]:type==="LineString"?coordinates:coordinates.flat();
        return {geometry:{type,coordinates},bbox:{xmin:Math.min(...flat.map(c=>c[0])),xmax:Math.max(...flat.map(c=>c[0])),
            ymin:Math.min(...flat.map(c=>c[1])),ymax:Math.max(...flat.map(c=>c[1]))},...extra};
    };
    area.accept("transportation/segment",{class:"path",subtype:"road",names:{primary:"Lake Trail"},geometry:{type:"LineString",
        coordinates:[[-111.003,40],[-111.002,40]]},bbox:{xmin:-111.003,xmax:-111.002,ymin:40,ymax:40},
        connectors:[{connector_id:"a",at:0},{connector_id:"b",at:1}]});
    area.accept("base/water",row("Point",[-111.001,40.001],{subtype:"spring",class:"spring",names:null}));
    area.accept("base/infrastructure",row("Point",[-111.002,40.001],{subtype:"water",class:"drinking_water",names:null}));
    area.accept("base/infrastructure",row("Point",[-111.002,40.002],{subtype:"pedestrian",class:"bench",names:null}));
    area.accept("base/water",row("LineString",[[w-.01,40.003],[w+.002,40.003],[w+.004,40.003]],{subtype:"stream",class:"stream",is_intermittent:true,names:{primary:"Dry Creek"}}));
    area.accept("base/water",row("Polygon",[[[e-.002,s+.002],[e+.05,s+.002],[e+.05,s+.004],[e-.002,s+.004],[e-.002,s+.002]]],{subtype:"lake",class:"lake",names:{primary:"Long Lake"}}));
    area.accept("base/water",row("Polygon",[[[w-1,s-1],[e+1,s-1],[e+1,s+.001],[w-1,s+.001],[w-1,s-1]]],{subtype:"ocean",class:"ocean",names:{primary:"Ocean"}}));
    const pack=area.finish();
    const kinds=pack.places.map(p=>p[0]+"|"+p[1]);
    for(const k of ["Spring|spring","Drinking water|drinking water","Dry Creek|seasonal stream","Long Lake|lake"])assert.ok(kinds.includes(k),k+" in "+kinds);
    assert.ok(!kinds.some(k=>k.startsWith("Ocean") || k.includes("bench")));
    assert.equal(pack.waterways.length,1);
    assert.equal(pack.waterways[0][0],"seasonal stream");
    const lake=pack.land.find(l=>l[0]==="water");
    const {size}=localMap.projection(pack.region);
    assert.ok(lake[1].every(([x])=>x<=size[0]+.1),"Lake not clipped");
    assert.equal(pack.land.filter(l=>l[0]==="water").length,1);
    regionFiles.validate(pack);
});

test("Read heights from a tiled Cloud Optimized GeoTIFF and draw contours and a profile",async()=>{
    // 16 × 16 pixels of 1/16°, from 10°E 2°N: height rises 10 m per pixel to the east.
    const file=await syntheticTiff(16,8,10,2,1/16,(x,y)=>100+x*10);
    const url=demReader.name(1,10),requests=[];
    const read=async(u,a,b)=>{requests.push([a,b]);return u===url?{status:206,bytes:file.slice(a,b)}:{status:404,bytes:new Uint8Array(0)};};
    const dem=await demReader.grid([10.2,1.2,10.6,1.6],read);
    try{
    assert.ok(dem && dem.width>=6 && dem.height>=6,JSON.stringify(dem&&[dem.width,dem.height]));
    assert.ok(requests.every(([a,b])=>b-a<=2097152));
    terrain.set({dem});
    assert.ok(terrain.ready());
    // Pixel centres: column 4 (10.28125°E) holds 140 m.
    assert.ok(Math.abs(terrain.height(1.4,10.28125)-140)<.01,String(terrain.height(1.4,10.28125)));
    assert.ok(Math.abs(terrain.height(1.4,10.3125)-145)<.01);
    assert.equal(terrain.height(5,10.3),null);
    const lines=terrain.contours(20,(lat,lon)=>[lon*1000,lat*1000]);
    assert.ok(lines.length>0 && lines.every(c=>c.level%20===0));
    const box=document.createElement("div");
    terrain.drawProfile(box,[[0,100],[500,150],[1000,120]]);
    assert.ok(box.querySelector("svg") && box.textContent.includes("150 m") && box.textContent.includes("100 m"));
    }finally{terrain.set(null);}
});

test("A planned hike over a section with elevation shows climb, descent and a profile",async()=>{
    // Height rises 1 m per metre east for the first 200 m of Low Trail, then stays flat.
    const {bounds:[w,s,e,n]}=synthetic.region,cols=40,rows=40,values=new Int16Array(cols*rows);
    for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
        const metresEast=(x+.5)/cols*(e-w)*synthetic.region.scale;
        values[y*cols+x]=Math.round(1000+Math.min(200,Math.max(0,metresEast-100)));
    }
    const raw=new Uint8Array(values.buffer);
    const dem={bounds:[w,s,e,n],width:cols,height:rows,data:btoa(String.fromCharCode(...raw))};
    const original=synthetic.dem;
    synthetic.dem=dem;
    regionFiles.validate(synthetic);
    const id=await openSynthetic();
    try{
        assert.ok(terrain.ready());
        localStorage.setItem("map.plan.v1",JSON.stringify({points:[degrees([100,100]),degrees([300,100])]}));
        hikePlan.save({points:[degrees([100,100]),degrees([300,100])]});
        click("hike");
        const summary=get(".content small").textContent;
        assert.ok(/↑ 1[89]\d m ↓ 0 m/.test(summary),summary);
        assert.ok(get("#profile svg"),"No profile");
        click("hike-start");
        assert.ok(get(".content").textContent.includes("↑ 1"),get(".content").textContent);
        assert.ok(get("#profile svg"));
        click("clear");
    }finally{
        synthetic.dem=original;
        localStorage.removeItem("map.plan.v1");
        await regionFiles.remove(id);
    }
});

test("GPX keeps track segments, routes, waypoints and escaped names through a round trip",()=>{
    const points=[[0.001,0.001,1001.5,5,Date.UTC(2026,0,1,8),true],[0.002,0.001,1003,5,Date.UTC(2026,0,1,8,1),false],
        [0.003,0.002,null,5,Date.UTC(2026,0,1,8,5),true],[0.004,0.002,1010,5,0,false]];
    const text=gpxFiles.serialize({name:"Ridge & <loop>",points});
    assert.ok(text.includes("Ridge &amp; &lt;loop&gt;"));
    assert.equal((text.match(/<trkseg>/g)||[]).length,2);
    const {tracks}=gpxFiles.parse(text);
    assert.equal(tracks.length,1);
    assert.equal(tracks[0].name,"Ridge & <loop>");
    assert.deepEqual(tracks[0].points.map(p=>p[5]),[false,false,true,false]);
    assert.equal(tracks[0].points[0][2],1001.5);
    assert.equal(tracks[0].points[1][4],Date.UTC(2026,0,1,8,1));
    const route=gpxFiles.parse(gpxFiles.serialize({name:"Plan",points:points.slice(0,2),route:true}));
    assert.ok(route.tracks[0].route && route.tracks[0].points.length===2);
    const other=gpxFiles.parse('<?xml version="1.0"?><gpx xmlns="http://www.topografix.com/GPX/1/0"><wpt lat="0.002" lon="0.003"><name>Camp</name></wpt>'+
        '<trk><trkseg><trkpt lat="0.001" lon="0.001"/><trkpt lat="91" lon="0"/><trkpt lat="0.002" lon="0.002"/></trkseg></trk></gpx>');
    assert.deepEqual(other.waypoints,[{name:"Camp",lat:.002,lon:.003}]);
    assert.equal(other.tracks[0].points.length,2);
    for(const bad of ["<kml/>","not xml","<gpx></gpx>"])assert.throws(()=>gpxFiles.parse(bad));
});

test("Record a private track with pause and resume, follow it with off-track warnings, export and delete it",async()=>{
    const fixes=[];let deliver=null;
    const geo=navigator.geolocation;
    Object.defineProperty(navigator,"geolocation",{configurable:true,value:{...geo,getCurrentPosition:geo.getCurrentPosition,
        watchPosition(success){deliver=success;return 1;},clearWatch(){deliver=null;}}});
    // Fixes 30 s apart, as a walk gives them: the recorder drops a fix that needs an impossible speed.
    let clock=Date.now();
    const fix=(x,y,accuracy=5)=>{const [lat,lon]=degrees([x,y]);clock+=30000;
        deliver?.({coords:{latitude:lat,longitude:lon,accuracy,altitude:1000},timestamp:clock});fixes.push([x,y]);};
    const id=await openSynthetic();
    const ask=window.confirm;window.confirm=()=>true;
    try{
        click("track");
        await new Promise(resolve=>{const look=()=>get('[data-act="trk-start"]')?resolve():setTimeout(look,20);look();});
        click("trk-start");
        await new Promise(resolve=>{const look=()=>get('[data-act="trk-pause"]')?resolve():setTimeout(look,20);look();});
        for(const x of [100,150,200])fix(x,100);
        click("trk-pause");
        await new Promise(resolve=>{const look=()=>get('[data-act="trk-resume"]')?resolve():setTimeout(look,20);look();});
        fix(250,100);
        assert.equal(deliver,null,"Paused recording still listens to GPS");
        click("trk-resume");
        await new Promise(resolve=>{const look=()=>get('[data-act="trk-pause"]')?resolve():setTimeout(look,20);look();});
        fix(300,100);fix(300,200);
        const active=await trackRecorder.active();
        assert.equal(active.length,5);
        assert.deepEqual(active.map(p=>p[5]),[true,false,false,true,false]);
        // A restart finds the unfinished recording.
        assert.equal((await trackRecorder.status()).points,5);
        click("trk-finish");
        await new Promise(resolve=>{const look=()=>get('[data-act="trk-0"]')?resolve():setTimeout(look,20);look();});
        const list=await trackRecorder.list();
        assert.equal(list.length,1);
        assert.ok(list[0].metres>190 && list[0].metres<210,String(list[0].metres));
        click("trk-0");
        await new Promise(resolve=>{const look=()=>get('[data-act="trk-follow"]')?resolve():setTimeout(look,20);look();});
        const gpx=gpxFiles.serialize({name:"Track",points:(await trackRecorder.read(list[0].id)).points});
        assert.equal((gpx.match(/<trkpt /g)||[]).length,5);
        click("trk-follow");
        assert.ok(get('[data-act="guide"]'),get(".panel").textContent);
        assert.ok(get(".content").textContent.includes("Track"));
        // The followed track is a trail: an off-track position warns and never reroutes.
        const tracker=walkGuide.tracker({line:fixes.slice(0,3).concat(fixes.slice(4)).map(([x,y])=>[x,y]),metres:300,trail:true,steps:[]});
        tracker([100,100],5);
        for(let i=0;i<3;i++)var result=tracker([200,300],5);
        assert.equal(result.status,"lost");
        click("clear");
        click("track");
        await new Promise(resolve=>{const look=()=>get('[data-act="trk-0"]')?resolve():setTimeout(look,20);look();});
        click("trk-0");
        await new Promise(resolve=>{const look=()=>get('[data-act="trk-delete"]')?resolve():setTimeout(look,20);look();});
        click("trk-delete");
        await new Promise(resolve=>{const look=()=>!get('[data-act="trk-delete"]')?resolve():setTimeout(look,20);look();});
        assert.equal((await trackRecorder.list()).length,0);
        assert.equal(localStorage.getItem("map.track."+list[0].id),null);
    }finally{
        window.confirm=ask;
        Object.defineProperty(navigator,"geolocation",{configurable:true,value:geo});
        await regionFiles.remove(id);
    }
});

test("The recorder drops a GPS jump and a poor fix, and keeps the next good fixes as a new part",async()=>{
    let deliver=null,clock=Date.now();
    const geo=navigator.geolocation;
    Object.defineProperty(navigator,"geolocation",{configurable:true,value:{...geo,
        watchPosition(success){deliver=success;return 1;},clearWatch(){deliver=null;}}});
    // about 14 m between fixes 10 s apart: a walk
    const fix=(lat,lon,accuracy=5)=>{clock+=10000;deliver?.({coords:{latitude:lat,longitude:lon,accuracy,altitude:null},timestamp:clock});};
    try{
        await trackRecorder.record(true);
        fix(40.0000,-111.0);fix(40.0001,-111.0);fix(40.0002,-111.0);
        fix(48.8000,-111.0);                    // 979 km away 10 s later: dropped
        fix(40.0003,-111.0,400);                // 400 m accuracy: dropped
        fix(40.0003,-111.0);                    // the walk goes on in a new part
        let p=await trackRecorder.active();
        assert.deepEqual(p.map(x=>x[0]),[40.0000,40.0001,40.0002,40.0003]);
        assert.deepEqual(p.map(x=>x[5]),[true,false,false,true]);
        // Three fixes that agree with one another far away: the phone moved, a new part starts there.
        fix(41.0000,-111.0);fix(41.0001,-111.0);fix(41.0002,-111.0);
        p=await trackRecorder.active();
        assert.deepEqual(p.slice(4).map(x=>[x[0],x[5]]),[[41.0000,true],[41.0001,false],[41.0002,false]]);
        assert.ok(trackRecorder.metres(p)<100,"The jump between parts is no distance");
    }finally{
        await trackRecorder.finish().then(id=>id && trackRecorder.remove(id));
        Object.defineProperty(navigator,"geolocation",{configurable:true,value:geo});
    }
});

test("Import a GPX track from a file and open it on the map",async()=>{
    const id=await openSynthetic();
    try{
        click("track");
        await new Promise(resolve=>{const look=()=>get("#gpx-file")?resolve():setTimeout(look,20);look();});
        const [a,b]=[degrees([100,100]),degrees([300,100])];
        const text='<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Shared loop</name><trkseg>'+
            '<trkpt lat="'+a[0]+'" lon="'+a[1]+'"/><trkpt lat="'+b[0]+'" lon="'+b[1]+'"/></trkseg></trk></gpx>';
        const input=get("#gpx-file"),files=new DataTransfer();
        files.items.add(new File([text],"loop.gpx",{type:"application/gpx+xml"}));
        input.files=files.files;input.dispatchEvent(new Event("change"));
        await new Promise(resolve=>{const look=()=>get("h2")?.textContent==="Shared loop"?resolve():setTimeout(look,20);look();});
        assert.ok(get(".content small").textContent.startsWith("200 m"),get(".content small").textContent);
        for(const t of await trackRecorder.list())await trackRecorder.remove(t.id);
        click("trk-hide");
    }finally{await regionFiles.remove(id);}
});
