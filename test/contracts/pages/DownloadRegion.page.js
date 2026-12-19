// Each test uses its own section id in the page's IndexedDB. The tile source is a fake PMTiles archive.
const SCRIPTS=["regions","engine","reader","download","tiles","dem","stream"].map(f=>"/files/component/mr-map/android/offline/"+f+".js");
// Each section is far from the others, so no tile is shared between them.
const AREAS={in:[11.2501,43.77,11.25011,43.77001],pa:[-111.6901,40.29,-111.69009,40.29001]};
const section=id=>({id,name:"Sample "+id,bounds:AREAS[id],elevation:false});
let firstReads=0;
const noNetwork=()=>{throw Error("External request");};
// A tile source that answers `limit` tiles, then fails as a dropped network does.
function source(win,limit=Infinity){
    const calls={count:0};
    win.vectorMaps.PMTiles=class{async getZxy(){if(calls.count>=limit)throw Error("Network down");calls.count++;return {data:new Uint8Array([1,2,3]).buffer};}};
    win.vectorMaps.decode=()=>({});
    return calls;
}
const saved=async(win,id)=>(await win.streetStream.sections()).find(s=>s.id===id);
const original={PMTiles:vectorMaps.PMTiles,decode:vectorMaps.decode};
const restore=()=>{vectorMaps.PMTiles=original.PMTiles;vectorMaps.decode=original.decode;};

test("cd0in a network drop half way stops the download with an error",async()=>{
    try{
        const calls=source(window,10);
        await assert.rejects(streetStream.install(section("in"),noNetwork,()=>{},new AbortController().signal));
        firstReads=calls.count;
    }finally{restore();}
});
test("cd0in an interrupted download keeps the tiles saved before the drop",async()=>{
    const state=await saved(window,"in");
    assert.ok(state && state.done>0 && state.done<state.total,JSON.stringify(state));
});
test("cd0re resume reads only the tiles that are not saved yet",async()=>{
    const before=await saved(window,"in");
    try{
        const calls=source(window);
        await streetStream.install(section("in"),noNetwork,()=>{},new AbortController().signal);
        // No tile is read twice: the reads before the drop and after Resume add up to the plan.
        assert.equal(firstReads+calls.count,before.total);
    }finally{restore();}
});
test("cd0re a resumed download ends complete",async()=>{
    assert.ok(streetStream.complete(await saved(window,"in")));
});
test("cd0pa Pause stops the download with its progress saved",async()=>{
    const control=new AbortController();
    try{
        source(window);
        await streetStream.install(section("pa"),noNetwork,()=>control.abort(),control.signal);
        const state=await saved(window,"pa");
        assert.ok(state.done>0 && state.done<state.total,JSON.stringify(state));
    }finally{restore();}
});
test("cd0pa after a restart the paused download resumes and ends complete",async()=>{
    // A new page global is the app after a force-stop: same storage, no memory of the job.
    const fresh=await harness.frame(SCRIPTS,{});
    const before=await saved(fresh,"pa");
    const calls=source(fresh);
    let first=null;
    const state=await fresh.streetStream.install(section("pa"),noNetwork,s=>{first??=s.done;},new fresh.AbortController().signal);
    // The first progress after the restart counts on from the saved tiles, not from zero.
    assert.ok(before.done>0 && first>before.done && fresh.streetStream.complete(state) && calls.count===before.total-before.done,JSON.stringify({first,state,calls,before}));
});
test("cd2op after an offline restart the installed region is complete and its tiles read without the network",async()=>{
    const fresh=await harness.frame(SCRIPTS,{});
    const asked=[];
    fresh.fetch=url=>{asked.push(String(url));return Promise.reject(Error("offline"));};
    fresh.vectorMaps.PMTiles=class{async getZxy(){asked.push("tile");throw Error("offline");}};
    const state=await saved(fresh,"in");
    const tile=fresh.streetStream.ranges(AREAS.in).find(r=>r.count>0);
    const key=[fresh.areaDownload.release,tile.theme,tile.z,tile.l,tile.t].join("/");
    const item=await fresh.streetStream.item(key);
    assert.ok(fresh.streetStream.complete(state) && item?.bytes?.byteLength>0 && asked.length===0,JSON.stringify({asked,done:state?.done}));
});
