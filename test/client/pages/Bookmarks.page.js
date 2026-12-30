// Bookmarks in named lists: save to a list, make, rename, hide and delete lists, move a bookmark, show a list on the
// map, and export a list as GPX and KML. Synthetic coordinates near 0.5°S 20.5°E (no real place); empty fake tiles.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
function waitFor(check,ms=6000){
    if(check())return Promise.resolve();
    return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{watch.disconnect();clearInterval(poll);reject(Error("Still waiting: "+get(".content")?.textContent));},ms);
        const done=()=>{if(check()){clearTimeout(timer);watch.disconnect();clearInterval(poll);resolve();}};
        const watch=new MutationObserver(done);
        const poll=setInterval(done,100);
        watch.observe(field,{childList:true,subtree:true,characterData:true});
    });
}
const LAT=-0.5,LON=20.5;
// The app's own pages may not open prompt() on Android: a list name is typed in the sheet.
window.prompt=()=>{throw Error("prompt() is refused on the app's origin");};
window.confirm=()=>true;
function typeName(name){const input=get("#bm-name");assert.ok(input,get(".content").textContent);input.value=name;click("bm-name-ok");}
const stored=()=>JSON.parse(localStorage.getItem("map.bookmarks.v1"));
const click=act=>{const b=get('[data-act="'+act+'"]');assert.ok(b,"no button "+act+" in "+get(".content").textContent);b.click();};
// A list's row by its name (the row text after the icon).
const named=(sel,name)=>[...field.querySelectorAll(sel)].find(b=>b.querySelector("span:not(.icon):not(.disc)")?.firstChild?.textContent===name);
const rowOf=name=>named('[data-act^="bmopen-"]',name);
async function place(lat,lon){
    get('[data-act="close"]')?.click();
    const input=get("input");
    input.value=lat+", "+lon;input.dispatchEvent(new Event("input"));
    await waitFor(()=>get('[data-act="pick0"]'));
    get('[data-act="pick0"]').click();
    await waitFor(()=>get('[data-act="save"]'));
}
test("Save puts a place in Saved; a new list makes Save ask which list; a bookmark moves to another list",async()=>{
    await waitFor(()=>get("canvas"));
    vectorMaps.PMTiles=class{async getZxy(){return {data:new ArrayBuffer(0)};}};
    window.moquiDesktop={packages:{overture:()=>{throw Error("not used");}}};
    Object.defineProperty(navigator,"geolocation",{configurable:true,value:{getCurrentPosition(ok){ok({coords:{latitude:LAT,longitude:LON,accuracy:5}});},
        watchPosition(){return 7;},clearWatch(){}}});
    localStorage.removeItem("map.bookmarks.v1");
    await place(LAT,LON);
    assert.equal(get('[data-act="save"]').getAttribute("aria-label"),"Save");
    // Save to list (Google Maps): the lists with a check, then Done.
    click("save");
    named('[data-act^="bmsave-"]',"Saved").click();
    assert.equal(named('[data-act^="bmsave-"]',"Saved").getAttribute("aria-checked"),"true");
    get("#bm-note").value="Bring water";
    click("bm-done");
    await waitFor(()=>get('[data-act="save"]')?.getAttribute("aria-label")==="Remove");
    assert.equal(stored().marks[0].note,"Bring water");
    assert.equal(stored().marks.length,1);
    assert.equal(stored().marks[0].list,"saved");
    // Saved lists the lists.
    click("saved");
    assert.ok(/1 place/.test(rowOf("Saved").textContent),rowOf("Saved").textContent);
    click("bm-new");
    typeName("Weekend trip");
    assert.ok(rowOf("Weekend trip"),get(".content").textContent);
    // With two lists, Save asks which one.
    await place(LAT-.01,LON+.01);
    click("save");
    const choice=named('[data-act^="bmsave-"]',"Weekend trip");
    assert.ok(choice,get(".content").textContent);
    choice.click();
    assert.ok(get(".notice")?.textContent.includes("Saved in Weekend trip"),get(".notice")?.textContent);
    const trip=stored().lists.find(l=>l.name==="Weekend trip");
    assert.equal(stored().marks.filter(m=>m.list===trip.id).length,1);
    // Move the first bookmark from Saved to Weekend trip.
    click("saved");
    rowOf("Saved").click();
    click("bmmove-0");
    named('[data-act^="bmto-"]',"Weekend trip").click();
    assert.equal(stored().marks.filter(m=>m.list===trip.id).length,2);
    assert.equal(stored().marks.filter(m=>m.list==="saved").length,0);
});
test("A list renames, hides from the map and shows again, opens on the map, and exports as GPX and KML",async()=>{
    click("saved");
    rowOf("Weekend trip").click();
    click("bm-more");
    click("bm-rename");
    typeName("Coast weekend");
    assert.ok(get("h2").textContent==="Coast weekend",get("h2").textContent);
    // Export: the files the phone saves in Downloads.
    const files=[],real=trackRecorder.exportGpx;
    trackRecorder.exportGpx=async(name,text,kind)=>{files.push({name,text,kind});return name+"."+(kind||"gpx");};
    try{
        click("bm-more");
        click("bm-gpx");
        await waitFor(()=>files.length===1);
        click("bm-kml");
        await waitFor(()=>files.length===2);
    }finally{trackRecorder.exportGpx=real;}
    const gpx=new DOMParser().parseFromString(files[0].text,"application/xml"),kml=new DOMParser().parseFromString(files[1].text,"application/xml");
    assert.ok(!gpx.querySelector("parsererror") && !kml.querySelector("parsererror"),"XML");
    assert.equal(files[0].kind,"gpx");assert.equal(files[1].kind,"kml");
    assert.equal(gpx.querySelector("metadata name").textContent,"Coast weekend");
    const wpts=[...gpx.getElementsByTagName("wpt")];
    assert.equal(wpts.length,2);
    assert.ok(wpts.some(w=>Math.abs(+w.getAttribute("lat")-LAT)<1e-6 && Math.abs(+w.getAttribute("lon")-LON)<1e-6),files[0].text);
    const marks=[...kml.getElementsByTagName("Placemark")];
    assert.equal(marks.length,2);
    assert.ok(marks.some(p=>p.querySelector("coordinates").textContent===LON+","+LAT),files[1].text);
    // Hide the list: its pins leave the map (the place card still knows it is saved); show it again.
    click("saved");
    const i=[...field.querySelectorAll('[data-act^="bmopen-"]')].indexOf(rowOf("Coast weekend"));
    click("bmshow-"+i);
    assert.ok(/Hidden on the map/.test(rowOf("Coast weekend").textContent));
    assert.equal(stored().lists.find(l=>l.name==="Coast weekend").shown,false);
    click("bmshow-"+i);
    assert.ok(!/Hidden on the map/.test(rowOf("Coast weekend").textContent));
    rowOf("Coast weekend").click();
    click("bm-more");
    click("bm-showmap");
    assert.ok(/2 places on the map/.test(get(".content small").textContent),get(".content").textContent);
});
test("Deleting a list deletes its bookmarks; with no list left an empty Saved comes back; old map pins join Saved once",async()=>{
    click("saved");
    rowOf("Coast weekend").click();
    click("bm-more");
    click("bm-delete");
    assert.ok(!rowOf("Coast weekend") && rowOf("Saved"));
    assert.equal(stored().marks.length,0);
    // The only list deleted: an empty Saved list comes back.
    rowOf("Saved").click();
    click("bm-more");
    click("bm-delete");
    assert.equal(stored().lists.length,1);
    assert.equal(stored().lists[0].name,"Saved");
    // Pins one map kept before lists go to Saved once.
    const s=bookmarkLists.load(),pins=[{name:"Old pin",kind:"Saved",point:[1,2]}],deg=p=>[LAT+p[1]*1e-5,LON+p[0]*1e-5];
    assert.ok(bookmarkLists.migrate(s,"map.device.pins.v1x",pins,deg));
    assert.ok(!bookmarkLists.migrate(s,"map.device.pins.v1x",pins,deg));
    assert.equal(s.marks.length,1);
    assert.equal(s.marks[0].name,"Old pin");
    assert.throws(()=>bookmarkLists.create(s,"saved"));
    assert.throws(()=>bookmarkLists.create(s,"  "));
});
test("The same place from another map source, 90 m away, is one bookmark; two shops of one name in town are two",()=>{
    const s=bookmarkLists.migrate && JSON.parse(JSON.stringify(bookmarkLists.load())),id=s.lists[0].id;s.marks=[];
    bookmarkLists.add(s,id,{name:"River Zoo",kind:"Zoo",lat:LAT,lon:LON});
    bookmarkLists.add(s,id,{name:"River Zoo",kind:"Zoo",lat:LAT+.0008,lon:LON});
    assert.equal(s.marks.length,1);
    assert.ok(bookmarkLists.at(s,LAT+.0008,LON,"River Zoo") && !bookmarkLists.at(s,LAT+.0008,LON,"Other"));
    bookmarkLists.add(s,id,{name:"River Zoo",kind:"Zoo",lat:LAT+.01,lon:LON});
    assert.equal(s.marks.length,2);
});
