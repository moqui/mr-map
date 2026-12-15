// Simulate the Android guidance service (android/voice/MapGuide.kt) and record what the page sends it.
window.mapGuide={
    messages:[],
    state:{recording:false,paused:false,points:[]},
    postMessage(text){
        const m=JSON.parse(text);this.messages.push(m);
        const reply=o=>setTimeout(()=>this.onmessage?.({data:JSON.stringify(o)}));
        const status=()=>({type:"status",recording:this.state.recording,paused:this.state.paused,points:this.state.points.length,guiding:!!this.route,
            background:this.state.background??true,...(this.state.restart?{restart:this.state.restart}:{})});
        if(m.type==="guide")this.route=m.route;
        if(m.type==="stop-guide")this.route=null;
        if(m.type==="status")reply(status());
        if(m.type==="record"){this.state.recording=true;this.state.paused=false;reply(status());}
        if(m.type==="pause"){this.state.paused=true;reply(status());}
        if(m.type==="restart-read"){delete this.state.restart;reply(status());}
        if(m.type==="active")reply({type:"active",points:this.state.points});
        if(m.type==="tracks")reply({type:"tracks",tracks:[]});
        if(m.type==="export")reply({type:"exported",name:m.name+".gpx"});
    },
    fix(lat,lon,extra={}){this.onmessage?.({data:JSON.stringify({type:"fix",lat,lon,accuracy:5,...extra})});}
};
// A recording that was running when the phone restarted.
window.mapGuide.state={recording:true,paused:true,points:[[0.0009,0.0009,null,5,1,true],[0.0009,0.0018,null,5,2,false]]};
