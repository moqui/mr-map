// Directions from street tiles along the trip. A synthetic street grid near 0.5°S 20.5°E, no real place.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
const tick=()=>new Promise(requestAnimationFrame);
function waitFor(check,ms=4000){
    if(check())return Promise.resolve();
    return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{watch.disconnect();reject(Error("Still waiting: "+get(".content")?.textContent));},ms);
        const watch=new MutationObserver(()=>{if(check()){clearTimeout(timer);watch.disconnect();resolve();}});
        watch.observe(field,{childList:true,subtree:true,characterData:true});
    });
}
const n=16384,tileY=v=>(1-Math.asinh(Math.tan(v*Math.PI/180))/Math.PI)*n/2,tileX=v=>(v+180)*n/360;
const LAT=-0.5,LON1=20.5,LON2=20.53;
// One long east–west street (one segment ID across tiles, no vertex near the tile edges) and north–south side streets.
function syntheticTiles(){
    const reads=[];
    const PM=class{async getZxy(z,x,y){reads.push([x,y]);return {data:new Uint32Array([x,y]).buffer};}};
    const decode=bytes=>{
        const [x,y]=new Uint32Array(bytes),e=4096,features=[];
        const local=(lat,lon)=>({x:Math.round((tileX(lon)-x)*e),y:Math.round((tileY(lat)-y)*e)});
        const line=(id,name,cls,points)=>features.push({type:2,extent:e,properties:{id,"@name":name,class:cls,subtype:"road"},
            loadGeometry:()=>[points.map(([la,lo])=>local(la,lo))]});
        line("main","Synthetic Avenue","residential",[[LAT,20.49],[LAT,20.54]]);
        for(let k=0;k<5;k++){const lo=20.495+k*.01;line("side"+k,"Side Street "+k,"residential",[[LAT-.01,lo],[LAT,lo],[LAT+.01,lo]]);}
        // A slanted street that joins nothing, clipped to each tile's 64-unit buffer as tile generators do. Each tile
        // then holds its own end points, so the two tiles compute different points where it crosses their edge.
        const exact=(lat,lon)=>({x:(tileX(lon)-x)*e,y:(tileY(lat)-y)*e}),[p0,p1]=[exact(LAT+.004,20.49),exact(LAT+.012,20.54)];
        let t0=0,t1=1;const dx=p1.x-p0.x,dy=p1.y-p0.y;
        for(const [pp,qq] of [[-dx,p0.x+64],[dx,e+64-p0.x],[-dy,p0.y+64],[dy,e+64-p0.y]]){
            if(!pp){if(qq<0)t0=2;continue;}
            const r=qq/pp;if(pp<0)t0=Math.max(t0,r);else t1=Math.min(t1,r);
        }
        if(t0<t1)features.push({type:2,extent:e,properties:{id:"slant","@name":"Slant Road",class:"residential",subtype:"road"},
            loadGeometry:()=>[[t0,t1].map(t=>({x:Math.round(p0.x+t*dx),y:Math.round(p0.y+t*dy)}))]});
        return {segment:{length:features.length,feature:i=>features[i]}};
    };
    return {reads,PM,decode};
}
test("Build a routing map from the street tiles along a trip, joined across tile edges",async()=>{
    await waitFor(()=>get("canvas"));
    const pm=vectorMaps.PMTiles,decode=vectorMaps.decode,fake=syntheticTiles();
    try{
        vectorMaps.PMTiles=fake.PM;vectorMaps.decode=fake.decode;
        const start=[LAT,LON1],end=[LAT,LON2];
        const tiles=streetStream.corridorTiles(start,end,6);
        const all=(()=>{const w=20.515-3000/111320,e=20.515+3000/111320;return Math.floor(tileX(e))-Math.floor(tileX(w))+1;})();
        assert.ok(tiles.length>=2 && tiles.length<all*all,"corridor "+tiles.length);
        const built=await streetStream.corridor(start,end,{km:6,read:()=>{throw Error("no network");},online:true});
        assert.equal(built.missing,0);
        const pack=built.area.pack;
        pack.places.push(["Start","Route point",10,10]);
        // Both pieces of a street cut at a tile edge end at one node position, so the map passes validation.
        regionFiles.validate(pack);
        const {project}=localMap.projection(pack.region),api=localMap.index(pack);
        const route=api.route(project(...start),project(...end));
        assert.ok(route && !route.incomplete,"no route across tile edges");
        assert.ok(Math.abs(route.metres-3340)<120,"metres "+route.metres);
        // A second build reads the saved tiles, not the network.
        const before=fake.reads.length;
        await streetStream.corridor(start,end,{km:6,read:()=>{throw Error("no network");},online:false});
        assert.equal(fake.reads.length,before);
    }finally{vectorMaps.PMTiles=pm;vectorMaps.decode=decode;}
});
test("Directions come back without asking to save streets, and a stalled read ends with Retry",async()=>{
    const pm=vectorMaps.PMTiles,decode=vectorMaps.decode,fake=syntheticTiles();
    const geo=Object.getOwnPropertyDescriptor(navigator,"geolocation"),old=window.moquiDesktop;
    const input=get("input");
    const to=(lat=LAT)=>{input.value=lat+", "+LON2;input.dispatchEvent(new Event("input"));get('[data-act="pick0"]').click();get('[data-act="directions"]').click();};
    try{
        vectorMaps.PMTiles=fake.PM;vectorMaps.decode=fake.decode;
        window.moquiDesktop={packages:{overture:()=>{throw Error("not used");}}};
        let from=LAT;
        Object.defineProperty(navigator,"geolocation",{configurable:true,value:{getCurrentPosition(ok){ok({coords:{latitude:from,longitude:LON1,accuracy:5}});}}});
        to();
        await waitFor(()=>get('[data-act="guide"]') || /Could not/.test(get("h2")?.textContent||""));
        assert.ok(!get(".content").textContent.includes("100 MB"));
        assert.ok(get('[data-act="guide"]'),get(".content").textContent);
        // The directions sheet: from and to, Swap, three modes with times, arrival, Start, Steps and Add stop.
        for(const act of ["mode-drive","mode-walk","mode-bike","trip-swap","steps","trip-stop"])assert.ok(get('[data-act="'+act+'"]'),act);
        assert.ok(get(".content small").textContent.includes("Arrive"),get(".content small").textContent);
        await waitFor(()=>!/…/.test(get('[data-act="mode-drive"]')?.textContent||"…"));
        assert.ok(/\d+ min/.test(get('[data-act="mode-drive"]').textContent),get('[data-act="mode-drive"]').textContent);
        get('[data-act="mode-drive"]').click();
        assert.equal(get('[data-act="mode-drive"]').getAttribute("aria-selected"),"true");
        assert.ok(get(".content small").textContent.startsWith("Drive · Arrive"),get(".content small").textContent);
        // 3.3 km at 28 km/h on residential streets, with turn costs: about 7 min.
        assert.ok(/^[5-9] min/.test(get("h2").textContent),get("h2").textContent);
        get('[data-act="steps"]').click();
        assert.ok(get(".content .item .icon"));
        get('[data-act="close"]')?.click();
        get('[data-act="mode-bike"]')?.click();
        // A read that never answers stops at the limit with Retry.
        get('[data-act="clear"]')?.click();
        await streetStream.create(null,()=>{}).clear();
        await regionFiles.list().then(ids=>Promise.all(ids.map(id=>regionFiles.remove(id))));
        localStorage.removeItem("map.active");
        fake.PM.prototype.getZxy=()=>new Promise(()=>{});
        window.mapRouteLimit=300;
        from=-0.7;to(-0.7);
        // Over 2 km the trip is a drive: the drive read stops at the limit with Retry too.
        await waitFor(()=>/^Could not get (driving )?directions$/.test(get("h2")?.textContent||""));
        assert.ok(get('[data-act="retry-walk"]') || get('[data-act="retry-drive"]'));
        assert.ok(get(".content").textContent.includes("too long"));
    }finally{
        vectorMaps.PMTiles=pm;vectorMaps.decode=decode;window.moquiDesktop=old;delete window.mapRouteLimit;
        if(geo)Object.defineProperty(navigator,"geolocation",geo);
    }
});
test("Start warns when the route leaves the downloaded maps and downloads the missing parts in one tap; the compass aims at the end",async()=>{
    const pm=vectorMaps.PMTiles,decode=vectorMaps.decode,fake=syntheticTiles();
    const geo=Object.getOwnPropertyDescriptor(navigator,"geolocation"),old=window.moquiDesktop;
    const input=get("input");
    try{
        vectorMaps.PMTiles=fake.PM;vectorMaps.decode=fake.decode;
        window.moquiDesktop={packages:{overture:()=>{throw Error("not used");}}};
        Object.defineProperty(navigator,"geolocation",{configurable:true,value:{getCurrentPosition(ok){ok({coords:{latitude:LAT,longitude:LON1,accuracy:5}});},
            watchPosition(){return 1;},clearWatch(){}}});
        get('[data-act="cancel-start"]')?.click();get('[data-act="clear"]')?.click();
        input.value=LAT+", "+LON2;input.dispatchEvent(new Event("input"));get('[data-act="pick0"]').click();get('[data-act="directions"]').click();
        await waitFor(()=>get('[data-act="guide"]') || /Could not/.test(get("h2")?.textContent||""));
        get('[data-act="mode-walk"]')?.click();
        // the streets came from streamed tiles, not a download: Start names what is missing and offers it
        get('[data-act="guide"]').click();
        await waitFor(()=>get("h2")?.textContent==="Not downloaded here");
        const sheet=get(".content").textContent;
        assert.ok(/This route has no downloaded map: 2 of 2 parts are missing\./.test(sheet),sheet);
        assert.ok(sheet.includes("With no signal"),sheet);
        assert.ok(get(".trip-missing li").textContent.includes("· map"));
        assert.ok(get('[data-act="trip-anyway"]'));
        // one tap: the background download gets every missing part; when it is done the route is back
        get('[data-act="trip-get"]').click();
        const job=JSON.parse(mapTransfer.commands.filter(c=>c.startsWith("{")).at(-1));
        assert.deepEqual(job.parts.map(p=>p.id),["trip-road-512--13","trip-road-513--13"]);
        await waitFor(()=>get('[data-act="pause-section"]'));
        mapTransfer.report("running","Route · -0.52, 20.48 · Map · 50.0%");
        mapTransfer.report("done","Region available offline");
        await waitFor(()=>get('[data-act="guide"]'));
        // the compass: the phone's heading on the dial, and the bearing and distance to the route end
        get('[data-act="compass"]').click();
        assert.equal(get("h2").textContent,"Compass");
        assert.equal(mapHeading.sent.filter(m=>m.type==="start").at(-1).latitude,LAT);
        mapHeading.say({type:"heading",heading:90,accuracy:3});
        await tick();await tick();
        assert.ok(get(".compass-read").textContent.startsWith("90° E"),get(".compass-read").textContent);
        assert.ok(/km · bearing 90° E · ahead|m · bearing 90° E · ahead/.test(get(".compass-aim").textContent),get(".compass-aim").textContent);
        assert.equal(get(".compass-rose").getAttribute("transform"),"rotate(-90.0)");
        assert.equal(get(".compass-goal").getAttribute("display"),"inline");
        mapHeading.say({type:"accuracy",accuracy:0});
        await tick();await tick();
        assert.ok(get(".compass-hint").textContent.includes("figure 8"));
        get('[data-act="explore"]').click();
        get('[data-act="clear"]')?.click();
    }finally{
        vectorMaps.PMTiles=pm;vectorMaps.decode=decode;window.moquiDesktop=old;
        if(geo)Object.defineProperty(navigator,"geolocation",geo);
    }
});
test("Car rules: no footways, one-way streets, turn restrictions and speed limits",()=>{
    // A synthetic square block near 0°, 0°: nodes A (west) and B (east) joined by a short footway, a one-way
    // street and a longer two-way loop through C and D.
    const d=0.001,P=(lat,lon)=>[lon,lat];
    const A=P(0,0),B=P(0,2*d),C=P(d,0),D=P(d,2*d),E=P(-d,d);
    const piece=(id,props,...pts)=>({props:{id,subtype:"road",...props},keys:pts.map(p=>p.join(":")),coords:pts});
    const oneway=JSON.stringify([{access_type:"denied",when:{heading:"backward",mode:["motor_vehicle"]}}]);
    const pieces=[
        piece("foot",{class:"footway","@name":"Short Footway"},A,B),
        piece("one",{class:"residential","@name":"One Way Street",access_restrictions:oneway},A,E,B),
        piece("up",{class:"residential","@name":"West Street"},A,C),
        piece("top",{class:"residential","@name":"North Street",speed_limits:JSON.stringify([{max_speed:{value:20,unit:"km/h"}}])},C,D),
        piece("down",{class:"residential","@name":"East Street"},D,B)];
    const project=(lat,lon)=>[lon*111320,-lat*111110];
    const graph=modeRouter.build(pieces,project),at=p=>project(p[1],p[0]);
    const walk=modeRouter.route(graph,"walk",at(A),at(B)),car=modeRouter.route(graph,"drive",at(A),at(B));
    assert.ok(Math.abs(walk.metres-222.6)<2,"walk "+walk.metres);
    assert.ok(car.metres>walk.metres+5 && car.steps.every(s=>s.name!=="Short Footway"),"car took the footway");
    assert.ok(car.steps.some(s=>s.name==="One Way Street"));
    // Against the one-way street the car goes round the block.
    const back=modeRouter.route(graph,"drive",at(B),at(A));
    assert.ok(back.steps.some(s=>s.name==="North Street") && !back.steps.some(s=>s.name==="One Way Street"),JSON.stringify(back.steps.map(s=>s.name)));
    // North Street's 20 km/h limit makes it slow: about 222 m at 18 km/h.
    const top=graph.edges.find(e=>e.seg==="top");
    assert.ok(Math.abs(top.speeds.drive-18)<.01,String(top.speeds.drive));
    // A turn restriction from West Street onto North Street: from C the car cannot go on to D.
    pieces[2].props.prohibited_transitions=JSON.stringify([{sequence:[{connector_id:"c",segment_id:"top"}],final_heading:"forward"}]);
    const banned=modeRouter.build(pieces,project);
    assert.equal(modeRouter.route(banned,"drive",at(A),at(D))?.steps.some(s=>s.name==="North Street" && s.offset<120),false);
    // A bike may use the footway, slowly; no motorway for bikes.
    assert.ok(modeRouter.access({class:"motorway"},"bike").mask===0 && modeRouter.access({class:"footway"},"bike").mask===3);
    // A one-way street binds vehicles, not walkers, unless the rule names foot.
    assert.equal(areaDownload.directions({class:"residential",access_restrictions:[{access_type:"denied",when:{heading:"backward"}}]}),3);
    assert.equal(areaDownload.directions({class:"residential",access_restrictions:[{access_type:"denied",when:{heading:"backward",mode:["foot"]}}]}),1);
    // A pin beside a lone parking aisle that joins nothing still gets a route on the street network, by car and bike.
    const F=P(-.0002,2*d+.0002),G=P(-.0002,2*d+.0006);
    const aisle=modeRouter.build([...pieces.slice(0,2),...pieces.slice(3),piece("aisle",{class:"service"},F,G)],project);
    const pin=at(P(-.0003,2*d+.0003));
    for(const m of ["drive","bike","walk"])assert.ok(modeRouter.route(aisle,m,at(A),pin),m+": no route beside the aisle");
});
