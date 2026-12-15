// Synthetic map near 0°, 0°, with the simulated Android guidance service. No real place or position.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
const click=act=>{const b=get('[data-act="'+act+'"]');assert.ok(b,"No "+act+" in "+field.textContent.slice(0,200));b.click();};
const wait=(f,ms=3000)=>new Promise((resolve,reject)=>{const t0=Date.now();const look=()=>f()?resolve():Date.now()-t0>ms?reject(Error("Timed out")):setTimeout(look,20);look();});
const scale=111320*Math.cos(0.005*Math.PI/180);
const synthetic={region:{name:"Synthetic valley",bounds:[0,0,0.01,0.01],scale,credits:"Test"},release:"test",
    places:[["Valley Trail","Path",300,100]],land:[],roads:[["path","Valley Trail",[[100,100],[300,100],[300,400]]]],
    edges:[[0,1,3,"Low Trail",[[100,100],[300,100]],["path","",""]],[1,2,3,"Hill Trail",[[300,100],[300,400]],["path","",""]]]};
const {degrees}=localMap.projection(synthetic.region);

test("Guidance goes to the background service, survives a hidden map and offers a recording found after a restart",async()=>{
    await wait(()=>get("canvas"));
    window.startupFix?.error?.({code:1});
    // The service holds a paused recording from before a restart (GuidePort.js).
    assert.ok(trackRecorder.native);
    const id=await regionFiles.install(new File([JSON.stringify(synthetic)],"valley.json"));
    const original={...walkGuide},geo=navigator.geolocation;
    try{
        click("data");
        await wait(()=>[...field.querySelectorAll('[data-act^="region-"]')].some(b=>b.textContent.includes("Synthetic valley")));
        [...field.querySelectorAll('[data-act^="region-"]')].find(b=>b.textContent.includes("Synthetic valley")).click();
        await wait(()=>get("canvas").getAttribute("aria-label").includes("Synthetic valley"));
        hikePlan.save({points:[degrees([100,100]),degrees([300,400])]});
        click("hike");
        click("hike-start");
        Object.assign(walkGuide,{enable:async()=>{},prepare:()=>{},say:()=>{}});
        Object.defineProperty(navigator,"geolocation",{configurable:true,value:{...geo,getCurrentPosition:geo.getCurrentPosition,watchPosition:()=>9,clearWatch:()=>{}}});
        click("guide");await Promise.resolve();await Promise.resolve();
        await wait(()=>get('[data-act="stop-guide"]'));
        const sent=mapGuide.messages.find(m=>m.type==="guide");
        assert.ok(sent,"No route sent to the service");
        assert.ok(sent.route.line.length>=3);
        assert.ok(Math.abs(sent.route.line[0][0]-degrees([100,100])[0])<1e-9 && Math.abs(sent.route.line[0][1]-degrees([100,100])[1])<1e-9);
        assert.ok(Math.abs(sent.route.metres-500)<1);
        assert.ok(sent.route.steps.length>=1);
        // Lock the screen: the page keeps guidance and tells the service to speak.
        Object.defineProperty(document,"hidden",{configurable:true,get:()=>true});
        document.dispatchEvent(new Event("visibilitychange"));
        assert.deepEqual(mapGuide.messages.at(-1),{type:"visible",value:false});
        assert.ok(get('[data-act="stop-guide"]'),"Guidance stopped when hidden");
        Object.defineProperty(document,"hidden",{configurable:true,get:()=>false});
        document.dispatchEvent(new Event("visibilitychange"));
        click("stop-guide");
        assert.ok(mapGuide.messages.some(m=>m.type==="stop-guide"));
        // Resume the recovered recording; the service's fixes extend the line.
        click("track");
        await wait(()=>get('[data-act="trk-resume"]'));
        assert.ok(get(".content small").textContent.includes("2 points"),get(".content small").textContent);
        click("trk-resume");
        await wait(()=>get('[data-act="trk-pause"]'));
        mapGuide.fix(0.0018,0.0018);
        await wait(()=>get(".content small").textContent.includes("3 points"));
    }finally{
        Object.assign(walkGuide,original);
        Object.defineProperty(navigator,"geolocation",{configurable:true,value:geo});
        delete document.hidden;
        localStorage.removeItem("map.plan.v1");
        await regionFiles.remove(id);
    }
});
