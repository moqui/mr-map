// The local grid has east-positive x and south-positive y.
window.walkGuide = (() => {
    const {distance} = window.localMap;
    const labels = {left:"Turn left", right:"Turn right", straight:"Continue straight",
        slightLeft:"Bear left", slightRight:"Bear right", back:"Make a U-turn", start:"Start walking", end:"End of mapped route"};
    // A turn's text: the step's own label (a mode's start, or the walk to an unmapped pin) wins.
    const labelOf = step => step.label && step.cue==="start" ? step.label : labels[step.cue];
    function turn(previous,point,next) {
        const a=Math.atan2(point[1]-previous[1],point[0]-previous[0]);
        const b=Math.atan2(next[1]-point[1],next[0]-point[0]);
        const delta=Math.atan2(Math.sin(b-a),Math.cos(b-a))*180/Math.PI;
        if(Math.abs(delta)>155)return "back";
        if(Math.abs(delta)>50)return delta>0?"right":"left";
        if(Math.abs(delta)>25)return delta>0?"slightRight":"slightLeft";
        return "straight";
    }
    function maneuvers(edges) {
        const steps=[];
        let offset=0, lastShape, prefix=0;
        // Short junction connectors affect route length, but do not merit a spoken turn.
        for(const edge of edges){
            if(edge.cost<6 && (steps.length || edge!==edges.at(-1))){
                if(steps.length)steps.at(-1).metres+=edge.cost;
                else prefix+=edge.cost;
                offset+=edge.cost;
                continue;
            }
            const shape=edge.shape,point=shape[0],last=steps.at(-1);
            const before=lastShape?.slice().reverse().find(p=>distance(p,point)>4) || lastShape?.[0];
            const after=shape.find(p=>distance(p,point)>4) || shape.at(-1);
            const approach=before && [point[0]+before[0]-lastShape.at(-1)[0],point[1]+before[1]-lastShape.at(-1)[1]];
            const cue=approach?turn(approach,point,after):"start";
            if(last && last.name===edge.name && cue==="straight")last.metres+=edge.cost;
            else steps.push({point,name:edge.name,metres:edge.cost+prefix,offset:offset-prefix,cue,label:labels[cue]});
            prefix=0;
            offset+=edge.cost;
            lastShape=shape;
        }
        return steps;
    }
    function progress(route,point,previous=0) {
        let along=0,best={gap:Infinity,at:0};
        for(let i=1;i<route.line.length;i++){
            const a=route.line[i-1], b=route.line[i],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
            if(!len)continue;
            const ratio=Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/(len*len)));
            const gap=distance(point,[a[0]+ratio*dx,a[1]+ratio*dy]);
            const at=along+ratio*len;
            // A loop shares its start and finish. Keep the fix on the current leg.
            if((!route.trail || (at>=previous-30 && at<=previous+Math.min(80,route.metres*.4))) && gap<best.gap)best={gap,at};
            along+=len;
        }
        return best;
    }
    // When to speak, by travel mode: advance warnings in metres, then the turn.
    function cueDistances(mode){
        return mode==="drive"?{advance:[300,100],now:25}:mode==="bike"?{advance:[200,50],now:15}:{advance:[50],now:10};
    }
    function tracker(route){
        const cues=cueDistances(route.mode);
        let warnedAt=Infinity;
        let cursor=1, warned=-1, misses=0, previous=0, jump=null;
        return (point,accuracy)=>{
            if(!Number.isFinite(accuracy)||accuracy>30)return {status:"pause"};
            const {at,gap}=progress(route,point,previous);
            if(gap>Math.max(25,accuracy*1.5))return {status:++misses>=3?"lost":"uncertain"};
            misses=0;
            if(at>previous+100 && (jump===null || Math.abs(at-jump)>25)){
                jump=at;return {status:"uncertain"};
            }
            jump=null;
            const pos=Math.max(previous,at);
            previous=pos;
            if(route.metres-pos<10 && distance(point,route.line.at(-1))<18)return {status:"end"};
            while(route.steps[cursor]?.offset < pos-15)cursor++;
            const step=route.steps[cursor];
            if(!step)return {status:"on",remaining:route.metres-pos,along:pos};
            const remaining=step.offset-pos,then=route.steps[cursor+1];
            if(warned!==cursor){warned=cursor;warnedAt=Infinity;}
            if(remaining<=cues.now){cursor++;return {status:"turn",step,remaining:0,along:pos,then};}
            const due=cues.advance.filter(d=>d<warnedAt && remaining<=d*1.1 && remaining>=d*.8).sort((a,b)=>b-a)[0];
            if(due){warnedAt=due;return {status:"ahead",step,remaining,nominal:due,along:pos,then};}
            return {status:"on",step,remaining,along:pos,then};
        };
    }
    let ctx, sounds, playing=[], device=null;
    let epoch=0, playback=0, steps=[], busy=false;
    const generated=new Map();
    const waiting=new Map();

    function meters(n){
        const value=Math.max(1,Math.round(n));
        return value+(value===1?" meter":" meters");
    }
    function instruction(kind,step,remaining){
        if(!step || !Object.hasOwn(labels,step.cue))return "";
        const name=String(step.name || "").replace(/[<>\x00-\x1F]/g," ").replace(/\s+/g," ").trim().slice(0,100);
        const street=/^(footway|path|pedestrian|residential|unclassified|tertiary|secondary|primary|trunk|motorway|cycleway|track|bridleway|service|living_street|unknown)$/i.test(name)
            ? "" : name.toLowerCase()==="steps" ? "the steps" : name;
        const onto=step.cue==="straight" || step.cue==="start" ? " on " : " onto ";
        const action=labelOf(step)+(street?onto+street:"");
        if(kind==="ahead")return "In "+meters(remaining)+", "+action[0].toLowerCase()+action.slice(1)+".";
        return action+"."+(step.metres>=10?" Continue for "+meters(step.metres)+".":"");
    }
    function decode(b64){
        const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
        return ctx.decodeAudioData(bytes.buffer);
    }
    // The pronunciation dictionary accepts words, including numbered streets and metric distances.
    function numberWords(n){
        const small="zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
        if(n<20)return small[n];
        if(n>=1000000)return String(n).split("").map(v=>small[+v]).join(" ");
        const unit=n>=1000?1000:n>=100?100:10;
        const label=unit===10?["","","twenty","thirty","forty","fifty","sixty","seventy","eighty","ninety"][Math.floor(n/10)]:
            numberWords(Math.floor(n/unit))+(unit===100?" hundred":" thousand");
        return label+(n%unit?" "+numberWords(n%unit):"");
    }
    let utterance=0;
    const embedded={
        speak(text){
            const bridge=window.localDirections;
            const id=String(++utterance);
            const words=text.normalize("NFD").replace(/[\u0300-\u036f]/g,"")
                .replace(/\d+/g,digits=>digits.length>6?digits.split("").map(d=>numberWords(+d)).join(" "):numberWords(+digits));
            return new Promise(resolve=>{
                function finish(audio){
                    clearTimeout(timer);
                    bridge.onmessage=null;
                    resolve({audio});
                }
                const timer=setTimeout(()=>finish(""),20000);
                bridge.onmessage=event=>{
                    if(event.data.startsWith(id+":"))finish(event.data.slice(id.length+1));
                };
                try{bridge.postMessage(id+":"+words);}catch(_){finish("");}
            });
        }
    };
    async function enable(){
        ctx ||= new AudioContext();
        await ctx.resume();
        if(!sounds){
            const bank=await (await fetch("/shell/start/voice.json")).json();
            sounds=Object.fromEntries(await Promise.all(Object.entries(bank).map(async ([id,b64])=>[id,await decode(b64)])));
        }
        // The general speech picker can choose a server. Keep navigation on the device bridge.
        const host=window.moquiDesktop?.speech;
        let next=window.localDirections?embedded:null;
        if(!next)try{
            const list=await host?.models();
            if(list?.built && list.models.some(m=>m.mode==="tts" && m.state==="present") && host.speak)next=host;
        }catch(_){ /* The packaged voice remains available. */ }
        if(next!==device){reset();device=next;}
    }
    function silence(){
        playback++;
        for(const source of playing)source.stop();
        playing=[];
    }
    function reset(){
        silence();
        epoch++;
        generated.clear();
        for(const pending of waiting.values())pending.resolve(null);
        waiting.clear();
        steps=[];
    }
    function play(buffers){
        let at=ctx.currentTime;
        for(const buffer of buffers){
            const source=ctx.createBufferSource();
            source.buffer=buffer;source.connect(ctx.destination);source.start(at);
            at+=buffer.duration;playing.push(source);
        }
    }
    // The Android bridge delivers a complete WAV per request. Limit CPU and memory use to one
    // outstanding inference and a small in-memory cache. Never play a result after route replacement.
    async function runQueue(){
        if(busy)return;
        busy=true;
        while(waiting.size){
            const [text,pending]=waiting.entries().next().value;
            const generation=epoch;
            let audio=null;
            try{
                const response=await device.speak(text,null);
                if(response?.audio && generation===epoch)audio=await decode(response.audio);
            }catch(_){ /* Missing weights, low memory or a backgrounded app. */ }
            if(generation!==epoch)continue;
            waiting.delete(text);
            if(audio){
                generated.set(text,audio);
                if(generated.size>8)generated.delete(generated.keys().next().value);
            }
            pending.resolve(audio);
        }
        busy=false;
    }
    function request(text){
        if(!device || !text)return Promise.resolve(null);
        if(generated.has(text))return Promise.resolve(generated.get(text));
        if(waiting.has(text))return waiting.get(text).promise;
        if(waiting.size>=5)return Promise.resolve(null);
        let resolve;
        const promise=new Promise(done=>{resolve=done;});
        waiting.set(text,{resolve,promise});
        runQueue();
        return promise;
    }
    let warnings=[50];
    function aheadOf(index){
        if(!device)return;
        for(const step of steps.slice(index,index+2)){
            request(instruction("turn",step));
            for(const d of warnings)request(instruction("ahead",step,d));
        }
    }
    function prepare(routeSteps,mode="walk"){
        reset();
        steps=routeSteps;warnings=cueDistances(mode).advance;
        aheadOf(1);
    }
    async function say(kind,step,remaining){
        silence();
        const current=playback;
        const text=instruction(kind,step,remaining);
        if(!text){play([sounds[kind]]);return;}
        if(kind==="preview"){
            const audio=await request(text);
            if(current!==playback)return;
            play([audio || sounds[step.cue]]);
            return audio?"generated":"clip";
        }
        const turn=generated.get(instruction("turn",step));
        if(kind==="ahead"){
            // Prefetch for the nominal warning distance. Only use it if the distance still rounds to it.
            const nominal=[1000,500,300,200,100,50].find(d=>Math.abs(remaining-d)<=d*.2)||50;
            const audio=generated.get(text) || generated.get(instruction(kind,step,nominal));
            play(audio?[audio]:[sounds[nominal===50?"ahead":"ahead"+nominal]||sounds.ahead,turn || sounds[step.cue]]);
        }else if(kind==="turn"){
            play([turn || sounds[step.cue]]);
            const i=steps.indexOf(step);
            if(i>=0)aheadOf(i+1);
        }else{
            play([sounds[kind]]);
        }
    }
    // A full sentence (driving cues): the device voice when it answers in time, else the short "ahead" clip.
    async function speakText(text){
        if(!ctx || !text)return;
        silence();
        const current=playback;
        const audio=generated.get(text) || await Promise.race([request(text),new Promise(done=>setTimeout(()=>done(null),2500))]);
        if(current!==playback)return;
        if(audio)play([audio]);else if(sounds?.ahead)play([sounds.ahead]);
    }
    return {turn,maneuvers,progress,tracker,enable,say,silence,reset,prepare,instruction,cueDistances,speakText};
})();
