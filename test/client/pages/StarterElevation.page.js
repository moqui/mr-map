// Elevation for catalog region downloads. Synthetic GeoTIFFs only.
test("A catalog region saves GLO-30 elevation, resumes it and shows contours and heights",async()=>{
    const pm=vectorMaps.PMTiles, decode=vectorMaps.decode;
    // 32 × 32 pixels of 1/32° in 2 × 2 tiles, from 10°E 2°N. Height rises 10 m per pixel to the east. Synthetic.
    const file=await syntheticTiff(32,2,10,2,1/32,x=>100+x*10),url=demReader.name(1,10),reads=[];
    const read=async(u,a,b)=>{reads.push([u,a,b]);return u===url?{status:206,bytes:file.slice(a,b)}:{status:404,bytes:new Uint8Array(0)};};
    const section={id:"dem-sample",name:"Elevation sample",bounds:[10.30,1.30,10.42,1.42]};
    try{
        vectorMaps.PMTiles=class {async getZxy(){return {data:new Uint8Array([1,2,3]).buffer};}};
        vectorMaps.decode=()=>({});
        const plan=await streetStream.elevationPlan(section.bounds,read);
        assert.equal(plan.tiles.length,9);
        assert.ok(plan.bytes>0 && plan.bytes<file.length,"plan "+plan.bytes);
        const control=new AbortController();
        await streetStream.install(section,read,s=>{if(s.dem?.done)control.abort();},control.signal);
        let saved=(await streetStream.sections()).find(s=>s.id===section.id);
        assert.ok(saved.done===saved.total && saved.dem.done>0 && saved.dem.done<saved.dem.total,JSON.stringify(saved.dem));
        assert.ok(!streetStream.complete(saved),"complete too early");
        assert.ok(streetStream.describe(saved).label.startsWith("Elevation ·"),streetStream.describe(saved).label);
        const tileReads=()=>reads.filter(r=>r[1]!==0).length,before=tileReads();
        saved=await streetStream.install(section,read,()=>{},new AbortController().signal);
        assert.ok(streetStream.complete(saved),JSON.stringify(saved));
        assert.equal(saved.dem.bytes,plan.bytes);
        // Resume reads only the missing tiles and no header again.
        assert.equal(tileReads()-before,plan.tiles.length-4);
        terrain.useSource(key=>streetStream.item(key));
        const grids=await terrain.load(section.bounds);
        assert.equal(grids.length,9);
        // The centre of pixel column 10 (10.328125°E) holds 200 m.
        assert.ok(Math.abs(terrain.height(1.35,10.328125)-200)<.01,String(terrain.height(1.35,10.328125)));
        assert.ok(await terrain.prepareView(section.bounds),"view");
        assert.ok(terrain.viewContours(20,(lat,lon)=>[lon*1000,lat*1000]).length>0,"contours");
        await streetStream.removeSection(section.id);
        assert.equal(await streetStream.item("dem/N1E10/0"),undefined);
    }finally{
        vectorMaps.PMTiles=pm;vectorMaps.decode=decode;
        terrain.useSource(key=>streetStream.item(key));terrain.set(null);
        await streetStream.removeSection(section.id);
    }
});
test("The region download names its elevation size before it starts",async()=>{
    const field=document.getElementById("field"),get=s=>field.querySelector(s);
    const row=label=>[...field.querySelectorAll(".content .item")].find(b=>b.querySelector("span:not(.icon)")?.textContent.startsWith(label));
    const waitFor=check=>check()?Promise.resolve():new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{watch.disconnect();reject(Error("Still waiting: "+get(".content").textContent));},4000);
        const watch=new MutationObserver(()=>{if(check()){clearTimeout(timer);watch.disconnect();resolve();}});
        watch.observe(field,{childList:true,subtree:true,characterData:true});
    });
    const old=window.moquiDesktop;
    const file=await syntheticTiff(16,8,1,43,1/16,x=>500+x);
    try{
        window.moquiDesktop={packages:{overture:async(u,a,b)=>u===demReader.name(42,1)?{status:206,bytes:file.slice(a,b)}:{status:404,bytes:new Uint8Array(0)}}};
        get('[data-act="data"]').click();
        const input=get("#region-query");input.value="Andorra";input.dispatchEvent(new Event("input"));
        await waitFor(()=>row("Andorra"));
        row("Andorra").click();
        await waitFor(()=>row("Download · Andorra"));
        row("Download · Andorra").click();
        assert.equal(get("h2").textContent,"Download offline");
        assert.ok(row("Download").disabled);
        await waitFor(()=>/Elevation .*: [0-9.]+ MB/.test(get("#dem-size")?.textContent||""));
        assert.ok(!row("Download").disabled);
        // The background service never answers: "Preparing" ends with a message and Retry.
        window.mapPrepareLimit=150;
        const sent=mapTransfer.commands.length;
        row("Download").click();
        assert.equal(get("h2").textContent,"Downloading offline");
        assert.ok(get(".content").textContent.includes("goes on in the background"));
        assert.ok(!get(".content").textContent.includes("Keep the map open"));
        await waitFor(()=>get("h2").textContent==="Download did not start");
        get('[data-act="retry-section"]').click();
        assert.equal(mapTransfer.commands.filter(c=>c.startsWith("{")).length-mapTransfer.commands.slice(0,sent).filter(c=>c.startsWith("{")).length,2);
        // Now it answers: the status moves on.
        mapTransfer.report("running","Andorra · Map · 1.0% · 0.1 MB");
        assert.equal(get(".content small").textContent,"Andorra · Map · 1.0% · 0.1 MB");
        mapTransfer.report("done","Region available offline");
    }finally{window.moquiDesktop=old;delete window.mapPrepareLimit;}
});
