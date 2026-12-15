test("Start offline, find an address and walk to a café on the real Florence street graph",async ()=>{
    const field=document.getElementById("field");
    const get=s=>field.querySelector(s);
    if(!get("canvas")) await new Promise(resolve=>{
        const observer=new MutationObserver(()=>{if(get("canvas")||get("button")){observer.disconnect();resolve();}});
        observer.observe(field,{childList:true,subtree:true});
    });
    assert.ok(get("canvas"),field.textContent);
    assert.ok(window.startupFix?.options.enableHighAccuracy);
    assert.equal(window.startupFix.options.maximumAge,0);
    await window.startupFix.success({coords:{latitude:43.77,longitude:11.25,accuracy:5}});
    assert.equal(get("h2").textContent,"My location");
    assert.ok(get(".content").textContent.includes("43.77000, 11.25000"));
    field.style.width="390px"; field.style.height="844px";
    window.dispatchEvent(new Event("resize"));
    await new Promise(requestAnimationFrame);
    const find=q=>{get("input").value=q;get("input").dispatchEvent(new Event("input"));};
    const click=act=>get('[data-act="'+act+'"]').click();
    assert.ok(get("canvas").width>=390);
    assert.ok(get("nav").getBoundingClientRect().right<=390);
    find("Via dei Fossi 51, Firenze");
    assert.ok(get(".item").textContent.toLowerCase().includes("via dei fossi 51"));
    click("pick0");assert.ok(!get('[data-act="start"]'));find("Caffè Gilli");
    assert.ok(get(".item").textContent.includes("Gilli"));
    click("pick0");click("directions");find("Via dei Fossi 51");click("pick0");
    assert.ok(get('[data-act="steps"]'),field.textContent);
    click("clear");
    find("Via dei Fossi 51");click("pick0");
    assert.ok(get(".content").textContent.includes("straight line"));
    click("route-from");find("Caffè Gilli");click("pick0");
    assert.ok(get('[data-act="guide"]'),field.textContent);
    click("steps");
    assert.ok(field.querySelectorAll(".item").length>1);
    assert.deepEqual(window.requests,["/shell/start/florence.json"]);
});
test("A one-way walk cannot be reversed or extended outside coverage",()=>{
    const api=localMap.index({places:[],edges:[[0,1,1,"A",[[100,100],[200,100]]]]});
    assert.equal(api.route([100,100],[200,100]).metres,100);
    assert.equal(api.route([200,100],[100,100]),null);
    assert.equal(api.route([-5,100],[200,100]),null);
});
test("A downloaded map keeps its own projection, non-Latin search and saved file",async ()=>{
    const region={name:"東京",bounds:[139.7,35.6,139.71,35.61],scale:111320*Math.cos(35.605*Math.PI/180),credits:"Test map"};
    const pack={release:"test",region,places:[["東京駅","Station",100,100]],land:[],roads:[],
        edges:[[0,1,3,"通り",[[100,100],[300,100]]]]};
    const api=localMap.index(pack), projection=localMap.projection(region);
    const point=api.search("東京",[0,0])[0].point;
    assert.deepEqual(point,[100,100]);
    assert.equal(api.route(point,[300,100]).metres,200);
    assert.ok(projection.inside(projection.project(35.605,139.705)));
    assert.ok(!projection.inside(projection.project(43.77,11.25)));
    const file=()=>new File([JSON.stringify(pack)],"area.json");
    const id=await regionFiles.install(file());
    try{
        assert.ok((await regionFiles.list()).includes(id));
        pack.edges[0][2]=8;
        let rejected=false;
        try {await regionFiles.install(file());}catch(_){rejected=true;}
        assert.ok(rejected);
        assert.equal(JSON.parse((await regionFiles.read(id)).raw).edges[0][2],3);
    }finally{await regionFiles.remove(id);}
    assert.ok(!(await regionFiles.list()).includes(id));
});
for (const [area,road,start,end,min] of [
    ["utah","Cottonwood Lane",[1783.5,764],[1732.7,109.7],650],
    ["utah","Provo River Parkway",[2303,499.9],[1768.5,2831.3],2390],
    ["missouri","West Stewart Road",[1800.4,553.3],[609.8,413.4],1190],
    ["missouri","MKT Trail",[2294.3,176.9],[1013.9,1510.3],1840]
]) test("Walk both directions on "+road+" in "+area,async()=>{
    const raw=await (await loadAsset("/files/component/mr-map/android/offline/"+area+"-walk.json")).text();
    const file=new File([raw],area+".json",{type:"application/json"});
    const id=await regionFiles.install(file);
    try {
        const pack=JSON.parse((await regionFiles.read(id)).raw);
        const api=localMap.index(pack);
        const projection=localMap.projection(pack.region);
        assert.ok(api.search(road,start).some(p=>p.name===road));
        for(const [a,b] of [[start,end],[end,start]]){
            const trip=api.route(a,b);
            assert.ok(trip,"No path on "+road);
            assert.ok(trip.steps.some(step=>step.name===road),JSON.stringify(trip.steps));
            assert.ok(trip.line.every(projection.inside));
            assert.ok(trip.startGap<1 && trip.endGap<1,JSON.stringify([trip.startGap,trip.endGap]));
            assert.ok(trip.metres>=min && trip.metres<min*1.8, String(trip.metres));
            console.info(road,trip.metres,trip.steps.map(s=>s.name));
        }
    }finally{await regionFiles.remove(id);}
});
test("Guide a left turn once and distinguish loss of GPS from a missed turn",()=>{
    const api=localMap.index({places:[],edges:[
        [0,1,3,"One",[[100,100],[200,100]]],
        [1,2,3,"Two",[[200,100],[200,0]]]
    ]});
    const route=api.route([100,100],[200,0]);
    assert.equal(route.steps[1].cue,"left");
    assert.equal(api.route([200,0],[100,100]).steps[1].cue,"right");
    const track=walkGuide.tracker(route);
    assert.equal(track([120,100],80).status,"pause");
    assert.equal(track([150,100],4).status,"ahead");
    assert.equal(track([160,100],4).status,"on");
    assert.equal(track([195,100],4).status,"turn");
    assert.equal(track([200,98],4).status,"on");
    assert.equal(track([200,5],4).status,"end");
    const missed=walkGuide.tracker(route);
    for(const state of ["uncertain","uncertain","lost"])assert.equal(missed([100,200],5).status,state);
});
test("Decode the offline voice bank and check every cue",async()=>{
    const clips=await (await loadAsset("/files/component/mr-map/android/offline/voice.json")).json();
    const ctx=new OfflineAudioContext(1,22050,22050);
    for(const key of ["start","ahead","left","right","slightLeft","slightRight","back","straight","end","pause","lost","reroute","onRoute","ahead100","ahead200","ahead300","ahead500","ahead1000"]){
        const audio=await ctx.decodeAudioData(Uint8Array.from(atob(clips[key]),c=>c.charCodeAt(0)).buffer);
        assert.ok(audio.duration>0.25 && audio.getChannelData(0).some(n=>Math.abs(n)>0.05),key);
    }
});
test("A used destination stays in history until cleared. Search keeps the query on the device",async()=>{
    const field=document.getElementById("field");
    const get=s=>field.querySelector(s);
    const click=key=>get('[data-act="'+key+'"]').click();
    const storageKey="map.device.pins.v1.destinations";
    const oldHost=window.moquiDesktop,oldMoqui=window.moqui,oldConfirm=window.confirm;
    try{
        click("explore");
        const clear=get('[data-act="clear"]');
        if(clear)clear.click();
        const find=q=>{get("input").value=q;get("input").dispatchEvent(new Event("input"));};
        find("Via dei Fossi 51");click("pick0");assert.ok(!get('[data-act="start"]'));find("Caffè Gilli");click("pick0");click("directions");find("Via dei Fossi 51");click("pick0");
        click("saved");click("history");
        assert.ok(get(".item").textContent.includes("Gilli"));
        window.confirm=()=>true;
        click("erase");
        assert.equal(localStorage.getItem(storageKey),null);
        click("close");
        let calls=0;
        window.moquiDesktop={state:async()=>({signedIn:true})};
        window.moqui={request:async()=>{calls++;}};
        find("Example address");
        assert.ok(!get('[data-act="server-search"],[data-act="online"]'));
        get("form").dispatchEvent(new Event("submit",{cancelable:true}));
        click("close");
        await new Promise(requestAnimationFrame);
        assert.equal(calls,0);
    }finally{
        window.moquiDesktop=oldHost;window.moqui=oldMoqui;window.confirm=oldConfirm;
    }
});
test("Find Utah and Missouri house numbers from the bundled offline data",async()=>{
    for(const [state,query,label] of [
        ["utah","3199 North Cottonwood Lane","North Cottonwood Lane 3199"],
        ["missouri","715 West Stewart Rd","West Stewart Road 715"]
    ]){
        const pack=await (await loadAsset("/files/component/mr-map/android/offline/"+state+"-walk.json")).json();
        const api=localMap.index(pack);
        const match=api.search(query,[1000,1000])[0];
        assert.equal(match.kind,"Address");
        assert.equal(match.name,label);
        assert.ok(localMap.projection(pack.region).inside(match.point));
        assert.equal(api.search("999999999 "+query,[1000,1000]).length,0);
    }
});
test("A one-way path accepts intermediate stops only in its permitted direction", () => {
    const shape = [[100, 100], [400, 100], [400, 500]]
    const a = [200, 103], b = [404, 300]
    for (const [mask, origin, destination, firstGap, lastGap] of [[1, a, b, 3, 4], [2, b, a, 4, 3]]) {
        const api = localMap.index({places: [], edges: [[0, 1, mask, "Bend", shape]]})
        const trip = api.route(origin, destination)
        assert.ok(trip, "Both pins are beside the path but far from its endpoints")
        assert.ok(Math.abs(trip.metres - 400) < 0.01, "Keep the bend and exclude the two gaps")
        assert.ok(Math.abs(trip.startGap - firstGap) < 0.01)
        assert.ok(Math.abs(trip.endGap - lastGap) < 0.01)
        assert.equal(api.route(destination, origin), null)
    }
})
test("A walk can enter and leave different paths between junctions", () => {
    const api = localMap.index({places: [], edges: [
        [0, 1, 3, "West", [[100, 100], [400, 100]]],
        [1, 2, 3, "North", [[400, 100], [400, 500]]]
    ]})
    for (const [a, b, cue] of [[[200, 100], [400, 300], "right"], [[400, 300], [200, 100], "left"]]) {
        const trip = api.route(a, b)
        assert.ok(trip, "The two partial paths meet at a junction")
        assert.ok(Math.abs(trip.metres - 400) < 0.01)
        assert.equal(trip.steps[1].cue, cue)
        assert.ok(localMap.distance(trip.line[0], a) < 0.01)
        assert.ok(localMap.distance(trip.line.at(-1), b) < 0.01)
    }
})
test("One GPS jump to a parallel return leg cannot skip the first turn", () => {
    const api = localMap.index({places: [], edges: [
        [0, 1, 3, "Outbound", [[100, 100], [400, 100]]],
        [1, 2, 3, "Bridge", [[400, 100], [400, 130]]],
        [2, 3, 3, "Return", [[400, 130], [100, 130]]]
    ]})
    const trip = api.route([100, 100], [100, 130])
    const track = walkGuide.tracker(trip)
    track([130, 100], 4)
    track([135, 130], 4)
    for (let x = 150; x < 350; x += 20) track([x, 100], 4)
    const notice = track([350, 100], 4)
    assert.equal(notice.status, "ahead")
    assert.equal(notice.step.name, "Bridge")
    assert.equal(notice.step.cue, "right")
})
for (const [fault, shape] of [
    ["a disconnected junction", [[600, 100], [700, 100]]],
    ["a detour more than 3 km outside the region", [[300, 100], [400, -3100], [700, 100]]]
]) test("Reject a replacement with " + fault + " and retain the installed map", async () => {
    const pack = {
        region: {name: "Sample", bounds: [0, 0, 0.01, 0.01], scale: 111320 * Math.cos(0.005 * Math.PI / 180), credits: "Test"},
        release: "first", places: [["Park", "Garden", 100, 100]], land: [], roads: [],
        edges: [[0, 1, 3, "A", [[100, 100], [300, 100]]], [1, 2, 3, "B", [[300, 100], [700, 100]]]]
    }
    const original = JSON.stringify(pack)
    const id = await regionFiles.install(new File([original], "region.json"))
    try {
        pack.release = "replacement"
        pack.edges[1][4] = shape
        let rejected = false
        try {
            await regionFiles.install(new File([JSON.stringify(pack)], "region.json"))
        } catch (_) {
            rejected = true
        }
        assert.equal((await regionFiles.read(id)).raw, original)
        assert.ok(rejected, fault)
    } finally {
        await regionFiles.remove(id)
    }
})
test("A local speech model reads street names, drops cancelled previews and never calls the server", async () => {
    const step = {cue: "left", name: "Main Street", metres: 123}
    const instruction = "Turn left onto Main Street. Continue for 123 meters."
    assert.equal(walkGuide.instruction("turn", step), instruction)
    assert.equal(walkGuide.instruction("ahead", step, 43), "In 43 meters, turn left onto Main Street.")

    const {fetch, moquiDesktop, moqui} = window
    const {resume} = AudioContext.prototype
    const {start, stop} = AudioBufferSourceNode.prototype
    const calls = [], played = [], external = []
    const clips = await (await loadAsset("/files/component/mr-map/android/offline/voice.json")).json()
    // The real WAV decoder handles both the simulated model response and the bundled cues.
    const rejectServer = path => {
        external.push(path)
        throw Error("Unexpected speech request")
    }
    try {
        window.fetch = async path => path === "/shell/start/voice.json" ? {json: async () => clips} : rejectServer(path)
        window.moqui = {request: rejectServer, speech: {speak: rejectServer}}
        AudioContext.prototype.resume = async () => {}
        AudioBufferSourceNode.prototype.start = function () { played.push(this.buffer) }
        AudioBufferSourceNode.prototype.stop = () => {}
        const speech = {
            models: async () => ({built: true, models: [{mode: "tts", state: "present"}]}),
            speak: async text => {
                calls.push(text)
                return {audio: clips.start}
            }
        }
        window.moquiDesktop = {speech}
        await walkGuide.enable()
        await walkGuide.say("preview", step)
        await walkGuide.say("turn", step)
        assert.deepEqual(calls, [instruction])
        assert.equal(played.length, 2)
        assert.ok(played[0] === played[1], "The live turn reuses the local recording")

        let complete
        speech.speak = () => new Promise(resolve => { complete = resolve })
        const pending = walkGuide.say("preview", {...step, name: "Old route"})
        walkGuide.reset()
        complete({audio: clips.start})
        await pending
        assert.equal(played.length, 2)

        speech.models = async () => ({built: true, models: [{mode: "tts", state: "missing"}]})
        speech.speak = rejectServer
        await walkGuide.enable()
        await walkGuide.say("preview", step)
        assert.equal(played.length, 3)
        assert.ok(played[2] !== played[0], "A missing model uses the packaged cue")
        let message
        window.localDirections={postMessage(value){
            message=value
            this.onmessage({data:value.split(":")[0]+":"+clips.start})
        }}
        await walkGuide.enable()
        assert.equal(await walkGuide.say("preview", {...step,metres:120}),"generated")
        assert.ok(message.endsWith(":Turn left onto Main Street. Continue for one hundred twenty meters."),message)
        assert.deepEqual(external, [])
    } finally {
        walkGuide.reset()
        delete window.localDirections
        Object.assign(window, {fetch, moquiDesktop, moqui})
        AudioContext.prototype.resume = resume
        Object.assign(AudioBufferSourceNode.prototype, {start, stop})
    }
})

test("Open a shared point inside the walking map without saving the other person's position",async()=>{
    const field=document.getElementById("field")
    const historyKey="map.device.pins.v1.destinations",before=localStorage.getItem(historyKey)
    field.hidden=true
    window.walkToSharedPoint({lat:43.772,lon:11.255,label:"Example person"})
    assert.ok(!field.hidden)
    assert.ok(field.querySelector(".content").textContent.includes("Example person"))
    window.startupFix.error({code:1})
    assert.ok(!field.querySelector('[data-act="start"]'))
    window.walkToSharedPoint({lat:0,lon:0,label:"Another point"})
    assert.ok(field.querySelector(".content").textContent.includes("Another point"))
    assert.ok(field.querySelector('[data-act="route-gps"]'))
    window.startupFix.error({code:1})
    assert.ok(!field.querySelector('[data-act="guide"]'))
    assert.equal(localStorage.getItem(historyKey),before)
})
