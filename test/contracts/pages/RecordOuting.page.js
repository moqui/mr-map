// A walk north from 40.29 N, -111.69 W: one fix every 10 s, 12.5 m apart, accuracy 5 m.
const T0=journeyClock.FIXED,STEP=12.5/111110;
let t=0;
function walk(count,from){
    for(let i=0;i<count;i++){
        t+=10000;
        positions.watch?.({coords:{latitude:40.29+(from+i)*STEP,longitude:-111.69,altitude:null,accuracy:5},timestamp:T0+t});
    }
}
let id,track;
test("ct0rc Start records the fixes of a 500 m walk",async()=>{
    await trackRecorder.record(true);
    walk(41,0);
    const status=await trackRecorder.status();
    assert.ok(status.recording && !status.paused && status.points===41,JSON.stringify(status));
});
test("ct0rc the recorded distance is the walked 500 m",async()=>{
    const metres=trackRecorder.metres(await trackRecorder.active());
    assert.ok(Math.abs(metres-500)<1,String(metres));
});
test("ct0rc Pause stops recording fixes",async()=>{
    await trackRecorder.record(false);
    walk(8,41);
    const status=await trackRecorder.status();
    assert.ok(status.paused && status.points===41 && positions.watch===null,JSON.stringify(status));
});
test("ct0rc Resume starts a new part and leaves the paused stretch out of the distance",async()=>{
    await trackRecorder.record(true);
    walk(9,49);
    const points=await trackRecorder.active();
    assert.ok(points.length===50 && points[41][5]===true,JSON.stringify(points.slice(40,43)));
    assert.ok(Math.abs(trackRecorder.metres(points)-600)<1,String(trackRecorder.metres(points)));
});
test("ct0fn Finish saves the track with its points and distance",async()=>{
    id=await trackRecorder.finish();
    track=await trackRecorder.read(id);
    assert.ok(track.points.length===50 && Math.abs(track.metres-600)<1 && !(await trackRecorder.status()).recording,JSON.stringify({n:track.points.length,m:track.metres}));
});
test("ct0fn Export GPX writes one segment for each part with the fix times",()=>{
    const gpx=gpxFiles.serialize({name:"Track",points:track.points});
    assert.equal((gpx.match(/<trkseg>/g)||[]).length,2);
    assert.ok(gpx.includes("<time>"+new Date(T0+10000).toISOString()+"</time>"),gpx.slice(0,400));
    const back=gpxFiles.parse(gpx).tracks[0];
    assert.equal(back.points.length,50);
});
