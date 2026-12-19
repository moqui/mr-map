// Story DownloadRegion on the released main.js. The native MapTransfer.kt service is the TransferPort fake: the test
// sends its reports. Map tiles come from a fake PMTiles archive; nothing leaves the page.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
const click=key=>get('[data-act="'+key+'"]').click();
const rows=()=>[...field.querySelectorAll(".content .item")];
const row=label=>rows().find(b=>b.querySelector("span:not(.icon)")?.firstChild?.textContent===label);
const detail=label=>row(label)?.querySelector("small")?.textContent||"";
const noNetwork=()=>{throw Error("External request");};
const SAMPLE={id:"journey-sample",name:"Journey sample",bounds:[11.2501,43.77,11.25011,43.77001],elevation:false};
async function install(section,signal=new AbortController().signal,progress=()=>{}){
    const pm=vectorMaps.PMTiles,decode=vectorMaps.decode;
    try{
        vectorMaps.PMTiles=class{async getZxy(){return {data:new Uint8Array([1,2,3]).buffer};}};
        vectorMaps.decode=()=>({});
        return await streetStream.install(section,noNetwork,progress,signal);
    }finally{vectorMaps.PMTiles=pm;vectorMaps.decode=decode;}
}
async function openMaps(){
    click("data");
    await until(()=>get("#installed")?.childElementCount>0 && get("#region-query"));
}
let andorra;

test("Open the phone map with one installed region",async()=>{
    await until(()=>get("canvas"));
    field.style.width="390px";field.style.height="844px";
    await install(SAMPLE);
    assert.ok(streetStream.complete((await streetStream.sections()).find(s=>s.id===SAMPLE.id)));
});
test("cd0ls Offline maps lists the installed map with its size",async()=>{
    await openMaps();
    assert.equal(detail("Journey sample"),"Offline road map · 0.0 MB");
});
test("cd0ls Offline maps offers Countries and regions",()=>{
    assert.ok(get('[data-act="catalog"]')?.textContent.includes("Countries and regions"),get(".content").textContent);
});
test("cd0cf Download offline names the tile count before Download",async()=>{
    const query=get("#region-query");
    query.value="Andorra";await query.oninput();
    get("#region-options button").click();
    await until(()=>get("#region-list") && rows().some(b=>b.textContent.includes("Download · Andorra")));
    andorra=(await (await fetch("/shell/start/catalog.json")).json()).children.flatMap(function leaves(n){return n.children?n.children.flatMap(leaves):[n];}).find(n=>n.name==="Andorra");
    rows().find(b=>b.textContent.includes("Download · Andorra")).click();
    await until(()=>get("#section-actions"));
    const tiles=streetStream.ranges(andorra.bounds).reduce((n,b)=>n+b.count,0);
    assert.ok(get(".content").textContent.includes("Map: "+tiles.toLocaleString()+" tiles before reuse."),get(".content").textContent);
});
test("cd0cf Download offline gives the Wi-Fi note and an elevation line",()=>{
    assert.ok(get(".content").textContent.includes("Use Wi-Fi."),get(".content").textContent);
    assert.ok(get("#dem-size").textContent.startsWith("Elevation"),get("#dem-size").textContent);
});
test("cd0in an interrupted background download shows the service's interruption text",async()=>{
    const start=get("#section-actions button");
    await until(()=>!start.disabled);
    start.click();
    assert.equal(JSON.parse(mapTransfer.commands.at(-1)).parts[0].id,andorra.id);
    mapTransfer.report("running","Andorra · Map · 40.0%");
    // What the service saved before the drop: part of the plan.
    const control=new AbortController();
    await install({...andorra,elevation:false},control.signal,()=>control.abort());
    mapTransfer.report("failed","Download interrupted. Check storage and connection.");
    assert.equal(get(".notice").textContent,"Download interrupted. Check storage and connection.");
});
test("cd0in the interrupted region shows Paused · Resume",async()=>{
    await until(()=>row(andorra.name));
    assert.equal(detail(andorra.name),"Paused · Resume");
});
test("cd2op the installed region opens with no catalog request",async()=>{
    const before=window.requests.length;
    row("Journey sample").click();
    await until(()=>rows().some(b=>b.textContent.includes("Open Journey sample")));
    rows().find(b=>b.textContent.includes("Open Journey sample")).click();
    await until(()=>get(".content small")?.textContent==="Stored on this device");
    assert.deepEqual(window.requests.slice(before).filter(p=>p.includes("catalog")),[]);
});
