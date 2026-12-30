// Driving: cue timing at car speed, close turns said together, an exit cue on a highway, alternatives, avoid
// options, a heading-aware reroute with no U-turn, drive times to many places and the side of the destination.
// A synthetic grid near 0°, 0°: no real place.
const P=(lat,lon)=>[lon,lat],project=(lat,lon)=>[lon*111320,-lat*111110],at=p=>project(p[1],p[0]);
const piece=(id,props,...pts)=>({props:{id,subtype:"road",...props},keys:pts.map(p=>p.join(":")),coords:pts});
// A 5 × 5 grid of 500 m blocks of residential streets, with a faster primary road along the south edge.
function grid(){
    const d=0.0045,pieces=[];
    for(let i=0;i<5;i++)for(let j=0;j<4;j++){
        pieces.push(piece("h"+i+"-"+j,{class:i===0?"primary":"residential","@name":"East "+i+" Street"},P(i*d,j*d),P(i*d,(j+1)*d)));
        pieces.push(piece("v"+j+"-"+i,{class:"residential","@name":"North "+j+" Avenue"},P(j*d,i*d),P((j+1)*d,i*d)));
    }
    return {d,graph:modeRouter.build(pieces,project)};
}
// Drive along a route at `speed` m/s with a fix each second; the planner's cues with their times against each turn.
function drive(route,speed,pin){
    const cues=[],passed=[],plan=driveGuide.planner(route,pin,{log:e=>passed.push(e)});
    const steps=plan.steps;
    for(let t=0;t*speed<=route.metres+40;t+=0.25){
        const along=Math.min(route.metres,t*speed),now=t*1000;
        const found=Number.isInteger(t)?plan.update(along,speed,now):plan.tick(now);
        for(const c of found)cues.push({...c,t,turnAt:c.step.offset/speed});
    }
    return {cues,steps};
}
test("Each cue comes 4 to 30 s before its turn at 15 m/s and 30 m/s, the first about 24 s and the second about 7 s before",()=>{
    const {graph,d}=grid();
    const route=modeRouter.route(graph,"drive",at(P(0,0)),at(P(4*d,3*d)));
    assert.ok(route && route.steps.length>=2,"route");
    for(const v of [15,30]){
        const {cues,steps}=drive(route,v,at(P(4*d,3*d)));
        const turns=steps.filter(s=>s.cue!=="end");
        for(const c of cues){
            const before=c.turnAt-(c.t+driveGuide.LEAD);
            assert.ok(before>=4 && before<=30,v+" m/s: "+c.kind+" "+before.toFixed(1)+" s before: "+c.text);
        }
        for(const s of turns){
            const mine=cues.filter(c=>c.step.offset===s.offset);
            assert.ok(mine.some(c=>c.kind==="now"),"no second cue for "+s.offset);
        }
        assert.ok(cues.some(c=>c.kind==="first" && /^In \d+ (meters|kilometers?), /.test(c.text)),JSON.stringify(cues.map(c=>c.text)));
        assert.ok(cues.at(-1).text.startsWith("Your destination is"),cues.at(-1).text);
    }
});
test("Two turns 150 m apart are said together, and an exit off a highway gets an early cue 2 km before it",()=>{
    const d=0.0045,s=0.00135,pieces=[
        piece("a",{class:"residential","@name":"First Street"},P(0,0),P(0,d)),
        piece("b",{class:"residential","@name":"Second Street"},P(0,d),P(s,d)),
        piece("c",{class:"residential","@name":"Third Street"},P(s,d),P(s,2*d))];
    const graph=modeRouter.build(pieces,project),route=modeRouter.route(graph,"drive",at(P(0,0)),at(P(s,2*d)));
    const {cues}=drive(route,13,at(P(s,2*d)));
    assert.ok(cues.some(c=>/^Turn left onto Second Street, then turn right onto Third Street\.$/.test(c.text)),JSON.stringify(cues.map(c=>c.text)));
    // A 6 km motorway with an exit ramp.
    const k=0.009,hw=[piece("m1",{class:"motorway","@name":"Interstate 1"},P(0,0),P(0,6*k)),
        piece("m2",{class:"motorway","@name":"Interstate 1"},P(0,6*k),P(0,8*k)),
        piece("x",{class:"motorway",subclass:"link","@name":""},P(0,6*k),P(.0018,6*k+.003)),
        piece("r",{class:"secondary","@name":"Exit Road"},P(.0018,6*k+.003),P(.0018,7*k))];
    const g2=modeRouter.build(hw,project),r2=modeRouter.route(g2,"drive",at(P(0,0)),at(P(.0018,7*k)));
    assert.ok(r2.steps.some(s=>s.exit),JSON.stringify(r2.steps.map(s=>[s.cue,s.label,s.name])));
    const {cues:c2}=drive(r2,30,at(P(.0018,7*k)));
    const early=c2.find(c=>c.kind==="early");
    assert.ok(early && /^In (2|1\.5) kilometers, take the exit/.test(early.text),JSON.stringify(c2.map(c=>c.text)));
});
test("Up to three routes, avoid options, a reroute in the car's direction and drive times to many places",async()=>{
    const {graph,d}=grid();
    const from=at(P(0,0)),to=at(P(4*d,4*d));
    const all=modeRouter.routes(graph,"drive",from,to,{},3);
    assert.ok(all.length>=2,"alternatives: "+all.length);
    assert.ok(all.every((r,i)=>!i || r.seconds>=all[0].seconds),"sorted");
    assert.ok(all[0].via,"via");
    // The other routes found in parts, beside the map, are the same ones; a trip that is over ends the search.
    const one=modeRouter.routes(graph,"drive",from,to,{},1)[0],later=await modeRouter.alternatives(graph,"drive",from,to,one);
    assert.deepEqual(later.map(r=>Math.round(r.seconds)),all.map(r=>Math.round(r.seconds)));
    assert.equal(await modeRouter.alternatives(graph,"drive",from,to,one,()=>false),null);
    // Highways: the grid has none, so avoiding them keeps the same route.
    const avoid=modeRouter.routes(graph,"drive",from,to,{avoid:{highways:true,tolls:true,unpaved:true}},1)[0];
    assert.ok(avoid && !avoid.relaxed);
    // A car in the middle of East 2 Street heading east: the new route goes on east, never back west.
    const mid=at(P(2*d,1.5*d)),east=0;
    const re=modeRouter.route(graph,"drive",mid,at(P(0,0)),{heading:east});
    const firstLeg=re.line.slice(0,2);
    assert.ok(firstLeg[1][0]>firstLeg[0][0]-1,"rerouted west: "+JSON.stringify(firstLeg));
    assert.ok(!re.steps.slice(1).some(s=>s.cue==="back"),"U-turn");
    const west=modeRouter.route(graph,"drive",mid,at(P(0,0)),{heading:Math.PI});
    assert.ok(west.line[1][0]<west.line[0][0]+1,"heading west goes west");
    // Drive times: nearer places first, and a place off the network has none.
    const times=modeRouter.times(graph,"drive",from,[at(P(d,d)),at(P(4*d,4*d)),at(P(9,9))]);
    assert.ok(times[0]>0 && times[1]>times[0] && times[2]===null,JSON.stringify(times));
    // The side of the destination: driving east, a pin to the north is on the left.
    assert.equal(driveGuide.side([[0,0],[100,0]],[100,-20]),"left");
    assert.equal(driveGuide.side([[0,0],[100,0]],[100,20]),"right");
    // A turn's distance is the nearest spoken step: 96 m is "100", not "50".
    assert.equal(driveGuide.nearSpoken(96),100);assert.equal(driveGuide.nearSpoken(380),400);assert.equal(driveGuide.nearSpoken(60),50);
    // An exit onto a long road gets "Continue" with the road from its sign.
    const ex={metres:20000,line:[[0,0],[0,-20000]],steps:[{cue:"start",offset:0},{cue:"slightRight",offset:1000,exit:true,toward:"US-89 North, South Ogden"},{cue:"right",offset:15000,name:"Main Street"}]};
    assert.ok(driveGuide.cueList(ex,[0,-20000]).some(c=>c.cont==="US-89 North"),JSON.stringify(driveGuide.cueList(ex,[0,-20000])));
    // North 100 m, then an 8 m bend to the right; the pin east of the bend: not "left" (y is south in the local grid).
    assert.notEqual(driveGuide.side([[0,0],[0,-100],[6,-95]],[9,-100]),"left");
    // Straight on, past the end of the road: ahead, not a side.
    assert.equal(driveGuide.side([[0,0],[100,0]],[106,3]),"ahead");
});
test("Every cue is a whole sentence spoken before its turn: the fallback clips say a turn after each distance, and noisy GPS at 30 m/s still gives both cues",()=>{
    const {graph,d}=grid();
    const route=modeRouter.route(graph,"drive",at(P(0,0)),at(P(4*d,3*d)));
    const plan=driveGuide.planner(route,at(P(4*d,3*d))),cues=[];
    // A fix each second with up to 8 m of GPS noise along the route (the service keeps the largest distance).
    let along=0,seed=11;
    const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
    for(let t=0;t*30<=route.metres+40;t+=0.25){
        const now=t*1000,truth=Math.min(route.metres,t*30);
        if(Number.isInteger(t)){along=Math.max(along,truth+(rnd()-.5)*16);for(const c of plan.update(along,30,now))cues.push({...c,t});}
        else for(const c of plan.tick(now))cues.push({...c,t});
    }
    const turns=plan.steps.filter(s=>s.cue!=="end");
    for(const s of turns){
        const mine=cues.filter(c=>c.step.offset===s.offset);
        assert.ok(mine.some(c=>c.kind==="now"),"no second cue at "+s.offset+": "+JSON.stringify(cues.map(c=>c.text)));
        for(const c of mine)assert.ok(c.t*30<s.offset,"cue after its turn: "+c.text);
    }
    for(const c of cues){
        assert.match(c.text,/^[A-Z].*\.$/,"not a sentence: "+c.text);
        assert.ok(!/,\s*$/.test(c.text),"ends at a comma: "+c.text);
        assert.ok(Array.isArray(c.keys) && c.keys.length,"no clips: "+c.text);
        // A distance clip ("In five hundred meters,") never ends a cue: a turn clip follows it.
        assert.ok(!/^ahead/.test(c.keys.at(-1)),"ends with a distance clip: "+JSON.stringify(c.keys));
        if(c.kind==="first")assert.match(c.keys[0],/^ahead\d*$/,JSON.stringify(c.keys));
    }
    // The native service gets the same turn clip for each cue.
    for(const c of driveGuide.cueList(route,at(P(4*d,3*d))))assert.ok(/^(left|right|straight|slightLeft|slightRight|back|end)$/.test(c.clip),JSON.stringify(c));
    assert.equal(driveGuide.distanceClip(820),"ahead500");
    assert.equal(driveGuide.distanceClip(60),"ahead");
});
test("A chain of close turns: each turn not named in a spoken \"then\" still gets its own cue",()=>{
    // Five turns 30 to 80 m apart at the end of a drive (a town centre), at 10 m/s.
    const d=0.0045,s=0.0007,pieces=[piece("a",{class:"residential","@name":"First Street"},P(0,0),P(0,d))];
    let lat=0,lon=d;
    const names=["Grand Street","Saint Street","Wall Street","Gate Street","Last Street"],gaps=[s,s*.5,s*.9,s*.6,s*.8];
    names.forEach((n,i)=>{const [la,lo]=i%2?[lat,lon+gaps[i]]:[lat+gaps[i],lon];pieces.push(piece("p"+i,{class:"residential","@name":n},P(lat,lon),P(la,lo)));lat=la;lon=lo;});
    const graph=modeRouter.build(pieces,project),route=modeRouter.route(graph,"drive",at(P(0,0)),at(P(lat,lon)));
    const {cues,steps}=drive(route,10,at(P(lat,lon)));
    const named=t=>steps.filter(x=>x.name && t.includes(x.name));
    for(const st of steps.filter(x=>x.cue!=="end" && x.name))
        assert.ok(cues.some(c=>c.text.includes(st.name) && (c.t+driveGuide.LEAD)*10<st.offset),"not said before the turn: "+st.name+" "+JSON.stringify(cues.map(c=>c.text)));
    assert.ok(named(cues.map(c=>c.text).join(" ")).length>=3);
});
test("A long road after a turn gets \"Continue on ... for N kilometers\" after the turn, and a stop is said when the car reaches it",()=>{
    // A synthetic route: a turn onto a long road at 500 m, a stop at 7 km, a turn at 9 km.
    const line=[[0,0],[0,-500],[9000,-500],[9000,-1500]];
    const route={metres:10500,line,steps:[{cue:"start",offset:0,name:"First Street"},{cue:"left",offset:500,name:"Long Road",merge:true,ref:"I-9 North"},
        {cue:"straight",offset:7000,name:"Chevron",label:"Stop 1"},{cue:"right",offset:9500,name:"Exit Road"}]};
    const {cues}=drive(route,25,line.at(-1));
    const texts=cues.map(c=>c.text),why=JSON.stringify(cues.map(c=>[c.t,c.text]));
    const cont=cues.find(c=>c.kind==="continue");
    assert.ok(cont && /^Continue on I-9 North for 6 kilometers\.$/.test(cont.text),why);
    // After the turn's own cue, and after the turn.
    const merge=cues.find(c=>c.kind==="now" && /^Merge onto I-9 North/.test(c.text));
    assert.ok(merge && cont.t>merge.t && cont.t*25>500,why);
    // The stop: said once the car is at it, never before its last 40 m.
    const stop=cues.find(c=>/^You reached your stop, Chevron\.$/.test(c.text));
    assert.ok(stop && Math.abs(stop.t*25-7000)<40,why);
    // A stop with no long stretch after it gets no "Continue" (the turn after it is 2.5 km on).
    assert.equal(texts.filter(t=>/^Continue on/.test(t)).length,1,why);
    // The cue list for the Android service carries the same: the stop flag and the road of the long stretch.
    const list=driveGuide.cueList(route,line.at(-1));
    assert.ok(list.some(c=>c.stop && /^You reached your stop/.test(c.now)) && list.some(c=>c.cont==="I-9 North"),JSON.stringify(list));
});
test("A stop between close turns gives departure directions before the stop, and confirms arrival once",()=>{
    const line=[[0,0],[2000,0]];
    const route={line,metres:2000,steps:[{cue:"start",offset:0},{cue:"right",offset:970},
        {cue:"straight",offset:1000,name:"Market",label:"Stop 1"},{cue:"left",offset:1011},
        {cue:"right",offset:1023},{cue:"left",offset:1041,name:"Lake Road"}]};
    const {cues}=drive(route,9,line.at(-1));
    const why=JSON.stringify(cues.map(c=>[c.t,c.text]));
    const after=cues.find(c=>c.text==="After your stop, turn left.");
    const next=cues.find(c=>c.text==="Turn right, then turn left onto Lake Road.");
    const reached=cues.filter(c=>c.text==="You reached your stop, Market.");
    assert.ok(after && (after.t+3)*9<1000,why);
    assert.ok(next && (next.t+4)*9<1023,why);
    assert.ok(reached.length===1 && reached[0].t*9>=1000 && reached[0].t*9<1005,why);
    const stop=driveGuide.cueList(route,line.at(-1)).find(c=>c.stop);
    assert.equal(stop.depart,after.text);assert.equal(stop.departClip,"left");assert.equal(stop.reached,reached[0].text);
});
test("One junction gives one instruction: a divided road before a left turn, and a square turn that leaves at a small angle",()=>{
    const m=1/111000,E="Elm Street",O="Oak Street";
    // North on Elm, which splits by 8 m just before the crossing, then a left turn onto Oak: no "keep right, keep left".
    const split=[piece("e1",{class:"secondary","@name":E},P(0,0),P(400*m,0)),piece("e2",{class:"secondary","@name":E,access_restrictions:'[{"access_type":"denied","when":{"heading":"backward"}}]'},P(400*m,0),P(410*m,6*m),P(420*m,6*m)),
        piece("e3",{class:"secondary","@name":E,access_restrictions:'[{"access_type":"denied","when":{"heading":"forward"}}]'},P(400*m,0),P(420*m,-6*m)),
        piece("o1",{class:"primary","@name":O},P(420*m,6*m),P(420*m,-6*m)),piece("o2",{class:"primary","@name":O},P(420*m,-6*m),P(420*m,-600*m))];
    const r=modeRouter.route(modeRouter.build(split,project),"drive",at(P(0,0)),at(P(420*m,-600*m)));
    assert.deepEqual(r.steps.filter(s=>s.offset>10).map(s=>s.cue+" "+s.name),["left "+O],JSON.stringify(r.steps.map(s=>[Math.round(s.offset),s.cue,s.name])));
    // The new road leaves at 35 degrees and is square to the old one after 20 m.
    const bend=[piece("a",{class:"primary","@name":E},P(0,0),P(400*m,0)),piece("b",{class:"primary","@name":O},P(400*m,0),P(410*m,7*m),P(414*m,20*m),P(414*m,500*m)),piece("c",{class:"primary","@name":E},P(400*m,0),P(700*m,0))];
    const q=modeRouter.route(modeRouter.build(bend,project),"drive",at(P(0,0)),at(P(414*m,500*m)));
    assert.deepEqual(q.steps.filter(s=>s.offset>10).map(s=>s.cue+" "+s.label),["right Turn right"],JSON.stringify(q.steps.map(s=>[Math.round(s.offset),s.cue,s.label])));
});
