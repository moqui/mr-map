// Story FindAndRoute: the search regressions (cr0u0, cr0pc, cr0fa) on the released main.js.
// Offline page, Stream map on (the default), fixed clock, synthetic sections and a fake search provider.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
const status=()=>get(".content small")?.textContent||"";
const pending=()=>/…$/.test(status());
const rows=()=>[...field.querySelectorAll(".content .item")].map(b=>b.querySelector("span:not(.icon)")?.textContent||"");
const signals=[];
window.moquiIssueReport={postMessage:code=>signals.push(code)};
// The bundled school index is a local file. A provider URL is answered here; any other URL is refused.
const PROVIDER="https://search.example.test/v1/search";
const providerCalls=[];
const pageFetch=window.fetch;
window.fetch=(path,options)=>{
    const url=String(path);
    if(url.startsWith(PROVIDER)){
        providerCalls.push(new URL(url).searchParams.get("text"));
        const body=JSON.stringify({features:[{type:"Feature",geometry:{type:"Point",coordinates:[-77.0365,38.8977]},
            properties:{label:"1600 Pennsylvania Avenue NW, Washington, DC, USA",layer:"address"}}]});
        return Promise.resolve(new Response(body,{status:200,headers:{"Content-Type":"application/json"}}));
    }
    if(url==="/shell/start/schools.json")return Promise.resolve(new Response("[]",{status:200}));
    return pageFetch(path,options);
};
function submit(text){get("input").value=text;get("form").requestSubmit();}
function type(text){const input=get("input");input.value=text;input.dispatchEvent(new Event("input"));}
// A submitted search has ended when the U00 or U01 event is sent and the status is not pending.
async function ended(from){
    await until(()=>signals.slice(from).some(c=>c==="U00"||c==="U01") && status() && !pending());
}
async function zeroResults(name){
    const from=signals.length;
    submit(name);
    await ended(from);
    return signals.slice(from);
}

test("Open the phone map",async()=>{
    await until(()=>get("canvas"));
    field.style.width="390px";field.style.height="844px";
    assert.ok(get("input"));
});
test("cr0u0 zero results offer Search this area and Search beyond saved maps",async()=>{
    await zeroResults("qqzzxv wwkkj");
    assert.ok(get('[data-act="near-name"]')?.textContent.includes("Search this area"),get(".content").textContent);
    assert.ok(rows().some(r=>r.startsWith("Search beyond saved maps")),rows().join(" | "));
});
test("cr0u0 zero results send the U00 event",async()=>{
    const sent=await zeroResults("qqzzxv wwkkm");
    assert.ok(sent.includes("U00"),sent.join(","));
    assert.ok(!sent.includes("U01"),sent.join(","));
});
test("cr0u0 zero results say nothing was found in offline maps",()=>expectFailure("cr0u0",
    "the release shows \"Places\" (the setup row counts as a result) instead of the no-match text",async()=>{
    await zeroResults("qqzzxv wwkkn");
    assert.equal(status(),"Nothing found in offline maps. Check coverage in Maps.");
}));
test("cr0pc an unreadable map gives the partial-search text, not the no-match text",()=>expectFailure("cr0pc",
    "with Stream map on, a submitted name ends in the street search before the unreadable-map check",async()=>{
    const section=areaDownload.create("Synthetic section",-20.5,-150.5,3);
    section.pack.places.push(["Synthetic Spring","Spring",1500,1500]);
    section.pack.edges.push([0,1,3,"Synthetic Path",[[1400,1500],[1600,1500]]]);
    const id=await regionFiles.install(new File([JSON.stringify(section.pack)],"section.json"));
    const read=regionFiles.read;
    try{
        regionFiles.read=key=>key===id?Promise.reject(Error("unreadable")):read(key);
        await zeroResults("qqzzxv wwkkp");
        assert.equal(status(),"Nothing found. Some maps could not be searched.");
        assert.ok(!status().includes("Check coverage"));
    }finally{regionFiles.read=read;await regionFiles.remove(id);}
}));
test("cr0fa a distant address sends no provider request while typing",async()=>{
    localStorage.setItem("map.searchProvider",PROVIDER);
    const text="1600 Pennsylvania Avenue NW Washington";
    for(let i=4;i<=text.length;i+=6)type(text.slice(0,i));
    type(text);
    await until(()=>status() && !pending());
    assert.equal(providerCalls.length,0,providerCalls.join(" | "));
});
test("cr0fa a submitted distant address sends exactly one provider request",async()=>{
    const text="1600 Pennsylvania Avenue NW Washington";
    providerCalls.length=0;
    const from=signals.length;
    submit(text);
    await until(()=>signals.slice(from).includes("S01")||signals.slice(from).includes("S02"));
    await ended(from);
    assert.deepEqual(providerCalls,[text]);
});
test("cr0fa the provider result near that city is listed",async()=>{
    const row=[...field.querySelectorAll("#universal .item")].find(b=>b.textContent.includes("Washington, DC"));
    assert.ok(row,rows().join(" | "));
    row.click();
    await until(()=>get("h2")?.textContent.includes("1600 Pennsylvania Avenue NW"));
    assert.ok(get("h2").textContent.includes("Washington"),get("h2").textContent);
    localStorage.removeItem("map.searchProvider");
});
