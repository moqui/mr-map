// SOS page (sos.js) against a fake phone (MapSos.kt's messages) and a fake server: the SOS button only opens the hold
// screen; the texts' states come from the phone alone ("delivered" only from its report); with no server the start
// waits in the queue and goes when the server answers; "I am safe" ends it. Synthetic contacts and numbers only.
function harness(){
    localStorage.clear();
    const field=document.createElement("main");
    field.id="field";
    field.innerHTML='<canvas></canvas><div id="people-pins"></div><div class="panel"><div class="content"></div></div>';
    document.body.append(field);
    const sent=[],writes=[],invoked=[];
    let serverUp=false;
    const native={onmessage:null,postMessage(text){sent.push(JSON.parse(text));}};
    const phone=m=>native.onmessage({data:JSON.stringify(m)});
    const sos=window.mapSosPage({field,escape:String,render(){},native,
        panel(title,subtitle,actions,body){field.querySelector(".content").innerHTML="<h2>"+title+"</h2>"+subtitle+actions+body;},
        button(id,icon,label,style){return '<button class="'+style+'" data-act="'+id+'" aria-label="'+label+'">'+label+'</button>';},
        host:{state:async()=>({signedIn:true,current:"acct",accounts:[{id:"acct",display:"Test Person"}]})},
        invoke:async(cmd,args)=>{invoked.push([cmd,args]);return "started";},
        request:async(url,options={})=>{
            const key=url.split("/").pop().split("?")[0];
            if(!serverUp)throw TypeError("Failed to fetch");
            if(options.method==="POST")writes.push([key,Object.fromEntries(options.body)]);
            const reply=data=>new Response(JSON.stringify(data));
            if(key==="sosContacts")return reply({contacts:[],armed:null});
            if(key==="sosStore")return reply({applied:true,contacts:[{key:"k1",linkedUserId:"U2",linkedName:"Friend"}],armed:{shareId:"S1",linkUrl:"https://example.invalid/location/a#b"}});
            if(key==="sosStart")return reply({sosEventId:"E1",shareId:"S1",deliveries:[{key:"k1",account:true,pushed:true,seenDate:null},{key:"k2",account:false}]});
            if(key==="sosStatus")return reply({sosEventId:"E1",shareId:"S1",deliveries:[{key:"k1",account:true,pushed:true,seenDate:Date.now()},{key:"k2",account:false}]});
            if(key==="sosEnd")return reply({sosEventId:"E1",shareId:"S1",ended:true,armed:{shareId:"S2",linkUrl:"https://example.invalid/location/c#d"}});
            throw Error("Unexpected "+key);
        }});
    const text=()=>field.textContent;
    const click=async act=>sos.handle(act.replace(/^sos-/,""));
    return {field,sent,writes,invoked,phone,sos,text,click,up(v){serverUp=v;}};
}
const flush=()=>new Promise(r=>setTimeout(r,0));
const contacts=[{key:"k1",name:"Friend One",phone:"5556",email:"friend@example.invalid"},{key:"k2",name:"Guest Two",phone:"5558"}];

test("The SOS button only opens the hold screen, and the texts' states come from the phone",async()=>{
    const h=harness();
    localStorage.setItem("map.sos",JSON.stringify({name:"Test Person",contacts,repeatMinutes:5}));
    await h.sos.open();
    h.phone({type:"status",run:null,sms:true,telephony:true,emergency:"911"});
    assert.ok(h.text().includes("Call 911"),"Call 911");
    assert.ok(h.text().includes("Hold the button there for 3 seconds"),"Hold the button there for 3 seconds");
    // a tap asks the phone for its hold screen, and sends nothing itself
    await h.click("sos-hold");
    const holds=h.sent.filter(m=>m.type==="hold");
    assert.equal(holds.length,1);
    assert.equal(holds[0].practice,false);
    assert.ok(!h.sent.some(m=>m.type==="send"));
    // the config the phone texts with: name, contacts, the 5-minute updates
    const config=h.sent.filter(m=>m.type==="config").at(-1).config;
    assert.equal(config.name,"Test Person");
    assert.deepEqual(config.contacts.map(c=>c.phone),["5556","5558"]);
    assert.equal(config.repeatMinutes,5);
    h.phone({type:"hold-cancelled",practice:false});
    assert.ok(h.text().includes("Not sent."),"Not sent.");
    // held: the phone texts; the page shows each state as the phone says it
    const run={batch:"sos-1",practice:false,startedAt:Date.now(),mode:"sms",repeatMinutes:5,contacts,
        states:{k1:{state:"queued",at:Date.now()},k2:{state:"queued",at:Date.now()}}};
    h.phone({type:"held",practice:false,run});
    assert.ok(h.text().includes("SOS on"),"SOS on");
    assert.ok(h.text().includes("Waiting to send"),"Waiting to send");
    h.phone({type:"sms",key:"k1",state:"sent",run:{...run,states:{k1:{state:"sent",at:Date.now()},k2:{state:"failed",at:Date.now(),tries:1}}}});
    assert.ok(h.text().includes("Text sent"),"Text sent");
    assert.ok(!h.text().includes("Text delivered"),"not "+"Text delivered");
    assert.ok(h.text().includes("Not sent yet, trying again"),"Not sent yet, trying again");
    assert.ok(h.text().includes("Send the texts again now"),"Send the texts again now");
    h.phone({type:"sms",key:"k1",state:"delivered",run:{...run,states:{k1:{state:"delivered",at:Date.now()},k2:{state:"sent",at:Date.now()}}}});
    assert.ok(h.text().includes("Text delivered"),"Text delivered");
    h.field.remove();
});

test("With no server the start waits in the queue; it goes, with the fix, when the server answers; I am safe ends it",async()=>{
    const h=harness();
    localStorage.setItem("map.sos",JSON.stringify({name:"Test Person",contacts,repeatMinutes:0}));
    await h.sos.open();
    const run={batch:"sos-2",practice:false,startedAt:Date.now(),mode:"sms",contacts,states:{k1:{state:"sent"},k2:{state:"sent"}}};
    h.phone({type:"held",practice:false,run});
    await flush();await flush();
    assert.equal(JSON.parse(localStorage.getItem("map.sos.queue")).length,1);
    assert.ok(h.text().includes("not reached yet"),"not reached yet");
    const fixed={...run,fix:{latitude:-0.5,longitude:20.5,accuracy:6,time:Date.now()},battery:61};
    h.phone({type:"fix",run:fixed});
    await flush();
    h.up(true);
    window.dispatchEvent(new Event("online"));
    for(let i=0;i<6;i++)await flush();
    const start=h.writes.find(w=>w[0]==="sosStart");
    assert.ok(start);
    assert.equal(start[1].clientEventId,"sos-2");
    assert.equal(start[1].latitude,"-0.5");
    assert.equal(start[1].batteryLevel,"61");
    assert.equal(JSON.parse(localStorage.getItem("map.sos.queue")).length,0);
    // the share sends this phone's positions to the contacts with an account
    assert.deepEqual(h.invoked.find(c=>c[0]==="location_share_start")[1],{share:{shareId:"S1"}});
    window.confirm=()=>true;
    await h.click("sos-safe");
    for(let i=0;i<6;i++)await flush();
    assert.equal(h.sent.filter(m=>m.type==="end").at(-1).safe,true);
    assert.ok(h.writes.some(w=>w[0]==="sosEnd"));
    assert.ok(h.invoked.some(c=>c[0]==="location_share_stop"));
    // armed again: the next SOS's first text has the new live link
    assert.equal(JSON.parse(localStorage.getItem("map.sos")).links.acct,"https://example.invalid/location/c#d");
    h.field.remove();
});

test("Practice goes only to the picked contacts; contacts save at most 10 and link an account",async()=>{
    const h=harness();
    h.up(true);
    localStorage.setItem("map.sos",JSON.stringify({name:"Test Person",contacts,repeatMinutes:5}));
    await h.sos.open();
    await h.click("sos-practice");
    await h.click("sos-practice-go");
    assert.ok(h.text().includes("Pick at least one contact"),"Pick at least one contact");
    const box=h.field.querySelector('input[data-key="k2"]');box.checked=true;box.onchange();
    await h.click("sos-practice-go");
    const hold=h.sent.filter(m=>m.type==="hold").at(-1);
    assert.equal(hold.practice,true);
    assert.deepEqual(hold.keys,["k2"]);
    await h.click("sos-contacts");
    await h.click("sos-save");
    for(let i=0;i<4;i++)await flush();
    assert.ok(h.text().includes("Has an account: Friend"),"Has an account: Friend");
    const many=Array.from({length:10},(_,i)=>({key:"m"+i,name:"N"+i,phone:"55500"+i}));
    localStorage.setItem("map.sos",JSON.stringify({name:"Test Person",contacts:many}));
    await h.click("sos-contacts");
    assert.ok(h.text().includes("You have 10 contacts, the most."),"You have 10 contacts, the most.");
    assert.ok(!h.field.querySelector('[data-act="sos-type"]'));
    h.field.remove();
});

test("A friend's People list marks an SOS share and opening it says seen",async()=>{
    const field=document.createElement("main");
    field.id="field";
    field.innerHTML='<canvas></canvas><div id="people-pins"></div><div class="panel"><div class="content"></div><span id="people-status"></span></div>';
    document.body.append(field);
    const writes=[];
    const sosShare={role:"viewer",shareId:"S1",ownerName:"Test Person",purposeText:"SOS",ongoing:true,latest:{latitude:-0.5,longitude:20.5,ageSeconds:5}};
    const armedMine={role:"owner",shareId:"S9",purposeText:"SOS ready (no position until an SOS)",ongoing:true,audience:[]};
    const people=window.mapPeople({field,escape:String,render(){},focus(){},directions(){},
        panel(title,subtitle,actions,body){field.querySelector(".content").innerHTML=title+" "+subtitle+actions+body;},
        button(id,icon,label,style){return '<button class="'+style+'" data-act="'+id+'">'+label+'</button>';},
        host:{state:async()=>({signedIn:true,current:"acct"})},
        invoke:async()=>[],
        request:async(url,options={})=>{
            const key=url.split("/").pop().split("?")[0];
            if(options.method==="POST")writes.push([key,Object.fromEntries(options.body)]);
            const reply=d=>new Response(JSON.stringify(d));
            if(key==="locationShares")return reply({locationShares:[sosShare,armedMine]});
            if(key==="shareTrail")return reply({trail:[]});
            if(key==="sosSeen")return reply({applied:true});
            throw Error("Unexpected "+key);
        }});
    await people.open();
    assert.ok(field.textContent.includes("SOS · Test Person"));
    // the armed share, with no reader, is not listed as a share of mine
    assert.ok(field.textContent.includes("Location private"));
    await people.handle("view-0");
    await flush();
    assert.deepEqual(writes.find(w=>w[0]==="sosSeen")[1],{shareId:"S1"});
    field.remove();
});
