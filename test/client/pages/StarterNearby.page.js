test("Open the phone map for StarterNearby",async()=>{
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

test("Filter places before limiting, match category aliases and keep boundary results",()=>{
    const points=Array.from({length:30},(_,i)=>["Far Coffee "+i,"Cafe",1500+i,0]);
    points.push(["Roast","coffee_shop",300,400],["Roast","coffee_shop",300,400],
        ["Bar","Café",30,40],["Coffee Street","Road",0,1],["Coffee House","Address",0,2],
        ["Bistro","Italian restaurant",0,125],["Burger","Fast food restaurant",0,42]);
    const local=localMap.index({places:points,edges:[]});
    for(const term of ["cafés","coffee shop","coffee near me"]){
        assert.deepEqual(local.nearby(term,[0,0],500).map(p=>[p.name,p.gap]),[["Bar",50],["Roast",500]]);
    }
    assert.deepEqual(local.nearby("restaurants",[0,0],500).map(p=>p.name),["Burger","Bistro"]);
    assert.deepEqual(local.nearby("roast",[0,0],499),[]);
    assert.equal(local.nearby("coffee",[0,0],2000).length,24);
});

test("Find nearby coffee offline, zoom, pan and open directions from an area result",async()=>{
    const field=document.getElementById("field"),get=s=>field.querySelector(s);
    const click=key=>get('[data-act="'+key+'"]').click();
    const before=window.requests.length;
    click("find-Coffee");
    assert.ok(field.classList.contains("nearby"));
    const grip=get(".sheet-grip"),beforeExpand=get(".content").clientHeight;
    grip.click();
    assert.equal(grip.getAttribute("aria-label"),"Show map");
    assert.ok(get(".content").clientHeight>beforeExpand);
    grip.click();
    assert.equal(get(".content").clientHeight,beforeExpand);
    assert.equal(get("h2").textContent,"Coffee");
    assert.ok(!get('[data-act^="radius-"]'));
    click("near-gps");
    assert.ok(get(".content small").textContent.includes("My location"));
    const canvas=get("canvas"),capture=canvas.setPointerCapture;
    try{
        canvas.setPointerCapture=()=>{};
        for(const [type,x,y] of [["pointerdown",180,180],["pointermove",240,280],["pointerup",240,280]])
            canvas.dispatchEvent(new PointerEvent(type,{pointerId:1,clientX:x,clientY:y}));
    }finally{canvas.setPointerCapture=capture;}
    click("near-center");
    assert.ok(get(".content small").textContent.includes("Visible map"));
    for(let i=0;i<4;i++)click("minus");
    await new Promise(requestAnimationFrame);
    assert.ok(get(".area-refresh").getBoundingClientRect().width>0);
    click("near-center");
    await new Promise(requestAnimationFrame);
    if(get(".content small").textContent.includes("Searching"))await new Promise(resolve=>{const observer=new MutationObserver(()=>{observer.disconnect();resolve();});observer.observe(get(".content"),{childList:true});});
    assert.ok(get(".content small").textContent.includes("Partial map coverage"));
    assert.ok(get(".item strong"),get(".content").textContent);
    assert.ok(get(".area-refresh").getBoundingClientRect().right<=390);
    const name=get(".item span").firstChild.textContent;
    click("pick0");
    assert.equal(get("h2").textContent,name);
    assert.ok(get('[data-act="directions"]'));
    assert.ok(window.requests.slice(before).every(path=>path==="/shell/start/overview.json"));
    const input=get("input");
    input.value="restaurants";input.dispatchEvent(new Event("input"));
    assert.equal(get("h2").textContent,"Restaurants");
    assert.ok(get(".item strong"));
    for(let i=0;i<3;i++)click("minus");
    await new Promise(requestAnimationFrame);
    input.value="Gilli";input.dispatchEvent(new Event("input"));
    click("near-name");
    assert.ok(get(".item").textContent.includes("Gilli"));
    assert.ok(window.requests.slice(before).every(path=>["/shell/start/overview.json","/shell/start/retail.json"].includes(path)),window.requests.slice(before).join(","));
});

test("Search the corners of a rectangular view and exclude points below its sheet",()=>{
    const map=localMap.index({edges:[],places:[["Bāy Fitness","fitness_center",1500,900],
        ["Bāy Fitness","fitness_center",1500,901],["Bāy Fitness","fitness_center",1510,0]]});
    const found=map.nearby("bay gym",[0,0],Number.MAX_VALUE,[-1500,-900,1500,900]);
    assert.deepEqual(found.map(p=>p.point),[[1500,900]]);
});

test("Search thermal features across the viewport without city or download results",async()=>{
    const sites=await (await fetch("/shell/start/springs.json")).json();
    assert.ok(sites.some(([x,y,name])=>name==="Saratoga Hot Springs" && x< -111 && y>40));
    const places=Array.from({length:31},(_,i)=>["Spring "+i,"hot_spring",i,0]);
    places.push(["Hot Springs","City",3,2],["Hot Springs Hotel","Hotel",1,1],
        ["Mineral Hot Springs","Place",3,3],["Outside","thermal spring",80,0]);
    for(const term of ["hot springs","hot spring","thermal springs","onsen"]){
        assert.equal(localMap.index({places,edges:[]}).nearby(term,[0,0],100,[0,0,40,20]).length,32);
    }
    const field=document.getElementById("field"),input=field.querySelector("input");
    input.value="hot springs";input.dispatchEvent(new Event("input"));
    assert.equal(field.querySelector("h2").textContent,"Hot springs");
    assert.ok(!field.querySelector(".content").textContent.match(/Download|Search online|Search server/));
});

test("Find a named spring outside the current map without opening the download picker",async()=>{
    const field=document.getElementById("field"),get=s=>field.querySelector(s);
    const input=get("input");
    input.value="Saratoga Hot Springs Utah";
    input.dispatchEvent(new Event("input"));
    const target=get("#other");
    await new Promise(resolve=>{
        const observer=new MutationObserver(()=>{observer.disconnect();resolve();});
        observer.observe(target,{childList:true});
    });
    assert.ok(target.textContent.includes("Saratoga Hot SpringsUT"));
    assert.equal(target.childElementCount,1);
    target.querySelector("button").click();
    assert.equal(get("h2").textContent,"Saratoga Hot Springs");
    assert.ok(get('[data-act="save"]') && get('[data-act="share"]'));
    assert.ok(!field.classList.contains("planning"));
});
