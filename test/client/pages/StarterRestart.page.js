// A phone restart during a recording, with the simulated Android guidance service. Synthetic points only.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
const click=act=>{const b=get('[data-act="'+act+'"]');assert.ok(b,"No "+act+" in "+field.textContent.slice(0,200));b.click();};
const wait=(f,ms=3000)=>new Promise((resolve,reject)=>{const t0=Date.now();const look=()=>f()?resolve():Date.now()-t0>ms?reject(Error("Timed out: "+field.textContent.slice(0,300))):setTimeout(look,20);look();});

test("A restart without background location pauses the recording and says so at the next open",async()=>{
    await wait(()=>get("canvas"));
    window.startupFix?.error?.({code:1});
    await wait(()=>mapGuide.messages.some(m=>m.type==="restart-read"));
    await wait(()=>field.textContent.includes("The phone restarted during your recording"));
    assert.ok(field.textContent.includes("allow location all the time"));
    assert.equal(mapGuide.state.restart,undefined);
});
test("Explain background location before Android asks, then send the user to the setting",async()=>{
    click("track");
    await wait(()=>get('[data-act="trk-resume"]'));
    assert.ok(get('[data-act="bg-explain"]'),"No way to allow background location");
    click("trk-resume");
    await wait(()=>get("h2").textContent==="Keep recording after a restart");
    assert.ok(field.textContent.includes("Allow all the time"));
    assert.ok(!mapGuide.messages.some(m=>m.type==="background"),"Asked before the explanation was read");
    assert.ok(mapGuide.state.recording && !mapGuide.state.paused,"The recording waits for the answer");
    click("bg-allow");
    assert.ok(mapGuide.messages.some(m=>m.type==="background"));
    await wait(()=>get("h2").textContent==="Track recording");
    // Once explained, a new start does not ask again.
    click("trk-pause");
    await wait(()=>get('[data-act="trk-resume"]'));
    click("trk-resume");
    await wait(()=>get('[data-act="trk-pause"]'));
    assert.equal(mapGuide.messages.filter(m=>m.type==="background").length,1);
    localStorage.removeItem("map.background.explained");
});
