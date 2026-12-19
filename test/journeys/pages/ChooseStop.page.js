// Story ChooseStop: nearby search in the visible map (cs0pz, cs0hs) on the released main.js.
// Offline page: the bundled Florence map, a fixed clock and no network. Map tiles outside Florence cannot be read.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
const click=key=>get('[data-act="'+key+'"]').click();
const status=()=>get(".content small")?.textContent||"";
const searching=()=>/Searching/.test(status()) || /Searching…/.test(get(".content p")?.textContent||"");
const tick=()=>new Promise(requestAnimationFrame);

test("Open the phone map in Florence",async()=>{
    await until(()=>get("canvas"));
    field.style.width="390px";field.style.height="844px";
    await window.startupFix.success({coords:{latitude:43.77,longitude:11.25,accuracy:5}});
    window.dispatchEvent(new Event("resize"));
    await tick();
    assert.ok(get('[data-act="find-Coffee"]'));
});
test("cs0pz Coffee where half the view has no data shows Partial map coverage",()=>expectFailure("cs0pz",
    "offline, the release says \"Partial offline coverage\" (stream.js), not the scenario's \"Partial map coverage\"",async()=>{
    click("find-Coffee");
    for(let i=0;i<4;i++)click("minus");
    await tick();
    click("near-center");
    await until(()=>!searching() && status().includes("Visible map"));
    assert.ok(status().includes("Partial map coverage"),status());
}));
test("cs0pz Coffee with partial coverage still lists the results",()=>{
    assert.ok(field.querySelectorAll('.content [data-act^="pick"]').length>0,get(".content").textContent);
});
test("cs0pz a name with no match in the view says to move or zoom the map",async()=>{
    const input=get("input");
    input.value="Qqzzxv Wwkkj";input.dispatchEvent(new Event("input"));
    await until(()=>get('[data-act="near-name"]'));
    click("near-name");
    await until(()=>!searching() && status().includes("Visible map"));
    assert.ok(get(".content").textContent.includes("No matches in this view. Move or zoom the map."),get(".content").textContent);
});
test("cs0hs Hot springs show mapped springs with access unknown",async()=>{
    const sites=await (await fetch("/shell/start/springs.json")).json();
    const [lon,lat]=sites.find(([,,name])=>name==="Saratoga Hot Springs");
    get('.rail [data-act="gps"]').click();
    await window.startupFix.success({coords:{latitude:lat,longitude:lon,accuracy:5}});
    await tick();
    const input=get("input");
    input.value="hot springs";input.dispatchEvent(new Event("input"));
    await until(()=>get("h2")?.textContent==="Hot springs" && status().includes("Mapped springs"));
    assert.ok(status().includes("Mapped springs · Access unknown"),status());
});
test("cs0hs a hot spring card says to treat or filter the water",()=>expectFailure("cs0hs",
    "a spring from the spring index has the kind \"Thermal spring · …\", which the card does not treat as water",async()=>{
    await until(()=>get('[data-act="pick0"]'));
    const name=get('[data-act="pick0"] span').firstChild.textContent;
    click("pick0");
    await until(()=>get("h2")?.textContent===name);
    assert.ok(get(".content").textContent.includes("Treat or filter the water before you drink it."),get(".content").textContent);
}));
