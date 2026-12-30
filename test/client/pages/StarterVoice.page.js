test("Voice search handles setup before using the offline place index",async()=>{
    const field=document.getElementById("field"),get=s=>field.querySelector(s);
    if(!get("canvas"))await new Promise(resolve=>{
        const observer=new MutationObserver(()=>{if(get("canvas")){observer.disconnect();resolve();}});
        observer.observe(field,{childList:true,subtree:true});
    });
    await window.startupFix.success({coords:{latitude:40.298644,longitude:-111.694553,accuracy:5}});
    assert.equal(localStorage.getItem("map.active"),"orem");
    const messages=[];
    window.localVoice={postMessage:message=>messages.push(message)};
    const mic=()=>get('[data-act="mic"]').click();
    const reply=()=>{
        const id=Number(messages.at(-1).split(":")[1]), send=localVoice.onmessage;
        return (state,text="")=>send({data:JSON.stringify({id,state,text})});
    };
    mic();
    reply()("preparing");
    assert.ok(get(".notice").textContent.includes("unmetered"));
    assert.equal(get("input").value,"");
    const before=requests.length;
    mic();
    assert.ok(messages.at(-1).startsWith("start:"));
    const first=reply();
    // The system permission prompt can temporarily hide the WebView.
    Object.defineProperty(document,"hidden",{configurable:true,value:true});
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.hidden;
    assert.ok(messages.at(-1).startsWith("start:"));
    first("listening");
    first("partial","Find Orem");
    assert.equal(get("input").value,"");
    first("done","Find Orem Public Library.");
    assert.equal(get("input").value,"Orem Public Library");
    assert.ok(get('[data-act="pick0"]').textContent.includes("Orem Public Library"));
    assert.equal(requests.length,before);
    mic();
    reply()("done","Find Orum Public Library");
    assert.equal(get("input").value,"Orum Public Library");
    assert.ok(get('[data-act="pick0"]').textContent.includes("Orem Public Library"));
    mic();
    reply()("denied");
    assert.ok(get(".notice").textContent.includes("microphone access"));
    mic();
    const late=reply();
    mic();
    assert.ok(messages.at(-1).startsWith("cancel:"));
    late("done","Utah");
    assert.equal(get("input").value,"Orum Public Library");
    // At the time limit, the words heard so far are the search; with none, a notice.
    for(const [words,value] of [["Search for Orem Public Library","Orem Public Library"],["",null]]){
        const before=get("input").value;
        window.mapVoiceLimit=20;
        mic();
        const slow=reply();
        slow("listening");
        if(words)slow("partial",words);
        await new Promise(done=>setTimeout(done,60));
        delete window.mapVoiceLimit;
        assert.equal(get("input").value,value??before);
        if(!words)assert.ok(get(".notice").textContent.includes("timed out"));
    }
    get("input").value="Orum Public Library";
    mic();
    const stale=reply();
    get("input").value="Coffee";
    get("input").dispatchEvent(new Event("input"));
    stale("done","Florence");
    assert.equal(get("input").value,"Coffee");
    assert.equal(get('[data-act="mic"]').getAttribute("aria-label"),"Voice search");
});
