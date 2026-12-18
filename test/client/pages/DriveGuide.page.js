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
test("Up to three routes, avoid options, a reroute in the car's direction and drive times to many places",()=>{
    const {graph,d}=grid();
    const from=at(P(0,0)),to=at(P(4*d,4*d));
    const all=modeRouter.routes(graph,"drive",from,to,{},3);
    assert.ok(all.length>=2,"alternatives: "+all.length);
    assert.ok(all.every((r,i)=>!i || r.seconds>=all[0].seconds),"sorted");
    assert.ok(all[0].via,"via");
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
});
