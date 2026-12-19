// Every search ends with results or a reason, in each map state. Synthetic positions only.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
const tick=()=>new Promise(requestAnimationFrame);
function waitFor(check){
    if(check())return Promise.resolve();
    return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{watcher.disconnect();reject(Error("Still waiting: "+get(".content")?.textContent));},4000);
        const watcher=new MutationObserver(()=>{if(check()){clearTimeout(timer);watcher.disconnect();resolve();}});
        watcher.observe(field,{childList:true,subtree:true,characterData:true});
    });
}
const row=label=>[...field.querySelectorAll(".content .item")].find(b=>b.querySelector("span:not(.icon)")?.textContent.startsWith(label));
const status=()=>get(".content small")?.textContent||"";
const settled=()=>waitFor(()=>status() && !/…$/.test(status()));
function type(text){const input=get("input");input.value=text;input.dispatchEvent(new Event("input"));}
function submit(text){get("input").value=text;get("form").requestSubmit();}
async function ready(){
    await waitFor(()=>get("canvas"));
    field.style.width="390px";field.style.height="844px";
}
async function coordinatesEnd(expect){
    type("12.34567, 23.45678");
    assert.ok(get('[data-act="pick0"]'),get(".content").textContent);
    assert.ok(get('[data-act="pick0"]').textContent.includes("12.34567, 23.45678"));
    assert.equal(status(),"Coordinates · "+expect);
    type("12.34567 N 23.45678 W");
    assert.ok(get('[data-act="pick0"]').textContent.includes("12.34567, -23.45678"));
    type("95.1, 10.2");
    assert.ok(status().includes("Nothing found"),status());
    submit("12.34567, 23.45678");
    get('[data-act="pick0"]').click();await tick();
    assert.ok(get(".content").textContent.includes("12.34567"),get(".content").textContent);
}
async function nothingEnds(){
    submit("qqzzxv wwkkj");
    await settled();
    assert.ok(status().includes("Nothing found"),status());
}

test("No download: coordinates in a bundled map offer to open it",async()=>{
    await ready();
    await coordinatesEnd("Outside the open map");
    type("40.27, -111.67");
    assert.ok(row("Open Provo"),get(".content").textContent);
    await nothingEnds();
});
test("Region: a catalog region on screen still ends every search",async()=>{
    await ready();
    type("Andorra");
    await waitFor(()=>row("Andorra"));
    row("Andorra").click();
    assert.equal(get("h2").textContent,"Andorra");
    await coordinatesEnd("Outside the open map");
    await nothingEnds();
});
test("Overview: typed coordinates and an unknown name both end",async()=>{
    await ready();
    get('.rail [data-act="gps"]').click();
    await window.startupFix.success({coords:{latitude:-12.5,longitude:-160.5,accuracy:5}});
    await tick();
    assert.ok(field.classList.contains("overview"));
    await nothingEnds();
    assert.ok(field.classList.contains("overview"));
    await coordinatesEnd("Outside the open map");
});
test("Walking section: coordinates open the saved section and find a point in it",async()=>{
    await ready();
    const section=areaDownload.create("Synthetic section",-20.5,-150.5,3);
    section.pack.places.push(["Synthetic Spring","Spring",1500,1500]);
    section.pack.edges.push([0,1,3,"Synthetic Path",[[1400,1500],[1600,1500]]]);
    const id=await regionFiles.install(new File([JSON.stringify(section.pack)],"section.json"));
    try{
        type("-20.5, -150.5");
        await waitFor(()=>row("Open Synthetic section"));
        row("Open Synthetic section").click();
        await waitFor(()=>localStorage.getItem("map.active")===id && get(".content h2")?.textContent==="-20.50000, -150.50000");
        type("-20.5, -150.5");
        assert.equal(status(),"Coordinates · Synthetic section");
        await nothingEnds();
    }finally{
        localStorage.removeItem("map.active");
        await regionFiles.remove(id);
    }
});
test("A map read that never answers stops with a reason",async()=>{
    await ready();
    const list=regionFiles.list;
    window.mapSearchLimit=200;
    try{
        regionFiles.list=()=>new Promise(()=>{});
        submit("qqzzxv wwkkj");
        await settled();
        assert.equal(status(),"Nothing found in time. Some maps did not answer.");
        regionFiles.list=()=>Promise.reject(Error("broken"));
        submit("qqzzxv wwkkb");
        await settled();
        assert.ok(status().includes("Nothing found"),status());
    }finally{regionFiles.list=list;delete window.mapSearchLimit;}
});
test("A submitted school name searches outside the visible map",async()=>{
    await ready();
    const name="Synthetic Heights Middle School";
    let span=0;
    window.searchFixture=async(bounds,theme,project,box,online,current,accept)=>{
        if(theme!=="places" || !current())return "";
        span=box[2]-box[0];
        if(span>=10000)accept([[name,"school",box[0]+1000,(box[1]+box[3])/2]]);
        return "";
    };
    try{
        submit(name);
        // The place search widens the square from the map center until it finds the school.
        await waitFor(()=>row(name) && status().includes("Straight line"));
        assert.ok(span>=10000);
        assert.equal(get("h2").textContent,name);
        assert.ok(get('.content [data-act="pick0"]').textContent.startsWith("1"+name));
        submit("coffee");
        get('[data-act="all-maps"]').click();
        assert.equal(get("h2").textContent,"Search results");
        assert.equal(get("input").value,"coffee");
    }finally{delete window.searchFixture;}
});
