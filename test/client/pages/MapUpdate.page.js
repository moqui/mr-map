// Map updates: a section downloaded from an older catalog release is out of date. It stays complete and readable
// until its update is complete; Maps names it and updates all such maps in one tap; a paused update resumes; when the
// update is in, the old tiles go. A small synthetic square of open sea near 30°S 20°W (no real place); fake tiles.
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
const OLD="2026-09-17.0",NEW=areaDownload.release;
const section={id:"update-test",name:"Update test",bounds:[-20.0001,-30.0001,-20,-30],elevation:false};
// Each tile's bytes name the release it came from.
const tileOf=bytes=>new TextDecoder().decode(bytes);
function fakeTiles(release,counter){
    return class {async getZxy(z,x,y){counter.n++;return {data:new TextEncoder().encode(release+"/"+z+"/"+x+"/"+y).buffer};}};
}
const allKeys=()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open("map.sections",1);
    req.onsuccess=()=>{const r=req.result.transaction("tiles","readonly").objectStore("tiles").getAllKeys();r.onsuccess=()=>resolve(r.result.map(String));r.onerror=reject;};
    req.onerror=reject;
});
const read=()=>{throw Error("External request");};
const pm=vectorMaps.PMTiles;
test("A map from an older release is out of date but complete, and its tiles still read",async()=>{
    await waitFor(()=>get("canvas"));
    const count={n:0};
    try{
        areaDownload.release=OLD;
        vectorMaps.PMTiles=fakeTiles(OLD,count);
        const done=await streetStream.install(section,read,()=>{},new AbortController().signal);
        assert.ok(streetStream.complete(done) && !streetStream.outdated(done));
        areaDownload.release=NEW;
        const s=(await streetStream.sections()).find(x=>x.id===section.id);
        assert.ok(streetStream.complete(s),"still complete");
        assert.ok(streetStream.outdated(s),"out of date");
        // A read of this release's key finds the old tile.
        const key=(await allKeys()).find(k=>k.startsWith(OLD+"/transportation/14/"));
        const got=await streetStream.stored(NEW+key.slice(OLD.length));
        assert.ok(got && tileOf(got.bytes).startsWith(OLD+"/"),"old tile read through the new key");
    }finally{vectorMaps.PMTiles=pm;areaDownload.release=NEW;}
});
test("Maps names the out-of-date map and updates every such map in one tap",async()=>{
    get('[data-act="data"]').click();
    await waitFor(()=>get('[data-act="update-maps"]'));
    const row=get('[data-act="update-maps"]');
    assert.ok(/^(map)?Update 1 map/.test(row.textContent) && /stay until the update is in/.test(row.textContent),row.textContent);
    assert.ok(/Update test.*Out of date · map data .* · Update available/.test(get("#installed").textContent),get("#installed").textContent);
    const before=mapTransfer.commands.length;
    row.click();
    const job=JSON.parse(mapTransfer.commands[before]);
    assert.equal(job.parts.length,1);
    assert.equal(job.parts[0].id,section.id);
    mapTransfer.report("paused","Download paused");
});
test("A paused update keeps the old map; the resumed update moves it to this release and the old tiles go",async()=>{
    const count={n:0};
    const control=new AbortController();
    try{
        vectorMaps.PMTiles=fakeTiles(NEW,count);
        // Pause after the first batch.
        await streetStream.install(section,read,()=>control.abort(),control.signal);
        let s=(await streetStream.sections()).find(x=>x.id===section.id);
        assert.ok(s.update && s.update.done>0 && s.update.done<s.update.total,JSON.stringify(s.update));
        assert.ok(streetStream.complete(s) && streetStream.outdated(s) && s.release===OLD,"old map kept while updating");
        assert.ok(/^Update · /.test(streetStream.describe(s).label),streetStream.describe(s).label);
        const total=s.update.total;
        s=await streetStream.install(section,read,()=>{},new AbortController().signal);
        assert.equal(s.release,NEW);
        assert.ok(!s.update && streetStream.complete(s) && !streetStream.outdated(s));
        assert.equal(count.n,total,"each new tile read once");
        const keys=await allKeys();
        assert.ok(!keys.some(k=>k.startsWith(OLD+"/")),"old tiles left: "+keys.filter(k=>k.startsWith(OLD+"/")).length);
        const key=keys.find(k=>k.startsWith(NEW+"/transportation/14/"));
        assert.ok(tileOf((await streetStream.stored(key)).bytes).startsWith(NEW+"/"));
        await streetStream.removeSection(section.id);
    }finally{vectorMaps.PMTiles=pm;}
});
