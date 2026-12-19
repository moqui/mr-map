// The walking compass (plans/plan.md 2.2): the phone's heading from MapCompass.kt (rotation vector, else accelerometer
// and magnetometer, turned to true north where the phone knows its position), else the browser's absolute
// orientation, else the GPS course while the person moves. The map draws it as an arrow on the position dot; the
// compass screen shows it with the bearing and distance to a destination or a picked point.
window.mapCompass=(()=>{
    const R=6371008.8,rad=Math.PI/180;
    const norm=d=>((d%360)+360)%360;
    // Initial great-circle bearing from a to b ([lat, lon]), degrees clockwise from true north.
    function bearing([a,b],[c,d]){
        const y=Math.sin((d-b)*rad)*Math.cos(c*rad);
        const x=Math.cos(a*rad)*Math.sin(c*rad)-Math.sin(a*rad)*Math.cos(c*rad)*Math.cos((d-b)*rad);
        return norm(Math.atan2(y,x)/rad);
    }
    function distance([a,b],[c,d]){
        const h=Math.sin((c-a)*rad/2)**2+Math.cos(a*rad)*Math.cos(c*rad)*Math.sin((d-b)*rad/2)**2;
        return 2*R*Math.asin(Math.min(1,Math.sqrt(h)));
    }
    const names=["N","NE","E","SE","S","SW","W","NW"];
    const cardinal=d=>names[Math.round(norm(d)/45)%8];
    // The turn from `from` to `to`, -180..180 (negative: to the left).
    const turn=(from,to)=>{const t=norm(to-from);return t>180?t-360:t;};
    // Smooth a heading without the jump at north: move by `k` of the shorter turn.
    const smooth=(prev,next,k=.25)=>prev==null?norm(next):norm(prev+turn(prev,next)*k);
    // SensorManager accuracy: 0 unreliable, 1 low, 2 medium, 3 high.
    function hint(state){
        if(state.source==="none")return "This phone has no compass sensor. Walk a few steps: the arrow then shows your GPS direction.";
        if(state.source==="gps")return "Direction from GPS while you move. Stand still and it stops.";
        if(state.accuracy!=null && state.accuracy<=1)return "Compass needs calibration: move the phone in a figure 8 a few times, away from metal and cars.";
        if(state.interference)return "Magnetic interference here. Move away from metal, cars and power lines.";
        return "";
    }
    // Where to point: the words for the target line.
    function aim(heading,from,to){
        if(!from || !to)return null;
        const b=bearing(from,to),d=distance(from,to);
        const t=heading==null?null:turn(heading,b);
        const side=t==null?"":Math.abs(t)<=10?"ahead":(t<0?"left ":"right ")+Math.round(Math.abs(t))+"°";
        return {bearing:b,distance:d,turn:t,side};
    }
    /**
     * The heading source. native: the mapHeading web message port (MapCompass.kt) or null. win: the window for the
     * browser's deviceorientationabsolute. onChange(state) runs on each change; state is {heading, accuracy, source,
     * interference}: source "sensor", "browser", "gps" or "none".
     */
    function create({native=window.mapHeading,win=window,onChange=()=>{}}={}){
        const state={heading:null,accuracy:null,source:null,interference:false,at:0};
        let on=false,browserTimer=0,listening=false;
        const changed=()=>onChange(state);
        const orientation=e=>{
            if(state.source==="sensor" || e.alpha==null)return;
            // Chromium's absolute alpha turns counter-clockwise from north
            const h=Number.isFinite(e.webkitCompassHeading)?e.webkitCompassHeading:360-e.alpha;
            state.heading=smooth(state.heading,h);state.source="browser";state.at=Date.now();changed();
        };
        function browser(){
            if(listening || !win?.addEventListener)return;
            listening=true;
            win.addEventListener("deviceorientationabsolute",orientation);
            // no event in 3 s: no usable sensor here
            browserTimer=setTimeout(()=>{if(on && !state.source){state.source="none";changed();}},3000);
        }
        if(native)native.onmessage=e=>{
            let m;try{m=JSON.parse(e.data);}catch(_){return;}
            if(m.type==="none"){if(state.source!=="browser"){state.source=state.source==="gps"?"gps":"none";changed();}return;}
            if(m.type==="accuracy"){state.accuracy=m.accuracy;changed();return;}
            if(m.type==="heading" && Number.isFinite(m.heading)){
                state.heading=smooth(state.heading,m.heading,.35);state.source="sensor";state.at=Date.now();
                if(m.accuracy!=null)state.accuracy=m.accuracy;
                state.interference=!!m.interference;changed();
            }
        };
        function start(position){
            const was=on;on=true;
            if(native){try{native.postMessage(JSON.stringify({type:"start",...(position?{latitude:position[0],longitude:position[1]}:{})}));}catch(_){browser();}}
            else if(!was)browser();
        }
        function stop(){
            if(!on)return;
            on=false;clearTimeout(browserTimer);
            if(native)try{native.postMessage(JSON.stringify({type:"stop"}));}catch(_){}
            if(listening){win.removeEventListener("deviceorientationabsolute",orientation);listening=false;}
        }
        // A GPS fix: its course, used only with no compass sensor, and only while moving.
        function fix(coords){
            if(state.source==="sensor" || state.source==="browser")return;
            if(Number.isFinite(coords?.heading) && (coords.speed??0)>=.8){state.heading=norm(coords.heading);state.source="gps";state.at=Date.now();changed();}
            else if(state.source==="gps" && Date.now()-state.at>10000){state.heading=null;changed();}
        }
        return {start,stop,fix,state,get on(){return on;}};
    }
    return {bearing,distance,cardinal,turn,smooth,hint,aim,create,norm};
})();
