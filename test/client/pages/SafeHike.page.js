// Safe hikes (plans/plan.md build step 3): the trip check before Start, the compass, and Text my position by SMS.
// Synthetic points near 0.5°S 20.5°E (no real place), synthetic people and numbers, a fake phone (MapSos.kt's and
// MapCompass.kt's messages) and a fake GPS. Every test is pure page code and runs in well under a second.
const flush=()=>new Promise(r=>setTimeout(r,0));

// A 9 km east-west hike along 0.5°S: 20.49 → 20.57 crosses three 0.04° cells (x 512, 513, 514).
const LAT=-0.5,line=Array.from({length:9},(_,i)=>[LAT,20.49+i*.01]);
const cell=x=>[x*.04,-.52,(x+1)*.04,-.48];

test("The trip check names the parts with no downloaded map and, on a hike, no elevation",()=>{
    const walk=discovery.tripSections(line,"walk"),hike=discovery.tripSections(line,"hike");
    assert.equal(walk.length,3,walk.map(p=>p.id).join());
    // nothing downloaded: every part is missing
    let r=tripCheck.check({line,parts:walk});
    assert.equal(r.ok,false);
    assert.equal(r.map.length,3);
    assert.ok(Math.abs(r.outside-8900)<150,"outside "+r.outside);
    assert.ok(tripCheck.words(r)[0].startsWith("This route has no downloaded map: 3 of 3 parts are missing."),tripCheck.words(r)[0]);
    // a complete section over the first cell covers it; an unfinished one over the second does not
    const sections=[{bounds:cell(512),complete:true,elevation:false},{bounds:cell(513),complete:false,elevation:true}];
    r=tripCheck.check({line,parts:walk,sections});
    assert.deepEqual(r.map.map(p=>p.id),["trip-road-513--13","trip-road-514--13"]);
    assert.ok(/km of this route leaves your downloaded maps: 2 of 3 parts are missing\./.test(tripCheck.words(r)[0]),tripCheck.words(r)[0]);
    assert.ok(tripCheck.words(r).some(t=>t.includes("With no signal")));
    // a walk needs no elevation; a hike does: the first cell's map has none, the device has no heights there either
    assert.equal(r.elevation.length,0);
    r=tripCheck.check({line,parts:hike,sections,elevation:true});
    assert.equal(r.elevation.length,3);
    assert.equal(r.download.length,3);
    assert.ok(tripCheck.words(r).some(t=>t==="Elevation and climb are missing for 3 parts."));
    // heights on the device (a bundled grid) count, and a map bundled in the app counts as downloaded
    r=tripCheck.check({line,parts:hike,sections:[{bounds:cell(512),complete:true,elevation:true},{bounds:cell(513),complete:true,elevation:true}],
        areas:[cell(514)],elevation:true,height:(lat,lon)=>lon>=20.56?1200:null});
    assert.equal(r.map.length,0);
    assert.equal(r.ok,true,JSON.stringify(r.elevation.map(p=>p.id)));
    // one part half inside a bundled map: the words say the route leaves the downloads, not that it has none
    const half=[[LAT,20.49],[LAT,20.51]];
    r=tripCheck.check({line:half,parts:discovery.tripSections(half,"walk"),areas:[[20.48,-.52,20.50,-.48]]});
    assert.equal(r.map.length,1);
    assert.ok(/^1\.1 km of this route leaves your downloaded maps: 1 of 1 part is missing\./.test(tripCheck.words(r)[0]),tripCheck.words(r)[0]);
    // a route inside one complete section needs nothing
    const short=[[LAT,20.5],[LAT,20.519]];
    r=tripCheck.check({line:short,parts:discovery.tripSections(short,"walk"),sections:[{bounds:cell(512),complete:true}]});
    assert.equal(r.ok,true);
});

test("Compass: bearing, distance, cardinal names, smoothing across north and where to turn",()=>{
    const c=mapCompass;
    assert.ok(Math.abs(c.bearing([0,0],[1,0]))<.01);
    assert.ok(Math.abs(c.bearing([0,0],[0,1])-90)<.01);
    assert.ok(Math.abs(c.bearing([0,0],[-1,0])-180)<.01);
    assert.ok(Math.abs(c.bearing([0,0],[0,-1])-270)<.01);
    // 0.01° of latitude is about 1112 m
    assert.ok(Math.abs(c.distance([LAT,20.5],[LAT+.01,20.5])-1112)<2);
    assert.deepEqual([0,44,46,91,180,225,300,359].map(c.cardinal),["N","NE","NE","E","S","SW","NW","N"]);
    // the smoothed heading goes the short way past north, never round through south
    const s=c.smooth(350,10,.5);
    assert.ok(s>355||s<5,"smooth "+s);
    assert.equal(c.turn(350,10),20);
    assert.equal(c.turn(10,350),-20);
    let aim=c.aim(0,[LAT,20.5],[LAT,20.51]);
    assert.equal(aim.side,"right 90°");
    aim=c.aim(85,[LAT,20.5],[LAT,20.51]);
    assert.equal(aim.side,"ahead");
    assert.equal(c.aim(null,[LAT,20.5],[LAT,20.51]).side,"");
    assert.ok(c.hint({source:"none"}).includes("no compass sensor"));
    assert.ok(c.hint({source:"sensor",accuracy:1}).includes("figure 8"));
    assert.ok(c.hint({source:"sensor",accuracy:3,interference:true}).includes("interference"));
    assert.equal(c.hint({source:"sensor",accuracy:3}),"");
});

test("Compass source: the phone's sensor with its accuracy, no magnetometer, then the GPS course while moving",()=>{
    const sent=[],states=[];
    const native={onmessage:null,postMessage(t){sent.push(JSON.parse(t));}};
    const phone=m=>native.onmessage({data:JSON.stringify(m)});
    const k=mapCompass.create({native,onChange:s=>states.push({...s})});
    k.start([LAT,20.5]);
    assert.deepEqual(sent[0],{type:"start",latitude:LAT,longitude:20.5});
    phone({type:"heading",heading:90,accuracy:3,interference:false});
    assert.equal(k.state.heading,90);
    assert.equal(k.state.source,"sensor");
    phone({type:"accuracy",accuracy:1});
    assert.ok(mapCompass.hint(k.state).includes("figure 8"));
    // a GPS course never overrides a working sensor
    k.fix({heading:180,speed:2});
    assert.equal(k.state.heading,90);
    k.stop();
    assert.equal(sent.at(-1).type,"stop");
    // a phone with no magnetometer: the arrow waits for the GPS course, and only while moving
    const g=mapCompass.create({native:{onmessage:null,postMessage(){}},onChange(){}});
    g.start();
    g.fix({heading:45,speed:0});
    assert.equal(g.state.heading,null);
    g.fix({heading:45,speed:1.4});
    assert.equal(g.state.heading,45);
    assert.equal(g.state.source,"gps");
    assert.ok(mapCompass.hint(g.state).includes("GPS"));
    // the browser's absolute orientation where no phone port exists (alpha turns counter-clockwise)
    const win=new EventTarget();
    const b=mapCompass.create({native:null,win,onChange(){}});
    b.start();
    const e=new Event("deviceorientationabsolute");e.alpha=270;
    win.dispatchEvent(e);
    assert.equal(b.state.heading,90);
    assert.equal(b.state.source,"browser");
    b.stop();
});

test("The position text has coordinates, accuracy, time, battery and a map link, in plain ASCII",()=>{
    const time=Date.UTC(2026,0,2,15,4);
    const t=mapPositionText({name:"Tëst Hiker",fix:{latitude:-0.512346,longitude:20.498766,accuracy:7.6,time},battery:64,now:time+30000,hour12:false});
    assert.ok(/^[\x20-\x7e]+$/.test(t),"ASCII: "+t);
    assert.ok(t.startsWith("Position of Test Hiker: -0.51235,20.49877 accuracy 8 m at "),t);
    assert.ok(/ at \d{1,2}:\d\d,/.test(t),t);
    assert.ok(t.includes(", battery 64%"),t);
    assert.ok(t.endsWith("Map: https://www.openstreetmap.org/?mlat=-0.51235&mlon=20.49877#map=16/-0.51235/20.49877"),t);
    assert.ok(t.length<=320,"length "+t.length);
    // an old fix says how old; no fix says so, never a made-up place
    assert.ok(mapPositionText({fix:{latitude:1,longitude:2,accuracy:20,time},now:time+12*60000}).includes("(12 min old)"));
    const none=mapPositionText({fix:null,battery:null,now:time});
    assert.ok(none.startsWith("Position of MR Map user: not known yet (no GPS fix)"),none);
    assert.ok(!none.includes("openstreetmap"));
});

function harness(){
    localStorage.clear();
    const field=document.createElement("main");
    field.id="field";
    field.innerHTML='<canvas></canvas><div class="panel"><div class="content"></div></div>';
    document.body.append(field);
    const sent=[];
    const native={onmessage:null,postMessage(text){sent.push(JSON.parse(text));}};
    const phone=m=>native.onmessage({data:JSON.stringify(m)});
    let fixes=[{coords:{latitude:-0.51,longitude:20.5,accuracy:9},timestamp:Date.now()}];
    const geo={getCurrentPosition(ok,fail){const f=fixes.shift();if(f)ok(f);else fail({code:3});}};
    const sos=window.mapSosPage({field,escape:String,render(){},native,geo,
        panel(title,subtitle,actions,body){field.querySelector(".content").innerHTML="<h2>"+title+"</h2>"+subtitle+actions+body;},
        button(id,icon,label,style){return '<button class="'+style+'" data-act="'+id+'" aria-label="'+label+'">'+label+'</button>';},
        host:{state:async()=>({signedIn:false})},invoke:async()=>null,request:async()=>{throw TypeError("Failed to fetch");}});
    const text=()=>field.textContent;
    const click=act=>sos.handle(act.replace(/^sos-/,""));
    const tick=key=>{const box=field.querySelector('input[data-pos="'+key+'"]');box.checked=true;box.onchange();};
    return {field,sent,phone,sos,text,click,tick,fixes:v=>{fixes=v;}};
}
const contacts=[{key:"k1",name:"Friend One",phone:"5556"},{key:"k2",name:"Guest Two",phone:"+15551234567"}];

test("Text my position: pick people, the phone confirms and sends by SMS, each text's state shows",async()=>{
    const h=harness();
    localStorage.setItem("map.sos",JSON.stringify({name:"Test Hiker",contacts}));
    await h.sos.open();
    h.phone({type:"status",run:null,sms:true,telephony:true,battery:58});
    assert.ok(h.field.querySelector('[data-act="sos-position"]'),"Text my position on the SOS sheet");
    await h.click("sos-position");
    assert.ok(h.text().includes("Position of Test Hiker: -0.51000,20.50000 accuracy 9 m"),h.text());
    assert.ok(h.text().includes("battery 58%"),h.text());
    // nobody picked: nothing goes
    await h.click("sos-position-send");
    assert.ok(h.text().includes("Pick at least one person."));
    assert.ok(!h.sent.some(m=>m.type==="text-position"));
    // one from the phone's contacts, not saved as an SOS contact
    await h.click("sos-position-pick");
    assert.equal(h.sent.at(-1).type,"pick");
    h.phone({type:"picked",name:"Picked Three",phone:"(555) 123-9876"});
    assert.ok(h.field.querySelector('input[data-pos]:checked'),"the picked person is ticked");
    assert.equal(JSON.parse(localStorage.getItem("map.sos")).contacts.length,2);
    h.tick("k2");
    await h.click("sos-position-send");
    const ask=h.sent.filter(m=>m.type==="text-position").at(-1);
    assert.ok(ask,"asked the phone");
    assert.deepEqual(ask.contacts.map(c=>c.phone).sort(),["+15551234567","5551239876"]);
    assert.ok(ask.text.includes("-0.51000,20.50000"));
    assert.ok(/^pos-\d+$/.test(ask.batch));
    assert.ok(h.text().includes("Confirm on the phone's screen."));
    // the phone's own dialog: Cancel sends nothing
    h.phone({type:"position",batch:ask.batch,state:"cancelled"});
    assert.ok(h.text().includes("Not sent."));
    await h.click("sos-position-send");
    const again=h.sent.filter(m=>m.type==="text-position").at(-1);
    const keys=again.contacts.map(c=>c.key);
    h.phone({type:"position",batch:again.batch,state:"sending",keys});
    assert.ok(h.text().includes("Waiting to send"));
    h.phone({type:"position-sms",batch:again.batch,key:"k2",state:"sent"});
    h.phone({type:"position-sms",batch:again.batch,key:keys.find(k=>k!=="k2"),state:"failed",code:1});
    assert.ok(h.text().includes("Text sent"),h.text());
    assert.ok(h.text().includes("Not sent. Check the signal, then text again."),h.text());
    h.phone({type:"position-sms",batch:again.batch,key:"k2",state:"delivered"});
    // a late "sent" never takes "delivered" back; a report from another batch is ignored
    h.phone({type:"position-sms",batch:again.batch,key:"k2",state:"sent"});
    h.phone({type:"position-sms",batch:"pos-1",key:"k2",state:"failed"});
    assert.ok(h.text().includes("Text delivered"),h.text());
    assert.ok(h.field.querySelector('[data-act="sos-position-again"]'));
    h.field.remove();
});

test("Text my position with no SMS permission opens the message app; with no fix the text says so",async()=>{
    const h=harness();
    h.fixes([]);
    localStorage.setItem("map.sos",JSON.stringify({name:"Test Hiker",contacts}));
    await h.sos.open();
    h.phone({type:"status",run:null,sms:false,telephony:true,airplane:true});
    await h.click("sos-position");
    assert.ok(h.text().includes("Airplane mode is on. Texts need the cell network"),h.text());
    await flush();
    assert.ok(h.text().includes("not known yet (no GPS fix)"),h.text());
    assert.ok(h.text().includes("The text opens your message app. You tap Send."));
    assert.ok(h.field.querySelector('[data-act="sos-allow"]'));
    h.tick("k1");
    await h.click("sos-position-send");
    const ask=h.sent.filter(m=>m.type==="text-position").at(-1);
    h.phone({type:"position",batch:ask.batch,state:"composer",keys:["k1"]});
    assert.ok(h.text().includes("In your message app: tap Send"),h.text());
    h.phone({type:"position-sms",batch:ask.batch,key:"k1",state:"failed",code:2});
    assert.ok(h.text().includes("Not sent: the cell radio is off (airplane mode)"),h.text());
    h.field.remove();
});
