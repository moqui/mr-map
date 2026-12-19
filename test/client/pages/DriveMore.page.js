// More of the drive, and the bike: lanes at a turn, a speed camera ahead, a faster route offered during the drive,
// search along the route ranked by the time each stop adds and a stop that reroutes, and a bike route on a cycle
// path. Synthetic streets near 0.5°S 20.5°E (no real place), served as fake z14 tiles; synthetic GPS; a fake server.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
function waitFor(check,ms=6000){
    if(check())return Promise.resolve();
    return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{watch.disconnect();clearInterval(poll);reject(Error("Still waiting: "+get(".content")?.textContent+" | "+(get(".nav-banner")?.textContent||"")));},ms);
        const done=()=>{if(check()){clearTimeout(timer);watch.disconnect();clearInterval(poll);resolve();}};
        const watch=new MutationObserver(done);
        const poll=setInterval(done,100);
        watch.observe(field,{childList:true,subtree:true,characterData:true});
    });
}
const n=16384,tileY=v=>(1-Math.asinh(Math.tan(v*Math.PI/180))/Math.PI)*n/2,tileX=v=>(v+180)*n/360;
const LAT=-0.5,LON=20.5,D=0.0045,M=D*111320;
// A 6 × 6 grid of 500 m blocks. Street 0 (north edge) is a primary road with lanes before Avenue 2 for cars going
// east: left | through | through;right. The bike test has its own grid 0.1° south-east (B): there Street 0 is a
// motorway (no bikes), and a cycle path runs east–west halfway between Street 0 and Street 1.
const BLAT=LAT-.1,BLON=LON+.1;
let here=[LAT,LON];
const places=[["Near Fuel",LAT,LON+3*D],["Far Fuel",LAT-D,LON+3*D+.0002]];
function gridTiles(){
    const decode=bytes=>{
        const [x,y]=new Uint32Array(bytes),e=4096,features=[];
        const local=(lat,lon)=>({x:Math.round((tileX(lon)-x)*e),y:Math.round((tileY(lat)-y)*e)});
        const line=(props,points)=>features.push({type:2,extent:e,properties:{subtype:"road",...props},loadGeometry:()=>[points.map(([la,lo])=>local(la,lo))]});
        for(const [la,lo,bike] of [[LAT,LON,false],[BLAT,BLON,true]])for(let i=0;i<=5;i++){
            const id=(bike?"b":"")+i;
            if(i===0){
                // Street 0 in two pieces: the lanes are on the piece that ends at Avenue 2.
                const cls=bike?"motorway":"primary";
                line({id:"st"+id+"a","@name":"Street 0",class:cls,"turn:lanes:forward":"left|through|through;right"},[0,1,2].map(j=>[la,lo+j*D]));
                line({id:"st"+id+"b","@name":"Street 0",class:cls},[2,3,4,5].map(j=>[la,lo+j*D]));
            }else line({id:"st"+id,"@name":"Street "+i,class:"residential"},[0,1,2,3,4,5].map(j=>[la-i*D,lo+j*D]));
            // In the bike grid the avenues also have a vertex where the cycle path crosses them.
            line({id:"av"+id,"@name":"Avenue "+i,class:"residential"},(bike?[0,.5,1,2,3,4,5]:[0,1,2,3,4,5]).map(j=>[la-j*D,lo+i*D]));
        }
        line({id:"cy1","@name":"River Cycle Path",class:"cycleway"},[0,1,2,3,4,5].map(j=>[BLAT-D/2,BLON+j*D]));
        // A lone driveway 5 m from Far Fuel that joins no street, as real map data has: the closest way to the place.
        line({id:"dw1",class:"service"},[[LAT-D+.00005,LON+3*D+.00015],[LAT-D-.00005,LON+3*D+.00015]]);
        const pts=places.map(([name,la,lo])=>({name,pt:local(la,lo)})).filter(({pt})=>pt.x>=0 && pt.y>=0 && pt.x<=e && pt.y<=e)
            .map(({name,pt})=>({type:1,extent:e,properties:{"@name":name,basic_category:"gas_station"},loadGeometry:()=>[[pt]]}));
        return {segment:{length:features.length,feature:i=>features[i]},place:{length:pts.length,feature:i=>pts[i]}};
    };
    const PM=class{async getZxy(z,x,y){return {data:new Uint32Array([x,y]).buffer};}};
    return {PM,decode};
}
let fixes=null;
const geo={getCurrentPosition(ok){ok({coords:{latitude:here[0],longitude:here[1],accuracy:5}});},
    watchPosition(ok){fixes=ok;return 7;},clearWatch(){fixes=null;}};
const fix=(lat,lon,speed,heading,t)=>fixes?.({coords:{latitude:lat,longitude:lon,accuracy:5,speed,heading},timestamp:t});
// The fake server: road info answers `server.speeds` and `server.reports`.
const server={speeds:[],reports:[],asked:0};
const realFetch=window.fetch;
window.fetch=async(path,opt)=>{
    if(String(path).startsWith("/apps/Map/roadInfo")){server.asked++;return new Response(JSON.stringify({speeds:server.speeds,reports:server.reports,sources:[]}),{status:200});}
    return realFetch(path,opt);
};
const logs=[],info=console.info;
console.info=(...a)=>{const t=String(a[0]);logs.push(t);if(!t.startsWith("MRMAP"))info(...a);};
const events=type=>logs.filter(l=>l.startsWith("MRMAP {")).map(l=>JSON.parse(l.slice(6))).filter(e=>e.type===type);
async function directions(lat,lon){
    get('[data-act="stop-guide"]')?.click();
    get('[data-act="clear"]')?.click();
    const input=get("input");
    input.value=lat+", "+lon;input.dispatchEvent(new Event("input"));
    get('[data-act="pick0"]').click();
    get('[data-act="directions"]').click();
    await waitFor(()=>get('[data-act="guide"]') && !get(".content").textContent.includes("Checking traffic"));
}
async function start(){
    get('[data-act="guide"]').click();
    await waitFor(()=>fixes && get(".nav-banner.drive"));
}
test("Lanes: before a right turn the lane with the right arrow is lit and said; a speed camera ahead shows and is said",async()=>{
    await waitFor(()=>get("canvas"));
    const fake=gridTiles();
    vectorMaps.PMTiles=fake.PM;vectorMaps.decode=fake.decode;
    window.moquiDesktop={packages:{overture:()=>{throw Error("not used");}}};
    Object.defineProperty(navigator,"geolocation",{configurable:true,value:geo});
    // An OpenStreetMap camera on Street 0, 700 m from the start, before the turn onto Avenue 2 at 1 km.
    server.reports=[{id:"osm-1",type:"camera",lat:LAT,lon:LON+700/111320,source:"feed",attribution:"Speed cameras © OpenStreetMap contributors",maxspeed:"50",ageMinutes:1}];
    await directions(LAT-5*D,LON+2*D);
    await start();
    const t0=Date.now();
    // East at 15 m/s: the camera warning shows from about 525 m before it.
    let t=0,camera=null,lanes=null;
    for(;t<62;t++){
        fix(LAT,LON+(15*t)/111320,15,90,t0+t*1000);
        camera??=get(".camera-ahead")?.textContent||null;
        lanes??=get(".nav-banner .lanes")?.getAttribute("aria-label")||null;
    }
    assert.ok(camera && /^photo_cameraSpeed camera · \d+ m · limit 50$/.test(camera),"camera warning "+camera);
    assert.equal(lanes,"Lanes: no no use");
    const cues=events("cue").map(c=>c.text);
    assert.ok(cues.some(c=>/^Speed camera ahead(, \d+ meters)?\.$/.test(c)),cues.join(" | "));
    assert.ok(cues.some(c=>/turn right onto Avenue 2\. Use the right lane\.$/.test(c)),cues.join(" | "));
    // Past the camera the warning goes.
    assert.ok(!get(".camera-ahead"),"camera warning after the camera");
    get('[data-act="stop-guide"]').click();
    server.reports=[];
});
test("Faster route during the drive: a jam on the road ahead after Start offers a faster route; one tap takes it",async()=>{
    server.speeds=[];
    await directions(LAT,LON+5*D);
    assert.ok(/via Street 0/.test(get(".content small").textContent),get(".content small").textContent);
    await start();
    const t0=Date.now();
    for(let t=0;t<30;t++)fix(LAT,LON+(15*t)/111320,15,90,t0+t*1000);
    assert.ok(!get('[data-act="take-faster"]'),"no offer without traffic");
    // A jam on the rest of Street 0 (5 km/h). The next check, 60 s after Start, finds the way around it.
    server.speeds=[{seg:"st0b",kmh:5,samples:4,ageMinutes:1}];
    for(let t=30;t<62;t++)fix(LAT,LON+(15*t)/111320,15,90,t0+t*1000);
    await waitFor(()=>get('[data-act="take-faster"]'));
    const offer=events("offer").at(-1);
    assert.ok(offer && offer.saves>=120,JSON.stringify(events("faster-check")));
    assert.ok(/Faster route · saves \d+ min/.test(get(".offer").textContent),get(".offer").textContent);
    get('[data-act="take-faster"]').click();
    assert.ok(!get('[data-act="take-faster"]'));
    // The new route leaves Street 0: the next turn is onto an avenue, not the arrival.
    assert.ok(/Avenue \d/.test(get(".nav-banner").textContent),get(".nav-banner").textContent);
    assert.ok(field.classList.contains("driving"));
    get('[data-act="stop-guide"]').click();
    server.speeds=[];
});
test("Search along the route: rows rank by the time each stop adds; Add stop reroutes through it, and a passed stop is never routed to again",async()=>{
    await directions(LAT,LON+5*D);
    await start();
    const t0=Date.now();
    for(let t=0;t<3;t++)fix(LAT,LON+(15*t)/111320,15,90,t0+t*1000);
    get('[data-act="along"]').click();
    get('[data-act="along-Gas"]').click();
    await waitFor(()=>get('[data-act="alongpick-1"]'),8000);
    const rows=[...field.querySelectorAll('[data-act^="alongpick-"]')].map(r=>r.textContent);
    assert.ok(rows[0].includes("Near Fuel") && rows[1].includes("Far Fuel"),rows.join(" | "));
    const mins=rows.map(r=>+(/\+(\d+) min/.exec(r)?.[1]??NaN));
    assert.ok(mins.every(Number.isFinite) && mins[0]<=mins[1],rows.join(" | "));
    const before=events("stop-added").length;
    get('[data-act="alongpick-1"]').click();
    get('[data-act="add-stop"]').click();
    const added=events("stop-added")[before];
    assert.ok(added && added.name==="Far Fuel" && added.stops===1,JSON.stringify(added));
    assert.ok(added.metres>5*M+500,"the route goes through the stop: "+added.metres);
    assert.ok(/Avenue 3/.test(get(".nav-banner").textContent),get(".nav-banner").textContent);
    // Drive to the stop: east to Avenue 3, south to it.
    let t=3;const east=3*M;
    for(;15*t<east;t++)fix(LAT,LON+(15*t)/111320,15,90,t0+t*1000);
    for(let s=0;15*s<=M+20;s++,t++)fix(LAT-Math.min(M,15*s)/111320,LON+3*D,15,180,t0+t*1000);
    await waitFor(()=>events("stop-passed").some(e=>e.name==="Far Fuel"));
    // Off the route after the stop: the reroute goes to the destination, not back to the stop.
    const reroutes=events("reroute").length;
    for(let s=1;s<=4;s++,t++)fix(LAT-D-(15*s)/111320,LON+3*D+60/111320,15,180,t0+t*1000);
    await waitFor(()=>events("reroute").length>reroutes);
    const route=logs.filter(l=>l.startsWith("MRMAP-ROUTE")).at(-1);
    assert.ok(route && !/Stop/.test(route),"the reroute after the stop "+route?.slice(0,300));
    get('[data-act="stop-guide"]').click();
});
test("Bike: Directions on Bike take the cycle path, not the motorway; times use bike speeds; Start guides on the bike",async()=>{
    here=[BLAT,BLON];
    await directions(BLAT-D/2,BLON+4*D);
    await waitFor(()=>/\d+ min/.test(get('[data-act="mode-bike"]')?.textContent||""));
    get('[data-act="mode-bike"]').click();
    await waitFor(()=>get('[data-act="mode-bike"]').getAttribute("aria-selected")==="true" && get('[data-act="guide"]'));
    const sheet=get(".content").textContent;
    assert.ok(/Bike · Arrive/.test(sheet),sheet);
    const head=get("h2").textContent;
    get('[data-act="steps"]').click();
    const steps=get(".content").textContent;
    assert.ok(steps.includes("Start cycling") && steps.includes("River Cycle Path") && !steps.includes("Street 0"),head+" "+steps);
    // 2.25 km, mostly on the path at 18 km/h: about 8 min (the walk takes about 30).
    const minutes=+/^(\d+) min/.exec(head)?.[1];
    assert.ok(minutes>=6 && minutes<=9,head);
    get('[data-act="explore"]').click();
    const guided=[];
    const native=trackRecorder.guide,voice={...walkGuide};
    trackRecorder.guide=r=>{guided.push(r);return native.call(trackRecorder,r);};
    // No audio in this browser: the voice is a stand-in, as in StarterGuide.
    Object.assign(walkGuide,{enable:async()=>{},prepare:()=>{},say:()=>{}});
    try{
        get('[data-act="guide"]').click();
        await waitFor(()=>guided.length && get('[data-act="stop-guide"]'));
        assert.equal(guided[0].mode,"bike");
        assert.ok(guided[0].steps.some(s=>/River Cycle Path/.test(s.name)),JSON.stringify(guided[0].steps));
        assert.ok(!field.classList.contains("driving"),"a bike is not guided as a car");
    }finally{trackRecorder.guide=native;Object.assign(walkGuide,voice);get('[data-act="stop-guide"]')?.click();here=[LAT,LON];}
});
