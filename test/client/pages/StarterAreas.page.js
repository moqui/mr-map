test("Open the phone map for StarterAreas",async()=>{
    const field=document.getElementById("field");
    if(!field.querySelector("canvas"))await new Promise(resolve=>{
        const observer=new MutationObserver(()=>{
            if(field.querySelector("canvas")){observer.disconnect();resolve();}
        });
        observer.observe(field,{childList:true,subtree:true});
    });
    field.style.width="390px";field.style.height="844px";
    await window.startupFix.success({coords:{latitude:43.77,longitude:11.25,accuracy:5}});
    window.dispatchEvent(new Event("resize"));
    await new Promise(requestAnimationFrame);
    assert.ok(field.querySelector("canvas").width>=390);
});

test("At phone width, zooming out and dragging cannot strand the map in a corner",async()=>{
    const canvas=document.querySelector("#field canvas");
    document.querySelector('[data-act="home"]').click();
    for(let i=0;i<9;i++) document.querySelector('[data-act="minus"]').click();
    await new Promise(requestAnimationFrame);
    const capture=canvas.setPointerCapture;
    try{
        canvas.setPointerCapture=()=>{};
        for(const [type,x,y] of [["pointerdown",10,20],["pointermove",1800,2000],["pointerup",1800,2000]])
            canvas.dispatchEvent(new PointerEvent(type,{pointerId:1,clientX:x,clientY:y}));
    }finally{canvas.setPointerCapture=capture;}
    await new Promise(requestAnimationFrame);
    const pixels=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;
    for(const x of [10,canvas.width-10]) for(const y of [10,canvas.height-10]){
        const offset=(y*canvas.width+x)*4;
        const rgb=pixels.slice(offset,offset+3).join(",");
        assert.ok(rgb!=="220,229,224","Blank map edge at "+x+","+y);
    }
});
test("From Florence, search utah offline, open Provo and find a Missouri address",async()=>{
    const get=s=>document.querySelector("#field "+s);
    const find=q=>{get("input").value=q;get("input").dispatchEvent(new Event("input"));};
    const until=selector=>new Promise(resolve=>{
        if(get(selector))return resolve(get(selector));
        const watch=new MutationObserver(()=>{if(get(selector)){watch.disconnect();resolve(get(selector));}});
        watch.observe(document.getElementById("field"),{childList:true,subtree:true});
    });
    find("unmapped999xyz");
    assert.ok(get('.content [data-act="close"]'));
    assert.ok(!get('.content [data-act="online"],.content [data-act="server-search"]'));
    find("utah");
    const result=get('[data-act="area-0"]');
    assert.ok(result && result.textContent.includes("Provo River Parkway"),get(".content").textContent);
    assert.ok(!get(".content").textContent.includes("No matches"));
    result.click();
    await until('canvas[aria-label*="Utah"]');
    assert.equal(localStorage.getItem("map.active"),"utah");
    find("3199 North Cottonwood Lane, Provo UT");
    assert.ok(get(".item").textContent.includes("3199"));
    find("715 West Stewart Rd, Columbia MO");
    const address=await until('[data-act="other-0"]');
    assert.ok(address.textContent.includes("West Stewart Road 715"),address.textContent);
    address.click();
    await until('canvas[aria-label*="Missouri"]');
    assert.ok(get("h2").textContent.includes("West Stewart Road 715"));
    find("Firenze");
    get('[data-act="area-0"]').click();
    await until('canvas[aria-label*="Florence"]');
    assert.equal(localStorage.getItem("map.active"),"");
    assert.ok(window.requests.every(url=>url.startsWith("/shell/start/")));
});

test("Choose the destination first and walk from GPS or a manual start after denial",()=>{
    const get=s=>document.querySelector("#field "+s);
    const click=key=>get('[data-act="'+key+'"]').click();
    const pick=q=>{
        const input=get("input");
        input.value=q;input.dispatchEvent(new Event("input"));
        assert.ok(get(".item").getBoundingClientRect().top<220);
        click("pick0");
    };
    const previous=Object.getOwnPropertyDescriptor(navigator,"geolocation");
    let permitted=true;
    Object.defineProperty(navigator,"geolocation",{configurable:true,value:{
        getCurrentPosition(success,fail){
            if(permitted)success({coords:{latitude:43.771803,longitude:11.248943,accuracy:6}});
            else fail();
        }
    }});
    try{
        pick("Caffè Gilli");click("directions");
        assert.ok(get('[data-act="guide"]'),get(".content").textContent);
        assert.ok(get(".trip .ends").textContent.includes("My location") && get(".trip .ends").textContent.includes("Gilli"),get(".content").textContent);
        click("clear");
        permitted=false;
        pick("Caffè Gilli");click("directions");
        assert.ok(get('[data-act="route-gps"]'));
        assert.ok(get(".content").textContent.includes("To Gilli"));
        pick("Via dei Fossi 51");
        assert.ok(get('[data-act="steps"]'),get(".content").textContent);
        assert.ok(get(".trip .ends").textContent.includes("Gilli"),get(".content").textContent);
        click("clear");
    }finally{
        if(previous)Object.defineProperty(navigator,"geolocation",previous);else delete navigator.geolocation;
    }
});
test("An imported map appears in search and opens from a GPS fix outside the starter maps",async()=>{
    const region={name:"東京",bounds:[139.7,35.6,139.71,35.61],scale:111320*Math.cos(35.605*Math.PI/180),credits:"Test map"};
    const pack={release:"test",region,places:[["東京駅","Station",100,100]],land:[],roads:[],
        edges:[[0,1,3,"通り",[[100,100],[300,100]]]]};
    const id=await regionFiles.install(new File([JSON.stringify(pack)],"area.json"));
    const field=document.getElementById("field");
    const get=s=>field.querySelector(s);
    const previous=Object.getOwnPropertyDescriptor(navigator,"geolocation");
    try{
        const input=get("input");
        input.value="東京";input.dispatchEvent(new Event("input"));
        await new Promise(resolve=>{
            const observer=new MutationObserver(()=>{
                if(get('[data-act="other-0"]')){observer.disconnect();resolve();}
            });
            observer.observe(field,{childList:true,subtree:true});
        });
        assert.ok(get('[data-act="area-0"]').textContent.includes("東京"));
        assert.ok(get('[data-act="other-0"]').textContent.includes("東京駅"));
        let finished;
        Object.defineProperty(navigator,"geolocation",{configurable:true,value:{
            getCurrentPosition(fn){finished=fn({coords:{latitude:35.605,longitude:139.705,accuracy:5}});}
        }});
        get('[data-act="gps"]').click();
        await finished;
        assert.equal(localStorage.getItem("map.active"),id);
        assert.ok(get("canvas").getAttribute("aria-label").includes("東京"));
        assert.equal(get("h2").textContent,"My location");
    }finally{
        if(previous)Object.defineProperty(navigator,"geolocation",previous);else delete navigator.geolocation;
        localStorage.removeItem("map.active");
        await regionFiles.remove(id);
    }
});

test("Denied GPS, a late fix and out-of-coverage GPS leave search usable",async()=>{
    const field=document.getElementById("field");
    const get=s=>field.querySelector(s);
    const locate=()=>get('.rail [data-act="gps"]').click();
    locate();
    window.startupFix.error({code:1});
    assert.equal(get("h2").textContent,"Location permission needed");
    assert.ok(get('.content [data-act="data"]'));
    locate();
    const late=window.startupFix;
    get("input").value="Utah";get("input").dispatchEvent(new Event("input"));
    await late.success({coords:{latitude:40.76,longitude:-111.89,accuracy:6}});
    assert.equal(get("h2").textContent,"Search results");
    locate();
    await window.startupFix.success({coords:{latitude:40.76,longitude:-111.89,accuracy:6}});
    await new Promise(requestAnimationFrame);
    assert.ok(get("canvas").getAttribute("aria-label").includes("overview"));
    assert.ok(get(".content").textContent.includes("40.76000, -111.89000"));
    assert.ok(!get(".content").textContent.includes("Download"));
    assert.ok(!get('[data-act="directions"]'));
    locate();
    await window.startupFix.success({coords:{latitude:40.27564,longitude:-111.66519,accuracy:6}});
    assert.ok(get("canvas").getAttribute("aria-label").includes("Utah"));
    assert.equal(get("h2").textContent,"My location");
    assert.ok(!field.classList.contains("overview"));
    assert.ok(window.requests.every(path=>path.startsWith("/shell/start/")));
});

test("Find the nearby download, search a city and keep the installed map after cancellation",async()=>{
    const field=document.getElementById("field"),get=s=>field.querySelector(s);
    const click=key=>get('[data-act="'+key+'"]').click();
    const old=window.moquiDesktop;
    let complete,started;
    const requestStarted=new Promise(resolve=>{started=resolve;});
    const previous=localStorage.getItem("map.active");
    try{
        window.moquiDesktop={packages:{overture:()=>new Promise(resolve=>{complete=resolve;started();})}};
        click("data");click("browse");
        await new Promise(requestAnimationFrame);
        const input=get("#city");
        input.value="Salt Lake City";input.dispatchEvent(new Event("input"));
        assert.ok(get("#towns .item").textContent.includes("Salt Lake City"));
        const ready=new Promise(resolve=>{
            const observer=new MutationObserver(()=>{
                if(get('[data-act="get-area"]')){observer.disconnect();resolve();}
            });
            observer.observe(field,{childList:true,subtree:true});
        });
        get("#towns .item").click();
        await ready;
        assert.ok(get(".content").textContent.includes("3 × 3 km"));
        click("get-area");
        assert.ok(get("progress"));
        await requestStarted;
        click("cancel-download");
        complete({status:200,body:"{}"});
        await new Promise(requestAnimationFrame);
        assert.equal(localStorage.getItem("map.active"),previous);
        assert.equal(get("h2").textContent,"Offline maps");
    }finally{window.moquiDesktop=old;}
});
test("The phone compiler preserves walking access and turns named streets into searchable entries",()=>{
    const area=areaDownload.create("Neighborhood",40,-111);
    const street={class:"residential",subtype:"road",names:{primary:"River Street"},
        bbox:{xmin:-111.002,xmax:-111,ymin:40,ymax:40},geometry:{type:"LineString",coordinates:[[-111.002,40],[-111,40]]},
        connectors:[{connector_id:"a",at:0},{connector_id:"b",at:1}],
        access_restrictions:[{access_type:"denied",when:{mode:["foot"],heading:"backward"}}]};
    area.accept("transportation/segment",street);
    area.accept("transportation/segment",{...street,access_restrictions:[{access_type:"denied"}]});
    const pack=area.finish();
    assert.equal(pack.edges.length,1);
    assert.equal(pack.edges[0][2],1);
    assert.equal(pack.places[0][0],"River Street");
});
test("Keep every walkable class with its surface and prefer trails over a busy road",()=>{
    const area=areaDownload.create("Hiking network",40,-111);
    const segment=(cls,name,coordinates,ids,extra={})=>({class:cls,subtype:"road",names:{primary:name},
        bbox:{xmin:Math.min(...coordinates.map(c=>c[0])),xmax:Math.max(...coordinates.map(c=>c[0])),
            ymin:Math.min(...coordinates.map(c=>c[1])),ymax:Math.max(...coordinates.map(c=>c[1]))},
        geometry:{type:"LineString",coordinates},connectors:ids.map((connector_id,i)=>({connector_id,at:i})),...extra});
    const classes=["track","bridleway","service","living_street","secondary","primary","trunk","cycleway","unknown"];
    classes.forEach((cls,i)=>area.accept("transportation/segment",
        segment(cls,"Way "+i,[[-111.003,40+i*.0002],[-111.002,40+i*.0002]],["w"+i,"e"+i])));
    area.accept("transportation/segment",segment("motorway","Freeway",[[-111.003,39.999],[-111.002,39.999]],["m1","m2"]));
    area.accept("transportation/segment",segment("path","Gravel Trail",[[-111.003,39.998],[-111.002,39.998]],["p1","p2"],
        {subclass:"",road_surface:[{value:"gravel"}],prohibited_transitions:[{final_heading:"forward"}]}));
    area.accept("transportation/segment",segment("service","Private Drive",[[-111.003,39.997],[-111.002,39.997]],["s1","s2"],
        {access_restrictions:[{access_type:"denied",when:{using:["at_destination"]}}]}));
    const pack=area.finish();
    const kinds=pack.edges.map(e=>e[5][0]);
    for(const cls of classes)assert.ok(kinds.includes(cls),cls);
    assert.ok(!kinds.includes("motorway"));
    const trail=pack.edges.find(e=>e[3]==="Gravel Trail");
    assert.deepEqual(trail[5],["path","","gravel"]);
    assert.ok(pack.edges.some(e=>e[3]==="Private Drive"));
    assert.equal(regionFiles.validate(pack),JSON.stringify(pack.region.bounds));
    // A 400 m trail beats a 300 m primary road: Organic Maps weighs primary at 2 km/h and paths at 5.
    const road=[[0,0],[300,0]],detour=[[0,0],[150,-195],[300,0]];
    const api=localMap.index({places:[],edges:[[0,1,3,"Main Road",road,["primary","",""]],
        [0,1,3,"Ridge Trail",detour,["path","","dirt"]]]});
    const trip=api.route([0,0],[300,0]);
    assert.ok(trip.steps.every(s=>s.name==="Ridge Trail"));
    assert.ok(trip.metres>400 && trip.metres<500);
});
test("Join two adjacent walking sections at their shared connectors and route across the edge",()=>{
    const first=areaDownload.create("West",40,-111);
    const [w,s,e,n]=first.pack.region.bounds,width=e-w;
    const second=areaDownload.create("East",40,e+width/2);
    const segment=(name,a,b,ids)=>({class:"path",subtype:"road",names:{primary:name},
        bbox:{xmin:Math.min(a[0],b[0]),xmax:Math.max(a[0],b[0]),ymin:Math.min(a[1],b[1]),ymax:Math.max(a[1],b[1])},
        geometry:{type:"LineString",coordinates:[a,b]},connectors:[{connector_id:ids[0],at:0},{connector_id:ids[1],at:1}]});
    const west=[e-.01,40],inA=[e-.001,40],inB=[e+.001,40],east=[e+.01,40];
    const rows=[segment("West Trail",west,inA,["w","x1"]),segment("Edge Trail",inA,inB,["x1","x2"]),segment("East Trail",inB,east,["x2","e"])];
    for(const row of rows){first.accept("transportation/segment",row);second.accept("transportation/segment",row);}
    const a=first.finish(),b=second.finish();
    regionFiles.validate(a);regionFiles.validate(b);
    assert.ok(a.edges.some(x=>x[3]==="Edge Trail") && b.edges.some(x=>x[3]==="Edge Trail"));
    assert.ok(a.connectors.some(c=>c[1]==="x2") && b.connectors.some(c=>c[1]==="x1"));
    // Each file alone cannot reach the other side.
    const alone=localMap.index(a),pa=localMap.projection(a.region).project;
    assert.equal(alone.route(pa(40,e-.009),pa(40,e+.009)),null);
    const joined=regionFiles.join(a,[b]),{project}=localMap.projection(joined.region);
    assert.equal(joined.coverage.length,2);
    assert.equal(joined.edges.filter(x=>x[3]==="Edge Trail").length,1);
    const trip=localMap.index(joined).route(project(40,e-.009),project(40,e+.009));
    assert.ok(trip && !trip.incomplete);
    assert.ok(trip.metres>1400 && trip.metres<1600,String(trip.metres));
    assert.ok(regionFiles.covers(joined,project(40,e+.009)));
    assert.ok(!regionFiles.covers(joined,project(40,e+width*1.2)));
    assert.equal(regionFiles.join(a,[areaDownload.create("Far",41,-111).pack]),a);
});
test("Rank a building above apartment numbers on a numbered street",()=>{
    const index=localMap.index({edges:[],places:[
        ["East 400 South 7 210","Address",10,10],["East 400 South 210 1","Address",12,10],
        ["East 400 South 210","Address",888,999]
    ]});
    assert.equal(index.search("210 East 400 South",[10,10])[0].name,"East 400 South 210");
});
