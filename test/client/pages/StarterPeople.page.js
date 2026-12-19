test("People stays over the map and shares only after review and native consent",async()=>{
    const field=document.createElement("main");
    field.id="field";
    field.innerHTML='<canvas></canvas><div id="people-pins"></div><div class="panel"><div class="content"></div><span id="people-status"></span></div>';
    document.body.append(field);
    const get=s=>field.querySelector(s),map=get("canvas"),calls=[],writes=[],routed=[];
    let signedIn=false,consent=false,own=null,payload;
    const peer={role:"viewer",shareId:"viewer",ownerName:"Friend",ongoing:true,latest:{latitude:0,longitude:0,ageSeconds:30}};
    const people=window.mapPeople({field,escape:String,render(){},focus(){},directions(...args){routed.push(args);},
        panel(title,subtitle,actions,body){get(".content").innerHTML=title+" "+subtitle+actions+body;},
        button(id,icon,label,style){return '<button class="'+style+'" data-act="'+id+'" aria-label="'+label+'">'+label+'</button>';},
        host:{state:async()=>({signedIn,current:signedIn?"test":null,deviceMode:"choose"})},
        invoke:async cmd=>{
            calls.push(cmd);
            if(cmd==="location_allow")return true;
            if(cmd==="location_share_start")return consent?"started":"declined";
            return [];
        },
        request:async(url,options)=>{
            const key=url.split("/").pop().split("?")[0];
            if(options.method==="POST")writes.push(key);
            const reply=data=>new Response(JSON.stringify(data));
            if(key==="locationShares")return reply({locationShares:[peer,{...peer,ongoing:false,thruDate:1},...(own?[own]:[])]});
            if(key==="shareTargets")return reply({rooms:[{value:"circle",label:'Circle "A"'}],maxShareHours:1});
            if(key==="createShare"){
                payload=Object.fromEntries(options.body);
                own={shareId:"mine",role:"owner",audience:[{name:"Circle"}],thruDate:Number(payload.thruDate),approximate:true};
                return reply({applied:true,shareId:"mine"});
            }
            if(key==="stopShare"){own=null;return reply({applied:true});}
            throw Error("Unexpected request");
        }});
    await people.open();
    assert.ok(get("#people-login"));
    assert.equal(calls.length,0);
    signedIn=true;await people.open();
    assert.ok(field.textContent.includes("Location private"));
    people.draw(()=>[30,30]);
    assert.equal(field.querySelectorAll(".friend-pin").length,1);
    await people.handle("view-0");await people.handle("directions");
    assert.deepEqual(routed,[[0,0,"Friend"]]);
    const review=async()=>{
        await people.handle("choose");
        assert.equal(get('[data-act="person-room-0"]').getAttribute("aria-label"),'Circle "A"');
        await people.handle("room-0");
        assert.ok(!get('[data-act="person-min-480"]'));
        await people.handle("min-15");
        get(".approx input").click();
        await people.handle("review");
        assert.ok(field.textContent.includes("Approximate"));
    };
    await review();
    assert.deepEqual(writes,[]);
    assert.ok(!calls.includes("location_allow"));
    await people.handle("confirm");
    assert.deepEqual(writes,["createShare","stopShare"]);
    assert.equal(payload.precisionEnumId,"LspApproximate");
    // the path is kept for the circle; a timed share
    assert.equal(payload.keepTrail,"true");
    assert.equal(payload.ongoing,"false");
    assert.ok(Math.abs(Number(payload.thruDate)-Date.now()-900000)<5000);
    assert.deepEqual(JSON.parse(payload.audience),[{audienceTypeEnumId:"LsaChatRoom",chatRoomId:"circle"}]);
    consent=true;await review();await people.handle("confirm");
    people.draw(()=>[30,30]);
    assert.ok(get("#people-status").textContent.includes("Sharing"));
    assert.ok(get(".stop-share").getBoundingClientRect().height>=44);
    await people.handle("stop-0");
    assert.deepEqual(writes,["createShare","stopShare","createShare","stopShare"]);
    assert.ok(field.textContent.includes("Location private"));
    people.leave();
    assert.ok(!get(".friend-pin"));
    assert.ok(map===get("canvas"));
    field.remove();
});

test("The map tab opens sign-in in place and closing returns to the same canvas",async()=>{
    window.moquiDesktop={state:async()=>({signedIn:false,deviceMode:"choose"})};
    const script=document.createElement("script");
    script.src="/files/component/mr-map/android/offline/main.js";
    const ready=new Promise((resolve,reject)=>{script.onload=resolve;script.onerror=reject;});
    document.head.append(script);
    await ready;
    const field=document.getElementById("field"),get=s=>field.querySelector(s);
    if(!get("canvas"))await new Promise(resolve=>{
        const observer=new MutationObserver(()=>{if(get("canvas")||get("button")){observer.disconnect();resolve();}});
        observer.observe(field,{childList:true,subtree:true});
    });
    const canvas=get("canvas");
    assert.ok(canvas);
    get('[data-act="people"]').click();
    await new Promise(requestAnimationFrame);
    assert.ok(get("#people-login"),field.textContent);
    assert.ok(!field.hidden);
    assert.ok(!document.querySelector('script[src="/shell/js/shell.js"]'));
    get('[data-act="close"]').click();
    assert.ok(!get("#people-login"));
    assert.ok(get("canvas")===canvas);
    assert.ok(!field.classList.contains("people-open"));
});

test("Find shows the search's own error, ranks a circle member and invites by guest link when nobody matches",async()=>{
    const field=document.createElement("main");
    field.id="field";
    field.innerHTML='<canvas></canvas><div id="people-pins"></div><div class="panel"><div class="content"></div><span id="people-status"></span></div>';
    document.body.append(field);
    const get=s=>field.querySelector(s),asked=[];
    let answer,payload;
    const people=window.mapPeople({field,escape:s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]),
        render(){},focus(){},directions(){},
        panel(title,subtitle,actions,body){get(".content").innerHTML=title+" "+subtitle+actions+body;},
        button(id,icon,label,style){return '<button class="'+style+'" data-act="'+id+'" aria-label="'+label+'">'+label+'</button>';},
        host:{state:async()=>({signedIn:true,current:"test",deviceMode:"choose"})},
        invoke:async cmd=>cmd==="location_allow"?true:cmd==="location_share_start"?"started":[],
        request:async(url,options)=>{
            const key=url.split("/").pop().split("?")[0];
            if(key==="sharePeople"){
                asked.push(new URL(url,"https://app.invalid").searchParams.get("term"));
                return new Response(typeof answer.body==="string"?answer.body:JSON.stringify(answer.body),{status:answer.status});
            }
            if(key==="locationShares")return new Response(JSON.stringify({locationShares:[]}));
            if(key==="shareTargets")return new Response(JSON.stringify({rooms:[],maxShareHours:24}));
            if(key==="createShare"){
                payload=Object.fromEntries(options.body);
                return new Response(JSON.stringify({applied:true,shareId:"link",linkUrl:"https://example.invalid/location/abc#secret"}));
            }
            throw Error("Unexpected request "+key);
        }});
    await people.open();
    const find=async(term,reply)=>{
        answer=reply;
        get("#person-search input").value=term;
        get("#person-search").requestSubmit();
        for(let i=0;i<50 && /^(|Finding people…)$/.test(get("#person-results").textContent);i++)await new Promise(requestAnimationFrame);
        return get("#person-results");
    };
    await people.handle("choose");
    let out=await find("tes",{status:401,body:{error:{code:"notSignedIn",message:"Sign in to find people."}}});
    assert.ok(out.textContent.includes("Sign in to find people."),out.textContent);
    assert.ok(!out.textContent.includes("No account matches"));
    assert.ok(out.querySelector('[data-act="person-account"]'));
    out=await find("tes",{status:500,body:"<html>failed</html>"});
    assert.ok(out.textContent.includes("Could not find people. Try again."),out.textContent);
    out=await find("tes",{status:200,body:{people:[{value:"u1",label:"Test Friend",note:"In your circle"}]}});
    assert.equal(get('[data-act="person-user-0"]').getAttribute("aria-label"),"Test Friend · In your circle");
    await people.handle("user-0");
    assert.ok(field.textContent.includes("2 of 3 · Test Friend"),field.textContent);
    await people.handle("choose");
    out=await find("zzqxv",{status:200,body:{people:[],reasonCode:"noMatch",invite:{guestLink:true}}});
    assert.ok(out.textContent.includes("No account matches"),out.textContent);
    assert.deepEqual(asked,["tes","tes","tes","zzqxv"]);
    await people.handle("invite");
    await people.handle("review");
    assert.ok(field.textContent.includes("Anyone with the link"));
    await people.handle("confirm");
    assert.deepEqual(JSON.parse(payload.audience),[{audienceTypeEnumId:"LsaLink"}]);
    assert.ok(field.textContent.includes("Send the invitation"),field.textContent);
    assert.equal(get(".people-sheet input").value,"https://example.invalid/location/abc#secret");
    assert.ok(get('a[href^="mailto:"]').getAttribute("href").includes(encodeURIComponent("https://example.invalid/location/abc#secret")));
    assert.ok(get('a[href^="sms:"]'));
    people.leave();
    field.remove();
});

test("Circles: create, invite, accept and leave; Pause hides a share and Resume asks again; notifications off says why",async()=>{
    const field=document.createElement("main");
    field.id="field";
    field.innerHTML='<canvas></canvas><div id="people-pins"></div><div class="panel"><div class="content"></div><span id="people-status"></span></div>';
    document.body.append(field);
    const get=s=>field.querySelector(s),posts=[];
    let shares=[],notifications=true,started=0,stopped=[],refuse="";
    const circles={circles:[{chatRoomId:"R1",roomName:"Trail group"}],invitations:[{chatRoomInviteId:"I1",chatRoomId:"R2",roomName:"Camp",invitedByName:"Test Friend"}]};
    const people=window.mapPeople({field,escape:s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]),
        render(){},focus(){},directions(){},
        panel(title,subtitle,actions,body){get(".content").innerHTML=title+" "+subtitle+actions+body;},
        button(id,icon,label,style){return '<button class="'+style+'" data-act="'+id+'" aria-label="'+label+'">'+label+'</button>';},
        host:{state:async()=>({signedIn:true,current:"circles-test",deviceMode:"choose"}),pushCheck:async()=>({permission:notifications}),pushCheckFix:async()=>{}},
        invoke:async(cmd,args)=>{
            if(cmd==="location_allow")return true;
            if(cmd==="location_share_start"){started++;return "started";}
            if(cmd==="location_share_stop"){stopped.push(args.shareId);return null;}
            return shares.map(s=>s.shareId);
        },
        request:async(url,options)=>{
            const key=url.split("/").pop().split("?")[0];
            if(key==="myCircles")return new Response(JSON.stringify(circles));
            if(key==="updateCircle"){posts.push(Object.fromEntries(options.body));return new Response(JSON.stringify({applied:true}));}
            if(key==="sharePeople")return new Response(JSON.stringify({people:[{value:"u2",label:"Test Friend"}]}));
            if(key==="locationShares")return new Response(JSON.stringify({locationShares:shares}));
            if(key==="shareTargets")return new Response(JSON.stringify({rooms:[{value:"R1",label:"Trail group"}],maxShareHours:24}));
            if(key==="createShare"){
                if(refuse)return new Response(JSON.stringify({errors:refuse}));
                const p=Object.fromEntries(options.body);
                shares=[{shareId:"S"+(started+1),role:"owner",thruDate:p.thruDate,audience:[{name:"Trail group"}]}];
                return new Response(JSON.stringify({applied:true,shareId:shares[0].shareId}));
            }
            if(key==="stopShare"){shares=[];return new Response(JSON.stringify({applied:true}));}
            throw Error("Unexpected request "+key);
        }});
    const ask=window.confirm;window.confirm=()=>true;
    try{
        localStorage.removeItem("map.people.paused.circles-test");localStorage.removeItem("map.people.sent.circles-test");
        await people.open();
        await people.handle("circles");
        assert.ok(field.textContent.includes("Trail group") && field.textContent.includes("From Test Friend"),field.textContent);
        get("#circle-new input").value="New walkers";
        get("#circle-new").requestSubmit();
        for(let i=0;i<50 && !posts.length;i++)await new Promise(requestAnimationFrame);
        assert.deepEqual(posts.shift(),{operation:"create",roomName:"New walkers"});
        await people.handle("accept-0");
        assert.deepEqual(posts.shift(),{operation:"accept",chatRoomInviteId:"I1"});
        await people.handle("cinvite-0");
        get("#circle-search input").value="Test";
        get("#circle-search").requestSubmit();
        for(let i=0;i<50 && !get('[data-act="person-cperson-0"]');i++)await new Promise(requestAnimationFrame);
        await people.handle("cperson-0");
        assert.deepEqual(posts.shift(),{operation:"invite",chatRoomId:"R1",invitee:"u2"});
        assert.ok(field.textContent.includes("Invitation sent to Test Friend."),field.textContent);
        await people.handle("leave-0");
        assert.deepEqual(posts.shift(),{operation:"leave",chatRoomId:"R1"});
        // Notifications off: no share is made, and the sheet says why with a way to fix it.
        notifications=false;
        await people.handle("choose");await people.handle("room-0");await people.handle("review");await people.handle("confirm");
        assert.equal(started,0);
        assert.ok(field.textContent.includes("Notifications are off for MR Map"),field.textContent);
        assert.ok(get('[data-act="person-notifications"]'));
        notifications=true;
        await people.handle("choose");await people.handle("room-0");await people.handle("review");await people.handle("confirm");
        assert.equal(started,1);
        assert.ok(get('[data-act="person-pause-0"]'),field.textContent);
        await people.handle("pause-0");
        assert.deepEqual(stopped,["S1"]);
        assert.ok(field.textContent.includes("Sharing paused. Nobody sees your location."),field.textContent);
        assert.ok(field.textContent.includes("Paused · nobody sees your location"),field.textContent);
        await people.handle("resume-0");
        assert.ok(field.textContent.includes("Review sharing"),field.textContent);
        await people.handle("confirm");
        assert.equal(started,2);
        assert.ok(!field.textContent.includes("Paused ·"),field.textContent);
        // Paused, then the circle left: the paused share goes, since it cannot resume
        await people.handle("pause-0");
        assert.ok(field.textContent.includes("Paused ·"),field.textContent);
        await people.handle("circles");
        await people.handle("leave-0");
        assert.deepEqual(posts.shift(),{operation:"leave",chatRoomId:"R1"});
        await people.handle("home");
        assert.ok(!field.textContent.includes("Paused ·"),field.textContent);
        // A share the server refuses says the server's reason
        refuse="Share with a room only when it is an invite-only room you are in";
        await people.handle("choose");await people.handle("room-0");await people.handle("review");await people.handle("confirm");
        assert.equal(started,2);
        assert.ok(field.textContent.includes(refuse),field.textContent);
    }finally{
        window.confirm=ask;
        localStorage.removeItem("map.people.paused.circles-test");localStorage.removeItem("map.people.sent.circles-test");
        people.leave();
        field.remove();
    }
});

test("Until I stop shares with no end, the friend sees the battery and the path, and kept positions show as waiting",async()=>{
    const field=document.createElement("main");
    field.id="field";
    field.innerHTML='<canvas></canvas><div id="people-pins"></div><div class="panel"><div class="content"></div><span id="people-status"></span></div>';
    document.body.append(field);
    const get=s=>field.querySelector(s);
    let own=null,payload=null;
    const peer={role:"viewer",shareId:"viewer",ownerName:"Friend",ongoing:true,latest:{latitude:0,longitude:0,ageSeconds:30,batteryLevel:64}};
    const path=[{latitude:0,longitude:0,observedDate:1},{latitude:0.001,longitude:0.001,observedDate:2},{latitude:0.002,longitude:0.001,observedDate:3}];
    const recorder=window.trackRecorder;
    window.trackRecorder={shareWaiting:async account=>account==="test"?{mine:3}:{}};
    try{
        const people=window.mapPeople({field,escape:String,render(){},focus(){},directions(){},
            panel(title,subtitle,actions,body){get(".content").innerHTML=title+" "+subtitle+actions+body;},
            button(id,icon,label,style){return '<button class="'+style+'" data-act="'+id+'" aria-label="'+label+'">'+label+'</button>';},
            host:{state:async()=>({signedIn:true,current:"test",deviceMode:"choose"})},
            invoke:async cmd=>cmd==="location_allow"?true:cmd==="location_share_start"?"started":[],
            request:async(url,options)=>{
                const key=url.split("/").pop().split("?")[0];
                const reply=data=>new Response(JSON.stringify(data));
                if(key==="locationShares")return reply({locationShares:[peer,...(own?[own]:[])]});
                if(key==="shareTargets")return reply({rooms:[],ongoingAllowed:true,trailMaxDays:30,maxShareHours:24});
                if(key==="sharePeople")return reply({people:[{value:"U1",label:"Sam"}]});
                if(key==="shareTrail")return reply({latest:peer.latest,trail:path,trailCount:3});
                if(key==="createShare"){
                    payload=Object.fromEntries(options.body);
                    own={shareId:"mine",role:"owner",audience:[{name:"Sam"}],ongoing:true,thruDate:Date.now()+86400000};
                    return reply({applied:true,shareId:"mine"});
                }
                throw Error("Unexpected request "+key);
            }});
        await people.open();
        assert.ok(field.textContent.includes("Battery 64%"),field.textContent);
        await people.handle("choose");
        const form=get("#person-search");
        form.querySelector("input").value="Sam";
        form.requestSubmit();
        await new Promise(resolve=>setTimeout(resolve,50));
        await people.handle("user-0");
        assert.ok(get('[data-act="person-min-0"]'),"Until I stop is offered");
        await people.handle("min-0");
        await people.handle("review");
        assert.ok(field.textContent.includes("Until you stop it"),field.textContent);
        assert.ok(field.textContent.includes("sent in order when the signal comes back"));
        await people.handle("confirm");
        assert.equal(payload.ongoing,"true");
        assert.equal(payload.thruDate,"");
        assert.equal(payload.keepTrail,"true");
        await people.open();
        assert.ok(field.textContent.includes("Until stopped"),field.textContent);
        assert.ok(field.textContent.includes("3 positions waiting to send"),field.textContent);
        await people.handle("view-0");
        await new Promise(resolve=>setTimeout(resolve,50));
        assert.ok(field.textContent.includes("Path: 3 positions"),field.textContent);
        people.draw((lat,lon)=>[10+lat*1000,10+lon*1000]);
        assert.equal(field.querySelectorAll(".friend-path polyline").length,1);
        people.leave();
    }finally{window.trackRecorder=recorder;field.remove();}
});
test("A share that ends leaves the friend's list at once, by the server's push",async()=>{
    const field=document.createElement("main");
    field.id="field";
    field.innerHTML='<canvas></canvas><div id="people-pins"></div><div class="panel"><div class="content"></div><span id="people-status"></span></div>';
    document.body.append(field);
    const get=s=>field.querySelector(s);
    let shares=[{role:"viewer",shareId:"s1",ownerName:"Friend",ongoing:true,latest:{latitude:0,longitude:0,ageSeconds:5}}];
    const sockets=[];
    try{
        const people=window.mapPeople({field,escape:String,render(){},focus(){},directions(){},
            panel(title,subtitle,actions,body){get(".content").innerHTML=title+" "+subtitle+actions+body;},
            button(id,icon,label,style){return '<button class="'+style+'" data-act="'+id+'" aria-label="'+label+'">'+label+'</button>';},
            host:{state:async()=>({signedIn:true,current:"test",deviceMode:"choose"}),
                socket(path){const s={path,sent:[],closed:false,send(t){this.sent.push(t);},close(){this.closed=true;}};sockets.push(s);return s;}},
            invoke:async()=>[],
            request:async url=>{
                const key=url.split("/").pop().split("?")[0];
                if(key==="locationShares")return new Response(JSON.stringify({locationShares:shares}));
                throw Error("Unexpected request "+key);
            }});
        await people.open();
        assert.ok(field.textContent.includes("Friend"),field.textContent);
        assert.equal(sockets.length,1);
        assert.equal(sockets[0].path,"/notws");
        sockets[0].onopen();
        assert.deepEqual(sockets[0].sent,["subscribe:locationShare:s1,MapAlert,MapAsk"]);
        shares=[];
        sockets[0].onmessage({data:JSON.stringify({topic:"locationShare:s1",message:{shareId:"s1",event:"ended"}})});
        for(let i=0;i<40 && field.textContent.includes("Friend");i++)await new Promise(resolve=>setTimeout(resolve,25));
        assert.ok(!field.textContent.includes("Friend"),field.textContent);
        assert.ok(sockets[0].closed,"no share left to follow: the socket closes");
        people.leave();
    }finally{field.remove();}
});
