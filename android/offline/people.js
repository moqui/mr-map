// The app's own map stays mounted. The host owns credentials, location permission,
// the native confirmation, reporting service and foreground notification.
window.mapPeople = ({field,panel,escape,button,render,focus,directions,host=window.moquiDesktop,
    invoke=(command,args)=>window.__TAURI_INTERNALS__.invoke(command,args),request=window.fetch.bind(window),
    toast=()=>{},here=()=>null,tripInfo=()=>null,sheet=()=>{},native=null,askWaitMs=8000})=>{
    const $=selector=>field.querySelector(selector);
    const label=share=>(share.purposeText==="SOS"?"SOS · ":"")+(share.ownerName||share.label||"Shared location");
    const audience=share=>(share.audience||[]).map(person=>person.name).filter(Boolean).join(", ")||"No current recipients";
    const time=end=>new Date(Number(end)).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit",hour12:window.mapClockHour12?.()});
    // SOS (sos.js): the armed share waits with no reader and no position, so it is not a share to list; an SOS share is
    // marked, for its owner and for the contacts who see it
    const armed=share=>/^SOS ready/.test(share?.purposeText||"");
    const isSos=share=>share?.purposeText==="SOS";
    const ends=share=>share.ongoing?"Until stopped":"Until "+time(share.thruDate);
    const live=share=>share.ongoing || Number(share.thruDate)>Date.now();
    const precision=approximate=>approximate?"Approximate · about 1 km":"Exact";
    // The sender's battery with their last position, when their phone gave it.
    const battery=share=>Number.isInteger(share?.latest?.batteryLevel)?" · Battery "+share.latest.batteryLevel+"%":"";
    const waitingText=n=>n>0?(n===1?"1 position waiting to send":n+" positions waiting to send"):"";
    const point=share=>share.latest && Number.isFinite(share.latest.latitude) && Number.isFinite(share.latest.longitude) &&
        Math.abs(share.latest.latitude)<=90 && Math.abs(share.latest.longitude)<=180;
    const age=share=>{
        if(!point(share))return "Waiting for a location";
        const seconds=Number(share.latest.ageSeconds)+(Date.now()-readAt)/1000;
        if(share.latest.ageSeconds==null || !Number.isFinite(seconds))return "Last position · age unknown";
        return seconds<60?"Updated within a minute":seconds<3600?Math.floor(seconds/60)+" min ago":Math.floor(seconds/3600)+" h ago";
    };
    const action=(id,icon,text,style="")=>button("person-"+id,icon,text.replaceAll('"',"&quot;"),style);
    const back=()=>action("home","arrow_back","People");
    let state={},mine=[],theirs=[],active=[],readAt=0,unknown=true,view="",generation=0,refreshId=0;
    let target=null,minutes=60,approx=false,end=0,saving=false,limit=24,rooms=[],users=[],termId=0,sent=null;
    let paused=[],circleData={circles:[],invitations:[]},circle=null,invitees=[];
    // ongoingOk: the server takes a share with no end (location@allow-ongoing); minutes 0 is "Until I stop".
    let ongoingOk=false,ongoing=false,trailDays=30,waiting={},trail=[];
    const show=(title,subtitle,actions="",body="")=>{
        panel(title,subtitle,actions,'<div class="people-sheet">'+body+'</div>');
        render();
    };
    // Device-key authentication and same-origin POST forwarding are provided by the shell.
    async function api(name,params,write=false){
        const data=new URLSearchParams(params||{});
        const opt={cache:"no-store",headers:{Accept:"application/json","X-Requested-With":"XMLHttpRequest"}};
        if(write){opt.method="POST";opt.body=data;}
        const res=await request("/apps/maps/Browse/"+name+(!write && data.size?"?"+data:""),opt);
        if(!res.ok || res.headers.get("X-Moqui-Offline"))throw Error("Sharing server unavailable");
        const answer=await res.json();
        if(!answer || answer.errors || (write && !answer.applied)){
            // the server's own reason, shown where a refusal is said
            const err=Error("Request refused"),said=answer?.errors;
            err.said=typeof said==="string"?said:Array.isArray(said)?said.join(" "):"";
            throw err;
        }
        return answer;
    }
    // The component's people search answers {people, invite} or {error:{code,message}}, so a refused or failed
    // search shows its reason. A server without the component (404) uses the Maps list.
    async function findPeople(term){
        const opt={cache:"no-store",headers:{Accept:"application/json","X-Requested-With":"XMLHttpRequest"}};
        let res;
        try{res=await request("/apps/Map/sharePeople?"+new URLSearchParams({term}),opt);}
        catch(_){return {error:"Could not reach the server. Check your connection."};}
        if(res.headers.get("X-Moqui-Offline"))return {error:"You are offline. Connect to find people."};
        if(res.status===404){
            try{const list=await api("shareUsers",{term});return {people:Array.isArray(list)?list:[],invite:{guestLink:true}};}
            catch(_){return {error:"Could not find people. Try again."};}
        }
        let answer=null;
        try{answer=await res.json();}catch(_){}
        if(res.ok && Array.isArray(answer?.people))return answer;
        const said=typeof answer?.error?.message==="string"?answer.error.message:"";
        if(res.status===401)return {error:said||"Your sign-in ended. Sign in again to find people.",signIn:true};
        if(res.status===403)return {error:said||"Your account cannot search for people. Ask your administrator for Maps access."};
        return {error:said||"Could not find people. Try again."};
    }
    function leave(){
        view="";generation++;termId++;users=[];target=null;sent=null;
        if(tripMode){tripMode=null;sheet(null);}
        field.classList.remove("people-open");$("#people-pins")?.replaceChildren();
        try{socket?.close();}catch(_){}
        socket=null;topics="";
    }
    function home(note=""){
        view="home";target=null;users=[];sent=null;
        const own=mine.filter(live);
        const status=unknown?"Sharing status unavailable":own.length?"Sharing with "+own.map(audience).join(", "):"Location private";
        let html=note?'<p role="status">'+escape(note)+'</p>':"";
        if(note===NOTIFICATIONS_OFF)html+=action("notifications","notifications","Turn on notifications");
        for(const [i,s] of mine.entries()){
            if(!live(s))continue;
            html+='<div class="share-line"><span>'+(isSos(s)?'<b class="friend-sos">SOS · </b>':"")+escape(audience(s))+'<small>'+escape(precision(s.approximate)+" · "+ends(s))+
                '</small><small>'+escape(active.includes(s.shareId)?"Sending from this phone":age(s))+'</small>'+
                (waiting[s.shareId]>0?'<small role="status">'+escape(waitingText(waiting[s.shareId]))+'</small>':"")+'</span>'+
                (s.keepTrail!==false?action("mhist-"+i,"history","History"):"")+(load("sent")[s.shareId]?action("pause-"+i,"pause","Pause"):"")+
                action("stop-"+i,"location_off","Stop","stop-share")+'</div>';
        }
        paused=pausedList();
        for(const [i,p] of paused.entries()){
            html+='<div class="share-line"><span>'+escape(p.label||"Paused share")+'<small>'+escape("Paused · nobody sees your location · "+
                precision(p.approx)+" · "+(p.ongoing?"until you stop it":"until "+time(p.end)))+'</small></span>'+
                action("resume-"+i,"play_arrow","Resume")+action("forget-"+i,"close","Remove")+'</div>';
        }
        const peers=theirs.filter(live);
        html+='<div class="eyebrow">Shared with me</div>';
        if(!peers.length)html+='<small>'+(unknown?"Refresh to check for updates.":"People who share with you will appear here.")+'</small>';
        for(const [i,s] of theirs.entries()){
            if(!live(s))continue;
            html+='<button class="item" data-act="person-view-'+i+'"><span class="person-avatar">'+escape((s.ownerName||s.label||"S").slice(0,1))+
                '</span><span'+(isSos(s)?' class="friend-sos"':"")+'>'+escape(label(s))+'<small>'+escape(age(s)+battery(s)+" · "+precision(s.approximate)+" · "+ends(s))+'</small>'+
                (trips[s.shareId]?'<small class="trip-line">'+escape(tripWords(trips[s.shareId]))+'</small>':"")+'</span></button>';
        }
        html+=action("home","refresh","Refresh")+action("circles","groups","Circles")+action("places","place","Places")+
            action("zones","shield","Privacy zones")+action("account","manage_accounts","Account")+
            (window.mapSos?'<button type="button" data-act="sos-open" aria-label="SOS">'+'<span class="icon" aria-hidden="true">sos</span>SOS</button>':"");
        show("People",status,action("choose","share_location","Share my location","primary"),html);
    }
    async function refresh(note=""){
        const token=++refreshId;
        try{waiting=await (window.trackRecorder?.shareWaiting?.(state.current)??{});}catch(_){waiting={};}
        if(token!==refreshId)return;
        try{
            const [json,sending]=await Promise.all([api("locationShares"),invoke("location_share_status",{}).catch(()=>[])]);
            if(token!==refreshId)return;
            if(!Array.isArray(json.locationShares))throw Error();
            if(!json.mineFailed)mine=json.locationShares.filter(s=>s.role==="owner" && live(s) && !armed(s));
            theirs=json.theirsFailed?[]:json.locationShares.filter(s=>s.role==="viewer" && live(s));
            readAt=Date.now();unknown=!!(json.failed||json.mineFailed||json.theirsFailed);
            active=Array.isArray(sending)?sending:[];
        }catch(_){
            if(token!==refreshId)return;
            unknown=true;theirs=[];
        }
        await moreAfterRefresh(token);
        if(token!==refreshId)return;
        render();
        if(view==="home")home(note);
        if(view==="detail"){
            const seen=theirs.find(s=>s.shareId===target?.shareId);
            if(seen)detail(seen,false);else home("That position is no longer available.");
        }
        listen();
    }
    // The server's pushes on the shares shown here (locationShare:<shareId>, as the Maps screens follow them): a share
    // that ends or leaves this person, a new end or a new position is read again at once, not at the next refresh.
    let socket=null,topics="",pushed=0;
    function listen(){
        const want=document.hidden||!state.signedIn?"":theirs.map(s=>"locationShare:"+s.shareId).sort().concat(["MapAlert","MapAsk"]).join(",");
        if(want===topics && (socket || !want))return;
        try{socket?.close();}catch(_){}
        socket=null;topics=want;
        if(!want || typeof host?.socket!=="function")return;
        let open;
        try{open=host.socket("/notws");}catch(_){return;}
        socket=open;
        open.onopen=()=>{try{open.send("subscribe:"+want);}catch(_){}};
        open.onmessage=event=>{
            let push=null;
            try{push=JSON.parse(event.data);}catch(_){return;}
            if(push?.topic==="MapAsk" || push?.topic==="MapAlert")return morePush(push);
            if(!String(push?.topic||"").startsWith("locationShare:"))return;
            clearTimeout(pushed);pushed=setTimeout(()=>{if(state.signedIn)refresh();},300);
        };
        open.onclose=()=>{if(socket===open){socket=null;topics="";}};
    }
    function account(message=""){
        view="account";
        const current=state.accounts?.find(a=>a.id===state.current);
        if(state.signedIn && state.current){
            return show("Account",current?.display||current?.username||"Signed in",back(),
                '<small>'+escape(current?.serverName||current?.server||"")+'</small>'+action("logout","logout","Sign out")+
                '<p role="status">'+escape(message)+'</p>');
        }
        const form='<form id="people-login">'+
            '<label>Server<input required name="server" autocomplete="url" autocapitalize="none" inputmode="url"></label>'+
            '<label>Username<input required name="username" autocomplete="username" autocapitalize="none"></label>'+
            '<label>Password<input required type="password" name="password" autocomplete="current-password"></label>'+
            '<label hidden>Verification code<input name="code" autocomplete="one-time-code"></label>'+
            '<label>Device<select name="deviceMode"><option value="personal">My device</option><option value="shared">Shared device</option></select></label>'+
            '<small>Offline maps and saved pins stay on this device after sign-out.</small>'+
            '<p role="status">'+escape(message)+'</p><button class="primary" type="submit">Sign in</button></form>';
        show("People","Sign in to share live locations. Your location stays private until you confirm.","",form);
        const login=$("#people-login");
        login.elements.server.value=current?.server||state.server||"";
        login.elements.username.value=current?.username||"";
        login.elements.deviceMode.value=current?.deviceMode||"personal";
        login.onsubmit=async e=>{
            e.preventDefault();
            const submit=login.querySelector("button"),status=login.querySelector("p");
            if(submit.disabled)return;
            submit.disabled=true;status.textContent="Signing in…";
            const input=Object.fromEntries(new FormData(login));
            input.server=input.server.trim();input.username=input.username.trim();
            if(state.deviceMode!=="choose")delete input.deviceMode;
            try{
                sessionStorage.setItem("map.return.people","yes");
                const answer=await host.signIn(input);
                if(answer?.status==="code"){
                    sessionStorage.removeItem("map.return.people");
                    const code=login.elements.code;
                    code.parentElement.hidden=false;code.required=true;code.value="";code.focus();
                    status.textContent=answer.text||"Enter your verification code.";
                }else if(answer?.status==="signed-in"){
                    login.reset();if(login.isConnected)open();
                }else throw Error();
            }catch(_){
                sessionStorage.removeItem("map.return.people");
                login.elements.password.value="";status.textContent="Could not sign in. Check the server and your credentials.";
            }finally{submit.disabled=false;}
        };
    }
    async function open(){
        field.classList.add("people-open");
        const id=++generation;view="loading";
        show("People","Checking your account…");
        try{
            const next=await host.state();
            if(id!==generation)return;
            if(!next.signedIn || next.current!==state.current){mine=[];theirs=[];active=[];unknown=true;refreshId++;}
            state=next;
            if(!state.signedIn || !state.current)return account();
            view="home";await refresh();
        }catch(_){if(id===generation)show("People","Could not open your account.",action("home","refresh","Retry"));}
    }
    async function choose(){
        const id=++generation;
        view="choose";target=null;users=[];rooms=[];
        const away=()=>tripMode?action("trip-cancel","arrow_back","Back to the drive"):back();
        show(tripMode?"Who sees your ETA?":"Who can see you?","Checking recipients…",away());
        try{
            const data=await api("shareTargets");
            if(id!==generation)return;
            limit=Number(data.maxShareHours)||24;
            ongoingOk=data.ongoingAllowed===true;trailDays=Number(data.trailMaxDays)||30;
            rooms=Array.isArray(data.rooms)?data.rooms:[];
            const choices=rooms.map((room,i)=>action("room-"+i,"groups",escape(room.label),"item")).join("");
            show(tripMode?"Who sees your ETA?":"Who can see you?",tripMode?"Choose one person or circle":"1 of 3 · Choose one person or circle",away(),
                '<form id="person-search"><input aria-label="Find a person" placeholder="Find a person" autocomplete="off" required minlength="2">'+
                '<button type="submit">Find</button></form><div id="person-results" aria-live="polite"></div>'+
                (choices?'<div class="eyebrow">Circles</div>'+choices:""));
            const form=$("#person-search");
            form.onsubmit=async e=>{
                e.preventDefault();
                const seq=++termId,term=form.querySelector("input").value.trim(),out=$("#person-results");
                if(term.length<2)return;
                out.textContent="Finding people…";
                const found=await findPeople(term);
                if(seq!==termId || !form.isConnected)return;
                users=Array.isArray(found.people)?found.people.filter(u=>u?.value):[];
                if(found.error){
                    out.innerHTML='<p role="alert">'+escape(found.error)+'</p>'+(found.signIn?action("account","manage_accounts","Account","item"):"");
                }else if(users.length){
                    out.innerHTML=users.map((u,i)=>action("user-"+i,"person",escape(u.label)+(u.note?" · "+escape(u.note):""),"item")).join("");
                }else{
                    out.innerHTML='<p>No account matches. Check the spelling, or invite the person.</p>'+
                        (found.invite?.guestLink?action("invite","person_add","Invite by email, text or link","item"):"");
                }
            };
        }catch(_){if(id===generation)home("Could not load recipients. Check your connection.");}
    }
    function duration(){
        view="duration";
        show("How long?","2 of 3 · "+target.label,action("choose","arrow_back","Change recipient"),
            '<div class="times">'+[15,60,480,1440].filter(m=>m<=limit*60).map(m=>
                '<button aria-pressed="'+(m===minutes)+'" data-act="person-min-'+m+'">'+(m===15?"15 min":m===60?"1 hour":m/60+" hours")+'</button>').join("")+
                (ongoingOk && !target.link?'<button aria-pressed="'+(minutes===0)+'" data-act="person-min-0">Until I stop</button>':"")+'</div>'+
            '<label class="approx"><input type="checkbox" '+(approx?"checked":"")+'> Approximate location · about 1 km</label>'+
            action("review","arrow_forward","Review","primary"));
        $(".approx input").onchange=e=>{approx=e.target.checked;};
    }
    // fixed: the end time of a paused share that resumes, else now plus the chosen duration
    function review(fixed=0){
        view="review";ongoing=!fixed && minutes===0 && ongoingOk && !target.link;
        end=ongoing?0:fixed||Date.now()+minutes*60000;
        show("Review sharing","3 of 3 · "+target.label,action("duration","arrow_back","Change"),
            '<p>'+escape(precision(approx)+" · "+(ongoing?"Until you stop it":"Until "+time(end)))+'</p>'+
            (target.room?"<p>Everyone in this circle, including future members, can see your location.</p>":"")+
            (target.link?"<p>Anyone with the link can see your location until it ends. Send it only to the person you invite.</p>":"")+
            (target.link?'<small>Android will ask before sending. Updates continue in the background until expiry or Stop. No trail is kept.</small>':
            '<small>Android will ask before sending. Updates continue in the background'+(ongoing?", also after a phone restart, until you tap Stop.":" until expiry or Stop.")+
            ' With no signal, positions are kept on this phone and sent in order when the signal comes back. '+
            'Your path is kept for '+escape(target.room?"the circle":"this person")+' for '+trailDays+' days after sharing ends.</small>')+
            action("confirm","share_location","Share my location","primary"));
    }
    // Shares started here ("sent") and paused shares ("paused"), per account, in this device's storage only.
    const store=name=>"map.people."+name+"."+(state.current||"");
    const load=name=>{try{const v=JSON.parse(localStorage.getItem(store(name))||"{}");return v && typeof v==="object"?v:{};}catch(_){return {};}};
    const save=(name,v)=>localStorage.setItem(store(name),JSON.stringify(v));
    function remember(shareId,settings){const sent=load("sent");sent[shareId]=settings;save("sent",sent);}
    function pausedList(){
        const paused=load("paused"),now=Date.now(),out=[];
        for(const [k,p] of Object.entries(paused))if(p?.ongoing || Number(p?.end)>now)out.push({key:k,...p});else delete paused[k];
        save("paused",paused);
        return out;
    }
    // Pause: the share ends on the server, so nobody sees the position. Resume shares again with the same
    // recipient, precision and end time, after the same review and Android confirmation.
    async function pause(share){
        const sent=load("sent"),settings=sent[share.shareId];
        await stop(share.shareId);
        delete sent[share.shareId];save("sent",sent);
        if(!settings)return false;
        const paused=load("paused");paused[share.shareId]={...settings,end:Number(share.thruDate)||settings.end};save("paused",paused);
        return true;
    }
    async function stop(id){
        await invoke("location_share_stop",{shareId:id}).catch(()=>{});
        await api("stopShare",{shareId:id},true);
    }
    const NOTIFICATIONS_OFF="Notifications are off for MR Map. Android shows a notification while your location is sent. Turn on notifications, then share again.";
    // The host's notification check: false only when Android says notifications are off.
    async function notificationsOff(){
        try{const s=await host?.pushCheck?.();return s?.permission===false;}catch(_){return false;}
    }
    async function confirmShare(){
        if(saving || view!=="review" || !target)return;
        const forever=ongoing;
        if(!forever && end<=Date.now())return duration();
        const id=generation,recipient=target;
        saving=true;
        const btn=$('[data-act="person-confirm"]');btn.disabled=true;
        let note="Location sharing did not start. Check that location and notifications are on for MR Map.",created,link=null;
        try{
            // Android shows a notification while the phone sends the location, so the share needs notifications on.
            if(await notificationsOff()){note=NOTIFICATIONS_OFF;return;}
            const allowed=await invoke("location_allow",{exact:!approx});
            if(!allowed || !btn.isConnected || id!==generation || (!forever && end<=Date.now()))return;
            const one=recipient.link?{audienceTypeEnumId:"LsaLink"}:
                recipient.room?{audienceTypeEnumId:"LsaChatRoom",chatRoomId:recipient.value}:
                {audienceTypeEnumId:"LsaUser",userId:recipient.value};
            const answer=await api("createShare",{audience:JSON.stringify([one]),thruDate:forever?"":String(end),
                precisionEnumId:approx?"LspApproximate":"LspExact",keepTrail:recipient.link?"false":"true",ongoing:String(forever),takeXmppLocation:"false"},true);
            created=answer.shareId;
            if(!created || !btn.isConnected || id!==generation || (recipient.link && !answer.linkUrl))throw Error();
            if(await invoke("location_share_start",{share:{shareId:created}})!=="started")throw Error();
            note="Sharing from this phone.";
            // Kept on this device so Pause can resume the same share: recipient, precision and end time.
            if(!recipient.link){
                remember(created,{one,label:recipient.label,room:!!recipient.room,value:recipient.value,approx,end,ongoing:forever});
                // a resumed share is no longer paused
                const all=load("paused");
                for(const [k,p] of Object.entries(all))if(p?.value===recipient.value && !!p.room===!!recipient.room)delete all[k];
                save("paused",all);
            }
            if(recipient.link)link={url:answer.linkUrl,pathOnly:!!answer.linkPathOnly,end};
        }catch(err){
            if(err?.said)note=err.said;
            if(created)try{await stop(created);}catch(_){note="Could not confirm cancellation. Check the active share and tap Stop.";}
        }finally{
            saving=false;
            if(id===generation && btn.isConnected){if(link)invitation(link);else home(note);}
            await refresh(note);
        }
    }
    // The guest link of a share is answered once. The person sends it by email, text message or any app.
    function invitation(link,backAct=null){
        view="link";sent=link;
        const text="See my location until "+time(link.end)+": "+link.url;
        const mail="mailto:?subject="+encodeURIComponent("My location")+"&body="+encodeURIComponent(text);
        const sms="sms:?body="+encodeURIComponent(text);
        show("Send the invitation","Sharing until "+time(link.end),backAct?action(backAct,"arrow_back","Back to the drive"):back(),
            '<p>Send this link to the person you invite. Anyone with it can see your location until '+escape(time(link.end))+'.</p>'+
            '<input readonly aria-label="Guest link" value="'+escape(link.url).replaceAll('"',"&quot;")+'">'+
            (link.pathOnly?"<small>This server has no web address set. Add your server address before the link.</small>":"")+
            '<small>Copy the link now. The app cannot show it again. Tap Stop in People to end it.</small>'+
            (navigator.share?action("send","share","Send link","primary"):"")+
            '<a class="item" href="'+escape(mail)+'">Email</a><a class="item" href="'+escape(sms)+'">Text message</a>'+
            action("copy","content_copy","Copy link","item")+'<p role="status"></p>');
    }
    async function pass(how){
        if(!sent)return;
        const status=$('.people-sheet [role="status"]');
        try{
            if(how==="send")await navigator.share({title:"My location",text:"See my location until "+time(sent.end),url:sent.url});
            else{await navigator.clipboard.writeText(sent.url);if(status)status.textContent="Link copied.";}
        }catch(_){
            if(how==="copy"){const input=$('.people-sheet input');input?.select();if(status)status.textContent="Select the link and copy it.";}
        }
    }
    function detail(share,center=true){
        if(target?.shareId!==share.shareId)trail=[];
        target=share;view="detail";
        if(center && point(share))focus(share.latest.latitude,share.latest.longitude);
        // an SOS that reached this person: seen, for its owner's screen
        if(center && isSos(share))request("/apps/Map/sosSeen",{method:"POST",cache:"no-store",body:new URLSearchParams({shareId:share.shareId}),
            headers:{Accept:"application/json","X-Requested-With":"XMLHttpRequest"}}).catch(()=>{});
        const t=trips[share.shareId],asked=asks[share.shareId];
        show(label(share),age(share)+battery(share)+" · "+precision(share.approximate)+" · "+ends(share),
            (point(share)?action("directions","directions_walk","Directions","primary"):"")+back(),
            (t?'<p class="trip-line">'+escape(tripWords(t))+'</p>':"")+
            (trail.length>1?'<small>Path: '+trail.length+' positions since '+escape(time(trail[0].observedDate))+'</small>':"")+
            action("ask","my_location","Ask for location now","item")+(asked?'<p role="status">'+escape(askText(asked))+'</p>':"")+
            (share.keepTrail!==false?action("hist","history","History","item"):""));
        loadTrail(share);
    }
    // The path the person shared (their kept trail, the newest 1,000 positions), drawn on the map in time order.
    async function loadTrail(share){
        const id=share.shareId;
        let res,answer=null;
        try{res=await request("/apps/Map/shareTrail?"+new URLSearchParams({shareId:id}),{cache:"no-store",headers:{Accept:"application/json","X-Requested-With":"XMLHttpRequest"}});
            answer=res.ok?await res.json():null;}catch(_){return;}
        if(view!=="detail" || target?.shareId!==id || !Array.isArray(answer?.trail))return;
        const next=answer.trail.filter(p=>Number.isFinite(p?.latitude) && Number.isFinite(p?.longitude));
        const changed=next.length!==trail.length || next.at(-1)?.observedDate!==trail.at(-1)?.observedDate;
        trail=next;
        if(changed){render();detail(target,false);}
    }
    // Circles: the component's myCircles and updateCircle answer JSON, or {error:{code,message}} with the reason.
    async function circleCall(name,params,write=false){
        const data=new URLSearchParams(params||{});
        const opt={cache:"no-store",headers:{Accept:"application/json","X-Requested-With":"XMLHttpRequest"}};
        if(write){opt.method="POST";opt.body=data;}
        let res;
        try{res=await request("/apps/Map/"+name+(!write && data.size?"?"+data:""),opt);}
        catch(_){return {error:"Could not reach the server. Check your connection."};}
        if(res.headers.get("X-Moqui-Offline"))return {error:"You are offline. Connect to change your circles."};
        if(res.status===404)return {error:"This server has no circles."};
        let answer=null;
        try{answer=await res.json();}catch(_){}
        if(res.ok && answer && !answer.error)return answer;
        return {error:(typeof answer?.error?.message==="string" && answer.error.message)||"Could not change your circles. Try again."};
    }
    async function circles(note=""){
        const id=++generation;
        view="circles";circle=null;invitees=[];
        show("Circles","Loading your circles…",back());
        const found=await circleCall("myCircles");
        if(id!==generation)return;
        if(found.error)return show("Circles",found.error,back()+action("circles","refresh","Retry"));
        circleData={circles:Array.isArray(found.circles)?found.circles:[],invitations:Array.isArray(found.invitations)?found.invitations:[]};
        let html=note?'<p role="status">'+escape(note)+'</p>':"";
        if(circleData.invitations.length){
            html+='<div class="eyebrow">Invitations</div>';
            for(const [i,v] of circleData.invitations.entries())
                html+='<div class="share-line"><span>'+escape(v.roomName||"Circle")+'<small>'+escape("From "+(v.invitedByName||"a member"))+
                    '</small></span>'+action("accept-"+i,"check","Accept")+action("decline-"+i,"close","Decline")+'</div>';
        }
        html+='<div class="eyebrow">Your circles</div>';
        if(!circleData.circles.length)html+='<small>You are in no circle yet.</small>';
        for(const [i,c] of circleData.circles.entries())
            html+='<div class="share-line"><span>'+escape(c.roomName||"Circle")+'</span>'+
                action("cinvite-"+i,"person_add","Invite")+action("leave-"+i,"logout","Leave")+'</div>';
        html+='<form id="circle-new"><input aria-label="New circle name" placeholder="New circle name" required maxlength="100">'+
            '<button type="submit">Create</button></form>'+
            '<small>Joining a circle keeps your location private. If you share with a circle, members who join later can see it too.</small>';
        const count=circleData.circles.length;
        show("Circles",count===1?"1 circle":count+" circles",back(),html);
        $("#circle-new").onsubmit=async e=>{
            e.preventDefault();
            const name=e.target.querySelector("input").value.trim();
            if(!name)return;
            const done=await circleCall("updateCircle",{operation:"create",roomName:name},true);
            circles(done.error||"Circle created.");
        };
    }
    function circleInvite(c){
        view="circle-invite";circle=c;invitees=[];
        show("Invite to "+(c.roomName||"circle"),"Find a person",action("circles","arrow_back","Circles"),
            '<form id="circle-search"><input aria-label="Find a person" placeholder="Find a person" autocomplete="off" required minlength="2">'+
            '<button type="submit">Find</button></form><div id="circle-results" aria-live="polite"></div>');
        const form=$("#circle-search");
        form.onsubmit=async e=>{
            e.preventDefault();
            const seq=++termId,term=form.querySelector("input").value.trim(),out=$("#circle-results");
            if(term.length<2)return;
            out.textContent="Finding people…";
            const found=await findPeople(term);
            if(seq!==termId || !form.isConnected)return;
            invitees=Array.isArray(found.people)?found.people.filter(u=>u?.value):[];
            out.innerHTML=found.error?'<p role="alert">'+escape(found.error)+'</p>':invitees.length?
                invitees.map((u,i)=>action("cperson-"+i,"person",escape(u.label),"item")).join(""):
                '<p>No account matches. Check the spelling.</p>';
        };
    }
    async function handle(key){
        if(key==="home")return open();
        if(key==="account")return account();
        if(key==="logout"){
            try{await host.signOut(false);mine=[];theirs=[];active=[];refreshId++;state={};render();}
            catch(_){account("Could not sign out. Try again.");}
            return;
        }
        if(key==="choose")return choose();
        if(key==="notifications"){
            try{await host.pushCheckFix("notifications");}catch(_){home("Open Android Settings, then Apps, MR Map, Notifications, and turn them on.");}
            return;
        }
        if(key==="invite"){
            target={value:"link",label:"Guest link",link:true};minutes=Math.min(limit*60,60);approx=false;
            return tripMode?tripReview():duration();
        }
        if((key==="send" || key==="copy") && view==="link")return pass(key);
        const [type,i]=key.split("-");
        if(key==="circles")return circles();
        if((type==="accept" || type==="decline") && circleData.invitations[i]){
            const done=await circleCall("updateCircle",{operation:type,chatRoomInviteId:circleData.invitations[i].chatRoomInviteId},true);
            return circles(done.error||(type==="accept"?"You joined the circle. Your location stays private until you share.":"Invitation declined."));
        }
        if(type==="leave" && circleData.circles[i]){
            const c=circleData.circles[i];
            if(!confirm("Leave "+(c.roomName||"this circle")+"? You stop seeing its members' locations."))return;
            const done=await circleCall("updateCircle",{operation:"leave",chatRoomId:c.chatRoomId},true);
            if(!done.error){
                // a paused share with the circle cannot resume once you left it
                const all=load("paused");
                for(const [k,p] of Object.entries(all))if(p?.room && p.value===c.chatRoomId)delete all[k];
                save("paused",all);
            }
            return circles(done.error||"You left the circle.");
        }
        if(type==="cinvite" && circleData.circles[i])return circleInvite(circleData.circles[i]);
        const more=await moreHandle(key,type,i);
        if(more!==undefined)return more;
        if(type==="cperson" && invitees[i] && circle){
            const done=await circleCall("updateCircle",{operation:"invite",chatRoomId:circle.chatRoomId,invitee:invitees[i].value},true);
            return circles(done.error||"Invitation sent to "+invitees[i].label+".");
        }
        if(type==="pause" && mine[i]){
            try{const kept=await pause(mine[i]);return refresh(kept?"Sharing paused. Nobody sees your location.":"Sharing stopped.");}
            catch(_){return home("Could not confirm Pause. Reconnect and try again.");}
        }
        if(type==="forget" && paused[i]){
            const all=load("paused");delete all[paused[i].key];save("paused",all);return home("Paused share removed.");
        }
        if(type==="resume" && paused[i]){
            const p=paused[i];
            if(!p.ongoing && Number(p.end)<=Date.now())return home("That share has ended.");
            target={value:p.value,label:p.label,room:p.room};approx=!!p.approx;
            if(p.ongoing){minutes=0;return review();}
            return review(Number(p.end));
        }
        if(type==="stop" && mine[i]){
            const id=mine[i].shareId;
            try{await stop(id);return refresh("Sharing stopped.");}
            catch(_){return home("Could not confirm Stop. Reconnect and try again.");}
        }
        if(type==="view" && theirs[i] && live(theirs[i]))return detail(theirs[i]);
        if(type==="room" || type==="user"){
            const choice=(type==="room"?rooms:users)[i];
            if(!choice?.value)return;
            target={...choice,room:type==="room"};minutes=Math.min(limit*60,60);approx=false;
            return tripMode?tripReview():duration();
        }
        if(!target)return;
        if(key==="directions" && point(target) && live(target))return directions(target.latest.latitude,target.latest.longitude,label(target));
        if(type==="min" && ([15,60,480,1440].includes(+i) && +i<=limit*60 || +i===0 && ongoingOk)){minutes=+i;return duration();}
        if(key==="duration")return duration();
        if(key==="review" && view==="duration")return review();
        if(key==="confirm")return confirmShare();
    }

    // ----- More for shared locations (Share.js on the server, MapShareMore.kt on the phone): history, places and their
    // alerts, privacy zones, "ask for location now" and the ETA share of a drive. Each server call answers JSON or
    // {error:{code,message}} with the reason, shown where it is asked.
    let hist={share:null,day:0,data:null},placeData={places:[],alerts:[]},zoneList=[],asks={},trips={},answered=new Set();
    let tripMode=null,trip=null,zonesFor="";
    const DAY=86400000;
    const shareNative=()=>native||window.mapShareNative;
    const post=message=>{try{shareNative()?.postMessage(JSON.stringify(message));return !!shareNative();}catch(_){return false;}};
    const clock=t=>new Date(Number(t)).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit",hour12:window.mapClockHour12?.()});
    const dayStart=offset=>{const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-offset);return d.getTime();};
    const dayName=offset=>offset===0?"Today":offset===1?"Yesterday":new Date(dayStart(offset)).toLocaleDateString(undefined,{weekday:"short",month:"short",day:"numeric"});
    const km=m=>m>=1000?(m/1000).toFixed(1)+" km":Math.round(m)+" m";
    const tripWords=t=>t.arrived?"Arrived at "+t.destinationName:"To "+t.destinationName+" · arrives about "+clock(t.etaDate)+
        (Number.isFinite(t.remainingMeters)&&t.remainingMeters>0?" · "+km(t.remainingMeters)+" left":"");
    async function mapCall(name,params,write=false){
        const data=new URLSearchParams(params||{});
        const opt={cache:"no-store",headers:{Accept:"application/json","X-Requested-With":"XMLHttpRequest"}};
        if(write){opt.method="POST";opt.body=data;}
        let res;
        try{res=await request("/apps/Map/"+name+(!write && data.size?"?"+data:""),opt);}
        catch(_){return {error:"Could not reach the server. Check your connection."};}
        if(res.headers.get("X-Moqui-Offline"))return {error:"You are offline. Connect and try again."};
        if(res.status===404 && !res.headers.get("content-type")?.includes("json"))return {error:"This server does not have this feature yet."};
        let answer=null;
        try{answer=await res.json();}catch(_){}
        if(res.ok && answer && !answer.error)return answer;
        return {error:(typeof answer?.error?.message==="string" && answer.error.message)||"Could not reach the server. Try again.",code:answer?.error?.code};
    }
    // After each refresh: the trips of the shares shown, the asks of my shares, and my privacy zones on this phone.
    async function moreAfterRefresh(token){
        const going=theirs.filter(s=>/^On the way to /.test(s.purposeText||"")).map(s=>s.shareId);
        const work=[];
        if(going.length)work.push(mapCall("trips",{shareIds:going.join(",")}).then(out=>{
            if(token!==refreshId || !Array.isArray(out.trips))return;
            trips={};for(const t of out.trips)trips[t.shareId]=t;
        }));else trips={};
        if(mine.some(live))work.push(mapCall("myAsks").then(out=>{if(Array.isArray(out.asks))answerAsks(out.asks);}));
        if(state.current && zonesFor!==state.current)work.push(mapCall("privacyZones").then(out=>{
            if(Array.isArray(out.zones)){zonesFor=state.current;syncZones(out.zones);}
        }));
        await Promise.all(work).catch(()=>{});
    }
    function morePush(push){
        const m=push.message||{};
        if(push.topic==="MapAsk")return answerAsks([{askId:m.askId,shareId:m.shareId,askerName:m.askerName}]);
        toast(push.title||m.title||"Shared location alert");
        clearTimeout(pushed);pushed=setTimeout(()=>{if(state.signedIn)refresh();},300);
    }
    // Ask: answered by this phone when the share is sent from here (a fresh fix now), else by the next report.
    function answerAsks(list){
        for(const a of list){
            if(!a?.askId || answered.has(a.askId))continue;
            answered.add(a.askId);
            const here=active.includes(a.shareId) && post({type:"fixNow",account:state.current||"",shareIds:[a.shareId]});
            toast((a.askerName||"A friend")+" asked where you are. "+(here?"Your phone sends a new position.":"It is sent with your next position."));
        }
    }
    const askText=a=>a.state==="error"?a.text:a.state==="asked"?"Asked at "+clock(a.askedDate)+" · waiting for a new position":
        a.state==="answered"?"Answered · the position above is new":a.state==="noAnswer"?"No answer in 10 min. Their phone may be off or offline.":
        a.state==="notShared"?"They no longer share with you.":"";
    async function askNow(share){
        const out=await mapCall("askLocation",{shareId:share.shareId},true);
        const a=asks[share.shareId]=out.error?{state:"error",text:out.error}:{askId:out.askId,state:out.state,askedDate:out.askedDate};
        if(view==="detail" && target?.shareId===share.shareId)detail(target,false);
        waitAsk(share.shareId,a);
    }
    function waitAsk(shareId,a){
        if(a.state!=="asked")return;
        a.timer=setTimeout(async()=>{
            if(asks[shareId]!==a)return;
            const out=await mapCall("askStatus",{askId:a.askId});
            if(asks[shareId]!==a)return;
            if(!out.error)a.state=out.state;
            if(a.state==="answered")await refresh();
            else if(view==="detail" && target?.shareId===shareId)detail(target,false);
            waitAsk(shareId,a);
        },askWaitMs);
    }
    // History: a day of the path, its stops with their times; only what the share lets this person see.
    async function history(share,day=0){
        const id=++generation;view="history";hist={share,day,data:null};
        const who=share.role==="owner"?"Your path":label(share);
        const from=Number(share.fromDate)||Date.now();
        const days=Math.max(0,Math.min(6,Math.round((dayStart(0)-new Date(from).setHours(0,0,0,0))/DAY)));
        const chips='<div class="times">'+Array.from({length:days+1},(_,i)=>'<button aria-pressed="'+(i===day)+'" data-act="person-hday-'+i+'">'+
            escape(dayName(i))+'</button>').join("")+'</div>';
        show("History",who+" · "+dayName(day),back(),chips+"<p>Loading…</p>");
        const out=await mapCall("shareHistory",{shareId:share.shareId,fromMillis:dayStart(day),thruMillis:day?dayStart(day-1):Date.now()});
        if(id!==generation)return;
        if(out.error)return show("History",out.error,back(),chips);
        hist.data=out;
        const pts=out.points||[],stops=out.stops||[];
        let body=chips;
        if(out.noTrail)body+="<p>No path is kept for this share.</p>";
        else if(!pts.length)body+="<p>No positions on this day.</p>";
        else{
            body+='<p>'+escape(clock(pts[0].observedDate)+" – "+clock(pts.at(-1).observedDate)+" · "+km(out.distanceMeters)+" · "+out.count+" positions")+'</p>'+
                '<div class="eyebrow">Stops</div>'+(stops.length?stops.map((s,i)=>action("hstop-"+i,"place",escape(clock(s.fromDate)+" – "+clock(s.thruDate)+" · "+s.minutes+" min"),"item")).join(""):
                "<small>No stop of 5 min or more.</small>");
            const last=pts.at(-1);focus(last.latitude,last.longitude);
        }
        show("History",who+" · "+dayName(day),back(),body+"<small>Only the time the person shared with you shows.</small>");
    }
    // Places of my circles, with the alerts of the last 7 days; a place is added at the map center.
    async function placesView(note=""){
        const id=++generation;view="places";
        show("Places","Loading…",back());
        const [out,found]=await Promise.all([mapCall("sharePlaces"),circleCall("myCircles")]);
        if(id!==generation)return;
        if(out.error)return show("Places",out.error,back()+action("places","refresh","Retry"));
        placeData={places:Array.isArray(out.places)?out.places:[],alerts:Array.isArray(out.alerts)?out.alerts:[]};
        if(Array.isArray(found.circles))circleData={...circleData,circles:found.circles};
        let html=note?'<p role="status">'+escape(note)+'</p>':"";
        const rooms=circleData.circles;
        if(!rooms.length)html+="<p>Places belong to a circle. Create or join a circle first.</p>"+action("circles","groups","Circles","item");
        for(const c of rooms){
            html+='<div class="eyebrow">'+escape(c.roomName||"Circle")+'</div>';
            const list=placeData.places.map((p,i)=>[p,i]).filter(([p])=>p.chatRoomId===c.chatRoomId);
            if(!list.length)html+="<small>No places yet.</small>";
            for(const [p,i] of list)html+='<div class="share-line"><span>'+escape(p.name)+'<small>'+escape(p.radiusMeters+" m")+'</small></span>'+
                action("pshow-"+i,"center_focus_strong","Show")+action("pdel-"+i,"delete","Delete")+'</div>';
        }
        if(rooms.length)html+='<form id="place-new"><label>Circle<select name="room">'+rooms.map((c,i)=>'<option value="'+i+'">'+escape(c.roomName||"Circle")+'</option>').join("")+
            '</select></label><input name="name" aria-label="Place name" placeholder="Place name" required maxlength="80">'+
            '<label>Radius<select name="radius"><option value="100">100 m</option><option value="150" selected>150 m</option><option value="300">300 m</option><option value="500">500 m</option></select></label>'+
            '<button type="submit">Add at the map center</button></form>'+
            "<small>When a member who shares with the circle arrives at or leaves a place, the other members get an alert. Two positions in a row must agree, so GPS jitter sends none. A phone at 15 % battery also sends one alert.</small>";
        html+='<div class="eyebrow">Recent alerts</div>'+(placeData.alerts.length?placeData.alerts.map(a=>'<small>'+escape((a.mine?"You":a.userName||"A member")+" "+
            (a.eventType==="arrived"?"arrived at "+a.placeName:a.eventType==="left"?"left "+a.placeName:"had a low battery"+(Number.isFinite(a.batteryLevel)?" ("+a.batteryLevel+" %)":""))+" · "+time(a.observedDate))+'</small>').join(""):"<small>No alerts in the last 7 days.</small>");
        show("Places",placeData.places.length===1?"1 place":placeData.places.length+" places",back(),html);
        render();
        const form=$("#place-new");
        if(form)form.onsubmit=async e=>{
            e.preventDefault();
            const c=here(),room=rooms[Number(form.elements.room.value)];
            if(!c || !room)return placesView("Move the map so its center is the place, then add it.");
            const done=await mapCall("sharePlaceStore",{operation:"create",chatRoomId:room.chatRoomId,name:form.elements.name.value.trim(),
                latitude:c[0],longitude:c[1],radiusMeters:form.elements.radius.value},true);
            placesView(done.error||"Place added.");
        };
    }
    // Privacy zones: kept on the server and on this phone, which applies them before a position leaves it.
    function syncZones(list){
        zoneList=list;
        post({type:"zones",account:state.current||"",zones:list.map(z=>({latitude:z.latitude,longitude:z.longitude,radiusMeters:z.radiusMeters,
            shownLatitude:z.shownLatitude,shownLongitude:z.shownLongitude,shownAccuracy:z.shownAccuracy}))});
    }
    async function zonesView(note=""){
        const id=++generation;view="zones";
        show("Privacy zones","Loading…",back());
        const out=await mapCall("privacyZones");
        if(id!==generation)return;
        if(out.error)return show("Privacy zones",out.error,back()+action("zones","refresh","Retry"));
        zonesFor=state.current||"";syncZones(Array.isArray(out.zones)?out.zones:[]);
        let html=note?'<p role="status">'+escape(note)+'</p>':"";
        html+="<p>In a privacy zone, people who see your location get one point somewhere in the zone, never where you are. SOS always sends your exact position.</p>";
        if(!zoneList.length)html+="<small>No zones yet.</small>";
        for(const [i,z] of zoneList.entries())html+='<div class="share-line"><span>'+escape(z.name)+'<small>'+escape(z.radiusMeters+" m")+'</small></span>'+
            action("zshow-"+i,"center_focus_strong","Show")+action("zdel-"+i,"delete","Delete")+'</div>';
        html+='<form id="zone-new"><input name="name" aria-label="Zone name" placeholder="Zone name, such as Home" required maxlength="80">'+
            '<label>Radius<select name="radius"><option value="200">200 m</option><option value="300" selected>300 m</option><option value="500">500 m</option><option value="1000">1 km</option></select></label>'+
            '<button type="submit">Add at the map center</button></form><small>Your phone and the server both apply your zones.</small>';
        show("Privacy zones",zoneList.length===1?"1 zone":zoneList.length+" zones",back(),html);
        render();
        $("#zone-new").onsubmit=async e=>{
            e.preventDefault();
            const c=here(),form=e.target;
            if(!c)return zonesView("Move the map so its center is the zone, then add it.");
            const done=await mapCall("privacyZoneStore",{name:form.elements.name.value.trim(),latitude:c[0],longitude:c[1],radiusMeters:form.elements.radius.value},true);
            zonesView(done.error||"Zone added. Your shared position is hidden there.");
        };
    }
    // The ETA of a drive: who sees it, then the same Android question as a share; updated as the drive goes.
    const tripKey=()=>store("trip");
    function loadTrip(){try{trip=JSON.parse(localStorage.getItem(tripKey())||"null");}catch(_){trip=null;}}
    async function tripChoose(){
        const info=tripInfo();
        if(!info)return toast("Start a drive to share your ETA.");
        if(trip)return toast("Your ETA is already shared with "+(trip.label||"a person")+".");
        try{state=await host.state();}catch(_){}
        if(!state.signedIn)return toast("Sign in in People to share your ETA.");
        tripMode=info;sheet("people");
        return choose();
    }
    function tripReview(){
        view="trip-review";
        show("Share ETA",target.label,action("choose","arrow_back","Change"),
            '<p>'+escape("To "+tripMode.name+" · arrives about "+clock(tripMode.eta))+'</p>'+
            '<p>'+escape(target.label+" sees your position, your route and your arrival time until you arrive.")+'</p>'+
            (target.link?"":'<label class="approx"><input type="checkbox" id="trip-link"> Also make a link for a person with no account</label>')+
            "<small>Android asks before sending. The ETA share ends when you arrive or tap Exit.</small>"+
            action("trip-go","share_location","Share ETA","primary")+action("trip-cancel","close","Cancel"));
    }
    async function tripConfirm(){
        if(saving || view!=="trip-review" || !target || !tripMode)return;
        saving=true;
        let note="ETA sharing did not start. Check that location and notifications are on for MR Map.",created=null,link=null;
        try{
            if(await notificationsOff()){note=NOTIFICATIONS_OFF;return;}
            if(!await invoke("location_allow",{exact:true}))return;
            const info=tripInfo()||tripMode;
            const one=target.link?null:target.room?{audienceTypeEnumId:"LsaChatRoom",chatRoomId:target.value}:{audienceTypeEnumId:"LsaUser",userId:target.value};
            const out=await mapCall("tripStart",{audience:JSON.stringify(one?[one]:[]),link:String(!!target.link || !!$("#trip-link")?.checked),
                destinationName:info.name,latitude:info.lat,longitude:info.lon,etaMillis:Math.round(info.eta),remainingMeters:Math.round(info.metres||0),
                route:JSON.stringify(info.route||[])},true);
            if(out.error){note=out.error;return;}
            created=out.shareId;
            if(await invoke("location_share_start",{share:{shareId:created}})!=="started")throw Error();
            trip={shareId:created,label:target.label,eta:info.eta,sentAt:Date.now()};
            localStorage.setItem(tripKey(),JSON.stringify(trip));
            note="Sharing your ETA with "+target.label+".";
            if(out.linkUrl)link={url:out.linkUrl,pathOnly:!/^https?:/.test(out.linkUrl),end:info.eta};
        }catch(_){
            if(created)await mapCall("tripEnd",{shareId:created,arrived:"false"},true);
        }finally{
            saving=false;
            toast(note);
            if(link)invitation(link,"trip-done");
            else{tripMode=null;leave();sheet(null);}
        }
    }
    function tripUpdate(info){
        if(!trip || !info || !Number.isFinite(info.eta))return;
        const now=Date.now();
        if(now-trip.sentAt<60000 && Math.abs(info.eta-trip.eta)<120000)return;
        trip.sentAt=now;trip.eta=info.eta;
        localStorage.setItem(tripKey(),JSON.stringify(trip));
        const t=trip;
        mapCall("tripUpdate",{shareId:t.shareId,etaMillis:Math.round(info.eta),remainingMeters:Math.round(info.metres||0)},true).then(out=>{
            if(out.code==="notFound" && trip===t){trip=null;localStorage.removeItem(tripKey());}
        });
    }
    async function tripEnd(arrived){
        if(!trip)return;
        const t=trip;trip=null;localStorage.removeItem(tripKey());
        await invoke("location_share_stop",{shareId:t.shareId}).catch(()=>{});
        await mapCall("tripEnd",{shareId:t.shareId,arrived:String(!!arrived)},true);
        toast(arrived?"You arrived. ETA sharing ended.":"ETA sharing ended.");
    }
    async function moreHandle(key,type,i){
        if(key==="places")return placesView();
        if(key==="zones")return zonesView();
        if(key==="trip")return tripChoose();
        if(key==="trip-go")return tripConfirm();
        if(key==="trip-cancel" || key==="trip-done"){tripMode=null;leave();sheet(null);return null;}
        if(type==="mhist" && mine[i])return history({...mine[i],role:"owner"});
        if(key==="hist" && target)return history(target);
        if(type==="hday" && hist.share)return history(hist.share,Number(i));
        if(type==="hstop" && hist.data?.stops?.[i]){const s=hist.data.stops[i];focus(s.latitude,s.longitude);return null;}
        if(key==="ask" && target && view==="detail")return askNow(target);
        if(type==="pdel" && placeData.places[i]){
            const done=await mapCall("sharePlaceStore",{operation:"delete",placeId:placeData.places[i].placeId},true);
            return placesView(done.error||"Place deleted.");
        }
        if(type==="pshow" && placeData.places[i]){const p=placeData.places[i];focus(p.latitude,p.longitude);return null;}
        if(type==="zdel" && zoneList[i]){
            const done=await mapCall("privacyZoneStore",{operation:"delete",zoneId:zoneList[i].zoneId},true);
            return zonesView(done.error||"Zone deleted.");
        }
        if(type==="zshow" && zoneList[i]){const z=zoneList[i];focus(z.latitude,z.longitude);return null;}
        return undefined;
    }
    // The map: a day's path and stops, a trip's route and destination, the rings of places and zones.
    function moreDraw(pixel,pins){
        const svg=()=>{const el=document.createElementNS("http://www.w3.org/2000/svg","svg");el.setAttribute("class","friend-path");
            el.setAttribute("width",field.clientWidth);el.setAttribute("height",field.clientHeight);pins.append(el);return el;};
        const line=(el,points,cls)=>{const l=document.createElementNS("http://www.w3.org/2000/svg","polyline");l.setAttribute("class",cls);
            l.setAttribute("points",points.map(([lat,lon])=>pixel(lat,lon).map(v=>v.toFixed(1)).join(",")).join(" "));el.append(l);};
        const ring=(el,lat,lon,metres,cls)=>{const [x,y]=pixel(lat,lon),[,y2]=pixel(lat+metres/111320,lon);
            const c=document.createElementNS("http://www.w3.org/2000/svg","circle");c.setAttribute("class",cls);
            c.setAttribute("cx",x.toFixed(1));c.setAttribute("cy",y.toFixed(1));c.setAttribute("r",Math.max(4,Math.abs(y-y2)).toFixed(1));el.append(c);};
        if(view==="history" && hist.data?.points?.length){
            const el=svg();
            if(hist.data.points.length>1)line(el,hist.data.points.map(p=>[p.latitude,p.longitude]),"history-path");
            for(const s of hist.data.stops||[])ring(el,s.latitude,s.longitude,25,"stop-dot");
        }
        if(view==="detail" && trips[target?.shareId]?.route?.length>1){
            const t=trips[target.shareId],el=svg();
            line(el,t.route,"trip-route");ring(el,t.latitude,t.longitude,30,"trip-end");
        }
        if(view==="places" && placeData.places.length){const el=svg();for(const p of placeData.places)ring(el,p.latitude,p.longitude,p.radiusMeters,"place-ring");}
        if(view==="zones" && zoneList.length){const el=svg();for(const z of zoneList)ring(el,z.latitude,z.longitude,z.radiusMeters,"zone-ring");}
    }
    function draw(pixel){
        const status=$("#people-status");
        if(!status)return;
        const shares=mine.filter(live);
        const caption=shares.length?"Sharing · "+shares.length:unknown && state.signedIn?"Check sharing":"People";
        status.textContent=caption;
        status.classList.toggle("sending",!!shares.length);
        const pins=$("#people-pins");
        pins.replaceChildren();
        if(!["home","detail","history","places","zones"].includes(view) || document.hidden)return;
        moreDraw(pixel,pins);
        if(view==="detail" && trail.length>1){
            const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
            svg.setAttribute("class","friend-path");svg.setAttribute("width",field.clientWidth);svg.setAttribute("height",field.clientHeight);
            const line=document.createElementNS("http://www.w3.org/2000/svg","polyline");
            line.setAttribute("points",trail.map(p=>pixel(p.latitude,p.longitude).map(v=>v.toFixed(1)).join(",")).join(" "));
            svg.append(line);pins.append(svg);
        }
        for(const [i,s] of theirs.entries()){
            if(!live(s)||!point(s))continue;
            const [x,y]=pixel(s.latest.latitude,s.latest.longitude);
            if(x<0||y<0||x>field.clientWidth||y>field.clientHeight)continue;
            const pin=document.createElement("button");
            pin.className="friend-pin";pin.dataset.act="person-view-"+i;
            pin.setAttribute("aria-label",label(s)+" · "+age(s));
            pin.textContent=(s.ownerName||s.label||"S").slice(0,1);if(isSos(s))pin.classList.add("sos-pin");pin.style.left=x+"px";pin.style.top=y+"px";pins.append(pin);
        }
    }
    async function boot(){
        if(!host?.state)return;
        if(sessionStorage.getItem("map.return.people")==="yes"){
            sessionStorage.removeItem("map.return.people");return open();
        }
        try{
            state=await host.state();
            loadTrip();
            if(state.current && state.signedIn)await refresh();
        }catch(_){}
    }
    document.addEventListener("visibilitychange",()=>{
        if(document.hidden){refreshId++;theirs=[];$("#people-pins")?.replaceChildren();listen();
            if(view==="detail"){target=null;home("Refresh to see the latest position.");}
        }
        else if(state.signedIn)refresh();
    });
    setInterval(()=>{if(!document.hidden && state.signedIn && (view || mine.length))refresh();},30000);
    return {boot,open,handle,draw,leave,tripUpdate,tripEnd,tripActive:()=>!!trip};
};
