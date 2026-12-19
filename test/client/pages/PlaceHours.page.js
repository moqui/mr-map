// Opening hours from the server, kept with the map and joined to places on the phone (hours.js). Synthetic places in
// the bundled Florence map (HoursServer.js); no request leaves the page.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
const tick=()=>new Promise(requestAnimationFrame);
function waitFor(check,what=""){
    if(check())return Promise.resolve();
    return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{clearInterval(poll);reject(Error("Still waiting "+what+": "+get(".content")?.textContent));},4000);
        // The hours sweep and the search write to IndexedDB and the sheet: check on each frame.
        const poll=setInterval(()=>{if(check()){clearTimeout(timer);clearInterval(poll);resolve();}},20);
    });
}
const status=()=>get(".content small")?.textContent||"";
const rows=()=>[...field.querySelectorAll('.content [data-act^="pick"]')];
const names=()=>rows().map(r=>r.querySelector("span").firstChild.textContent);
const rowText=name=>rows().find(r=>r.querySelector("span").firstChild.textContent===name)?.textContent||"";
function submit(text){get("input").value=text;get("form").requestSubmit();}
const done=()=>waitFor(()=>/Straight line|Nothing found|coverage|Sample/.test(status()),"for the search");
function fixture(bounds,theme,project,box,online,current,accept){
    if(theme!=="places" || !current())return Promise.resolve("");
    accept(window.hoursFixture.map(([name,kind,lat,lon])=>{
        const [x,y]=project(lat,lon);
        return [name,kind,x,y,null,"Sample City","XX","",{c:"eat and drink "+kind}];
    }).filter(([, ,x,y])=>x>=box[0] && x<=box[2] && y>=box[1] && y<=box[3]));
    return Promise.resolve("");
}
let hoursTile="";

test("Address text in capitals reads in title case; codes, numerals and brands stay",()=>{
    const t=window.placeSearch.tidy;
    assert.equal(t("PENNSYLVANIA Avenue Northwest"),"Pennsylvania Avenue Northwest");
    assert.equal(t("1600 PENNSYLVANIA AVE NW"),"1600 Pennsylvania Ave NW");
    assert.equal(t("1ST ST NE"),"1st St NE");
    assert.equal(t("O'BRIEN RD"),"O'Brien Rd");
    assert.equal(t("JOHN PAUL II WAY"),"John Paul II Way");
    assert.equal(t("US 89"),"US 89");
    assert.equal(t("Via dei Calzaiuoli"),"Via dei Calzaiuoli");
    // A place's own address from the source; its name is never changed.
    const d=window.placeSearch.details({addresses:[{freeform:"12 MAIN ST",locality:"SPRINGFIELD"}]});
    assert.equal(d.a,"12 Main St");assert.equal(d.l,"Springfield");
    const index=window.localMap.index({region:{name:"Test",bounds:[11.245,43.765,11.265,43.78],scale:80000,credits:"x"},
        places:[["PENNSYLVANIA Avenue Northwest 1600","Address",10,10,["PENNSYLVANIA Avenue Northwest","1600","","WASHINGTON","DC","20500","US"]],
            ["IKEA","furniture store",20,20]],roads:[],edges:[],land:[]});
    assert.equal(index.points.find(p=>p.kind==="Address").name,"Pennsylvania Avenue Northwest 1600");
    assert.ok(index.points.find(p=>p.kind==="Address").postal.locality.startsWith("Washington DC"));
    assert.ok(index.points.some(p=>p.name==="IKEA"));
});

test("At start the app asks the server for the open map's hours; pending tiles are asked again and kept with the map",async()=>{
    await waitFor(()=>get("canvas"),"for the map");
    field.style.width="390px";field.style.height="844px";
    await window.startupFix.success({coords:{latitude:43.7712,longitude:11.2504,accuracy:5}});
    window.dispatchEvent(new Event("resize"));
    await tick();
    window.searchFixture=fixture;
    const [, ,lat,lon]=window.hoursFixture[0];
    hoursTile=window.placeHours.tileOf(lat,lon);
    // The first answer says pending; the retry (30 ms in this test, 45 s and more on a phone) gets the rows.
    await waitFor(()=>window.hoursRequests.filter(p=>p.includes(encodeURIComponent(hoursTile))||p.includes(hoursTile)).length>=2,"for the retry");
    let kept=null;
    await waitFor(()=>{window.streetStream.item("hours/12/"+hoursTile).then(v=>{kept=v;});return !!kept;},"for the kept tile");
    assert.ok(kept.owners.includes("bundled:starter"),JSON.stringify(kept.owners));
    let state=null;
    await waitFor(()=>{window.streetStream.item("hours/state/bundled:starter").then(v=>{state=v;});return state && !state.pending.length;},"for no pending tiles");
    assert.ok(state.want.includes(hoursTile));
    // Only tile names go to the server: never a query or a position.
    assert.ok(window.hoursRequests.every(p=>/^\/apps\/Map\/placeHours\?tiles=[0-9%2CF\/]+$/.test(p)),window.hoursRequests.join(" "));
});

test("A search shows open or closed from the kept OpenStreetMap hours; Open now keeps only the open place",async()=>{
    submit("zephyr");
    await done();
    await waitFor(()=>/Open 24 hours/.test(rowText("Zephyr Roast Cafe")),"for the joined hours");
    assert.ok(/Closed/.test(rowText("Zephyr Night Coffee")),rowText("Zephyr Night Coffee"));
    assert.ok(!/Open|Closed/.test(rowText("Zephyr Bean")),rowText("Zephyr Bean"));
    get('[data-act="sort-open"]').click();
    await waitFor(()=>names().length===1,"for Open now");
    assert.deepEqual(names(),["Zephyr Roast Cafe"]);
});

test("In airplane mode, after a restart of the search state, the same hours come from the device",async()=>{
    window.hoursOnline=false;
    window.placeHours.reset();
    const before=window.hoursRequests.length;
    get('[data-act="sort-relevance"]').click();
    submit("zephyr");
    await done();
    await waitFor(()=>/Open 24 hours/.test(rowText("Zephyr Roast Cafe")),"for hours from the device");
    get('[data-act="sort-open"]').click();
    await waitFor(()=>names().length===1,"for Open now offline");
    assert.deepEqual(names(),["Zephyr Roast Cafe"]);
    // The kept tile answers; nothing new was needed from the server.
    assert.ok(window.hoursRequests.slice(before).every(p=>!p.includes(hoursTile)),window.hoursRequests.slice(before).join(" "));
});

test("A place card without hours says why",async()=>{
    get('[data-act="sort-relevance"]').click();
    await waitFor(()=>names().includes("Zephyr Bean"),"for the list");
    rows()[names().indexOf("Zephyr Bean")].click();
    await waitFor(()=>/Hours: not in OpenStreetMap/.test(get(".content").textContent),"for the card");
});
