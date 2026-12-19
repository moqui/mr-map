// People › more for shared locations (people.js with fake server answers, no real person or place): history with a day
// picker and stops, ask for location now (both sides), circle places, privacy zones sent to the phone, the ETA share
// of a drive, a friend's ETA on the map, and an alert pushed while the app is open.
const DAY=86400000;
function setup(answers,extra={}){
    const field=document.createElement("main");
    field.id="field";
    field.innerHTML='<canvas></canvas><div id="people-pins"></div><div class="panel"><div class="content"></div><span id="people-status"></span></div>';
    document.body.append(field);
    const get=s=>field.querySelector(s),calls=[],asked=[],posted=[],toasts=[],focused=[],sheets=[];
    let socket=null;
    const people=window.mapPeople({field,escape:s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]),
        render(){},focus(lat,lon){focused.push([lat,lon]);},directions(){},
        panel(title,subtitle,actions,body){get(".content").innerHTML=title+" "+subtitle+actions+body;},
        button(id,icon,label,style){return '<button class="'+(style||"")+'" data-act="'+id+'" aria-label="'+label+'">'+label+'</button>';},
        host:{state:async()=>({signedIn:true,current:"acct",deviceMode:"choose"}),
            socket(){socket={send(){},close(){}};return socket;}},
        invoke:async(cmd,args)=>{calls.push(cmd);if(cmd==="location_allow")return true;if(cmd==="location_share_start")return "started";
            if(cmd==="location_share_status")return extra.sending||[];return [];},
        request:async(url,options={})=>{
            const u=new URL(url,"https://app.invalid"),key=u.pathname.split("/").pop();
            const params=options.method==="POST"?Object.fromEntries(options.body):Object.fromEntries(u.searchParams);
            asked.push({key,params,post:options.method==="POST"});
            const answer=answers[key];
            if(answer===undefined)return new Response(JSON.stringify(key==="locationShares"?{locationShares:[]}:{}));
            const body=typeof answer==="function"?answer(params):answer;
            return new Response(JSON.stringify(body),{status:body?.error?400:200,headers:{"content-type":"application/json"}});
        },
        toast(m){toasts.push(m);},here:()=>[-0.52,20.5],tripInfo:extra.tripInfo||(()=>null),sheet(v){sheets.push(v);},
        native:{postMessage(m){posted.push(JSON.parse(m));}},askWaitMs:5});
    return {field,get,people,calls,asked,posted,toasts,focused,sheets,socket:()=>socket,done(){people.leave();field.remove();}};
}
const friend={role:"viewer",shareId:"s1",ownerName:"Sam",ongoing:true,keepTrail:true,fromDate:Date.now()-3*DAY,latest:{latitude:-0.5,longitude:20.5,ageSeconds:30,observedDate:Date.now()-30000}};
const wait=ms=>new Promise(r=>setTimeout(r,ms));

test("History shows a day's path with its stops, and the day picker reads only that day",async()=>{
    const t0=new Date();t0.setHours(9,0,0,0);
    const points=[0,1,2,3].map(i=>({latitude:-0.5-i*0.001,longitude:20.5,observedDate:t0.getTime()+i*60000}));
    const ui=setup({locationShares:{locationShares:[friend]},
        shareHistory:p=>({share:{shareId:"s1"},points:Number(p.fromMillis)<Date.now()-DAY?[]:points,count:Number(p.fromMillis)<Date.now()-DAY?0:4,distanceMeters:333,
            stops:[{latitude:-0.502,longitude:20.5,fromDate:t0.getTime()+60000,thruDate:t0.getTime()+15*60000,minutes:14}]})});
    await ui.people.open();
    await ui.people.handle("view-0");
    assert.ok(ui.get('[data-act="person-hist"]'));
    await ui.people.handle("hist");
    const today=ui.asked.filter(a=>a.key==="shareHistory").at(-1).params;
    const midnight=new Date();midnight.setHours(0,0,0,0);
    assert.equal(Number(today.fromMillis),midnight.getTime());
    assert.ok(ui.field.textContent.includes("333 m · 4 positions"),ui.field.textContent);
    assert.ok(ui.field.textContent.includes("14 min"));
    // the share started 3 days ago: Today, Yesterday and two more days
    assert.equal(ui.field.querySelectorAll('[data-act^="person-hday-"]').length,4);
    ui.people.draw((lat,lon)=>[lon*10,-lat*10]);
    assert.ok(ui.get("polyline.history-path"));
    assert.ok(ui.get("circle.stop-dot"));
    await ui.people.handle("hstop-0");
    assert.deepEqual(ui.focused.at(-1),[-0.502,20.5]);
    await ui.people.handle("hday-1");
    const yesterday=ui.asked.filter(a=>a.key==="shareHistory").at(-1).params;
    assert.equal(Number(yesterday.thruMillis),midnight.getTime());
    assert.equal(Number(yesterday.fromMillis),new Date(midnight.getTime()-DAY+3600000).setHours(0,0,0,0));
    assert.ok(ui.field.textContent.includes("No positions on this day."));
    ui.done();
});

test("Ask for location: the friend asks and sees the answer; the owner's phone answers a pushed ask with a fresh fix",async()=>{
    let state="asked";
    const ui=setup({locationShares:{locationShares:[friend]},askLocation:{askId:"a1",state:"asked",askedDate:Date.now()},askStatus:()=>({askId:"a1",state})});
    await ui.people.open();
    await ui.people.handle("view-0");
    await ui.people.handle("ask");
    assert.ok(ui.field.textContent.includes("waiting for a new position"),ui.field.textContent);
    state="answered";
    await wait(60);
    assert.ok(ui.asked.some(a=>a.key==="askStatus" && a.params.askId==="a1"));
    await ui.people.handle("view-0");
    assert.ok(ui.field.textContent.includes("Answered"),ui.field.textContent);
    ui.done();
    // the owner: a share sent from this phone, an ask waiting on the server, and one pushed while the app is open
    const mine={role:"owner",shareId:"m1",audience:[{name:"Ana"}],ongoing:true};
    const owner=setup({locationShares:{locationShares:[mine,friend]},myAsks:{asks:[{askId:"q1",shareId:"m1",askerName:"Ana"}]}},{sending:["m1"]});
    await owner.people.open();
    assert.deepEqual(owner.posted.filter(m=>m.type==="fixNow"),[{type:"fixNow",account:"acct",shareIds:["m1"]}]);
    assert.ok(owner.toasts.some(t=>t.startsWith("Ana asked where you are. Your phone sends a new position.")));
    owner.socket().onmessage({data:JSON.stringify({topic:"MapAsk",title:"Ana asks where you are",message:{askId:"q2",shareId:"m1",askerName:"Ana"}})});
    owner.socket().onmessage({data:JSON.stringify({topic:"MapAsk",message:{askId:"q2",shareId:"m1",askerName:"Ana"}})});
    assert.equal(owner.posted.filter(m=>m.type==="fixNow").length,2);
    owner.done();
});

test("Places: a circle's place is added at the map center; its alerts are listed; it can be deleted; an alert pushed shows",async()=>{
    let places=[];
    const ui=setup({locationShares:{locationShares:[friend]},myCircles:{circles:[{chatRoomId:"c1",roomName:"Family"}],invitations:[]},
        sharePlaces:()=>({places,alerts:[{eventType:"arrived",placeName:"Park",userName:"Sam",observedDate:Date.now()-60000}]}),
        sharePlaceStore:p=>{if(p.operation==="delete")places=[];else places=[{placeId:"p1",chatRoomId:p.chatRoomId,name:p.name,latitude:Number(p.latitude),
            longitude:Number(p.longitude),radiusMeters:Number(p.radiusMeters)}];return {place:places[0]||null};}});
    await ui.people.open();
    await ui.people.handle("places");
    assert.ok(ui.field.textContent.includes("Sam arrived at Park"),ui.field.textContent);
    const form=ui.get("#place-new");
    form.elements.name.value="Park";form.elements.radius.value="300";
    form.requestSubmit();
    await wait(20);
    const store=ui.asked.find(a=>a.key==="sharePlaceStore").params;
    assert.deepEqual([store.chatRoomId,store.name,store.latitude,store.longitude,store.radiusMeters],["c1","Park","-0.52","20.5","300"]);
    assert.ok(ui.field.textContent.includes("Place added."));
    ui.people.draw((lat,lon)=>[lon*1000,-lat*1000]);
    assert.ok(ui.get("circle.place-ring"));
    await ui.people.handle("pdel-0");
    assert.ok(ui.field.textContent.includes("Place deleted."));
    ui.socket().onmessage({data:JSON.stringify({topic:"MapAlert",title:"Sam left Park",message:{kind:"place"}})});
    assert.ok(ui.toasts.includes("Sam left Park"));
    ui.done();
});

test("Privacy zones go to the phone at sign-in and after a change; a zone is added at the map center",async()=>{
    let zones=[{zoneId:"z1",name:"Home",latitude:-0.55,longitude:20.55,radiusMeters:300,shownLatitude:-0.551,shownLongitude:20.552,shownAccuracy:520}];
    const ui=setup({locationShares:{locationShares:[]},privacyZones:()=>({zones}),
        privacyZoneStore:p=>{zones=zones.concat([{zoneId:"z2",name:p.name,latitude:Number(p.latitude),longitude:Number(p.longitude),radiusMeters:Number(p.radiusMeters),
            shownLatitude:-0.521,shownLongitude:20.501,shownAccuracy:600}]);return {zones};}});
    await ui.people.open();
    const first=ui.posted.filter(m=>m.type==="zones");
    assert.equal(first.length,1);
    assert.deepEqual(first[0].zones[0],{latitude:-0.55,longitude:20.55,radiusMeters:300,shownLatitude:-0.551,shownLongitude:20.552,shownAccuracy:520});
    assert.equal(first[0].account,"acct");
    await ui.people.handle("zones");
    assert.ok(ui.field.textContent.includes("SOS always sends your exact position"));
    const form=ui.get("#zone-new");
    form.elements.name.value="Work";
    form.requestSubmit();
    await wait(20);
    const store=ui.asked.find(a=>a.key==="privacyZoneStore").params;
    assert.deepEqual([store.name,store.latitude,store.longitude,store.radiusMeters],["Work","-0.52","20.5","300"]);
    const last=ui.posted.filter(m=>m.type==="zones").at(-1);
    assert.equal(last.zones.length,2);
    ui.done();
});

test("Share ETA from a drive: choose a circle, Android asks, the ETA goes; updates are spaced; arrival ends it",async()=>{
    const info={name:"North trailhead",lat:-0.56,lon:20.5,eta:Date.now()+25*60000,metres:6600,route:[[-0.5,20.5],[-0.56,20.5]]};
    const ui=setup({locationShares:{locationShares:[]},shareTargets:{rooms:[{value:"c1",label:"Family"}],maxShareHours:24},
        tripStart:{shareId:"t1",linkUrl:null},tripUpdate:{shareId:"t1"},tripEnd:{shareId:"t1",ended:true}},{tripInfo:()=>info});
    await ui.people.boot();
    await ui.people.handle("trip");
    assert.deepEqual(ui.sheets,["people"]);
    assert.ok(ui.field.textContent.includes("Who sees your ETA?"));
    await ui.people.handle("room-0");
    assert.ok(ui.field.textContent.includes("To North trailhead · arrives about"));
    await ui.people.handle("trip-go");
    const start=ui.asked.find(a=>a.key==="tripStart").params;
    assert.deepEqual(JSON.parse(start.audience),[{audienceTypeEnumId:"LsaChatRoom",chatRoomId:"c1"}]);
    assert.equal(start.link,"false");
    assert.equal(start.destinationName,"North trailhead");
    assert.deepEqual(JSON.parse(start.route),info.route);
    assert.ok(ui.calls.includes("location_allow") && ui.calls.includes("location_share_start"));
    assert.ok(ui.people.tripActive());
    assert.equal(ui.sheets.at(-1),null);
    // within a minute, only an ETA change of 2 min or more is sent
    ui.people.tripUpdate({eta:info.eta+30000,metres:6000});
    ui.people.tripUpdate({eta:info.eta+3*60000,metres:5900});
    await wait(10);
    const updates=ui.asked.filter(a=>a.key==="tripUpdate");
    assert.equal(updates.length,1);
    assert.equal(updates[0].params.remainingMeters,"5900");
    await ui.people.tripEnd(true);
    assert.equal(ui.asked.find(a=>a.key==="tripEnd").params.arrived,"true");
    assert.ok(ui.calls.includes("location_share_stop"));
    assert.ok(!ui.people.tripActive());
    ui.done();
});

test("A friend's ETA share shows the destination and arrival time, and the route on the map",async()=>{
    const going={...friend,shareId:"t9",purposeText:"On the way to North trailhead · arrives about 10:30"};
    const ui=setup({locationShares:{locationShares:[going]},trips:{trips:[{shareId:"t9",destinationName:"North trailhead",latitude:-0.56,longitude:20.5,
        etaDate:Date.now()+20*60000,remainingMeters:4200,route:[[-0.5,20.5],[-0.53,20.5],[-0.56,20.5]],arrived:false}]}});
    await ui.people.open();
    assert.ok(ui.field.textContent.includes("To North trailhead · arrives about"),ui.field.textContent);
    assert.ok(ui.field.textContent.includes("4.2 km left"));
    assert.equal(ui.asked.find(a=>a.key==="trips").params.shareIds,"t9");
    await ui.people.handle("view-0");
    ui.people.draw((lat,lon)=>[lon*1000,-lat*1000]);
    assert.ok(ui.get("polyline.trip-route"));
    assert.ok(ui.get("circle.trip-end"));
    ui.done();
});
