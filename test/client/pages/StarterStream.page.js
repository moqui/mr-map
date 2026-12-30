test("Zoom out past the Provo boundary with Trails open and choose a complete section",async()=>{
    const field=document.getElementById("field"),get=s=>field.querySelector(s);
    const click=a=>get('[data-act="'+a+'"]').click(),tick=()=>new Promise(requestAnimationFrame);
    if(!get("canvas"))await new Promise(resolve=>{
        const watch=new MutationObserver(()=>{if(get("canvas")){watch.disconnect();resolve();}});
        watch.observe(field,{childList:true,subtree:true});
    });
    field.style.width="390px";field.style.height="844px";
    await window.startupFix.success({coords:{latitude:40.263542,longitude:-111.673060,accuracy:5}});
    click("find-Trails");await tick();
    const scale=()=>get(".ruler").textContent;
    const initial=scale();
    for(let i=0;i<12;i++)(()=>{const c=document.querySelector("#field canvas");c.dispatchEvent(new WheelEvent("wheel",{deltaY:100,clientX:c.clientWidth/2,clientY:c.clientHeight*.44,cancelable:true}));})();
    await tick();
    assert.ok(scale()!==initial && scale().includes("km"),scale());
    assert.equal(get("h2").textContent,"Trails");
    for(let i=0;i<12;i++)(()=>{const c=document.querySelector("#field canvas");c.dispatchEvent(new WheelEvent("wheel",{deltaY:-100,clientX:c.clientWidth/2,clientY:c.clientHeight*.44,cancelable:true}));})();
    await tick();assert.equal(scale(),initial);
    click("data");click("plan-center");click("size-12");
    assert.ok(get(".content small").textContent.includes("12 × 12 km"));
    click("size-6");assert.ok(get(".content small").textContent.includes("6 × 6 km"));
    click("close");
    assert.ok(!field.classList.contains("planning"));
});
test("Each download includes the full square and addresses near its edge",()=>{
    for(const km of [3,6,12,24]){
        const section=areaDownload.create("Orem",40.29,-111.69,km);
        const projection=localMap.projection(section.pack.region);
        for(const dim of projection.size)assert.ok(Math.abs(dim-km*1000)<1);
        const [w,s,e,n]=section.pack.region.bounds;
        const row={street:"North State Street",number:"58",postal_city:"Orem",country:"US",
            geometry:{coordinates:[e-.0001,n-.0001]},bbox:{xmin:w,ymin:s,xmax:e,ymax:n}};
        section.accept("addresses/address",row);
        assert.equal(localMap.index(section.pack,true).search("58 N State St",[0,0]).length,1);
    }
});
test("Read visible tiles once and reopen the same area from IndexedDB without network",async()=>{
    const original=vectorMaps.PMTiles,decode=vectorMaps.decode;
    let reads=0;
    const bounds=[-111.701,40.282,-111.691,40.292];
    const tiles=streetStream.visible(bounds,390);
    assert.ok(tiles.length>1 && tiles.length<=32);
    const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
    function view(online){
        return new Promise(resolve=>{
            const stream=streetStream.create(()=>{},()=>{
                if(stream.ready.size===tiles.length){stream.stop();resolve();}
            });
            stream.draw(ctx,bounds,390,()=>[0,0],online);
        });
    }
    try{
        vectorMaps.PMTiles=class {async getZxy(){reads++;return {data:new Uint8Array([1,2,3]).buffer};}};
        vectorMaps.decode=()=>({});
        await view(true);
        assert.equal(reads,tiles.length);
        await view(false);
        assert.equal(reads,tiles.length);
    }finally{vectorMaps.PMTiles=original;vectorMaps.decode=decode;}
});
test("Keep generalized street segments, draw rivers as lines and preserve lake islands",()=>{
    const original=vectorMaps.decode;
    const path=[{x:0,y:0},{x:10,y:20},{x:25,y:0}];
    const feature=(type,geometry)=>({type,extent:4096,properties:{},loadGeometry:()=>geometry});
    const layer=(...features)=>({length:features.length,feature:i=>features[i]});
    try{
        vectorMaps.decode=()=>({segment:layer(feature(2,[path])),water:layer(feature(2,[path]),feature(3,[path,path]))});
        const shapes=streetStream.parse(new ArrayBuffer(0),{n:1024,x:194,y:386,z:10});
        assert.ok(shapes.some(s=>s.kind==="road"));
        assert.ok(shapes.some(s=>s.kind==="river"));
        assert.equal(shapes.find(s=>s.kind==="water").holes.length,1);
    }finally{vectorMaps.decode=original;}
});

test("Browse worldwide offline regions and choose one state or both halves",async()=>{
    const field=document.getElementById("field"),get=s=>field.querySelector(s);
    function waitFor(check){
        if(check())return Promise.resolve();
        return new Promise(resolve=>{
            const watcher=new MutationObserver(()=>{if(check()){watcher.disconnect();resolve();}});
            watcher.observe(field,{childList:true,subtree:true});
        });
    }
    get('[data-act="data"]').click();
    const query=get("#region-query");
    query.value="Utah";await query.oninput();
    const row=get("#region-options button");
    assert.ok(row.textContent.includes("United States"));
    row.click();
    await waitFor(()=>get("#region-list"));
    assert.ok(get("#region-list").textContent.includes("North"));
    assert.ok(get("#region-list").textContent.includes("South"));
    Array.from(get("#region-list").children).find(el=>el.textContent.includes("Download all of Utah")).click();
    assert.ok(get("#section-actions"));
    assert.equal(mapTransfer.commands[0],"status");
    get("#section-actions button").click();
    assert.equal(JSON.parse(mapTransfer.commands.at(-1)).parts.length,2);
    assert.ok(get(".content").textContent.includes("background"));
    get('[data-act="close"]').click();
    mapTransfer.report("running","Section 1 · 37%");
    assert.ok(!get('[data-act="pause-section"]'));
    get('[data-act="data"]').click();
    const progress=get('[data-act="show-section"]');
    assert.ok(progress.textContent.includes("37%"));
    progress.click();
    get('[data-act="pause-section"]').click();
    assert.equal(mapTransfer.commands.at(-1),"pause");
    mapTransfer.report("paused","Download paused");
    assert.ok(!get('[data-act="show-section"]'));
    const catalog=await (await fetch("/shell/start/catalog.json")).json();
    assert.ok(catalog.children.length>200);
});
test("Keep downloaded tiles after clearing browsing cache, resume and remove explicitly",async()=>{
    const pm=vectorMaps.PMTiles, decode=vectorMaps.decode;
    let count=0;
    const section={id:"sample",name:"Sample",bounds:[11.2501,43.77,11.25011,43.77001],elevation:false};
    const control=new AbortController();
    try{
        vectorMaps.PMTiles=class {async getZxy(){count++;return {data:new Uint8Array([1,2,3]).buffer};}};
        vectorMaps.decode=()=>({});
        const read=()=>{throw Error("External request");};
        await streetStream.install(section,read,()=>control.abort(),control.signal);
        const paused=(await streetStream.sections()).find(s=>s.id===section.id);
        assert.ok(paused.done>0 && paused.done<paused.total);
        const saved=await streetStream.install(section,read,()=>{},new AbortController().signal);
        assert.equal(saved.done,saved.total);
        assert.equal(count,saved.total);
        const map=streetStream.create(read,()=>{});
        await map.clear();
        const state=await map.search(section.bounds,"places",()=>[0,0],[0,0,1,1],false,()=>true,()=>{});
        assert.equal(state,"");
        await streetStream.removeSection(section.id);
        assert.ok(!(await streetStream.sections()).some(s=>s.id===section.id));
    }finally{vectorMaps.PMTiles=pm;vectorMaps.decode=decode;}
});
test("Find a complete venue address and do not substitute a different ZIP or street number",()=>{
    const fields=areaDownload.venueAddresses([{freeform:"123 E 400 N",locality:"Lake City",region:"US-UT",country:"US",postcode:"84000"}]);
    const index=localMap.index({places:[["Concert Hall","Address",1,1,fields[0]]]},true);
    assert.equal(index.search("123 East 400 North, Lake City, UT 84000",[1,1]).length,1);
    assert.equal(index.search("123 E 400 N Lake City UT 84001",[1,1]).length,0);
    assert.equal(index.search("124 E 400 N Lake City UT 84000",[1,1]).length,0);
});

test("Drop pins and search for springs without starting a download outside walking coverage",async()=>{
    const field=document.getElementById("field"),get=s=>field.querySelector(s);
    get('.rail [data-act="gps"]').click();
    await window.startupFix.success({coords:{latitude:40.35,longitude:-111.905,accuracy:8}});
    await new Promise(requestAnimationFrame);
    const canvas=get("canvas"),capture=canvas.setPointerCapture;
    const event={pointerId:1,clientX:195,clientY:300};
    canvas.setPointerCapture=()=>{};
    // A long press drops a pin (a tap on an empty map closes the card): Android's WebView sends contextmenu.
    try{canvas.oncontextmenu({...event,preventDefault(){}});}finally{canvas.setPointerCapture=capture;}
    assert.equal(get("h2").textContent,"Dropped pin");
    assert.ok(!field.classList.contains("planning"));
    const input=get("input");
    input.value="hot springs";
    input.dispatchEvent(new Event("input"));
    const found=()=>get(".content").textContent.includes("Saratoga Hot Springs");
    if(!found())await new Promise(resolve=>{
        const watch=new MutationObserver(()=>{
            if(found()||get(".content").textContent.includes("Zoom in")||get(".content").textContent.includes("Spring index unavailable")){
                watch.disconnect();resolve();
            }
        });
        watch.observe(get(".content"),{childList:true,subtree:true});
    });
    assert.ok(found(),get(".content").textContent);
    assert.ok(!get(".content").textContent.match(/Download|Search online|Search server/));
    get('[data-act="close"]').click();
    get('[data-act="data"]').click();
    assert.equal(get('[data-act="plan-center"]').closest("details").open,false);
    const query=get("#region-query");
    query.value="Tasmania";await query.oninput();
    assert.ok(get("#region-options").textContent.includes("Australia"));
});

test("Find a nearby retail branch across map boundaries before a distant offline match",async()=>{
    const stores=[["Sample Store","electronics",[
        [0,0.5,"Harbor","West","AA","1 Main Road","Mall"],
        [0,0.1,"Village","West","AA","2 Market Road","East"],
        [10,10,"Elsewhere","South","BB","3 Market Road","West"]]]];
    for(const query of ["Sample","Sample Store","Sampl shop","Sample Stores near me"]){
        const hits=localMap.retailMatches(stores,query,[0,0]);
        assert.deepEqual(hits.map(p=>p.lon),[.1,.5]);
    }
    assert.equal(localMap.retailMatches(stores,"Sample in Harbor",[0,0])[0].lon,.5);
    assert.equal(localMap.retailMatches(stores,"Sample",[0,0],[0,-1,.2,1]).length,1);
    assert.equal(localMap.retailMatches(stores,"Sample bakery",[0,0]).length,0);
    const directory=await (await fetch("/shell/start/retail.json")).json();
    for(const name of ["Apple Store","Best Buy"]){
        const [,,rows]=directory.find(row=>row[0]===name);
        assert.ok(rows.length>100);
        assert.ok(localMap.retailMatches(directory,name,rows[0].slice(0,2))[0].gap<1);
    }
    const field=document.getElementById("field"),input=field.querySelector("input");
    input.value="Apple Store";input.dispatchEvent(new Event("input"));
    await new Promise(resolve=>{
        const watch=new MutationObserver(()=>{
            if(field.querySelector("#business .item") || field.querySelector("#other .item")){
                watch.disconnect();resolve();
            }
        });
        watch.observe(field,{childList:true,subtree:true});
    });
    const row=field.querySelector("#business .item");
    assert.ok(row?.textContent.includes("Apple Store"),field.textContent);
    row.click();
    assert.ok(field.querySelector('[data-act="directions"]'));
    assert.ok(!window.requests.some(path=>path.toLowerCase().includes("apple")));
});
test("Find a business outside the visible walking map by name and city with streaming off",async()=>{
    const get=s=>document.querySelector("#field "+s);
    get('[data-act="settings"]').click();
    get('[data-act="set-offline"]').click();
    const toggle=get('[data-act="toggle-stream"]');
    if(toggle.getAttribute("aria-checked")==="true")toggle.click();
    assert.equal(localStorage.getItem("map.stream"),"off");
    const input=get("input");
    const search=async(text)=>{
        input.value=text;input.dispatchEvent(new Event("input"));
        await new Promise(resolve=>{
            const watch=new MutationObserver(()=>{
                if(get("#business .item") || /No matches|No matching|Partial offline|No results/.test(get(".content").textContent)){
                    watch.disconnect();resolve();
                }
            });
            watch.observe(get(".content"),{childList:true,subtree:true,characterData:true});
        });
        return get("#business .item")?.textContent||get(".content").textContent;
    };
    const {list,read}=regionFiles;
    const catalog=await (await fetch("/shell/start/venues.json")).json();
    const candidate=catalog.find(([name,,lat,lon,town,state,address])=>{
        if(!/^[a-z]{6,}$/i.test(name)||!address||!state)return false;
        const city=locationOverview.businessCity(name+" "+town+" "+state,lat,lon);
        return city && Math.abs(city.lat-lat)<.2 && Math.abs(city.lon-lon)<.2;
    });
    const [name,,, ,town,state,address]=candidate;
    regionFiles.list=async()=>["[0,0,1,1]"];
    regionFiles.read=async()=>({name:"Repair shops",raw:JSON.stringify({places:[[name+" "+town+" "+state+" Repairs","Store",1,1]]})});
    try{
        const store=await search(name+" "+town+" "+state);
        assert.ok(get("#other").textContent.includes("Repairs"));
        assert.equal(get(".content .item").textContent,store);
        assert.ok(store.includes(name));
        assert.ok(store.includes(town));
        get("#business .item").click();
        assert.equal(get("h2").textContent,name);
        assert.ok(get('[data-act="directions"]'));
        assert.ok(!window.requests.some(path=>path.includes(name)));
    }finally{Object.assign(regionFiles,{list,read});}
});
test("Keep city metadata on downloaded businesses and match imported venue addresses",()=>{
    const decode=vectorMaps.decode;
    try{
        const addresses=JSON.stringify([{freeform:"15 Grand Ave",locality:"Lake City",region:"US-UT"}]);
        vectorMaps.decode=()=>({place:{length:1,feature:()=>({type:1,extent:4096,
            properties:{"@name":"Corner Books",addresses},loadGeometry:()=>[[{x:20,y:30}]]})}});
        const rows=streetStream.searchPoints(new ArrayBuffer(0),{x:1,y:1,n:2},"places",()=>[2,2],[0,0,3,3]);
        assert.deepEqual(rows[0].slice(5,8),["Lake City","UT","15 Grand Ave"]);
        assert.deepEqual(rows[0][8],{a:"15 Grand Ave",l:"Lake City",r:"US-UT"});
        const index=localMap.index({places:rows},true);
        assert.equal(index.search("corner books lake city ut",[0,0]).length,1);
        assert.equal(index.search("corner books other city",[0,0]).length,0);
    }finally{vectorMaps.decode=decode;}
});
test("An address search reads only the points with its street word, also with accents",()=>{
    const decode=vectorMaps.decode,box=[0,0,3,3],tile={x:1,y:1,n:2};
    try{
        const points=list=>({length:list.length,feature:i=>({type:1,extent:4096,properties:list[i],loadGeometry:()=>[[{x:20,y:30}]]})});
        vectorMaps.decode=()=>({address:points([{street:"W Broadway",number:"50"},{street:"300 South",number:"50"},{street:"Rúa Béjar",number:"4"}]),
            place:points([{"@name":"Shop",addresses:JSON.stringify([{freeform:"48 W Broadway"}])},{"@name":"Cafe",addresses:'[{"freeform":"4 Rua B\\u00e9jar"}]'},{"@name":"Bank",addresses:null}])});
        const names=(theme,word)=>streetStream.searchPoints(new ArrayBuffer(0),tile,theme,()=>[2,2],box,word).filter(r=>theme==="addresses"||r[1]!=="Address").map(r=>r[0]);
        assert.deepEqual(names("addresses","broadway"),["W Broadway 50"]);
        assert.deepEqual(names("addresses","bejar"),["Rúa Béjar 4"]);
        assert.equal(names("addresses").length,3);
        assert.deepEqual(names("places","broadway"),["Shop"]);
        assert.deepEqual(names("places","bejar"),["Cafe"]);
        assert.equal(names("places").length,3);
    }finally{vectorMaps.decode=decode;}
    assert.equal(localMap.addressKey("50 W Broadway").plain,"broadway");
    assert.equal(localMap.addressKey("12 S South St").plain,"");   // the map data can write "S"
});
test("Offer a separate path endpoint without extending the route to the pin",()=>{
    const graph=localMap.index({places:[],edges:[[0,1,3,"Footway",[[10,10],[450,10]]]]});
    const trip=graph.pathApproach([20,10],[360,90]);
    assert.equal(trip.approach,80);
    assert.deepEqual(trip.line.at(-1),[360,10]);
    assert.equal(graph.pathApproach([20,10],[360,300]),null);
});
test("Find places by partial names, alternate names, ordinals and spelling errors",()=>{
    const site=[0,0,"Third Creek Hot Springs","XX","XX",["Willow Pools"]];
    for(const text of ["third creek hot springs","3rd creek","creek third","thrd creek hot sprngs","willow pools","third cre"]){
        assert.ok(Number.isFinite(localMap.springMatcher(text)(site)),text);
    }
    const map=localMap.index({edges:[],places:[["Harbor Books","Store",1,1],["Creek Trail","Path",5,5],["First Avenue 14","Address",1,5]]});
    for(const [text,name] of [["boosk harbor","Harbor Books"],["harbr books","Harbor Books"],["creeek tral","Creek Trail"]]){
        assert.equal(map.search(text,[0,0])[0]?.name,name);
        assert.equal(map.nearby(text,[0,0],100)[0]?.name,name);
    }
    assert.equal(map.search("14 Frst Avenue",[0,0]).length,0);
});
test("Wide place searches cover the viewport without requesting every street tile",()=>{
    for(const [lon,lat] of [[10,5],[-65,35],[140,-30]]){
        const tiles=streetStream.searchTiles([lon-1,lat-1,lon+1,lat+1],"places");
        assert.ok(tiles.partial && tiles.length>=36 && tiles.length<=64);
        const sides=new Set(tiles.map(t=>[360*(t.x+.5)/t.n-180>lon,Math.atan(Math.sinh(Math.PI*(1-2*(t.y+.5)/t.n)))*180/Math.PI>lat].join()));
        assert.equal(sides.size,4);
    }
});
test("Use a saved walking network for an outside pin, reach the pin and keep guidance on the same map",async()=>{
    const field=document.getElementById("field"),get=s=>field.querySelector(s);
    const click=key=>get('[data-act="'+key+'"]').click();
    localStorage.setItem("map.units","km");
    const wait=check=>new Promise(resolve=>{
        if(check())return resolve();
        const observer=new MutationObserver(()=>{if(check()){observer.disconnect();resolve();}});
        observer.observe(field,{subtree:true,childList:true,characterData:true});
    });
    const sites=await (await fetch("/shell/start/springs.json")).json();
    const [lon,lat,name]=sites.find(([x,y,n])=>Math.abs(y)<60 && Math.abs(x)<80 && /^[a-z]{7,} Hot Springs$/i.test(n) && sites.filter(s=>s[2]===n).length===1);
    const input=get("input");
    input.value=name;input.dispatchEvent(new Event("input"));
    await wait(()=>get("#other .item"));
    Array.from(get("#other").querySelectorAll(".item")).find(el=>el.textContent.includes(name)).click();
    assert.ok(get('[data-act="directions"]'));
    const pack=areaDownload.create("Test section",lat,lon,3).pack;
    const grid=localMap.projection(pack.region),[x,y]=grid.project(lat,lon);
    const start=[x-400,y+80],end=[x,y+80];
    pack.edges=[[0,1,3,"Public path",[start,end]]];
    pack.places=[["Test park","Park",...start]];
    const id=await regionFiles.install(new File([JSON.stringify(pack)],"test.json"));
    const original={...walkGuide};
    let watching=false;
    try{
        click("directions");
        const [latitude,longitude]=grid.degrees(start);
        window.startupFix.success({coords:{latitude,longitude,accuracy:4}});
        await wait(()=>get("h2").textContent!=="Finding a walking route");
        // The route reaches the pin with a marked straight leg, and Start is available at once.
        assert.ok(get('[data-act="guide"]'),get(".content").textContent);
        assert.ok(get(".content").textContent.includes("The last 80 m to "+name+" has no mapped path"),get(".content").textContent);
        assert.ok(get(".sum").textContent.includes("480 m"),get(".sum").textContent);
        Object.assign(walkGuide,{enable:async()=>{},prepare:()=>{},say:()=>{}});
        navigator.geolocation.watchPosition=()=>{watching=true;return 8;};
        navigator.geolocation.clearWatch=()=>{};
        click("guide");await Promise.resolve();await Promise.resolve();
        assert.ok(watching && get('[data-act="stop-guide"]'));
        click("stop-guide");
    }finally{Object.assign(walkGuide,original);await regionFiles.remove(id);localStorage.removeItem("map.active");}
});
