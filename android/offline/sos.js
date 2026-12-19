// SOS (plans/plan.md 2.1, plans/initial-design.md §5.5). The phone's own part (MapSos.kt: the hold screen, the texts,
// their states, the updates) works with no data and no server. This page keeps the contacts, shows each contact's state,
// and tells the server when it can: the SOS share and trail for contacts with an account, pushes, and seen. A server
// step that fails waits in a queue on this phone and goes when the server answers; it never stops the texts.
window.mapClockHour12=()=>window.mapClock && typeof window.mapClock.h24==="boolean"?!window.mapClock.h24:undefined;
// "Text my position": the words of one text, plain ASCII so it stays in few parts. fix: {latitude, longitude, accuracy,
// time}. Coordinates first: they work on any phone with no data; the map link opens where the reader has data.
window.mapPositionText=({name="",fix=null,battery=null,now=Date.now(),hour12}={})=>{
    const f=v=>Number(v).toFixed(5);
    const who=String(name||"").normalize("NFKD").replace(/[^\x20-\x7e]/g,"").trim().slice(0,60)||"MR Map user";
    const clock=ms=>new Date(Number(ms)).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",hour12}).replace(/\s/g," ");
    const power=Number.isFinite(battery)&&battery>=0&&battery<=100?", battery "+Math.round(battery)+"%":"";
    if(!fix || !Number.isFinite(fix.latitude) || !Number.isFinite(fix.longitude))
        return "Position of "+who+": not known yet (no GPS fix) at "+clock(now)+power+".";
    const lat=f(fix.latitude),lon=f(fix.longitude);
    const acc=Number.isFinite(fix.accuracy)?" accuracy "+Math.round(fix.accuracy)+" m":"";
    const age=Math.floor((now-(fix.time||now))/60000);
    return "Position of "+who+": "+lat+","+lon+acc+" at "+clock(fix.time||now)+(age>=2?" ("+age+" min old)":"")+power+
        ". Map: https://www.openstreetmap.org/?mlat="+lat+"&mlon="+lon+"#map=16/"+lat+"/"+lon;
};
window.mapSosPage=({field,panel,escape,button,render,host=window.moquiDesktop,
    invoke=(command,args)=>window.__TAURI_INTERNALS__.invoke(command,args),request=window.fetch.bind(window),native=window.mapSos,geo=navigator.geolocation})=>{
    const $=s=>field.querySelector(s);
    const MAX=10;
    const clock=ms=>new Date(Number(ms)).toLocaleTimeString([], {hour:"numeric",minute:"2-digit",hour12:window.mapClockHour12()});
    const act=(id,icon,text,style="")=>button("sos-"+id,icon,String(text).replaceAll('"',"&quot;"),style);
    let view="",facts={},run=null,account=null,draft=null,picks=new Set(),statusTimer=0,queueTimer=0,lastNote="";
    // The settings, on this device for every account: the person's name in the texts, the contacts, the updates.
    const load=(k,d)=>{try{const v=JSON.parse(localStorage.getItem(k)||"null");return v??d;}catch(_){return d;}};
    const save=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v));}catch(_){}};
    const settings=()=>Object.assign({name:"",contacts:[],repeatMinutes:5,links:{}},load("map.sos",{}));
    const store=s=>{save("map.sos",s);tellNative(s);};
    const queue=()=>load("map.sos.queue",[]);
    const setQueue=q=>save("map.sos.queue",q);
    function tellNative(s=settings()){
        if(!native)return;
        const link=account && s.links?.[account.id] || "";
        try{native.postMessage(JSON.stringify({type:"config",config:{name:s.name||account?.name||"",contacts:s.contacts.map(c=>({key:c.key,name:c.name,phone:c.phone})),
            repeatMinutes:Number(s.repeatMinutes)||0,link,account:account?.id||""}}));}catch(_){}
    }
    const ask=(type,extra={})=>{try{native?.postMessage(JSON.stringify({type,...extra}));return true;}catch(_){return false;}};
    if(native)native.onmessage=e=>{let m;try{m=JSON.parse(e.data);}catch(_){return;}heard(m);};
    function heard(m){
        if(m.type==="status"){
            facts=m;run=m.run||null;
            // an SOS held on the notification's screen before this page listened: its server step is queued now
            if(run && !run.endedAt && !queue().some(j=>j.clientEventId===run.batch) && !load("map.sos.events",{})[run.batch])
                enqueue({op:"start",clientEventId:run.batch,practice:!!run.practice,keys:(run.contacts||[]).map(c=>c.key),startedAt:run.startedAt,fix:run.fix||null,battery:run.battery??null});
            if(run && !run.endedAt && !run.practice && view!=="running" && view!=="form")return running();
            if(view==="home")return home();
            if(view==="position")return position();
        }
        if(m.run)run=m.run;
        if(m.type==="position"||m.type==="position-sms")return positionHeard(m);
        if(m.type==="picked" && view==="position"){
            const phone=String(m.phone||"").replace(/[\s().-]/g,"");
            if(m.error||!/^\+?[0-9]{3,15}$/.test(phone))return position("No phone number was picked.");
            if(!pos.extra.some(c=>c.phone===phone) && pos.extra.length<MAX)pos.extra.push({key:"p"+Date.now().toString(36)+pos.extra.length,name:String(m.name||phone).slice(0,100),phone});
            pos.picks.add(pos.extra.find(c=>c.phone===phone).key);
            return position();
        }
        if(m.type==="picked"){
            if(m.error||!m.phone)return contactForm(draft||{},"No phone number was picked.");
            return contactForm({...(draft||{}),name:m.name||draft?.name||"",phone:m.phone},"");
        }
        if(m.type==="sms-permission"){facts.sms=!!m.granted;if(view==="position")return position();return home(m.granted?"Texts now go by themselves.":"Texts open the message app. You tap Send.");}
        if(m.type==="hold-cancelled")return view==="practice"?practice("Not sent."):home("Not sent.");
        if(m.type==="error")return view==="position"?position(m.message):note(m.message);
        if(m.type==="held"){
            enqueue({op:"start",clientEventId:m.run.batch,practice:!!m.practice,keys:(m.run.contacts||[]).map(c=>c.key),startedAt:m.run.startedAt});
            return running();
        }
        if(m.type==="fix" && run){
            // the first texts went with this fix: the queued start takes it
            const q=queue();for(const job of q)if(job.op==="start" && job.clientEventId===run.batch){job.fix=run.fix||null;job.battery=run.battery??null;}
            setQueue(q);flush();
        }
        if(["sms","fix","update","status"].includes(m.type) && view==="running")running();
    }
    function note(text){lastNote=text;if(view==="running")running();else home(text);}
    async function who(){
        try{const s=await host?.state?.();if(s?.signedIn && s.current){const a=s.accounts?.find(x=>x.id===s.current);
            account={id:s.current,name:a?.display||a?.username||""};}else account=null;}catch(_){account=null;}
        return account;
    }
    // ----- the server: every call answers or throws; a refused one says why -----
    async function call(name,params,write=true){
        const data=new URLSearchParams(params||{});
        const opt={cache:"no-store",headers:{Accept:"application/json","X-Requested-With":"XMLHttpRequest"}};
        if(write){opt.method="POST";opt.body=data;}
        const res=await request("/apps/Map/"+name+(!write && data.size?"?"+data:""),opt);
        if(res.headers.get("X-Moqui-Offline"))throw Error("offline");
        let answer=null;try{answer=await res.json();}catch(_){}
        if(!res.ok || !answer || answer.error){const err=Error(answer?.error?.message||"Server unavailable");err.status=res.status;err.said=answer?.error?.message;throw err;}
        return answer;
    }
    function enqueue(job){const q=queue();if(!q.some(j=>j.op===job.op && j.clientEventId===job.clientEventId))q.push({...job,account:account?.id||null,at:Date.now()});setQueue(q);flush();}
    let flushing=false;
    async function flush(){
        if(flushing)return;
        flushing=true;clearTimeout(queueTimer);
        try{
            await who();
            const q=queue();
            for(const job of q.slice()){
                if(!account || (job.account && job.account!==account.id))continue;
                try{
                    if(job.op==="start"){
                        const out=await call("sosStart",{clientEventId:job.clientEventId,practice:String(!!job.practice),keys:JSON.stringify(job.keys||[]),
                            startedAt:String(job.startedAt||""),latitude:job.fix?.latitude??"",longitude:job.fix?.longitude??"",accuracy:job.fix?.accuracy??"",batteryLevel:job.battery??""});
                        const events=load("map.sos.events",{});events[job.clientEventId]=out;save("map.sos.events",events);
                        if(out.linkUrl){const s=settings();s.links={...s.links,[account.id]:out.linkUrl};store(s);}
                        // the share sends this phone's positions and trail to each contact with an account
                        if(out.shareId && !job.practice && !(run && run.endedAt)){
                            try{const started=await invoke("location_share_start",{share:{shareId:out.shareId}});out.sending=started;}catch(_){out.sending="unavailable";}
                            events[job.clientEventId]=out;save("map.sos.events",events);
                        }
                    }else if(job.op==="end"){
                        const out=await call("sosEnd",{clientEventId:job.clientEventId});
                        const events=load("map.sos.events",{});
                        if(out.shareId)try{await invoke("location_share_stop",{shareId:out.shareId});}catch(_){}
                        events[job.clientEventId]=out;save("map.sos.events",events);
                        if(out.armed?.linkUrl){const s=settings();s.links={...s.links,[account.id]:out.armed.linkUrl};store(s);}
                    }
                    setQueue(queue().filter(j=>!(j.op===job.op && j.clientEventId===job.clientEventId)));
                }catch(err){
                    if(err?.status===401||err?.status===403)continue;
                    break;
                }
            }
        }finally{
            flushing=false;
            if(queue().length)queueTimer=setTimeout(flush,15000);
            if(view==="running")running();
        }
    }
    window.addEventListener("online",()=>flush());
    async function serverStatus(){
        if(!run || !account)return;
        const ev=load("map.sos.events",{})[run.batch];
        if(!ev?.sosEventId)return;
        const texts={};for(const [k,v] of Object.entries(run.states||{}))texts[k]=run.mode==="composer"&&v.state==="queued"?"composer":v.state;
        try{const out=await call("sosStatus",{sosEventId:ev.sosEventId,texts:JSON.stringify(texts)});
            const events=load("map.sos.events",{});events[run.batch]={...events[run.batch],...out};save("map.sos.events",events);}catch(_){}
    }
    // ----- the screens -----
    const show=(title,subtitle,actions,body)=>{panel(title,subtitle,actions,'<div class="people-sheet sos-sheet">'+body+'</div>');render();};
    async function open(){
        view="loading";
        await who();
        tellNative();
        ask("status");
        if(run && !run.endedAt && !run.practice)return running();
        home();
        syncContacts();
    }
    function home(message=""){
        view="home";
        const s=settings(),n=s.contacts.length;
        const texts=facts.telephony===false?"This device cannot send texts. The SOS goes to your server only.":
            facts.sms?"Texts go from this phone by themselves, with no data.":"Texts open your message app with every number. You tap Send.";
        let html=message?'<p role="status">'+escape(message)+'</p>':"";
        html+=n?'<button type="button" class="sos-hold" data-act="sos-hold" aria-label="SOS: opens the hold screen">SOS</button>'+
            '<small>Opens the hold screen. Hold the button there for 3 seconds. Nothing is sent before.</small>':
            '<p>Add up to '+MAX+' emergency contacts first. They get a text with your position when you send an SOS.</p>';
        html+='<small>'+escape(texts)+'</small>';
        if(facts.telephony!==false && !facts.sms)html+=act("allow","sms","Allow texts","item")+
            '<small>MR Map sends texts only when you hold SOS, practice or text your position, only to the people you pick.</small>';
        html+=act("position","sms","Text my position","item")+'<small>Not an SOS: your coordinates and a map link by text, with no data.</small>';
        html+=act("contacts","contacts",n?"Emergency contacts · "+n:"Add emergency contacts","item")+
            (n?act("practice","school","Practice","item"):"")+
            act("call","call","Call "+(facts.emergency||"emergency services"),"item")+
            '<small>The call uses any network the phone finds.</small>';
        show("SOS",n?n+" contact"+(n===1?"":"s"):"Not set up","",html);
    }
    async function syncContacts(){
        if(!account)return;
        try{
            const out=await call("sosContacts",{},false);
            const s=settings();
            const server=new Map((out.contacts||[]).map(c=>[c.key,c]));
            let changed=false;
            for(const c of s.contacts){const r=server.get(c.key);if(r && (r.linkedUserId!==c.linkedUserId||r.linkedName!==c.linkedName)){c.linkedUserId=r.linkedUserId;c.linkedName=r.linkedName;changed=true;}}
            if(changed)store(s);
            // contacts made with no server go up now, and arm SOS there
            if(s.contacts.length && (s.contacts.length!==server.size || s.contacts.some(c=>!server.has(c.key)) || !out.armed ||
                (!out.active && !/^https:\/\//.test(s.links?.[account.id]||""))))await pushContacts();
        }catch(_){}
    }
    async function pushContacts(){
        if(!account)return "Saved on this phone. Sign in to also tell your server.";
        const s=settings();
        try{
            const usable=/^https:\/\//.test(s.links?.[account.id]||"");
            const out=await call("sosStore",{contacts:JSON.stringify(s.contacts.map(c=>({key:c.key,name:c.name,phone:c.phone,email:c.email||"",linkedUserId:c.linkedUserId||""}))),
                rearm:String(!usable)});
            const byKey=new Map((out.contacts||[]).map(c=>[c.key,c]));
            for(const c of s.contacts){const r=byKey.get(c.key);if(r){c.linkedUserId=r.linkedUserId;c.linkedName=r.linkedName;}}
            if(out.armed?.linkUrl)s.links={...s.links,[account.id]:out.armed.linkUrl};
            store(s);
            // a live link goes in a text only when it is a full https link
            if(/^https:\/\//.test(s.links?.[account.id]||""))return "Saved. Your SOS texts include a live link.";
            return "Saved. The texts have your position but no live link: "+(out.armReason||"this server has no https web address set.");
        }catch(err){return "Saved on this phone. The server did not answer"+(err?.said?": "+err.said:"")+".";}
    }
    function contacts(message=""){
        view="contacts";draft=null;
        const s=settings();
        let html=message?'<p role="status">'+escape(message)+'</p>':"";
        html+='<form id="sos-name"><label>Your name in the texts<input name="name" maxlength="60" value="'+escape(s.name||account?.name||"").replaceAll('"',"&quot;")+'" required></label></form>';
        for(const [i,c] of s.contacts.entries())
            html+='<div class="share-line"><span>'+escape(c.name)+'<small>'+escape(c.phone+(c.email?" · "+c.email:""))+'</small><small>'+
                escape(c.linkedUserId?"Has an account: "+(c.linkedName||"linked")+" · also sees your SOS trail":"Text only · gets a link to your live position")+'</small></span>'+
                act("edit-"+i,"edit","Edit")+act("remove-"+i,"delete","Remove")+'</div>';
        if(s.contacts.length<MAX)html+=act("pick","contacts","Add from phone contacts","item")+act("type","person_add","Type a contact","item");
        else html+='<small>You have '+MAX+' contacts, the most.</small>';
        html+='<label class="approx"><input type="checkbox" id="sos-repeat" '+(Number(s.repeatMinutes)>0?"checked":"")+'> Text my position again every 5 min until I am safe</label>';
        html+=act("save","check","Save","primary");
        show("Emergency contacts",s.contacts.length+" of "+MAX,act("home","arrow_back","SOS"),html);
    }
    function contactForm(c={},message=""){
        view="form";draft=c;
        show(c.key?"Edit contact":"New contact","Name and phone are needed for the text",act("contacts","arrow_back","Contacts"),
            (message?'<p role="alert">'+escape(message)+'</p>':"")+
            '<form id="sos-contact"><label>Name<input name="name" required maxlength="100"></label>'+
            '<label>Phone<input name="phone" required type="tel" inputmode="tel" maxlength="24"></label>'+
            '<label>Email (optional)<input name="email" type="email" autocapitalize="none" maxlength="200"></label>'+
            '<small>A contact whose email matches an account on your server also gets the SOS in MR Map, with your trail.</small>'+
            '<button class="primary" type="submit">Keep</button></form>');
        const form=$("#sos-contact");
        form.elements.name.value=c.name||"";form.elements.phone.value=c.phone||"";form.elements.email.value=c.email||"";
        form.onsubmit=e=>{
            e.preventDefault();
            const name=form.elements.name.value.trim(),phone=form.elements.phone.value.trim().replace(/[\s().-]/g,""),email=form.elements.email.value.trim();
            if(!name)return contactForm({...c,name,phone,email},"Add a name.");
            if(!/^\+?[0-9]{3,15}$/.test(phone))return contactForm({...c,name,phone,email},"Check the phone number: digits, with + and the country code for another country.");
            const s=settings();
            const one={key:c.key||"c"+Date.now().toString(36)+Math.random().toString(36).slice(2,6),name,phone,email,
                linkedUserId:c.email===email?c.linkedUserId||null:null,linkedName:c.email===email?c.linkedName||null:null};
            const i=s.contacts.findIndex(x=>x.key===one.key);
            if(i>=0)s.contacts[i]=one;else if(s.contacts.length<MAX)s.contacts.push(one);
            store(s);contacts("Not saved yet. Tap Save.");
        };
    }
    function practice(message=""){
        view="practice";
        const s=settings();
        let html=(message?'<p role="status">'+escape(message)+'</p>':"")+'<p>Pick who gets a practice text. It starts with "TEST, not an emergency".</p>';
        for(const [i,c] of s.contacts.entries())html+='<label class="approx"><input type="checkbox" data-key="'+escape(c.key)+'" '+(picks.has(c.key)?"checked":"")+'> '+escape(c.name)+'</label>';
        html+=act("practice-go","school","Practice SOS","primary");
        show("SOS practice","Only the contacts you pick",act("home","arrow_back","SOS"),html);
        field.querySelectorAll('.sos-sheet input[data-key]').forEach(box=>box.onchange=()=>{if(box.checked)picks.add(box.dataset.key);else picks.delete(box.dataset.key);});
    }
    // ----- Text my position: one text to the people picked, from this phone with no data (MapSos.kt "text-position") -----
    const pos={picks:new Set(),extra:[],fix:null,finding:false,sent:null,asked:0};
    function locate(){
        if(!geo?.getCurrentPosition){pos.finding=false;return;}
        pos.finding=true;
        const got=p=>{pos.finding=false;const c=p.coords;
            if([c.latitude,c.longitude].every(Number.isFinite))pos.fix={latitude:c.latitude,longitude:c.longitude,accuracy:c.accuracy,time:p.timestamp||Date.now()};
            if(view==="position")position();};
        // a fresh fix first; with none in 20 s, the last one the phone has, with its age in the text
        geo.getCurrentPosition(got,()=>geo.getCurrentPosition(got,()=>{pos.finding=false;if(view==="position")position();},
            {enableHighAccuracy:false,maximumAge:Infinity,timeout:1000}),{enableHighAccuracy:true,maximumAge:30000,timeout:20000});
    }
    const positionWords=()=>window.mapPositionText({name:settings().name||account?.name||"",fix:pos.fix,battery:facts.battery,hour12:window.mapClockHour12()});
    function positionOpen(){
        view="position";pos.sent=null;
        if(!pos.finding && (!pos.fix || Date.now()-pos.fix.time>60000))locate();
        ask("status");
        position();
    }
    function position(message=""){
        view="position";
        const s=settings(),people=[...s.contacts,...pos.extra];
        let html=message?'<p role="status">'+escape(message)+'</p>':"";
        if(pos.sent){
            for(const c of pos.sent.contacts){
                const st=pos.sent.states[c.key]||"queued";
                html+='<div class="share-line"><span>'+escape(c.name)+'<small>'+escape(c.phone)+'</small><small>'+escape(posLabel(st,pos.sent.codes[c.key]))+'</small></span></div>';
            }
            html+=act("position-again","sms","Text my position again","item")+act("home","arrow_back","SOS","item");
            return show("Text my position",pos.sent.mode==="composer"?"In your message app":"Sent from this phone",act("home","arrow_back","SOS"),html);
        }
        html+='<p class="sos-preview">'+escape(pos.finding && !pos.fix?"Finding your position…":positionWords())+'</p>';
        if(pos.finding && pos.fix)html+='<small>Getting a fresher fix…</small>';
        html+=facts.telephony===false?'<small>This device cannot send texts.</small>':
            '<small>'+escape(facts.sms?"The text goes from this phone by itself, with no data. You confirm first.":"The text opens your message app. You tap Send.")+'</small>';
        if(facts.telephony!==false && !facts.sms)html+=act("allow","sms","Allow texts","item");
        if(facts.airplane)html+='<p role="alert">Airplane mode is on. Texts need the cell network: turn airplane mode off. Wi-Fi and mobile data can stay off.</p>';
        for(const c of people)html+='<label class="approx"><input type="checkbox" data-pos="'+escape(c.key)+'" '+(pos.picks.has(c.key)?"checked":"")+'> '+
            escape(c.name)+' <small>'+escape(c.phone)+'</small></label>';
        if(!people.length)html+='<p>Pick who gets your position.</p>';
        html+=act("position-pick","contacts","Pick from phone contacts","item");
        html+=act("position-send","send","Text my position"+(pos.picks.size?" · "+pos.picks.size:""),"primary");
        show("Text my position",pos.fix?"Your position, from GPS":"No position yet",act("home","arrow_back","SOS"),html);
        field.querySelectorAll('.sos-sheet input[data-pos]').forEach(box=>box.onchange=()=>{
            if(box.checked)pos.picks.add(box.dataset.pos);else pos.picks.delete(box.dataset.pos);
            const send=field.querySelector('[data-act="sos-position-send"]');
            if(send)send.lastChild.textContent="Text my position"+(pos.picks.size?" · "+pos.picks.size:"");
        });
    }
    // one text, no retries (that is SOS): a failed one says so and Text my position again sends a new one
    // SmsManager's RESULT_ERROR_RADIO_OFF (2): airplane mode, or the cell radio off
    const posLabel=(state,code)=>state==="failed"?(code===2?"Not sent: the cell radio is off (airplane mode)":"Not sent. Check the signal, then text again."):label(state);
    function positionSend(){
        const people=[...settings().contacts,...pos.extra].filter(c=>pos.picks.has(c.key) && c.phone);
        if(!people.length)return position("Pick at least one person.");
        if(facts.telephony===false)return position("This device cannot send texts.");
        if(!pos.fix && pos.finding)return position("Still finding your position. Try again in a few seconds.");
        const batch="pos-"+Date.now();
        const contacts=people.slice(0,MAX).map(c=>({key:c.key,name:c.name,phone:c.phone}));
        pos.asked=batch;
        if(!ask("text-position",{batch,text:positionWords(),contacts}))return position("Texts need the MR Map app on Android.");
        position("Confirm on the phone's screen.");
    }
    function positionHeard(m){
        if(m.batch!==pos.asked && m.batch!==pos.sent?.batch)return;
        if(m.type==="position"){
            if(m.state==="cancelled")return position("Not sent.");
            const contacts=[...settings().contacts,...pos.extra].filter(c=>(m.keys||[]).includes(c.key));
            pos.sent={batch:m.batch,mode:m.state==="composer"?"composer":"sms",contacts,codes:{},
                states:Object.fromEntries(contacts.map(c=>[c.key,m.state==="composer"?"composer":"queued"]))};
        }else if(pos.sent && m.key){pos.sent.states[m.key]=pos.sent.states[m.key]==="delivered"?"delivered":m.state;pos.sent.codes[m.key]=m.code;}
        if(view==="position")position();
    }
    const label=state=>({queued:"Waiting to send",sent:"Text sent",failed:"Not sent yet, trying again",delivered:"Text delivered",composer:"In your message app: tap Send"})[state]||"Waiting to send";
    function running(){
        view="running";
        if(!run)return home();
        clearTimeout(statusTimer);
        const ev=load("map.sos.events",{})[run.batch]||null;
        const waiting=queue().some(j=>j.clientEventId===run.batch);
        const ended=!!run.endedAt;
        const byKey=new Map((ev?.deliveries||[]).map(d=>[d.key,d]));
        let html=lastNote?'<p role="status">'+escape(lastNote)+'</p>':"";
        lastNote="";
        // the actions first, where the sheet opens: the call, and I am safe
        html+='<div class="sos-actions">'+act("call","call","Call "+(facts.emergency||"emergency services"),"primary sos-call")+
            (!ended && !run.practice?act("safe","check_circle","I am safe"):"")+'</div>';
        if(run.fix)html+='<small>Your position: '+escape(run.fix.latitude.toFixed(5)+", "+run.fix.longitude.toFixed(5)+(run.fix.accuracy!=null?" · ±"+Math.round(run.fix.accuracy)+" m":"")+" · "+clock(run.fix.time))+'</small>';
        else if(!ended)html+='<small>Finding your position… The texts go within 10 s, with or without it.</small>';
        for(const c of run.contacts||[]){
            const s=(ended && run.safe?run.safeStates:run.states)?.[c.key]||{},d=byKey.get(c.key);
            const text=run.mode==="composer" && s.state==="queued"?"composer":s.state;
            const parts=[(ended && run.safe?"I am safe: ":"")+label(text)+(s.at?" "+clock(s.at):"")];
            if(d?.account)parts.push(d.seenDate?"Seen in MR Map "+clock(d.seenDate):d.pushed?"Told in MR Map":"MR Map: waiting");
            html+='<div class="share-line"><span>'+escape(c.name)+'<small>'+escape(c.phone)+'</small><small>'+escape(parts.join(" · "))+'</small></span></div>';
        }
        if(ev?.linkSeenDate)html+='<small>Your live link was opened at '+escape(clock(ev.linkSeenDate))+'.</small>';
        html+='<small role="status">'+escape(waiting?"Server: not reached yet. It gets the SOS when the phone has data. Your texts do not wait for it.":
            ev?(run.practice?"Server: practice recorded.":ended?"Server: SOS ended, share stopped.":"Server: SOS received. Contacts with an account see your position and trail."):
            account?"Server: sending…":"Server: not signed in. Only the texts go.")+'</small>';
        if(run.repeatMinutes>0 && !ended)html+='<small>Your position goes again by text every '+run.repeatMinutes+' min'+(run.updates?" · "+run.updates+" sent":"")+'.</small>';
        if(run.mode==="composer" && !ended)html+=act("compose","sms","Open the message again","item");
        if(Object.values(run.states||{}).some(s=>s.state==="failed"))html+=act("resend","refresh","Send the texts again now","item");
        if(ended||run.practice)html+=act("done","close","Close SOS","item");
        show(run.practice?"SOS practice":ended?"SOS ended":"SOS on",(run.practice?"Practice":"Since")+" "+clock(run.startedAt),"",html);
        if(!ended || waiting)statusTimer=setTimeout(async()=>{await serverStatus();if(view==="running")running();},10000);
    }
    async function handle(key){
        const [type,i]=key.split("-");
        if(key==="open"||key==="home")return key==="open"?open():home();
        if(key==="close"){view="";return;}
        if(key==="allow")return ask("ask-sms");
        if(key==="position"||key==="position-again")return positionOpen();
        if(key==="position-pick")return ask("pick")||position("No contacts app here.");
        if(key==="position-send")return positionSend();
        if(key==="call")return ask("dial");
        if(key==="contacts")return contacts();
        if(key==="pick"){draft={};return ask("pick")||contactForm({},"No contacts app here. Type the contact.");}
        if(key==="type")return contactForm({});
        if(type==="edit")return contactForm(settings().contacts[i]||{});
        if(type==="remove"){const s=settings();s.contacts.splice(Number(i),1);store(s);return contacts("Removed. Tap Save to tell your server.");}
        if(key==="save"){
            const s=settings();
            const name=$("#sos-name")?.elements.name.value.trim();if(name)s.name=name;
            s.repeatMinutes=$("#sos-repeat")?.checked?5:0;
            store(s);
            return contacts(await pushContacts());
        }
        if(key==="hold"){
            if(!settings().contacts.length)return contacts();
            tellNative();
            return ask("hold",{practice:false})||home("SOS needs the MR Map app on Android.");
        }
        if(key==="practice")return practice();
        if(key==="practice-go"){
            if(!picks.size)return practice("Pick at least one contact.");
            tellNative();
            return ask("hold",{practice:true,keys:[...picks]});
        }
        if(key==="compose")return ask("compose");
        if(key==="resend")return ask("resend");
        if(key==="safe"){
            if(!confirm("Send \"I am safe\" to all your contacts and end the SOS?"))return;
            ask("end",{safe:true});
            enqueue({op:"end",clientEventId:run.batch});
            lastNote="Ending: \"I am safe\" goes to every contact.";
            return running();
        }
        if(key==="done"){
            if(run?.practice && !run.endedAt){ask("end",{safe:false});enqueue({op:"end",clientEventId:run.batch});}
            ask("forget");run=null;return home();
        }
    }
    function boot(){
        if(!native)return;
        who().then(()=>{tellNative();ask("status");flush();syncContacts();});
        document.addEventListener("visibilitychange",()=>{if(!document.hidden){ask("status");flush();}});
    }
    return {boot,open,handle,available:!!native,active:()=>!!run && !run.endedAt && !run.practice};
};
