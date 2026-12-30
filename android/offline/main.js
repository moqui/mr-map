(() => {
    "use strict";
    const {projection,distance} = window.localMap;
    // Saved places need bookmarks.js; a page without it still opens the map.
    const bookmarkLists=window.bookmarkLists||{load:()=>({lists:[{id:"saved",name:"Saved",shown:true}],marks:[]}),save(){},visible:()=>[],at:()=>null,migrate:()=>false,count:()=>0,list:()=>null};
    let {degrees,project,inside,size} = projection();
    let regionName,activeId,regionIds=[];
    // The map's own sheet, with no place open (Google Maps: "Explore").
    const IDLE_TITLE="Explore";
    const field = document.createElement("main");
    field.id = "field";
    document.body.append(field);
    const icon = name => '<span class="icon" aria-hidden="true">'+name+'</span>';
    const button = (action,symbol,label,cl="",text=true) => '<button type="button" class="'+cl+'" aria-label="'+label+'" data-act="'+action+'">'+icon(symbol)+(text?label:"")+'</button>';
    const issueMenu = () => (window.moquiIssueReport?.postMessage?'<details class="issue-menu"><summary aria-label="More options">⋮</summary>'+
             button("issue-report","feedback","Report an issue")+'</details>':'');
    // The menu behind the profile button in the search bar (Google Maps: the account picture): every tool that is not
    // a search, a place or a route. Its items stay in the page, so a closed menu still answers their actions.
    const appMenu = () => '<details class="issue-menu app-menu"><summary aria-label="Menu">'+icon("account_circle")+'</summary><div class="menu-items">'+
        (window.mapTimeline?button("timeline","timeline","Your timeline"):"")+button("people","share_location","Location sharing")+button("data","offline_pin","Offline maps")+
        button("hike","route","Plan a hike")+button("track","fiber_manual_record","Record a track")+button("compass","explore","Compass")+
        (window.mapSos?button("sos-open","sos","Emergency SOS"):"")+button("settings","settings","Settings")+button("account","manage_accounts","Sharing account")+button("help","help","Help")+
        (window.moquiIssueReport?.postMessage?button("issue-report","feedback","Report an issue"):"")+'</div></details>';
    const escape = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    const $ = sel => field.querySelector(sel);
    const coord = p => degrees(p).map(n=>n.toFixed(5)).join(", ");
    // Miles and feet where the road signs use them (Automatic: the country of the position), else kilometers.
    let country=localStorage.getItem("map.country");
    const miles=()=>{const u=localStorage.getItem("map.units")||"auto";return u==="mi" || (u==="auto" && ["US","GB","LR","MM"].includes(country));};
    const metres = d => {
        if(miles()){const mi=d/1609.344;return mi<.1?Math.max(0,Math.round(d*3.28084/10)*10)+" ft":mi<10?mi.toFixed(1)+" mi":Math.round(mi)+" mi";}
        return d < 1000 ? Math.round(d)+" m" : (d/1000).toFixed(d<10000?2:1)+" km";
    };
    window.mapMetres=metres;
    // A height or a climb: feet where the map uses miles.
    const climbText=m=>miles()?Math.round(m*3.28084).toLocaleString()+" ft":Math.round(m)+" m";
    window.mapHeight=climbText;
    let personalKey;
    let pins=[],marks=null,markList=null;

    let destination=null, locationRequest=0, outside=null;
    let data, api, center=size.map(v=>v/2), zoom=.82, picked=null, from=null, itinerary=null, gps=null, tab="explore";
    let width, height, ctx, frame=0, toastId, results=[], speech, recorder, voiceSeq=0;
    const home = () => { center=size.map(v=>v/2); zoom=.82; };
    const toast = msg => { const area=$(".notice"); if(!area) return; clearTimeout(toastId); area.textContent=msg; toastId=setTimeout(()=>area.textContent="",5500); };
    const render = () => { if(!frame) frame=requestAnimationFrame(draw); };
    // The heading (compass.js, MapCompass.kt): read while the app is in front and the map knows where you are.
    const compass=window.mapCompass?.create({onChange:()=>{if(gl && following==="heading" && compass.state.heading!=null)bearing=compass.state.heading*Math.PI/180;render();}});
    document.addEventListener("visibilitychange",()=>{if(document.hidden)compass?.stop();else if(gps && Date.now()-fixTime<120000)compass?.start(degrees(gps));});
    const canvas0 = () => field.querySelector("canvas") || field;
    // While driving the map turns so the car's heading is up (bearing, radians clockwise from north) and the car sits
    // low on the screen (anchor). Everything drawn goes through pixel(), so labels and markers stay upright.
    let bearing=0,anchor=.44,pitch=0;
    // The drawn map (glmap.js): the ground, roads, names, places and the route. This page's canvas on top keeps the
    // gestures, pins and positions. With no WebGL the canvas draws a simple map itself (gl is null).
    const readTile=window.mapReader?.();
    let gl=null;
    const lookKey="map.look";
    const lookSaved=(()=>{try{return JSON.parse(localStorage.getItem(lookKey)||"{}")||{};}catch(_){return {};}})();
    const theme=()=>localStorage.getItem("map.theme")||"auto";
    const darkMedia=window.matchMedia?.("(prefers-color-scheme:dark)");
    const isDark=()=>theme()==="dark" || (theme()==="auto" && !!darkMedia?.matches);
    const applyTheme=()=>{field.dataset.theme=isDark()?"dark":"light";gl?.set({dark:isDark(),feet:miles()});screenBars(true);};
    // The map under the status bar (MapScreen.kt): the port gives the bar's height, and the controls stay below it.
    const phoneScreen=m=>{try{window.mapScreen?.postMessage(JSON.stringify(m));}catch{}};
    const screenBars=under=>{try{window.mapScreen?.postMessage(JSON.stringify({under,dark:isDark()}));}catch{}};
    if(window.mapScreen)window.mapScreen.onmessage=e=>{try{field.style.setProperty("--safe",Number(JSON.parse(e.data).top||0)+"px");}catch{}};
    addEventListener("pagehide",()=>screenBars(false));addEventListener("pageshow",e=>{if(e.persisted)screenBars(true);});
    // A picture of the map around you, kept for the next start: it shows at once, and the live map comes over it.
    let shotAt=0;
    function keepShot(){
        if(field.classList.contains("shot")){field.classList.remove("shot");field.style.backgroundImage="";}
        // The live map is drawn: the start picture of the phone (MapScreen.kt) goes away.
        if(!shotAt)phoneScreen({ready:true});
        if(Date.now()-shotAt<20000 || !following && shotAt || trip || picked || near || tracking || field.dataset.view!=="idle")return;
        shotAt=Date.now();
        setTimeout(()=>{if(!trip && !picked && !near && field.dataset.view==="idle"){gl?.snapshot?.(url=>{try{if(url && url.length<600000)localStorage.setItem("map.shot",url);}catch(_){}});if(!$(".alert")?.offsetHeight && document.activeElement!==$("input") && !field.classList.contains("expanded"))phoneScreen({keep:true,dark:isDark()});}},600);
    }
    try{
        gl=window.mapGl?.create({read:readTile,online:()=>streaming && navigator.onLine!==false,pack:()=>data && !data.virtual?data:null,degrees:()=>degrees,
            picture:(kind,z,x,y,signal)=>mapPicture(kind,z,x,y,signal)},
            {look:{dark:isDark(),feet:miles(),type:lookSaved.type||"default",details:lookSaved.details||{}},onLost(){gl=null;field.classList.remove("gl");render();},onIdle(){if(data && $(".content")){idleMoved();keepShot();warmTiles();}}})||null;
    }catch(error){console.warn("Simple map: "+String(error?.message||error).slice(0,200));gl=null;}
    field.classList.toggle("gl",!!gl);applyTheme();
    darkMedia?.addEventListener?.("change",applyTheme);
    // Photos (USGS, public domain, in the United States; Sentinel-2 cloudless elsewhere) and hill heights (Terrain Tiles).
    async function mapPicture(kind,z,x,y,signal){
        const key=kind+"/"+z+"/"+x+"/"+y;
        try{const kept=await streetStream.stored(key);if(kept?.bytes)return kept.bytes;}catch(_){}
        if(!streaming || !readTile)return null;
        const usgs="https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/"+z+"/"+y+"/"+x;
        const world="https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/"+z+"/"+y+"/"+x+".jpg";
        const n=2**z,lo=x/n*360-180,la=Math.atan(Math.sinh(Math.PI*(1-2*y/n)))*180/Math.PI;
        const us=(la>24 && la<50 && lo>-125.5 && lo<-66) || (la>51 && la<72 && lo<-129) || (la>18 && la<23 && lo>-161 && lo<-154);
        const urls=kind==="relief"?["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/"+z+"/"+x+"/"+y+".png"]:us && z>8?[usgs,world]:[world];
        for(const url of urls){
            if(url===world && z>14)continue;
            if(url===usgs && z>16)continue;
            try{
                const answer=await readTile(url,undefined,undefined,signal);
                if(answer.status!==200)continue;
                const bytes=answer.bytes?answer.bytes.slice().buffer:Uint8Array.from(atob(answer.bodyBase64||""),c=>c.charCodeAt(0)).buffer;
                if(bytes.byteLength<200)continue;
                streetStream.save(key,bytes).catch(()=>{});
                return bytes;
            }catch(_){}
        }
        return null;
    }
    const pixel = p => {
        if(gl)return gl.project(...degrees(p));
        const dx=(p[0]-center[0])*zoom,dy=(p[1]-center[1])*zoom;
        if(!bearing)return [dx+width/2,dy+height*anchor];
        const c=Math.cos(bearing),s=Math.sin(bearing);
        return [dx*c+dy*s+width/2,-dx*s+dy*c+height*anchor];
    };
    const world = (x,y) => {
        if(gl)return project(...gl.unproject(x,y));
        const u=(x-width/2)/zoom,v=(y-height*anchor)/zoom;
        if(!bearing)return [u+center[0],v+center[1]];
        const c=Math.cos(bearing),s=Math.sin(bearing);
        return [u*c-v*s+center[0],u*s+v*c+center[1]];
    };
    let overview=false,near=null,fixTime=0;
    let moved=false,atlasLoad,planning=false;
    let hike=null,hikeMode=false,dragging=null,waterPoints=[],contourIndex=null;
    let trackGap=true,recording=null,activeTrack=[],shownTrack=null,savedTracks=[],trackNotice=null;
    const waterPoint=kind=>/^(?:seasonal )?spring$|^hot spring$|^drinking water$|^waterfall$/i.test(kind||"");
    const waterKind=kind=>/^(?:seasonal )?(?:spring|stream|river|lake|pond)$|^(?:hot spring|reservoir|canal|ditch|waterfall|drinking water)$|^thermal spring(?:\b|$)/i.test(kind||"");
    let streaming=localStorage.getItem("map.stream")!=="off";
    const stream=window.streetStream?.create(window.mapReader?.(),render);
    if(stream)window.terrain?.useSource?.(key=>streetStream.item(key));
    function bound(){
        const [lat,lon]=degrees(center);
        center=project(Math.max(-85,Math.min(85,lat)),Math.max(-180,Math.min(180,lon)));
    }
    function backdrop(coverage){
        const [lat,lon]=degrees(center);
        const corners=[world(0,0),world(width,0),world(0,height),world(width,height)].map(p=>degrees(p));
        const [north,west,south,east]=[Math.max(...corners.map(c=>c[0])),Math.min(...corners.map(c=>c[1])),Math.min(...corners.map(c=>c[0])),Math.max(...corners.map(c=>c[1]))];
        const bounds=[west,south,east,north];
        if(moved || outside || driving())atlasLoad??=locationOverview.load().then(render).catch(()=>{atlasLoad=null;});
        const drawTiles=()=>stream?.draw(ctx,bounds,width,(y,x)=>pixel(project(y,x)),streaming && (moved || !!outside || driving()),coverage);
        if(!atlasLoad || bearing){ctx.fillStyle="#e9efdf";ctx.fillRect(0,0,width,height);drawTiles();}
        else locationOverview.draw(ctx,width,height,{latitude:lat,longitude:lon,scale:zoom*111110,dx:width/(east-west),background:true},drawTiles);
    }
    function line(points) {
        for(let i=0;i<points.length;i++) {
            const [x,y]=pixel(points[i]);
            if(i) ctx.lineTo(x,y); else ctx.moveTo(x,y);
        }
    }
    function stroke(points,color,size) {
        ctx.beginPath(); line(points); ctx.lineWidth=size; ctx.strokeStyle=color; ctx.stroke();
    }
    function marker(point,color,r=7) {
        if(!point) return;
        const [x,y]=pixel(point);
        ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
        ctx.lineWidth=2.5;ctx.strokeStyle="#fff";ctx.stroke();
    }
    // Contours of downloaded catalog regions, from their stored elevation tiles around the view.
    let terrainPending=null,regionIndex=null;
    function contourCells(lines){
        const cells=new Map();
        for(const c of lines){
            const key=Math.floor(c.line[0][0]/500)+"|"+Math.floor(c.line[0][1]/500);
            if(!cells.has(key))cells.set(key,[]);
            cells.get(key).push(c);
        }
        return cells;
    }
    function strokeContours(cells,interval){
        const [l,t]=world(0,0),[r,b]=world(width,height);
        for(let i=Math.floor(l/500)-1;i<=Math.floor(r/500);i++)for(let j=Math.floor(t/500)-1;j<=Math.floor(b/500);j++){
            for(const {level,line:seg} of cells.get(i+"|"+j)||[]){
                const index=level%(interval*5)===0;
                ctx.strokeStyle=index?"rgba(140,98,57,.75)":"rgba(140,98,57,.38)";ctx.lineWidth=index?1.3:.8;
                ctx.beginPath();ctx.moveTo(...pixel(seg[0]));ctx.lineTo(...pixel(seg[1]));ctx.stroke();
            }
        }
    }
    function regionContours(){
        if(!window.terrain?.prepareView)return;
        const [north,west]=degrees(world(0,0)),[south,east]=degrees(world(width,height));
        terrainPending??=terrain.prepareView([west,south,east,north])
            .then(changed=>{terrainPending=null;if(changed){regionIndex=null;render();}})
            .catch(()=>{terrainPending=null;});
        if(!terrain.regionalView())return;
        const interval=zoom>1.2?10:zoom>.4?20:50;
        if(regionIndex?.interval!==interval)regionIndex={interval,cells:contourCells(terrain.viewContours(interval,project))};
        strokeContours(regionIndex.cells,interval);
    }
    let gesture=null,labelsInView=[];
    // The route on the drawn map: the other routes, the chosen one with its traffic, dots for a walk, and the straight
    // parts with no mapped path. Sent again only when it changed.
    function rulerDraw(){
        const scale=Math.max(1,10**Math.floor(Math.log10(94/zoom)));
        const step=scale*([5,2,1].find(n=>scale*n*zoom<=94)||1);
        const ruler=$(".ruler");
        ruler.style.width=Math.max(28,step*zoom)+"px";ruler.textContent=metres(step);
    }
    function drawTracks(){
        if(picked && !itinerary && !near && tab==="explore"){
            const lines=api.trailLines(picked);
            if(lines.length){
                ctx.save();ctx.lineJoin=ctx.lineCap="round";
                for(const path of lines)stroke(path,"#ffffff",7);
                ctx.setLineDash([8,4]);
                for(const path of lines)stroke(path,"#06654e",4);
                ctx.restore();
            }
        }
        for(const [points,color] of [[shownTrack?.points,"#b3261e"],[recording?activeTrack:null,"#e8590c"]]){
            if(!points || points.length<2)continue;
            ctx.save();ctx.lineJoin=ctx.lineCap="round";
            // A pause starts a new part. The jump between parts is never drawn.
            const parts=[];
            for(const p of points){if(p[5] || !parts.length)parts.push([]);parts.at(-1).push(project(p[0],p[1]));}
            for(const line of parts)if(line.length>1){stroke(line,"white",7);stroke(line,color,3.5);}
            ctx.restore();
        }
        if(hikeMode && hike){
            ctx.save();ctx.lineJoin=ctx.lineCap="round";
            if(hike.result?.line.length){stroke(hike.result.line,"white",9);stroke(hike.result.line,"#7b3fa0",5);}
            ctx.font="700 12px system-ui";ctx.textAlign="center";ctx.textBaseline="middle";
            hike.points.forEach((q,i)=>{
                const p=project(...q),[x,y]=pixel(p);
                marker(p,i===0?"#1d7a46":i===hike.points.length-1?"#a3261f":"#7b3fa0",11);
                ctx.fillStyle="white";ctx.fillText(String(i+1),x,y);
            });
            ctx.restore();
        }
    }
    function drawMarks(){
        if(!gl)for(const p of pins) marker(p.point,"#e1942c",5);
        else if(pins.length){
            // Saved places: the icon of their list on a disc of its color.
            ctx.save();ctx.textAlign="center";ctx.textBaseline="middle";ctx.font='14px "Material Symbols Outlined"';
            for(const p of pins){
                const [x,y]=pixel(p.point);
                if(x<-20||y<-20||x>width+20||y>height+20)continue;
                ctx.beginPath();ctx.arc(x,y,zoom>.05?11:5,0,7);ctx.fillStyle=PIN_COLORS[p.symbol]||PIN_COLORS.bookmark;ctx.fill();ctx.lineWidth=2;ctx.strokeStyle="#fff";ctx.stroke();
                if(zoom>.05){ctx.fillStyle="#fff";ctx.fillText(p.symbol||"bookmark",x,y+.5);}
            }
            ctx.restore();
        }
        if(gl && picked?.outline && !itinerary){
            ctx.save();ctx.lineJoin=ctx.lineCap="round";
            for(const line of picked.outline)stroke(line,"#d93a2b22",9);
            ctx.setLineDash([7,6]);
            for(const line of picked.outline)stroke(line,"#d93a2b",2.4);
            ctx.restore();
        }
        if(near){
            field.classList.toggle("changed",near.zoom!==zoom || distance(near.center,center)*zoom>1);
            ctx.font="bold 12px system-ui";ctx.textAlign="center";ctx.textBaseline="middle";
            near.groups=[];
            if(gl)resultPins();else for(const [i,result] of results.entries()){
                const point=result.point;
                const group=near.groups.find(g=>distance(g.point,point)*zoom<36);
                if(group)group.items.push(result);
                else near.groups.push({point,index:i,items:[result]});
            }
            if(!gl)for(const {point,index,items} of near.groups){
                const multiple=items.length>1;
                marker(point,multiple?"#125751":"#ab3f25",multiple?16:12);
                ctx.fillStyle="white";ctx.fillText(multiple?items.length+"+":String(index+1),...pixel(point));
            }
        }
        // Reports: police, crash, hazard, closure and camera, where warnings are allowed.
        if(road.reports.length && (itinerary?.mode==="drive" || tracking)){
            ctx.save();ctx.textAlign="center";ctx.textBaseline="middle";
            for(const r of road.reports){
                if(!reportShown(r.type))continue;
                const [x,y]=pixel(r.point);
                if(x<-20 || y<-20 || x>width+20 || y>height+20)continue;
                ctx.beginPath();ctx.arc(x,y,15,0,Math.PI*2);ctx.fillStyle=r.type==="police"?"#1a56c4":r.type==="closure"?"#b3261e":"#e37400";ctx.fill();
                ctx.lineWidth=2.5;ctx.strokeStyle="white";ctx.stroke();
                ctx.fillStyle="white";ctx.font='19px "Material Symbols Outlined"';ctx.fillText(dangerZone(r.type)?"warning":reportIcons[r.type],x,y+1);
            }
            ctx.restore();
        }
        if(!gl)marker(from?.point,"#115848",8);const goalPoint=(picked && picked.name!=="My location"?picked:destination)?.point;
        if(gl){if(!picked?.outline || itinerary)dropPin(goalPoint);}else marker((picked||destination)?.point,"#d84f3e",9);
        if(driving() && (drive.shown||drive.point)){
            // The car: an arrow in its heading, the map turned so it points up.
            const [x,y]=pixel(drive.shown||drive.point),turn=((drive.heading??0)*Math.PI/180)-bearing;
            ctx.save();ctx.translate(x,y);ctx.rotate(turn);
            ctx.beginPath();ctx.arc(0,0,19,0,Math.PI*2);ctx.fillStyle="#ffffffe0";ctx.fill();
            ctx.beginPath();ctx.moveTo(0,-15);ctx.lineTo(11,11);ctx.lineTo(0,5);ctx.lineTo(-11,11);ctx.closePath();
            ctx.fillStyle="#1967dc";ctx.fill();ctx.lineWidth=2;ctx.strokeStyle="white";ctx.stroke();ctx.restore();
        }else{
            const me=outside?project(outside.latitude,outside.longitude):gps,h=compass?.state.heading;
            if(compass && me && !compass.on && !document.hidden)compass.start(degrees(me));
            // The heading: a cone and an arrow head on the dot, from the compass (compass.js), else the GPS course.
            if(me && h!=null){
                const [x,y]=pixel(me);
                ctx.save();ctx.translate(x,y);ctx.rotate(h*Math.PI/180-bearing);
                ctx.beginPath();ctx.moveTo(0,0);ctx.arc(0,0,36,-Math.PI/2-.42,-Math.PI/2+.42);ctx.closePath();
                ctx.fillStyle=compass.state.source==="gps"?"#186eda33":"#186eda55";ctx.fill();
                if(!gl){ctx.beginPath();ctx.moveTo(0,-20);ctx.lineTo(7,-10);ctx.lineTo(-7,-10);ctx.closePath();ctx.fillStyle="#186eda";ctx.fill();}
                ctx.restore();
            }
            if(gl && me){
                const [x,y]=pixel(me),r=myAccuracy*zoom;
                if(r>14){ctx.beginPath();ctx.arc(x,y,Math.min(r,width),0,7);ctx.fillStyle="#1a66e81f";ctx.fill();}
                ctx.beginPath();ctx.arc(x,y,11,0,7);ctx.fillStyle="#fff";ctx.shadowColor="#0005";ctx.shadowBlur=5;ctx.fill();ctx.shadowColor="transparent";
                ctx.beginPath();ctx.arc(x,y,7.5,0,7);ctx.fillStyle="#1a66e8";ctx.fill();
            }else marker(me,"#186eda",8);
        }
        compassUpdate();
        if(framed && field.dataset.view==="frame"){
            // Everything outside of the frame in shade.
            const [x0,y0,x1,y1]=frameBox();
            ctx.save();ctx.fillStyle="#0a2a2f8c";ctx.beginPath();ctx.rect(0,0,width,height);ctx.rect(x0,y0,x1-x0,y1-y0);ctx.fill("evenodd");
            ctx.strokeStyle="#1a66e8";ctx.lineWidth=3;ctx.strokeRect(x0,y0,x1-x0,y1-y0);ctx.restore();
            frameSize();
        }
        if(planning){
            const radius=candidate.km*500*zoom;
            const [u,v]=pixel(center);
            ctx.save();ctx.fillStyle="#155b551c";ctx.strokeStyle="#124e4a";ctx.lineWidth=2;
            ctx.fillRect(u-radius,v-radius,2*radius,2*radius);
            ctx.strokeRect(u-radius,v-radius,2*radius,2*radius);ctx.restore();
        }
        people?.draw((lat,lon)=>pixel(project(lat,lon)));
    }
    // The results on the drawn map: the best ones a pin with the icon of their kind and their name, where there is
    // room; the others a small red dot.
    function resultPins(){
        const boxes=[],names=[],free=(list,b)=>list.every(o=>b[2]<o[0]||b[0]>o[2]||b[3]<o[1]||b[1]>o[3]),dots=[];
        const dark=field.dataset.theme==="dark",me=!outside && gps?pixel(gps):null;
        if(me)names.push([me[0]-12,me[1]-12,me[0]+12,me[1]+12]);
        ctx.save();ctx.textBaseline="middle";ctx.lineJoin="round";
        const pinsHere=[];
        for(const [i,p] of results.entries()){
            const [x,y]=pixel(p.point);
            if(x<-30||y<-30||x>width+30||y>height+40)continue;
            const box=[x-14,y-36,x+14,y+2];
            near.groups.push({point:p.point,index:i,items:[p],x,y});
            if(free(boxes,box)){boxes.push(box);names.push(box);pinsHere.push([p,x,y]);}else dots.push([x,y]);
        }
        for(const [x,y] of dots){ctx.beginPath();ctx.arc(x,y,5,0,7);ctx.fillStyle="#d93a2b";ctx.fill();ctx.lineWidth=1.6;ctx.strokeStyle="#fff";ctx.stroke();}
        for(const [p,x,y] of pinsHere.reverse()){
            const {symbol}=mapGl.kindIcon(p.kind);
            dropPin(p.point,"#d93a2b",symbol);
        }
        ctx.font="600 12.5px Roboto,system-ui,sans-serif";
        for(const [p,x,y] of pinsHere.reverse()){
            const label=p.name.length>22?p.name.slice(0,21).trimEnd()+"…":p.name,w=ctx.measureText(label).width;
            for(const left of [false,true]){
                const at=left?x-17-w:x+17,box=[at-2,y-29,at+w+2,y-13];
                if(at<4 || at+w>width-4 || !free(names,box))continue;
                names.push(box);ctx.textAlign="left";ctx.lineWidth=3.4;ctx.strokeStyle=dark?"#14191bdd":"#ffffffee";ctx.strokeText(label,at,y-21);
                ctx.fillStyle=dark?"#ff9d94":"#b3261e";ctx.fillText(label,at,y-21);break;
            }
        }
        ctx.restore();
    }
    // A pin: a drop with a white dot, its tip on the place.
    function dropPin(point,color="#d93a2b",symbol=""){
        if(!point)return;
        const [x,y]=pixel(point);
        ctx.save();ctx.translate(x,y);
        ctx.beginPath();ctx.ellipse(0,0,6,2.4,0,0,7);ctx.fillStyle="#0003";ctx.fill();
        ctx.beginPath();ctx.moveTo(0,0);ctx.bezierCurveTo(-3,-10,-13,-15,-13,-26);ctx.arc(0,-26,13,Math.PI,0);ctx.bezierCurveTo(13,-15,3,-10,0,0);ctx.closePath();
        ctx.fillStyle=color;ctx.fill();ctx.lineWidth=1.2;ctx.strokeStyle="#0004";ctx.stroke();
        if(symbol){ctx.fillStyle="#fff";ctx.font='17px "Material Symbols Outlined"';ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(symbol,0,-25.5);}
        else{ctx.beginPath();ctx.arc(0,-26,4.8,0,7);ctx.fillStyle="#fff";ctx.fill();}
        ctx.restore();
    }
    function drawOver(){
        const canvas=$("canvas");
        if(!canvas || !data)return;
        const dpr=Math.min(2,window.devicePixelRatio||1);
        width=field.clientWidth;height=field.clientHeight;bound();
        if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);}
        if(!gl.root.isConnected)canvas.after(gl.root);
        const [latitude,longitude]=degrees(center);
        glRoute();
        gl.camera({latitude,longitude,scale:zoom,bearing,pitch,anchor,width,height});
        ctx=canvas.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
        if($("#suggested"))suggestRegion();
        if(gl.look.type==="terrain" && !outside && !data.virtual && window.terrain?.ready() && zoom>.12){
            const interval=zoom>1.2?10:zoom>.4?20:50;
            if(contourIndex?.interval!==interval)contourIndex={interval,cells:contourCells(terrain.contours(interval,project))};
            strokeContours(contourIndex.cells,interval);
        }
        drawTracks();
        const alone=field.dataset.view==="step-view",alts=!alone && !tracking && itinerary?.mode==="drive" && trip?.alternatives?.length>1?trip.alternatives:[];
        const ride=!itinerary && trip?.mode==="transit"?trip.transit?.[trip.transitPick??0]:null;
        if(ride)for(const l of ride.legs)if(l.mode!=="WALK"){const line=decodeLine(l.line,l.precision);if(line.length)ring(project(...line[0]));}
        if(itinerary && !tracking && trip && !alone)routeTimes(alts.length?alts:[itinerary]);
        if(itinerary){
            if(!gps || distance(gps,itinerary.line[0])*zoom>26)ring(itinerary.line[0]);
            for(const st of trip?.stops||[])if(!st.passed)ring(st.point);
            if(itinerary.approach)ring(itinerary.line.at(-1));
        }
        // The turn of the step in the preview: a white arrow head on the route.
        if(field.dataset.view==="step-view" && itinerary){
            const st=itinerary.steps[stepAt],off=st?.offset||0,p=pointAt(itinerary,off).point,q=pointAt(itinerary,Math.min(itinerary.metres,off+30)).point,[x,y]=pixel(p),[u,v]=pixel(q);
            ctx.save();ctx.translate(u,v);ctx.rotate(Math.atan2(v-y,u-x));ctx.beginPath();ctx.moveTo(16,0);ctx.lineTo(-9,-13);ctx.lineTo(-3,0);ctx.lineTo(-9,13);ctx.closePath();
            ctx.fillStyle="#fff";ctx.fill();ctx.lineWidth=2.5;ctx.strokeStyle="#0b3d91";ctx.stroke();ctx.restore();ring(p);
        }
        if(field.dataset.view==="timeline")for(const x of timelineDay?.items||[])if(x.type==="stop")ring(project(x.lat,x.lon));
        drawMarks();
        const top=$(".north");
        if(top){top.hidden=Math.abs(bearing)<.02 && pitch<1 || driving();top.style.setProperty("--turn",(-bearing*180/Math.PI).toFixed(1)+"deg");}
        const state=$(".tile-state");
        if(state){state.textContent=gl.tiles.missing.size && !(streaming && navigator.onLine!==false)?"Not downloaded here":"";state.hidden=!state.textContent;}
        rulerDraw();
        $(".credit").textContent=(gl.look.type==="satellite"?"USGS · Sentinel-2 cloudless by EOX · ":gl.look.type==="terrain"?"Terrain Tiles · ":"")+"© OpenMapTiles © OpenStreetMap · Overture";
    }
    // The start, a stop and the end of a route: a white ring.
    function ring(point){
        const [x,y]=pixel(point);
        ctx.beginPath();ctx.arc(x,y,7,0,7);ctx.fillStyle="#fff";ctx.fill();ctx.lineWidth=3;ctx.strokeStyle="#1f2a2e";ctx.stroke();
    }
    // The time of each route on the map, at a point that only this route has.
    function routeTimes(alts){
        ctx.save();ctx.font="700 14px system-ui";ctx.textAlign="center";ctx.textBaseline="middle";
        const order=alts.filter(r=>r!==itinerary).concat(alts.filter(r=>r===itinerary));
        for(const r of order){
            const others=alts.filter(o=>o!==r);
            const inView=q=>{const [x,y]=pixel(q);return x>50 && x<width-50 && y>150 && y<height*.62;};
            const spots=r.line.filter((q,i)=>i%Math.max(1,r.line.length>>7)===0);
            const spot=spots.filter(inView).filter(q=>others.every(o=>alongRoute(o,q,0,Infinity).gap*zoom>14));
            const at=spot[spot.length>>1]||spots.filter(inView)[0]||r.line[r.line.length>>1];
            const [x,y]=pixel(at),text=duration(seconds(r)),w=ctx.measureText(text).width+20,on=r===itinerary;
            ctx.shadowColor="#0004";ctx.shadowBlur=5;ctx.shadowOffsetY=1;
            ctx.fillStyle=on?"#1a57c9":isDark()?"#2a363b":"#ffffff";
            ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+7,y-9);ctx.lineTo(x+16,y-9);ctx.closePath();ctx.fill();
            ctx.beginPath();ctx.roundRect?.(x+2,y-36,w,28,6);ctx.fill();
            ctx.shadowColor="transparent";ctx.fillStyle=on?"#fff":isDark()?"#dfe7e9":"#26343a";ctx.fillText(text,x+2+w/2,y-21.5);
            r.tag=[x+2,y-36,w,28];
        }
        ctx.restore();
    }
    let routeShown="";
    function glRoute(){
        // The preview of the steps shows one route, without the others.
        const alts=field.dataset.view!=="step-view" && !tracking && itinerary?.mode==="drive" && trip?.alternatives?.length>1?trip.alternatives:[];
        const key=itinerary?[itinerary.line.length,itinerary.metres,itinerary.line[0],itinerary.line.at(-1),itinerary.mode,alts.length,trip?.choice,road.at,road.speeds.size,itinerary.incomplete,regionName].join("|"):trip?.mode==="transit"?"transit|"+(trip.transitPick??0)+"|"+(trip.transit?.[0]?.start||""):"none";
        const daily=field.dataset.view==="timeline"?timelineDay:null;
        if(key+(daily?daily.date+"|"+daily.items.length:"")===routeShown)return;
        routeShown=key+(daily?daily.date+"|"+daily.items.length:"");
        // Transit: the chosen trip in the colors of its lines; the first one while the list shows.
        const ride=trip?.mode==="transit"?trip.transit?.[trip.transitPick??0]:null;
        if(!itinerary && ride)return gl.route(ride.legs.map(l=>({kind:l.mode==="WALK"?"walk":"route",color:l.color,line:decodeLine(l.line,l.precision)})).filter(f=>f.line.length>1));
        if(!itinerary)return gl.route((daily?.items||[]).filter(x=>x.type==="move").map(x=>({kind:x.mode==="walk"?"walk":"route",line:x.line})));
        const deg=line=>line.map(p=>degrees(p)),out=[];
        for(const r of alts)if(r!==itinerary)out.push({kind:"other",line:deg(r.line)});
        const walk=!["drive","bike"].includes(itinerary.mode) && !itinerary.trail,line=itinerary.line.slice();
        const gap=itinerary.unmapped||{};
        if(gap.start && line.length>2){out.push({kind:"gap",line:deg(line.slice(0,2))});line.shift();}
        if(gap.end && line.length>2){out.push({kind:"gap",line:deg(line.slice(-2))});line.pop();}
        out.push({kind:itinerary.incomplete?"gap":walk?"walk":"route",line:deg(line)});
        if(itinerary.mode==="drive" && road.speeds.size)for(const s of slowParts(itinerary))out.push({kind:"slow",color:s.color,line:deg(s.line)});
        gl.route(out);
    }
    // Traffic: orange where the speed now is under 3/4 of the road speed, red under 0.45.
    function slowParts(route){
        const out=[];
        for(const part of route.parts||[]){
            const now=road.speeds.get(part.seg);
            if(!Number.isFinite(now) || !part.free)continue;
            const ratio=now/part.free;
            if(ratio>=.75)continue;
            const a=part.offset,b=part.offset+part.length,line=[];
            let along=0;
            for(let i=1;i<route.line.length;i++){
                const d=distance(route.line[i-1],route.line[i]);
                if(along+d>=a && along<=b){if(!line.length)line.push(route.line[i-1]);line.push(route.line[i]);}
                along+=d;
            }
            if(line.length>1)out.push({line,color:ratio<.45?"#c5221f":"#f29900"});
        }
        return out;
    }
    function draw() {
        frame=0;
        if(gl)return drawOver();
        if(gesture){
            const [x,y]=pixel(gesture.center);
            const canvas=$("canvas");
            if(field.classList.contains("people-open"))people?.draw((lat,lon)=>pixel(project(lat,lon)));
            canvas.style.transformOrigin="50% "+anchor*100+"%";
            canvas.style.transform="translate3d("+(x-width/2)+"px,"+(y-height*anchor)+"px,0) scale("+zoom/gesture.zoom+")";
            return;
        }
        $("canvas").style.transform="";
        if(stream && $("#suggested"))suggestRegion();
        const dpr=Math.min(2,window.devicePixelRatio||1);
        // The canvas is taller than the screen while driving (tilted, the horizon above the top), so draw at its size.
        width=canvas0().clientWidth||field.clientWidth;height=canvas0().clientHeight||field.clientHeight;
        bound();
        const canvas=$("canvas");
        if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){
            canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
        }
        ctx=canvas.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);
        const [x,y]=pixel([0,0]);
        const beyond=outside || !!bearing || !!data.virtual || x>0 || y>0 || x+size[0]*zoom<width || y+size[1]*zoom<height;
        const coverage=[];
        if(beyond)backdrop(coverage);else stream?.stop();
        if(beyond && stream && !outside && zoom>.12)regionContours();
        const state=$(".tile-state");
        state.textContent=beyond && stream && moved?stream.status():"";
        state.hidden=!state.textContent;
        const detail=!outside && !bearing && !data.virtual && (!beyond || zoom>.17) && x<width && y<height && x+size[0]*zoom>0 && y+size[1]*zoom>0;
        if(detail){
            ctx.save();ctx.beginPath();ctx.rect(x,y,size[0]*zoom,size[1]*zoom);ctx.clip();
            ctx.fillStyle="#f4f1e9";ctx.fillRect(0,0,width,height);
            ctx.lineJoin=ctx.lineCap="round";
            const colors={building:"#e3dfd4",land_use:"#b9deba",water:"#82cce4",square:"#efe9d9"};
            const visible = box => box[2]>=center[0]-width/2/zoom && box[0]<=center[0]+width/2/zoom &&
                box[3]>=center[1]-height*.44/zoom && box[1]<=center[1]+height*.56/zoom;
            for(const area of data.land) {
                if(!visible(area.box)) continue;
                ctx.beginPath(); for(let i=1;i<area.length;i++) line(area[i]);
                ctx.fillStyle=colors[area[0]];ctx.fill("evenodd");
            }
            // Contours: 10 m when close, 20 m, then 50 m. Every fifth line is an index contour.
            if(window.terrain?.ready() && zoom>.12){
                const interval=zoom>1.2?10:zoom>.4?20:50;
                if(contourIndex?.interval!==interval)contourIndex={interval,cells:contourCells(terrain.contours(interval,project))};
                strokeContours(contourIndex.cells,interval);
            }
            for(const [kind,,path] of (data.waterways||[]).filter(r=>visible(r.box))){
                if(kind.startsWith("seasonal"))ctx.setLineDash([5,3]);
                stroke(path,"#4aa3d8",Math.max(1.2,Math.min(8,zoom*(/river|canal/.test(kind)?6:2.5))));
                ctx.setLineDash([]);
            }
            const roads=data.roads.filter(r=>visible(r.box));
            const trailKinds=["footway","path","steps","track","bridleway","cycleway"];
            for(const border of [true,false]) for(const [kind,,path] of roads){
                const small=trailKinds.includes(kind);
                if(small && zoom<.45) continue;
                if(small && !border && ["path","track","bridleway"].includes(kind)){
                    // Unpaved trails and tracks are dashed brown, as on a topographic map.
                    ctx.setLineDash(kind==="track"?[7,4]:[4,3]);
                    stroke(path,kind==="track"?"#8a6a3b":"#a0522d",Math.max(1.3,Math.min(6,zoom*1.4)));
                    ctx.setLineDash([]);
                    continue;
                }
                stroke(path,border?"#d9d3c6":small?"#faf9f4":"white",Math.max(1.3,Math.min(23,zoom*(small?1.7:6)))+(border?1.1:0));
            }
            const labels=[], names=new Set();
            function label(s,point,color,size,angle=0) {
                if(!s || names.has(s)) return;
                const [x,y]=pixel(point);
                if(x<0 || y<0 || x>width || y>height) return;
                ctx.font="600 "+size+"px system-ui";
                const w=ctx.measureText(s).width/2+6;
                const rx=Math.abs(Math.cos(angle))*w+6, ry=Math.abs(Math.sin(angle))*w+10;
                if(labels.some(b=>Math.abs(x-b.x)<rx+b.rx && Math.abs(y-b.y)<ry+b.ry)) return;
                labels.push({x,y,rx,ry});names.add(s);
                ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.textAlign="center";ctx.textBaseline="middle";
                ctx.lineWidth=3;ctx.strokeStyle="#fffef9";ctx.strokeText(s,0,0);
                ctx.fillStyle=color;ctx.fillText(s,0,0);ctx.restore();
            }
            for(const [s,p] of data.region ? [] : landmarks) label(s,p,"#755532",13);
            for(const [,s,path] of roads){
                const a=path[0], b=path.at(-1);
                if(!s || distance(a,b)*zoom<s.length*5) continue;
                let angle=Math.atan2(b[1]-a[1],b[0]-a[0]);
                if(Math.abs(angle)>Math.PI/2) angle+=Math.PI;
                label(s,[(a[0]+b[0])/2,(a[1]+b[1])/2],"#67736e",11,angle);
            }
            if(zoom>.3)for(const p of waterPoints){
                const [x,y]=pixel(p.point);
                if(x<0 || y<0 || x>width || y>height)continue;
                marker(p.point,/drinking/i.test(p.kind)?"#0b5fa5":"#2f8fd0",5);
            }
            if(zoom>1.25) for (const p of labelsInView) {
                label(p.name,p.point,"#306658",11);
            }
            ctx.restore();
        }
        if(!detail && !outside && !bearing && !data.virtual && zoom>.001 && x<width && y<height && x+size[0]*zoom>0 && y+size[1]*zoom>0){
            ctx.save();ctx.beginPath();ctx.rect(0,0,width,height);
            for(const [l,t,r,b] of coverage)ctx.rect(l,t,r-l,b-t);
            ctx.clip("evenodd");ctx.lineJoin=ctx.lineCap="round";
            const z=Math.round(Math.log2(zoom*(data.region?.scale||80480)));
            for(const [kind,,path] of data.roads){
                if(["motorway","primary","secondary","trunk","tertiary"].includes(kind))stroke(path,"#e1be86",2.6);
                else if(z>=11 && !["footway","path","steps","service"].includes(kind))stroke(path,z>=12?"#fff":"#d3bd96",z>=12?1.6:1.2);
            }
            ctx.restore();
        }
        drawTracks();
        const alts=!tracking && itinerary?.mode==="drive" && trip?.alternatives?.length>1?trip.alternatives:[];
        if(alts.length){
            ctx.save();ctx.lineJoin=ctx.lineCap="round";
            for(const r of alts)if(r!==itinerary){stroke(r.line,"#6f8fb8",9);stroke(r.line,"#b9cdea",5);}
            ctx.restore();
        }
        if(itinerary) {
            ctx.save();
            if(itinerary.incomplete)ctx.setLineDash([8,6]);
            const wide=driving()?1.8:1;
            stroke(itinerary.line,"white",9*wide);stroke(itinerary.line,itinerary.incomplete?"#805119":"#126bd5",5*wide);
            // Traffic: orange where the speed now is under 3/4 of the road speed, red under 0.45.
            if(itinerary.mode==="drive" && road.speeds.size)for(const part of itinerary.parts||[]){
                const now=road.speeds.get(part.seg);
                if(!Number.isFinite(now) || !part.free)continue;
                const ratio=now/part.free;
                if(ratio>=.75)continue;
                const a=part.offset,b=part.offset+part.length,line=[];
                let along=0;
                for(let i=1;i<itinerary.line.length;i++){
                    const d=distance(itinerary.line[i-1],itinerary.line[i]);
                    if(along+d>=a && along<=b)line.push(itinerary.line[i-1],itinerary.line[i]);
                    along+=d;
                }
                if(line.length>1)stroke(line,ratio<.45?"#c5221f":"#f29900",5*wide);
            }
            ctx.restore();
            // Route times on the map, at a point that only this route has.
            if(alts.length){
                ctx.font="700 13px system-ui";ctx.textAlign="center";ctx.textBaseline="middle";
                for(const r of alts){
                    const others=alts.filter(o=>o!==r);
                    const spot=r.line.filter((q,i)=>i%3===1).find(q=>others.every(o=>alongRoute(o,q,0,Infinity).gap>120))||r.line[r.line.length>>1];
                    const [x,y]=pixel(spot),text=duration(r.seconds),w=ctx.measureText(text).width+14,on=r===itinerary;
                    ctx.fillStyle=on?"#126bd5":"white";ctx.strokeStyle="#126bd5";ctx.lineWidth=1.5;
                    ctx.beginPath();ctx.roundRect?.(x-w/2,y-12,w,24,6);ctx.fill();ctx.stroke();
                    ctx.fillStyle=on?"white":"#163a66";ctx.fillText(text,x,y);
                }
            }
            if(itinerary.approach)marker(itinerary.line.at(-1),"#115848",9);
            if(itinerary.incomplete){marker(itinerary.line[0],"#805119");marker(itinerary.line.at(-1),"#805119");}
        }
        drawMarks();
        rulerDraw();
        $(".credit").textContent=beyond?"© OpenStreetMap · Overture · Natural Earth":data.region?"© OpenStreetMap contributors · Overture · Maps":"© OpenStreetMap contributors · Overture · ANNCSU";
    }
    const landmarks = [
        ["Duomo",project(43.7731,11.256)],["Ponte Vecchio",project(43.768,11.2531)],
        ["Uffizi",project(43.7678,11.2553)],["Palazzo Vecchio",project(43.7693,11.256)],
        ["Santa Maria Novella",project(43.7747,11.2494)],["Palazzo Pitti",project(43.7652,11.2498)],
        ["San Lorenzo",project(43.7755,11.2539)],["Santa Croce",project(43.7687,11.2625)]
    ];
    function fit(path){
        overview=true;
        let lo=Infinity,hi=-Infinity,top=Infinity,bottom=-Infinity;
        for(const [x,y] of path){lo=Math.min(lo,x);hi=Math.max(hi,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
        // A drive route sits between the search bar and the taller Drive sheet: about 0.13 to 0.45 of the height.
        const tall=itinerary?.mode==="drive";
        zoom=Math.max(.001,Math.min(3,(width-80)/Math.max(10,hi-lo),height*(tall?.27:.34)/Math.max(10,bottom-top)));
        center=[(lo+hi)/2,(top+bottom)/2+height*(tall?.15:.06)/zoom]; render();
    }
    // One sheet for every job. opts: noClose (the sheet has its own end button), tools (round buttons beside the X),
    // size: "peek" (the title only), "half" or "full" (a page), kind: a class for the styles.
    // SOS shows on the map itself (idle, a place card, my location) and on walking guidance; not over search,
    // directions, a drive, People or settings. explore() sets sosSpot for the sheets where it belongs.
    let sosSpot=false,onMap=false;
    function panel(title,subtitle,actions="",body="",keepNearby=false,opts={}){
        field.classList.toggle("sos-here",sosSpot || !!(tracking && !drive));sosSpot=false;
        // A sheet over the drive (search along the route, Share ETA, a card): the speed sign would cover it.
        field.classList.toggle("drive-sheet",!!(drive && drive.sheet && drive.sheet!=="main"));
        // Walking guidance: the map, the turn and the bar; the search bar, chips and tabs go (Google Maps).
        field.classList.toggle("guiding",!!(tracking && !drive));
        // Directions: From and To replace the search bar, the chips and the tabs (Google Maps).
        field.classList.toggle("trip-open",body.includes('<div class="trip">'));
        if(!body.includes('<div class="trip">'))$(".ends-card")?.remove();
        if(field.classList.contains("people-open") && !body.includes('class="people-sheet"')){
            people.leave();if(tab==="people")tab="explore";
        }
        if(planning){planning=false;field.classList.remove("planning");render();}
        if(hikeMode && title!=="Plan a hike"){hikeMode=false;render();}
        if(near && !keepNearby){near=null;render();}
        const same=field.dataset.view===(opts.kind||title);
        if(!keepNearby && !same)expandResults(false);
        field.dataset.view=opts.kind||title;
        field.classList.toggle("nearby",keepNearby);
        field.classList.toggle("downloads",title==="Offline maps"||title==="Download a map"||body.includes('id="region-list"'));
        field.classList.toggle("locating",title==="Finding your location…" && !itinerary);
        field.classList.toggle("searching",title==="Search results"||opts.kind==="search");
        field.dataset.sheet=opts.size||"half";
        const scroll=same?$(".content").scrollTop:0;
        $(".content").style.height="";
        $(".content").innerHTML='<div class="rowline"><div><h2>'+escape(title)+'</h2><small>'+escape(subtitle)+'</small></div>'+
            '<div class="tools">'+(opts.tools||"")+
            (title===IDLE_TITLE&&!picked&&!from&&!body&&!opts.kind || opts.kind==="idle" || opts.noClose?"":button("close","close","Close","",false))+
            '</div></div>'+(actions?'<div class="actions">'+actions+'</div>':"")+body;
        $(".content").scrollTop=scroll;
        field.querySelectorAll("nav button").forEach(b=>b.classList.toggle("on",b.dataset.act===tab));
        fitSheet();
    }
    // The chosen place or the route stays in the part of the map that the sheet leaves free.
    function fitSheet(){
        const sheet=$(".panel");
        if(!sheet)return;
        field.style.setProperty("--sheet",Math.round(sheet.getBoundingClientRect().height)+"px");
    }
    function distanceLabel(point){
        if(!gps || Date.now()-fixTime>60000)return coord(point);
        const rad=Math.PI/180;
        const [a,b]=degrees(gps),[c,d]=degrees(point);
        const h=Math.sin((c-a)*rad/2)**2+Math.cos(a*rad)*Math.cos(c*rad)*Math.sin((d-b)*rad/2)**2;
        return metres(12742000*Math.asin(Math.sqrt(Math.min(1,h))))+(gl?"":" straight line");
    }
    // The battery on the guidance sheet of a walk or hike, with a warning at 20 % (Battery Status API in the WebView).
    let battery=null;
    navigator.getBattery?.().then(b=>{
        const update=()=>{battery={level:Math.round(b.level*100),charging:b.charging};
            if(tracking && tab==="explore" && $('[data-act="stop-guide"]') && !driving())explore();};
        update();b.addEventListener("levelchange",update);b.addEventListener("chargingchange",update);
    }).catch(()=>{});
    const batteryText=()=>!battery || battery.charging || battery.level>20?"":" · Battery "+battery.level+"% · Low: text your position now";
    const guideHere=(cl="")=>(window.mapSos?button("sos-position","sms","Text my position",cl):"")+(compass?button("compass","explore","Compass",cl):"");
    // "Text my position" (sos.js) and the compass, where the sheet shows my position.
    const hereActions=()=>(window.mapSos?button("sos-position","sms","Text my position"):"")+(compass?button("compass","explore","Compass"):"");
    let compassTarget=null,compassAim=false;
    const here=()=>gps && Date.now()-fixTime<120000?degrees(gps):outside?[outside.latitude,outside.longitude]:null;
    function compassGoal(){
        if(compassTarget)return compassTarget;
        const end=itinerary?.line?.length?{name:picked?.name||"Route end",point:itinerary.line.at(-1)}:null;
        const goal=end||(picked && picked.name!=="My location"?picked:destination);
        return goal?.point?{name:goal.name||"Destination",point:goal.point}:null;
    }
    function compassView(){
        tab="compass";
        const me=here();
        compass.start(me||undefined);
        const goal=compassGoal();
        const ticks=Array.from({length:12},(_,i)=>'<line x1="0" y1="-92" x2="0" y2="'+(i%3?-84:-78)+'" transform="rotate('+i*30+')"/>').join("");
        const letters=[["N",0],["E",90],["S",180],["W",270]].map(([t,a])=>'<text transform="rotate('+a+') translate(0 -62) rotate('+(-a)+')"'+(t==="N"?' class="north"':"")+'>'+t+'</text>').join("");
        panel("Compass",goal?"To "+goal.name:"Pick a point, or choose a destination",
            button("compass-pick","add_location","Pick a point")+(compassTarget?button("compass-clear","close","Clear point"):"")+
                (window.mapSos?button("sos-position","sms","Text my position"):"")+button("explore","map","Map"),
            '<div class="compass-box"><svg class="compass-dial" viewBox="-100 -100 200 200" role="img" aria-label="Compass">'+
            '<g class="compass-rose"><circle r="92"/>'+ticks+letters+'</g>'+
            '<g class="compass-goal" display="none"><path d="M0,-99 L8,-80 L-8,-80Z"/></g>'+
            '<path class="compass-me" d="M0,-50 L12,8 L0,-2 L-12,8Z"/></svg>'+
            '<p class="compass-read" aria-live="polite"></p><p class="compass-aim"></p><small class="compass-hint"></small></div>');
        compassUpdate();
    }
    function compassUpdate(){
        const dial=$(".compass-dial");
        if(!dial || !compass)return;
        const s=compass.state,h=s.heading,me=here(),goal=compassGoal(),turnTo=h??0;
        dial.querySelector(".compass-rose").setAttribute("transform","rotate("+(-turnTo).toFixed(1)+")");
        const aim=goal && me?mapCompass.aim(h,me,degrees(goal.point)):null;
        const g=dial.querySelector(".compass-goal");
        // SVG has no hidden attribute: display it is
        g.setAttribute("display",aim?"inline":"none");
        if(aim)g.setAttribute("transform","rotate("+(aim.bearing-turnTo).toFixed(1)+")");
        $(".compass-read").textContent=h==null?(s.source==="none"?"No compass":"Heading: waiting…"):Math.round(h)+"° "+mapCompass.cardinal(h)+(s.source==="gps"?" · GPS course":"");
        $(".compass-aim").textContent=!goal?"":!me?"No GPS fix yet: tap Locate for the distance and bearing.":
            metres(aim.distance)+" · bearing "+Math.round(aim.bearing)+"° "+mapCompass.cardinal(aim.bearing)+(aim.side?" · "+aim.side:"");
        $(".compass-hint").textContent=mapCompass.hint(s)+(h==null && s.source!=="none"?" North is up until the heading comes.":"");
    }
    // ---- Places used lately, Home, Work and labels: on this device, for every map ----
    const stored=(key,empty)=>{try{return JSON.parse(localStorage.getItem(key)||"null")??empty;}catch(_){return empty;}};
    const keepStored=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true;}catch(_){toast("Device storage is full. Not saved.");return false;}};
    const recentPlaces=()=>stored("map.recent",[]).filter(r=>r && r.name && Number.isFinite(r.lat) && Number.isFinite(r.lon));
    const asPlace=r=>({name:r.name,kind:r.kind||"Place",point:project(r.lat,r.lon),...(r.address?{address:r.address}:{}),...(r.meta?{meta:r.meta}:{}),...(r.label?{label:r.label}:{})});
    function noteRecent(p){
        if(!p?.point || p.usedAt || /^GPS/.test(p.kind||"") || ["My location","Dropped pin"].includes(p.name) || ["Track","Plan","Path"].includes(p.kind))return;
        const [lat,lon]=degrees(p.point),address=typeof p.address==="string"?p.address:placeAddress(p);
        const list=recentPlaces().filter(r=>!(r.name===p.name && Math.abs(r.lat-lat)<.0005 && Math.abs(r.lon-lon)<.0005));
        list.unshift({name:p.name,kind:p.kind,lat:+lat.toFixed(6),lon:+lon.toFixed(6),address,at:Date.now(),...(p.meta?{meta:p.meta}:{})});
        try{localStorage.setItem("map.recent",JSON.stringify(list.slice(0,60)));}catch(_){}
    }
    let shortRows=[];
    const shortcut=place=>{shortRows.push(place);return shortRows.length-1;};
    function placeLine(p,symbol,extra=""){
        return '<button type="button" class="item line" data-act="short-'+shortcut(p)+'"><span class="disc">'+icon(symbol)+'</span><span>'+escape(p.name)+'<small>'+escape(extra||p.address||placeKind(p))+'</small></span></button>';
    }
    const dayName=at=>{const d=new Date(at),t=new Date(),days=Math.round((new Date(t.getFullYear(),t.getMonth(),t.getDate())-new Date(d.getFullYear(),d.getMonth(),d.getDate()))/86400000);
        return days<=0?"Today":days===1?"Yesterday":days<7?d.toLocaleDateString([],{weekday:"long"}):d.toLocaleDateString([],{month:"short",day:"numeric"});};
    function recentRows(limit=12){
        let day="",html="";
        for(const r of recentPlaces().slice(0,limit)){
            const d=dayName(r.at);
            if(d!==day){html+='<div class="eyebrow">'+escape(d)+'</div>';day=d;}
            html+=placeLine(asPlace(r),"schedule",r.address||r.kind);
        }
        return html;
    }
    const homeWork=()=>'<div class="duo">'+[["home","Home","home"],["work","Work","work"]].map(([k,label,symbol])=>{
        const h=stored("map."+k,null);
        return '<button type="button" class="item line" data-act="'+(h?"short-"+shortcut({...asPlace(h),name:label,label}):"set-"+k)+'"><span class="disc on">'+icon(symbol)+'</span><span>'+label+'<small>'+escape(h?h.address||h.name:"Set location")+'</small></span></button>';
    }).join("")+'</div>';
    // The search page before typing (Google Maps): Home and Work, then the places used lately.
    let choosing=null;
    function searchHome(title="Search"){
        shortRows=[];
        const start=!!destination,end=!!from && !itinerary;
        panel(start?"Choose a starting point":end?"Choose a destination":choosing==="home"||choosing==="work"?"Set "+choosing:title,"","",
            (start || trip?.adding || choosing?'<button type="button" class="item line" data-act="'+(start?"route-gps":"use-here")+'"><span class="disc on">'+icon("my_location")+'</span><span>Your location</span></button>':"")+
            (start || end || trip?.adding || choosing?'<button type="button" class="item line" data-act="pick-on-map"><span class="disc">'+icon("location_on")+'</span><span>Choose on map</span></button>':"")+
            homeWork()+(recentRows()||'<p class="hint">Places you open show here. They stay on this phone.</p>')+
            (recentPlaces().length?button("clear-recent","delete","Clear recent places","item line quiet"):""),false,{kind:"search"});
        if(gl && !start && !end && !choosing && !trip?.adding && $(".rowline h2"))$(".rowline h2").hidden=true;
        $("input").placeholder=start?"Choose starting point":end?"Choose destination":trip?.adding?"Add a stop":"Search here";
    }
    // The town in the middle of the map, for the idle sheet's title.
    function townHere(){
        if(!gl)return "";
        const [la,lo]=degrees(center);
        let best=null;
        for(const t of gl.towns()){const d=Math.hypot((t.lat-la),(t.lon-lo)*Math.cos(la*Math.PI/180))*111;if(d<(t.cls==="city"?16:t.cls==="town"?7:4) && (!best || d-(t.cls==="city"?4:0)<best.d))best={d:d-(t.cls==="city"?4:0),name:t.name};}
        return best?.name||"";
    }
    let idleTown="";
    function idle(){
        shortRows=[];
        if(gl && document.activeElement!==$("input"))$("input").value="";
        const rows=recentRows(6);
        panel(IDLE_TITLE,gl?idleTown||"Long-press the map to drop a pin":regionName+" offline · Long-press the map to drop a pin","",
            (rows?'<div class="recent">'+rows+'</div>':'<p class="hint">Search for a place, or tap one on the map.</p>'),false,{kind:"idle",size:"peek"});
    }
    function idleMoved(){
        const [la,lo]=degrees(center);
        try{localStorage.setItem("map.camera",JSON.stringify({lat:+la.toFixed(4),lon:+lo.toFixed(4),zoom:+zoom.toFixed(5)}));}catch(_){}
        if(gl.look.details.traffic)areaTrafficRead();
        const name=townHere();
        if(name===idleTown)return;
        idleTown=name;
        if(field.dataset.view==="idle"){const line=$(".content small");if(line)line.textContent=name||"Long-press the map to drop a pin";}
    }
    // ---- The position while the map is open: the dot moves with you. Locate centres and follows; tapped again, the map
    // turns to your heading (Google Maps). A pan ends the following.
    let idleWatch=null,following="",myAccuracy=0;
    function watchIdle(){
        if(!gl || idleWatch!==null || !navigator.geolocation?.watchPosition)return;
        idleWatch=navigator.geolocation.watchPosition(pos=>{
            const {latitude,longitude,accuracy,heading,speed}=pos.coords;
            if(tracking || !data || outside || ![latitude,longitude].every(Number.isFinite))return;
            window.mapTimeline?.add(latitude,longitude,{accuracy});
            gps=project(latitude,longitude);fixTime=Date.now();myAccuracy=accuracy;
            if(Number.isFinite(speed))lastSpeed=speed;
            if(following){center=gps.slice();if(following==="heading" && Number.isFinite(heading) && speed>1.5)bearing=heading*Math.PI/180;}
            render();
        },()=>{},{enableHighAccuracy:true,maximumAge:2000,timeout:30000});
    }
    function restIdle(){if(idleWatch!==null)navigator.geolocation.clearWatch(idleWatch);idleWatch=null;window.mapTimeline?.save();}
    function follow(mode){
        if(following===mode)return;
        following=mode;
        const b=$('.rail [data-act="gps"]');
        if(b){b.querySelector(".icon").textContent=mode==="heading"?"explore":mode?"my_location":"location_searching";b.classList.toggle("on",!!mode);}
    }
    function locateTap(){
        if(!gps || Date.now()-fixTime>60000){follow("on");return locate();}
        if(following==="on"){follow("heading");pitch=45;zoom=Math.max(zoom,2);const h=compass?.state.heading;if(h!=null)bearing=h*Math.PI/180;}
        else{follow("on");bearing=0;pitch=0;zoom=Math.max(zoom,1.1);}
        center=gps.slice();moved=true;render();
    }
    // ---- Your timeline (timeline.js): a day on the map with its stops and moves.
    let timelineAt=0,timelineDay=null;
    const stopNames=new Map();
    function timelinePanel(at=timelineAt||Date.now()){
        tab="explore";timelineAt=mapTimeline.start(at);
        if(!mapTimeline.on() && !mapTimeline.days().length)return panel("Your timeline","","",'<p>See where you were: your path and your stops for each day.</p><p class="hint">The timeline is off. When it is on, this phone keeps your position while MR Map is open, guides you or records a track. Nothing leaves the phone, and you can delete a day or all of it.</p><div class="sheet-end">'+button("timeline-on","check","Turn on","primary")+'</div>',false,{kind:"timeline"});
        const d=timelineDay=mapTimeline.day(timelineAt),today=mapTimeline.start(Date.now()),t=ms=>new Date(ms).toLocaleTimeString([],{hour:"numeric",minute:"2-digit",hour12:window.mapClockHour12?.()});
        const name=timelineAt===today?"Today":new Date(timelineAt).toLocaleDateString([],{weekday:"short",month:"short",day:"numeric",...(new Date(timelineAt).getFullYear()!==new Date().getFullYear()?{year:"numeric"}:{})});
        const iso=new Date(timelineAt-new Date(timelineAt).getTimezoneOffset()*60000).toISOString().slice(0,10);
        const totals=Object.entries(d.totals).map(([m,v])=>'<span>'+icon(modeIcons[m])+'<b>'+metres(v.metres)+'</b><small>'+duration(v.ms/1000)+'</small></span>').join("")+'<span>'+icon("location_on")+'<b>'+d.stops+(d.stops===1?" visit":" visits")+'</b></span>';
        panel("Timeline","","",'<div class="day-row">'+button("timeline-before","chevron_left","Day before","",false)+'<label>'+escape(name)+icon("arrow_drop_down")+'<input type="date" id="timeline-day" aria-label="Choose a day" max="'+new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)+'" value="'+iso+'"></label>'+(timelineAt<today?button("timeline-after","chevron_right","Day after","",false):'<span class="gap"></span>')+'</div>'+
            '<div class="day-sum">'+totals+'</div>'+(d.items.length?'<div class="day-list">'+d.items.map((x,i)=>x.type==="stop"?
                '<button type="button" class="item line" data-act="tlstop-'+i+'"><span class="disc on">'+icon("location_on")+'</span><span>'+escape(stopNames.get(x.lat.toFixed(4)+x.lon.toFixed(4))||"Stop")+'<small>'+t(x.from)+" – "+t(x.to)+" · "+duration((x.to-x.from)/1000)+'</small></span></button>':
                '<div class="item line"><span class="disc">'+icon(modeIcons[x.mode])+'</span><span>'+{drive:"Driving",walk:"Walking",bike:"Cycling"}[x.mode]+'<small>'+metres(x.metres)+" · "+duration((x.to-x.from)/1000)+" · "+t(x.from)+" – "+t(x.to)+'</small></span></div>').join("")+'</div>':'<p class="hint">No visits on this day.</p>')+
            button(mapTimeline.on()?"timeline-off":"timeline-on",mapTimeline.on()?"pause":"play_arrow",mapTimeline.on()?"Turn the timeline off":"Turn the timeline on","item line")+button("timeline-clear","delete_forever","Delete all of the timeline","item line danger"),false,{kind:"timeline",tools:d.items.length?button("timeline-erase","delete","Delete this day","",false):""});
        $("#timeline-day").onchange=e=>{const [y,m,dd]=e.target.value.split("-").map(Number);if(y)timelinePanel(new Date(y,m-1,dd).getTime());};
        routeShown="";
        const pts=d.items.flatMap(x=>x.type==="stop"?[project(x.lat,x.lon)]:x.line.map(q=>project(...q)));
        if(pts.length>1)fitLine(pts);
        for(const x of d.items)if(x.type==="stop"){
            const key=x.lat.toFixed(4)+x.lon.toFixed(4);
            if(!stopNames.has(key)){stopNames.set(key,"");pointName(project(x.lat,x.lon)).then(n=>{if(!n)return;stopNames.set(key,n);if(field.dataset.view==="timeline" && timelineDay===d)timelinePanel(timelineAt);}).catch(()=>{});}
        }
    }
    // Layers: the map type and what it shows on top (Google Maps).
    function layersSheet(){
        const {type,details}=gl.look;
        const tile=(act,symbol,label,on,cls)=>'<button type="button" class="layer '+cls+'" data-act="'+act+'" aria-pressed="'+!!on+'"><span>'+icon(symbol)+'</span>'+label+'</button>';
        panel("Map type","","",'<div class="layer-row">'+tile("type-default","map","Default",type==="default","t-default")+tile("type-satellite","satellite_alt","Satellite",type==="satellite","t-photo")+tile("type-terrain","landscape","Terrain",type==="terrain","t-hills")+'</div>'+
            '<h3>Map details</h3><div class="layer-row">'+tile("detail-traffic","traffic","Traffic",details.traffic,"d-traffic")+tile("detail-cycling","directions_bike","Cycling",details.cycling,"d-bike")+tile("detail-3d","domain","3D",details["3d"],"d-3d")+'</div>'+
            (details.traffic?'<p class="hint">'+escape(areaTraffic.note||"Checking traffic…")+'</p>':""),false,{kind:"layers"});
    }
    function setLook(next){
        gl.set(next);
        // Free photos end near this scale: closer they are a blur.
        if(next.type==="satellite" && zoom>.85){zoom=.85;moved=true;render();}
        try{localStorage.setItem(lookKey,JSON.stringify({type:gl.look.type,details:gl.look.details}));}catch(_){}
        if(gl.look.details.traffic)areaTrafficRead();
        if(next.details && "3d" in next.details && next.details["3d"] && pitch<20 && zoom>.3){pitch=50;}
        render();
    }
    // The Traffic detail: the speeds the signed-in server has for the roads in view. No speeds, no colors.
    const areaTraffic={at:0,key:"",note:""};
    async function areaTrafficRead(){
        if(!gl?.look.details.traffic || tracking)return;
        const [n,w]=degrees(world(0,0)),[s,e]=degrees(world(width,height)),bounds=[Math.min(w,e),Math.min(n,s),Math.max(w,e),Math.max(n,s)];
        const key=bounds.map(v=>v.toFixed(2)).join();
        if(key===areaTraffic.key && Date.now()-areaTraffic.at<60000)return;
        areaTraffic.key=key;areaTraffic.at=Date.now();
        const say=note=>{areaTraffic.note=note;if(field.dataset.view==="layers")layersSheet();};
        if(bounds[2]-bounds[0]>.8){gl.traffic([]);return say("Zoom in to see traffic.");}
        let answer=null;
        try{
            const res=await roadRequest("roadInfo?"+new URLSearchParams({w:bounds[0].toFixed(4),s:bounds[1].toFixed(4),e:bounds[2].toFixed(4),n:bounds[3].toFixed(4)}));
            if(res.status===401||res.status===403)return say("Sign in to your server for traffic.");
            if(res.ok)answer=await res.json();
        }catch(_){return say("Traffic needs a connection.");}
        const speeds=new Map((answer?.speeds||[]).filter(x=>x?.seg && Number.isFinite(+x.kmh)).map(x=>[String(x.seg),+x.kmh]));
        const out=[];
        for(const f of answer?.flows||[])if(f.points?.length>1 && f.free>0)out.push({color:f.kmh/f.free<.45?"#c5221f":f.kmh/f.free<.75?"#f29900":"#2f9e5b",line:f.points.map(q=>[+q[0],+q[1]])});
        if(speeds.size){
            const graph=await areaGraph(center,Math.min(12,Math.max(3,Math.ceil(width/zoom/1000)))).catch(()=>null);
            for(const edge of graph?.edges||[]){
                const now=speeds.get(edge.seg);
                if(now===undefined)continue;
                const free=edge.speeds?.drive||now,r=now/free;
                const a=graph.places?.[edge.a],b=graph.places?.[edge.b];
                if(a && b)out.push({color:r<.45?"#c5221f":r<.75?"#f29900":"#2f9e5b",line:[[a[1],a[0]],[b[1],b[0]]]});
            }
        }
        gl.traffic(out);
        say(out.length?"Green: normal. Orange: slow. Red: stopped.":"No live traffic here now.");
    }
    // More on a place card (Google Maps: Add label, Download offline map, Set as parking location).
    // A link that opens the place on any phone or computer (OpenStreetMap), with the text of the place.
    const mapLink=(lat,lon)=>"https://www.openstreetmap.org/?mlat="+lat.toFixed(5)+"&mlon="+lon.toFixed(5)+"#map=17/"+lat.toFixed(5)+"/"+lon.toFixed(5);
    window.mapShare=window.mapScreen?(title,text)=>shareText(title,text):null;
    function shareText(title,text){
        if(window.mapScreen)return window.mapScreen.postMessage(JSON.stringify({share:{title:String(title||""),text:String(text||"")}}));
        if(navigator.share)return navigator.share({title,text}).catch(err=>{if(err.name!=="AbortError")toast(text);});
        if(navigator.clipboard)return navigator.clipboard.writeText(text).then(()=>toast("Copied. Paste it to share."),()=>toast(text));
        return toast(text);
    }
    function showCity(c){
        const [name,...rest]=c.name.split(", ");
        stopGuide();
        select({name,kind:"City",address:rest.join(", "),point:project(c.lat,c.lon),city:true});
        zoom=.045;center=project(c.lat,c.lon);center[1]+=height*.12/zoom;moved=true;render();
        // Its boundary, and the map moved to show all of it (Google Maps).
        const town=picked;
        stream?.outline?.(name,c.lat,c.lon,streaming && navigator.onLine!==false).then(lines=>{
            if(!lines.length || picked!==town)return;
            const at=center.slice(),scale=zoom;
            town.outline=lines.map(line=>line.map(q=>project(...q)));
            if(!moved || (distance(at,center)<1 && scale===zoom))fitLine(town.outline.flat());
            render();
        }).catch(()=>{});
    }
    function placeMore(){
        if(!picked)return;
        const has=stored("map.parking",null);
        panel(picked.label||picked.name,"","",
            button("label-place","label",picked.label?"Change label":"Add label","item line")+button("home-place","home","Set as Home","item line")+button("work-place","work","Set as Work","item line")+
            button("parking-place","local_parking","Set as parking location","item line")+(has?button("parking-clear","close","Clear parking location","item line"):"")+
            button("area-place","download","Download offline map","item line")+(itinerary?"":button("route-from","trip_origin","Directions from here","item line")),false,{kind:"more"});
    }
    function fixedPlace(p){const [lat,lon]=degrees(p.point);return {name:p.name==="Dropped pin"?p.near||"Dropped pin":p.name,kind:p.kind,lat:+lat.toFixed(6),lon:+lon.toFixed(6),address:p.near||(typeof p.address==="string"?p.address:placeAddress(p))||""};}
    function explore(){
        tab="explore";
        if(!tracking)field.classList.remove("eta-open");
        sosSpot=!destination && !(itinerary && !tracking) && !from;
        if(outside){
            panel("My location",outside.label,button("share","share","Share")+hereActions());
        }else if(destination){
            if(onMap)panel("Choose a starting point","To "+destination.name+" · Tap the map",
                button("route-gps","my_location","My location","primary")+button("cancel-start","close","Cancel"),"",false,{kind:"on-map"});
            else searchHome();
        }else if(itinerary?.approach && !itinerary.accepted){
            panel("Path ends "+metres(itinerary.approach)+" from "+picked.name,
                "No mapped walk from the path to the pin.",
                button("use-path","directions_walk","Use path endpoint","primary")+button("clear","close","Cancel"),
                "<p>Guidance ends at the marked path. Check access before continuing.</p>");
        }else if(itinerary?.incomplete){
            panel("Walking route incomplete","No verified connection · "+metres(itinerary.startGap)+" from start · "+metres(itinerary.endGap)+" from destination",
                button("preview-route","directions_walk","Preview mapped part")+button("clear","close","End route")+button("data","map","Maps"),
                "<p>Choose a mapped pedestrian entrance. The missing stretch may cross a barrier or private property.</p>");
        }else if(driving()){
            driveView();
        }else if(trip?.mode==="transit" && !itinerary && !tracking){
            if(trip.transit===undefined)transitPlan();else transitSheet();
        }else if(itinerary && tracking && trip && Object.values(trip.routes).includes(itinerary)){
            navigationView();
        }else if(itinerary && trip && Object.values(trip.routes).includes(itinerary)){
            tripSheet();
        }else if(itinerary) {
            panel(cueText || metres(itinerary.metres)+" · "+Math.ceil(itinerary.metres/75)+" min walk",
                (itinerary.plan?"Planned hike · "+distanceLabel(from.point)+" to start":
                itinerary.track?picked.name+" · Track · "+distanceLabel(from.point)+" to start":
                itinerary.trail?picked.name+(itinerary.loop?" · Loop":" · Mapped section")+" · "+distanceLabel(from.point)+" to start":
                itinerary.approach?"To mapped path · "+metres(itinerary.approach)+" from "+picked.name:
                itinerary.unmapped?from.name+" → "+picked.name:
                from.name+" → "+picked.name+" · "+metres(itinerary.startGap)+" to start · Route ends "+metres(itinerary.endGap)+" from pin")+(tracking?batteryText():""),
                (tracking?button("stop-guide","close","Exit","exit")+button("mute",muted?"volume_off":"volume_up",muted?"Unmute":"Mute"):
                    button("guide","navigation","Start","primary")+button("steps","format_list_numbered","Steps"))+
                (!tracking && itinerary.reverse?button("reverse-trail","swap_horiz","Reverse"):""),
                (tracking?etaMore(button("steps","format_list_numbered","Steps","item")+guideHere("item")):
                    '<details class="route-options"><summary>'+icon("more_horiz")+'More</summary>'+button("preview-route","directions_car","3D preview","item")+'</details>')+
                (itinerary.unmapped?.end||itinerary.unmapped?.start?"<p>"+escape([itinerary.unmapped.start?"The first "+metres(itinerary.unmapped.start)+" from the start":"",
                    itinerary.unmapped.end?"the last "+metres(itinerary.unmapped.end)+" to "+picked.name:""].filter(Boolean).join(" and ").replace(/^t/,"T")+
                    " has no mapped path. It is a straight line on the map. Check access.")+"</p>":"")+
                routeClimb(itinerary),false,{noClose:tracking});
            if(tracking)etaBar();
            if(itinerary.climb?.profile)terrain.drawProfile($("#profile"),itinerary.climb.profile);
        } else if(picked) {
            const place=!["GPS","Coordinates","Path","Track","Plan","Address"].includes(picked.kind) && !/^GPS/.test(picked.kind||"") && !waterKind(picked.kind);
            const mine=picked.name==="My location",saved=pins.some(p=>coord(p.point)===coord(picked.point))||savedAnywhere(picked);
            const about=picked.city?picked.address:[picked.label && picked.label!==picked.name?picked.name:"",picked.note,picked.postal?.locality||(picked.kind==="Coordinates"?gl?"":picked.near||"":placeKind(picked))].filter(Boolean).join(" · ");
            const far=gps && Date.now()-fixTime<=60000 && driveDefault(gps,picked.point);
            panel(picked.label||picked.name,(about?about+" · ":"")+distanceLabel(picked.point),
                (from?button("walk","directions_walk","Walk here","primary"):mine?"":button("directions","directions","Directions","primary"))+
                (place?placeLinks(picked):"")+trailActions(picked)+(mine?hereActions():"")+
                (picked.city?button("area-place","download","Download offline map"):"")+(mine?"":button("place-more","more_horiz","More")),
                (waterKind(picked.kind)?'<p class="water-note">'+escape(waterNote(picked.kind))+"</p>":"")+
                (picked.city?"":place?placeFacts(picked):mine?"":pointFacts(picked)),false,
                {kind:"place",tools:(mine?"":'<button type="button" class="tool'+(saved?" on":"")+'" aria-label="'+(saved?"Remove":"Save")+'" data-act="save">'+icon(saved?"bookmark_added":"bookmark")+'</button>')+
                    button("share","share","Share","tool",false)});
            // The search bar shows the chosen place, with the X to close it (Google Maps).
            if(gl && document.activeElement!==$("input"))$("input").value=mine?"":picked.label||(picked.name==="Dropped pin"?picked.near||"Dropped pin":picked.name);
            if(place && !picked.city && picked.drive==null && gps && Date.now()-fixTime<=60000)cardDrive(picked);
        } else if(from){
            if(onMap)panel("Choose a destination","From "+from.name+" · Tap the map",button("clear","close","Cancel"),"",false,{kind:"on-map"});
            else searchHome();
        }
        // The map alone, as in Google Maps: search above, Locate and Directions on the side, the tabs below. Pull the sheet
        // up for the places used lately.
        else idle();
        render();
    }
    // "+1 801-521-9877": the way numbers of that country are written. Others stay as the map data gives them.
    const phoneText=p=>String(p).replace(/^\+?1[-. ]?\(?(\d{3})\)?[-. ]?(\d{3})[-. ]?(\d{4})$/,"+1 $1-$2-$3");
    // Call and Website open the phone's dialer and browser. The numbers and addresses come from the map data.
    function placeLinks(p){
        const m=p.meta||{},phone=String(m.p||"").replace(/[^+0-9]/g,"");
        return (phone.length>=5?'<a class="link" data-link="call" href="tel:'+attr(phone)+'" rel="noreferrer">'+icon("call")+'Call</a>':"")+
            (/^https?:\/\//i.test(m.u||"")?'<a class="link" data-link="website" href="'+attr(m.u)+'" rel="noopener noreferrer">'+icon("language")+'Website</a>':"");
    }
    const socialName=url=>{try{return new URL(url).hostname.replace(/^(www|m)\./,"").split(".")[0].replace(/^./,c=>c.toUpperCase());}catch(_){return "Social";}};
    // Brand, category, address, hours (open now from the phone clock in the place's time zone), phone and socials.
    // No ratings, reviews or photos: there is no free source for them.
    function placeFacts(p){
        const m=p.meta||{},fold=localMap.fold,address=placeAddress(p)||p.address||"";
        const zone=m.z||window.placeSearch?.zoneOf(m.n,m.r)||undefined;
        const now=m.h?window.placeSearch?.status(m.h,{zone,hour12:hour12()}):null;
        const dayNow=(new Date().getDay()+6)%7;
        const week=now?placeSearch.week(m.h,{hour12:hour12()}):[];
        const brand=m.b && !fold(p.name).includes(fold(m.b))?" · "+m.b:"";
        const fact=(symbol,html,cls="")=>'<div class="fact '+cls+'">'+icon(symbol)+'<div>'+html+'</div></div>';
        const web=/^https?:\/\//i.test(m.u||"")?m.u:"";
        return '<div class="place-facts">'+(brand?'<p>'+escape(placeKind(p)+brand)+'</p>':"")+
            '<p id="card-drive">'+(p.drive!=null?icon("directions_car")+" "+escape(duration(p.drive)+" drive"):gl && gps && !p.noDrive && distance(gps,p.point)<=60000?icon("directions_car")+' <span class="quiet">Drive time…</span>':"")+'</p>'+
            (address?fact("location_on",escape(address)):p.near?fact("location_on","Near "+escape(p.near)):"")+
            (now?'<details class="fact hours" data-hours>'+'<summary>'+icon("schedule")+'<span class="'+(now.open?"open":"closed")+'">'+escape(now.label)+'</span>'+icon("expand_more")+'</summary><ol>'+
                (week.length>=7?[...week.slice(dayNow,7),...week.slice(0,dayNow),...week.slice(7)]:week).map((line,i)=>'<li'+(i || week.length<7?"":' class="today"')+'>'+escape(line)+'</li>').join("")+'</ol><p class="source">Hours from OpenStreetMap'+(zone?" · "+escape(zone.replace(/_/g," ")):"")+'. Check before you go.</p></details>':
                gl && /park|garden|monument|building|government|memorial|art|sculpture|peak|station|stop|parking|viewpoint|attraction|cemetery|school|worship|church|plaza|square|playground|field|court/i.test(p.kind||"")?"":
                fact("schedule",gl && window.placeHours?.state!=="signed-out"?"Hours not known":escape(window.placeHours?placeHours.missing():"Hours: not in the map data. Check before you go."),"quiet"))+
            (m.p?fact("call",'<a href="tel:'+attr(String(m.p).replace(/[^+0-9]/g,""))+'">'+escape(phoneText(m.p))+'</a>'):"")+
            (web?fact("language",'<a href="'+attr(web)+'" rel="noopener noreferrer">'+escape(web.replace(/^https?:\/\/(www\.)?/i,"").replace(/[?#].*$/,"").replace(/\/$/,""))+'</a>'):"")+
            ((m.s||[]).length?'<div class="place-links">'+m.s.map(url=>'<a href="'+attr(url)+'" rel="noopener noreferrer">'+icon("public")+escape(socialName(url))+'</a>').join("")+'</div>':"")+
            fact("my_location",escape(coord(p.point)),"quiet")+'</div>';
    }
    // A pin, an address or coordinates: the address near it and the position.
    // The hours of the week open the card to its full height, so no day is cut off.
    document.addEventListener("toggle",e=>{if(gl && e.target.matches?.("[data-hours]") && e.target.open)expandResults(true);},true);
    function pointFacts(p){
        const fact=(symbol,text,cls="")=>text?'<div class="fact '+cls+'">'+icon(symbol)+'<div>'+escape(text)+'</div></div>':"";
        return '<div class="place-facts">'+fact("location_on",p.near||(typeof p.address==="string"?p.address:""))+(coord(p.point)===p.name?"":fact("my_location",coord(p.point),"quiet"))+'</div>';
    }
    // Private track recording. Points stay on this device until the track is deleted.
    function trackUpdate(m){
        if(m.type==="fix" && walkFix && !m.ended && Number.isFinite(m.lat) && Number.isFinite(m.lon))walkFix(m);
        if(m.type==="status"){if(recording?.paused || !recording)trackGap=true;recording=m.recording?m:null;}
        // The recorder drops a fix with poor accuracy or an impossible jump (recorded: false) and starts a new part after it.
        if(m.type==="fix" && recording && !recording.paused && m.recorded!==false){
            activeTrack.push([m.lat,m.lon,null,0,0,trackGap || !!m.part]);trackGap=false;recording.points=(recording.points||0)+1;
            // Refresh the recording panel only. Another panel on the Record tab (an explanation) stays.
            if(tab==="track" && $(".content h2")?.textContent==="Track recording")trackPanel(false);else render();
        }
        // The service ended a walk or ride with the screen off (it said "End of the route"): show the end now.
        // The position is the service's last one, and the card says the walk ended (not the trip's first step).
        if(m.type==="fix" && m.ended && tracking && itinerary?.mode!=="drive"){
            const goal=picked;stopGuide();
            if(Number.isFinite(m.lat) && Number.isFinite(m.lon)){gps=project(m.lat,m.lon);fixTime=Date.now();center=gps.slice();}
            panel("You have arrived",(goal?goalName(goal)+" · ":"")+"End of the mapped route. Check the destination pin.","","");render();
        }
        if(m.type==="error")toast(m.message);
    }
    async function recoverTrack(){
        try{
            recording=await trackRecorder.status();
            if(!recording.recording){recording=null;return;}
            activeTrack=(await trackRecorder.active()).map(p=>[p[0],p[1],null,0,0,!!p[5]]);
            const restart=recording.restart;
            if(restart)trackRecorder.restartRead?.().catch(()=>{});
            // A restart note stays on screen until the user opens Record or closes it.
            if(restart==="resumed" && !recording.paused)restartAlert("The phone restarted. Your recording went on after the restart.");
            else if(restart==="paused")restartAlert("The phone restarted during your recording. It is paused and its points are saved. Open Record to resume it."+
                (recording.background===false?" To resume on its own after a restart, allow location all the time in Record.":""));
            else if(recording.paused){
                const text="A track recording is paused. Open Record to resume or finish it.";
                if($(".notice"))toast(text);else trackNotice=text;
            }
            else if(!trackRecorder.native)trackRecorder.resume();
            render();
        }catch(_){recording=null;}
    }
    function restartAlert(text){
        const box=$(".alert");
        if(!box)return;
        box.innerHTML='<p>'+escape(text)+'</p>'+button("alert-track","fiber_manual_record","Open Record")+button("alert-close","close","Close");
        box.hidden=false;
    }
    function trackLength(points){
        // Keep the pause marks: a pause (or a phone restart) starts a new part, and the jump between parts is no distance.
        return trackRecorder.metres(points.map(p=>[p[0],p[1],null,0,0,!!p[5]]));
    }
    async function trackPanel(reload=true){
        tab="track";
        if(reload){
            try{
                const status=await trackRecorder.status();
                recording=status.recording?status:null;
                if(recording)activeTrack=(await trackRecorder.active()).map(p=>[p[0],p[1],null,0,0,!!p[5]]);
                savedTracks=await trackRecorder.list();
            }catch(_){toast("Device storage unavailable.");}
        }
        const on=recording && !recording.paused;
        const subtitle=recording?(on?"Recording":"Paused")+" · "+activeTrack.length+" points · "+metres(trackLength(activeTrack)):
            "Your track stays on this device";
        const rows=savedTracks.map((t,i)=>'<button class="item" data-act="trk-'+i+'">'+icon("timeline")+'<span>'+
            escape(t.name+" · "+new Date(Number(t.id)).toLocaleString([], {hour12:window.mapClockHour12?.()}))+'<small>'+metres(t.metres||0)+" · "+t.points+" points</small></span></button>").join("");
        panel("Track recording",subtitle,
            (recording?(on?button("trk-pause","pause","Pause"):button("trk-resume","play_arrow","Resume","primary"))+button("trk-finish","stop","Finish"):
                button("trk-start","fiber_manual_record","Start recording","primary"))+
            button("gpx-import","upload_file","Import GPX")+button("close","close","Close"),
            "<p>"+(trackRecorder.native?"Recording goes on with the screen locked. ":"Keep the map open while recording. ")+
            "Saved tracks never leave the device unless you export them.</p>"+
            (trackRecorder.native && recording && recording.background===false?
                "<p>After a phone restart, this recording pauses. To let it go on, allow location all the time.</p>"+button("bg-explain","settings","Keep recording after a restart"):"")+
            (rows?'<div id="tracks">'+rows+"</div>":"")+
            '<input id="gpx-file" type="file" hidden>');
        $("#gpx-file").onchange=e=>importGpx(e.target.files[0]);
        render();
    }
    function explainBackground(){
        panel("Keep recording after a restart","Location all the time",
            button("bg-allow","settings","Allow in settings","primary")+button("bg-later","close","Not now"),
            "<p>If the phone restarts during a recording, MR Map can start the recording again on its own. "+
            "For this, Android needs location set to <b>Allow all the time</b>.</p>"+
            "<p>MR Map uses location in the background only while a recording or guidance is on. "+
            "A notification shows when it does. Your track stays on this device.</p>"+
            "<p>Choose <b>Allow in settings</b>. Android opens the location setting for MR Map. Select <b>Allow all the time</b>, then go back.</p>"+
            "<p>Without it, a restart pauses the recording and MR Map tells you the next time you open it.</p>");
    }
    async function showTrack(i){
        const t=savedTracks[i];
        const track=t && await trackRecorder.read(t.id);
        if(!track?.points?.length)return toast("Track unavailable.");
        shownTrack={id:t.id,name:t.name,points:track.points};
        const line=track.points.map(p=>project(p[0],p[1]));
        fit(line);
        const covered=line.filter(p=>inside(p)).length;
        panel(t.name,metres(t.metres||0)+" · "+track.points.length+" points"+(covered<line.length?" · Partly outside this map":""),
            button("trk-follow","navigation","Follow","primary")+button("gpx-export","download","Export GPX")+
            button("trk-delete","delete","Delete")+button("trk-hide","close","Close"),
            window.terrain?.ready()?routeClimb({line}):"");
        if($("#profile"))terrain.drawProfile($("#profile"),hikePlan.metrics(line,p=>terrain.height(...degrees(p))).profile);
    }
    async function trackAction(key){
        try{
            if(key==="trk-start" || key==="trk-resume"){
                recording=await trackRecorder.record(true);
                // Explain once, before Android asks. The recording runs either way.
                if(trackRecorder.native && recording?.background===false && localStorage.getItem("map.background.explained")!=="1")return explainBackground();
                return trackPanel();
            }
            if(key==="bg-explain")return explainBackground();
            if(key==="bg-allow"){
                localStorage.setItem("map.background.explained","1");
                trackRecorder.requestBackground();
                return trackPanel(false);
            }
            if(key==="bg-later"){localStorage.setItem("map.background.explained","1");return trackPanel(false);}
            if(key==="trk-pause"){recording=await trackRecorder.record(false);return trackPanel();}
            if(key==="trk-finish"){
                if(!confirm("Finish this recording and save it on this device?"))return;
                await trackRecorder.finish();recording=null;activeTrack=[];return trackPanel();
            }
            if(key.startsWith("trk-") && /^\d+$/.test(key.slice(4)))return showTrack(Number(key.slice(4)));
            if(key==="trk-hide"){shownTrack=null;return trackPanel();}
            if(key==="trk-delete"){
                if(!shownTrack || !confirm("Delete this track from this device? It cannot be recovered."))return;
                await trackRecorder.remove(shownTrack.id);shownTrack=null;toast("Track deleted.");return trackPanel();
            }
            if(key==="trk-follow" && shownTrack)return followTrack(shownTrack);
        }catch(_){toast("Device storage unavailable.");}
    }
    async function exportGpx(track){
        try{
            const name=await trackRecorder.exportGpx(track.name,gpxFiles.serialize(track));
            toast(name?"Saved "+name+(trackRecorder.native?" in Downloads":""):"Could not save the GPX file.");
        }catch(_){toast("Could not save the GPX file.");}
    }
    async function importGpx(file){
        try{
            if(!file || file.size>40*1024*1024)throw Error("Choose a GPX file up to 40 MB.");
            const {tracks,waypoints}=gpxFiles.parse(await file.text());
            const ids=[];
            for(const t of tracks)ids.push(await trackRecorder.save(t));
            // Waypoints become a list named after the file, as Organic Maps imports a file.
            if(waypoints.length){
                marks=bookmarkLists.load();
                const base=String(file.name||"Imported").replace(/\.gpx$/i,"").slice(0,60)||"Imported";
                let l=null;
                for(let i=1;!l && i<50;i++){try{l=bookmarkLists.create(marks,i===1?base:base+" "+i);}catch(e){if(!/exists/.test(e.message))throw e;}}
                for(const w of waypoints.slice(0,500))if(l)bookmarkLists.add(marks,l.id,{name:w.name,kind:"Waypoint",lat:w.lat,lon:w.lon});
                storeMarks();
            }
            toast("Imported "+tracks.length+" track"+(tracks.length===1?"":"s")+(waypoints.length?" and "+waypoints.length+" waypoints":""));
            await trackPanel();
            const index=savedTracks.findIndex(t=>t.id===ids[0]);
            if(tracks.length===1 && index>=0)showTrack(index);
        }catch(error){toast(String(error.message||"Could not read this GPX file.").slice(0,120));}
    }
    // Follow a recorded or imported track like a trail: warn when off it, never reroute away from it.
    function followTrack(track){
        const line=track.points.map(p=>project(p[0],p[1]));
        if(line.length<2)return toast("This track has too few points.");
        let total=0;
        for(let i=1;i<line.length;i++)total+=distance(line[i-1],line[i]);
        itinerary={line,metres:total,trail:true,track:true,startGap:0,endGap:0,
            steps:[{point:line[0],name:track.name,metres:total,offset:0,cue:"start",label:"Start walking"}]};
        from={name:"Track start",point:line[0]};
        picked={name:track.name,kind:"Track",point:line.at(-1)};
        fit(line);explore();
    }
    // Climb, descent, hiking time and profile of a route, when the open sections have elevation.
    function routeClimb(route){
        if(route.incomplete || !route.line?.length)return "";
        // A route over a downloaded region reads its elevation tiles first, then shows climb and the profile.
        if(stream && window.terrain?.load && !route.terrainRead){
            route.terrainRead=true;
            const points=route.line.map(p=>degrees(p)),lats=points.map(p=>p[0]),lons=points.map(p=>p[1]);
            terrain.load([Math.min(...lons),Math.min(...lats),Math.max(...lons),Math.max(...lats)])
                .then(found=>{if(found.length && itinerary===route){route.climb=null;explore();}}).catch(()=>{});
        }
        if(!window.terrain?.ready())return "";
        route.climb??=hikePlan.metrics(route.line,p=>terrain.height(...degrees(p)));
        if(route.climb.ascent===null)return "<p>Elevation is missing for part of this route.</p>";
        return (trip && route.mode?"":"<p>"+escape(hikeSummary(route.climb))+"</p>")+"<div id=\"profile\"></div>";
    }
    // What the map data can and cannot say about a water source.
    function waterNote(kind){
        const k=kind.toLowerCase();
        const source=/drinking/.test(k)?"Mapped drinking water. Check that it is turned on before you rely on it.":
            /spring/.test(k)?"Mapped spring. Flow is not known.":"Mapped "+k+". Flow and access are not known.";
        return (k.startsWith("seasonal")?"Seasonal: it can be dry. ":"")+source+
            (/drinking/.test(k)?"":" Treat or filter the water before you drink it.");
    }
    const tel = () => window.mapTelemetry;
    const TASK_FIND_PLACE = "mr-map:FindAndRoute/arcrd";
    const TASK_PLAN_ROUTE = "mr-map:FindAndRoute/ar5rv";
    const TASK_NAVIGATE = "mr-map:DriveTrip/adr14";
    const TASK_DOWNLOAD_REGION = "mr-map:DownloadRegion/addon";
    let routeRequest,retryWalk;
    async function routeFrom(p){
        tel()?.start(TASK_PLAN_ROUTE);
        tel()?.pointer(TASK_PLAN_ROUTE);
        tel()?.waitStart(TASK_PLAN_ROUTE);
        const request=++locationRequest;
        const goal=destination;
        const autostart=startAfterFix;startAfterFix=false;
        if(window.modeRouter && window.driveGuide && (autostart || driveDefault(p.point,goal.point)))return driveTrip(p,goal,autostart);
        const valid=()=>request===locationRequest && destination===goal;
        $(".notice").textContent="";
        // The street tiles, from the network or a downloaded area, give the walk; an old saved trip file only without them.
        if(gl && window.modeRouter && window.streetStream && !["Path","Track","Plan"].includes(goal.kind) && await walkTrip(p,goal))return;
        if(!valid())return;
        // The open map holds both ends: walk on it. With no walking path on it (a map saved for a drive), read the street
        // tiles along the walk instead; the saved maps are not opened again (opening one ends this request).
        const here=regionFiles.covers(data,p.point) && regionFiles.covers(data,goal.point);
        if(here && showWalk(p,true))return;
        const start=degrees(p.point),end=degrees(goal.point);
        // A file that holds either end. Its neighbours open with it, so the joined map may hold both.
        const covers=([w,s,e,n])=>[start,end].some(([lat,lon])=>lat>=s && lat<=n && lon>=w && lon<=e);
        panel("Finding a walking route",p.name+" → "+goal.name,button("cancel-start","close","Cancel"));
        let ids=[];
        try{ids=await regionFiles.list();}catch(_){}
        async function use(id){
            if(!valid() || !await openRegion(id,request))return false;
            if(![start,end].every(q=>regionFiles.covers(data,project(...q))))return false;
            destination={...goal,point:project(...end)};
            const origin={...p,point:project(...start)};
            if(p.kind==="GPS"){gps=origin.point;fixTime=Date.now();}
            showWalk(origin);
            return true;
        }
        if(!here)for(const area of [...ids.map(id=>({id,bounds:JSON.parse(id)})),...bundled]){
            if(!valid())return;
            if(covers(area.bounds))try{if(await use(area.id))return;}catch(_){}
        }
        if(!valid())return;
        const lat=(start[0]+end[0])/2,lon=(start[1]+end[1])/2;
        const extent=Math.max(Math.abs(start[0]-end[0])*111110,Math.abs(start[1]-end[1])*111320*Math.cos(lat*Math.PI/180));
        const km=[3,6,12,24].find(k=>k*1000>=extent+1000);
        const cancel=button("cancel-start","close","Cancel");
        if(!km){
            tel()?.end(TASK_PLAN_ROUTE,"failed","no_route");
            return panel("Walking route unavailable","This walk exceeds the 24 km map limit.",button("data","map","Maps")+cancel);
        }
        // Route on the device first. Read only the street tiles along the trip, with progress and a time limit.
        routeRequest=async()=>{
            const controller=new AbortController();
            routeRequest=()=>controller.abort();
            panel("Getting walking directions","Reading streets on this device…",button("abort-walk","close","Cancel"));
            let wait;
            try{
                const limit=new Promise((_,reject)=>{wait=setTimeout(()=>{controller.abort();reject(Error("Directions took too long. Check the connection and retry."));},window.mapRouteLimit||45000);});
                const read=window.mapReader?.();
                const built=await Promise.race([limit,streetStream.corridor(start,end,{km,read,online:streaming && !!read,signal:controller.signal,
                    progress:(done,total,fetched)=>{
                        if(!valid())return controller.abort();
                        $(".content small").textContent="Reading streets · "+done+" of "+total+" tiles"+(fetched?" · "+fetched+" from the network":"");
                    }})]);
                if(!valid())return;
                const area=built.area;
                for(const [label,q] of [[p.name||"Start",start],[goal.name||"Destination",end]]){
                    const local=localMap.projection(area.pack.region).project(...q);
                    area.pack.places.push([label.slice(0,80),"Route point",...local.map(v=>Math.round(v*10)/10)]);
                }
                if(!area.pack.edges.length)throw Error(built.missing?"The streets here are not on this device. Turn on Stream map in Maps → Map settings, or download this area.":
                    "No mapped streets here.");
                const pack=area.finish();
                const id=await regionFiles.install(new File([JSON.stringify(pack)],"route.json"));
                if(valid())await use(id);
            }catch(error){
                if(valid()){
                    tel()?.end(TASK_PLAN_ROUTE,"failed",tel()?.routeFailureReason(error?.message,false)||"directions_failed");
                    retryWalk=()=>routeFrom(p);
                    panel("Could not get directions",String(error.message).slice(0,200),button("retry-walk","refresh","Retry","primary")+cancel);
                }
            }finally{clearTimeout(wait);}
        };
        return routeRequest();
    }
    // Directions like a phone map app: from and to with Swap, Drive, Walk and Bike with their times, time, distance
    // and arrival, Start, Steps and Add stop. Drive and bike routes come from the street tiles along the trip.
    let trip=null,tripBack=null;
    const modeNames={drive:"Drive",walk:"Walk",bike:"Bike",transit:"Transit"},modeIcons={drive:"directions_car",walk:"directions_walk",bike:"directions_bike",transit:"directions_transit"};
    // Transit, when the signed-in server has it (MapTransit.js). The first time, the person agrees that the start and
    // the destination go to the timetable service.
    const transitIcons={BUS:"directions_bus",TRAM:"tram",SUBWAY:"subway",METRO:"subway",RAIL:"train",FERRY:"directions_boat",WALK:"directions_walk",AIRPLANE:"flight",FUNICULAR:"funicular",AERIAL_LIFT:"gondola_lift"};
    const transitIcon=m=>transitIcons[m]||(/RAIL/.test(m)?"train":"directions_transit");
    const at2=iso=>new Date(iso).toLocaleTimeString([],{hour:"numeric",minute:"2-digit",hour12:window.mapClockHour12?.()});
    // An encoded polyline as [lat, lon] points.
    function decodeLine(s,precision){
        const out=[],k=10**precision;let i=0,la=0,lo=0;
        const next=()=>{let r=0,m=1,b;do{b=s.charCodeAt(i++)-63;r+=(b&31)*m;m*=32;}while(b>=32 && i<s.length);return r%2?-(r+1)/2:r/2;};
        while(i<s.length){la+=next();lo+=next();out.push([la/k,lo/k]);}
        return out;
    }
    // The transit time in the row of modes, once the person has said yes to transit.
    async function transitQuiet(t){
        if(!gl || !localStorage.getItem("map.transit.ok") || t.transit!==undefined || !t.routes)return;
        t.transit=null;t.state.transit="…";
        const deg=p=>degrees(p.point).map(v=>v.toFixed(5)).join(",");
        let list=[];
        try{
            const res=await roadRequest("transitPlan",{from:deg(t.from),to:deg(t.to),time:new Date(t.when?.at||Date.now()).toISOString(),arriveBy:String(t.when?.type==="arrive")});
            if(res.ok)list=(await res.json())?.itineraries||[];
        }catch(_){}
        if(trip!==t || t.mode==="transit")return;
        t.transit=list;t.state.transit=list[0]?"":"—";
        if($(".trip") && itinerary)tripSheet();
    }
    async function transitPlan(){
        const t=trip;
        if(t.transit?.length && localStorage.getItem("map.transit.ok")){t.mode="transit";t.transitPick=null;itinerary=null;return transitSheet();}
        if(!localStorage.getItem("map.transit.ok"))return panel("Transit","","",'<p>Transit times come from Transitous, a free service with open timetables. Your server sends it the start, the destination and the time of this trip, without your name.</p><div class="sheet-end">'+button("explore","close","Not now")+button("transit-ok","check","Continue","primary")+'</div>',false,{kind:"depart"});
        t.mode="transit";t.transit=null;t.transitPick=null;itinerary=null;t.state.transit="…";transitSheet();
        const deg=p=>degrees(p.point).map(v=>v.toFixed(5)).join(",");
        let answer=null,note="";
        try{
            const res=await roadRequest("transitPlan",{from:deg(t.from),to:deg(t.to),time:new Date(t.when?.at||Date.now()).toISOString(),arriveBy:String(t.when?.type==="arrive")});
            answer=await res.json().catch(()=>null);
            if(!res.ok)note=res.status===401||res.status===403?"Sign in to your server for transit.":res.headers?.get?.("X-Moqui-Offline")?"Transit needs a connection.":answer?.error?.message||"Your server has no transit directions.";
        }catch(_){note="Transit needs a connection.";}
        if(trip!==t || t.mode!=="transit")return;
        t.transit=(note?[]:answer?.itineraries)||[];t.transitNote=note||(t.transit.length?"":"No transit route at this time.");
        t.state.transit=t.transit[0]?"":"—";transitSheet();
    }
    const chain=legs=>'<span class="chain">'+legs.map(l=>l.mode==="WALK"?'<span class="leg">'+icon("directions_walk")+'<sub>'+Math.max(1,Math.round(l.seconds/60))+'</sub></span>':'<span class="leg">'+icon(transitIcon(l.mode))+'<b style="background:'+(l.color||"#33525c")+';color:'+(l.textColor||"#fff")+'">'+escape(l.name||"")+'</b></span>').join('<i>›</i>')+'</span>';
    function modeTabs(t,mode){
        const short=x=>/not on this device|No route|Unavailable|too long|Too far/i.test(x||"")?"—":x||"…";
        return ["drive",...(gl && window.moquiDesktop?["transit"]:[]),"walk","bike"].map(m=>{
            const route=m==="transit"?null:t.routes[m],time=m==="transit"?t.transit?.[0]?duration(t.transit[0].seconds):t.state.transit||"":route?duration(seconds(route)):short(t.state[m]);
            return '<button type="button" role="tab" class="mode" aria-label="'+modeNames[m]+" "+escape(route?time:m==="transit"?time:t.state[m]||"…")+'" aria-selected="'+(m===mode)+'" data-act="mode-'+m+'">'+icon(modeIcons[m])+'<span><i>'+modeNames[m]+' </i><small>'+escape(time)+'</small></span></button>';
        }).join("");
    }
    function transitSheet(){
        const t=trip,pick=t.transitPick==null?null:t.transit?.[t.transitPick];
        endsCard(t);
        const head='<div class="trip"><div class="modes" role="tablist">'+modeTabs(t,"transit")+'</div>';
        if(pick)panel(duration(pick.seconds),"Arrive "+at2(pick.end),"",head+chain(pick.legs)+'<div class="legs">'+pick.legs.map(l=>l.mode==="WALK"?
            '<div class="item line"><span class="disc">'+icon("directions_walk")+'</span><span>Walk '+duration(l.seconds)+'<small>'+(l.metres?metres(l.metres)+" · ":"")+escape(l.to==="END"?"To "+goalName(t.to):"To "+l.to)+'</small></span></div>':
            '<div class="item line"><span class="disc" style="background:'+(l.color||"#33525c")+';color:'+(l.textColor||"#fff")+'">'+icon(transitIcon(l.mode))+'</span><span>'+escape(l.from)+'<small>'+at2(l.start)+(l.live?" · live":"")+'</small><small><b>'+escape(l.name)+'</b> '+escape(l.headsign)+(l.stops?" · "+l.stops+(l.stops===1?" stop":" stops"):"")+" · "+duration(l.seconds)+'</small>'+escape(l.to)+'<small>'+at2(l.end)+'</small></span></div>').join("")+'</div></div>',false,
            {kind:"transit",tools:button("transit-list","list","All transit routes","tool",false)});
        else panel("Transit","","",head+'<div class="filters">'+button("depart",t.when?"event":"schedule",whenText(t))+'</div>'+
            (t.transit===null?'<p class="hint">Finding transit routes…</p>':t.transit.length?t.transit.map((r,i)=>'<button type="button" class="item transit" data-act="transit-'+i+'"><span>'+chain(r.legs)+at2(r.start)+" – "+at2(r.end)+'<small>'+escape((l=>l?"From "+l.from+" at "+at2(l.start):"")(r.legs.find(l=>l.mode!=="WALK")))+'</small></span><strong>'+duration(r.seconds)+'</strong></button>').join("")+'<p class="hint">Timetables: <a href="https://transitous.org/sources/" rel="noopener noreferrer">Transitous</a></p>':'<p>'+escape(t.transitNote)+'</p>')+'</div>',false,{kind:"transit"});
        routeShown="";
        const shown=pick||t.transit?.[0];
        if(shown)fitLine(shown.legs.flatMap(l=>decodeLine(l.line,l.precision)).map(q=>project(...q)));else render();
    }
    const turnIcons={left:"turn_left",right:"turn_right",straight:"straight",slightLeft:"turn_slight_left",slightRight:"turn_slight_right",
        back:"u_turn_left",start:"navigation",end:"flag"};
    const seconds=r=>r.seconds??r.metres/1.25;
    const duration=s=>s<3600?Math.max(1,Math.round(s/60))+" min":Math.floor(s/3600)+" h "+Math.round(s%3600/60)+" min";
    const clock=s=>new Date(Date.now()+s*1000).toLocaleTimeString([],{hour:"numeric",minute:"2-digit",hour12:window.mapClockHour12?.()});
    function startTrip(route){
        trip={from,to:picked,stops:[],mode:"walk",routes:{walk:{...route,mode:"walk"}},graph:null,state:{drive:"…",bike:"…"}};
        itinerary=trip.routes.walk;
        planModes(trip);
    }
    // The stops changed: read the roads around them too and plan every mode again.
    function replanStops(){
        const t=trip;
        t.graph=null;t.foot=null;t.reread=false;t.routes={};t.alternatives=[];t.state={drive:"…",walk:"…",bike:"…"};
        panel("Getting directions","Through "+t.stops.length+" stop"+(t.stops.length===1?"":"s")+"…",button("trip-back","close","Cancel"));endsCard(t);
        planModes(t,null,[t.mode]).then(()=>{
            if(trip!==t || tracking)return;
            if(!t.routes[t.mode]){toast("No route through these stops.");if(t.stops.length){t.stops.pop();return replanStops();}return explore();}
            itinerary=t.routes[t.mode];tripView="";explore();
            planModes(t,null,["drive","walk","bike"].filter(m=>m!==t.mode));
        });
    }
    function clearTraffic(t){
        if(!t)return;
        t.request?.abort();
        clearTimeout(t.expiry);
        if(!t.trafficAt)return;
        t.trafficAt=null;
        t.trafficNote=streaming?"Traffic expired":"Offline";
        discovery.clearTraffic(t.graph);
        if(trip!==t || tracking)return;
        planModes(t,"drive").then(()=>{
            if(trip===t && !tracking && t.mode==="drive" && t.routes.drive){
                itinerary=t.routes.drive;
                if($(".trip")){tripSheet();render();}
            }
        });
    }
    // The ways for a walk or a ride: every road and path near the line of each leg. Trips over 60 km: no walk or ride.
    function footGraph(t,ends){
        return t.foot??=(async()=>{
            const read=window.mapReader?.(),tiles=new Map();
            for(let i=1;i<ends.length;i++){
                const [a,b]=[ends[i-1],ends[i]],k=111320*Math.cos(a[0]*Math.PI/180),leg=Math.hypot((b[1]-a[1])*k,(b[0]-a[0])*111110);
                if(leg>60000){t.footNote="Too far";return null;}
                for(const q of streetStream.corridorTiles(a,b,Math.ceil(leg/1000)+4,Math.max(1500,Math.min(3000,leg*.3))))tiles.set(q.key,q);
            }
            const counts={done:0,missing:0,fetched:0},got=await streetStream.tilePieces([...tiles.values()],{read,online:streaming && !!read,limit:8000,counts,keep:q=>q.class!=="motorway"});
            const pieces=[...got.values()].flatMap(q=>q.pieces);
            if(!pieces.length){t.footNote="Streets not on this device";return null;}
            if(counts.missing)t.missing=(t.missing||0)+counts.missing;
            streetStream.joinPieces(pieces);streetStream.stitch(pieces);
            return modeRouter.build(pieces,project);
        })().catch(()=>{t.foot=null;return null;});
    }
    async function planModes(t,mode,list){
        const ends=[t.from.point,...t.stops.filter(s=>!s.passed).map(s=>s.point),t.to.point].map(p=>degrees(p));
        // A route with stops reads the tiles around each stop too (streetStream.trip).
        try{
            if(!t.graph && (list||(mode?[mode]:["drive","bike"])).includes("drive")){
                const read=window.mapReader?.();
                // Every road near the start, the stops and the end, main roads between them, and the motorways and
                // trunk roads the search needs however far from the straight line (streetStream.trip).
                let wait;
                const limit=new Promise((_,reject)=>{wait=setTimeout(()=>reject(Error("Directions took too long. Check the connection and retry.")),window.mapRouteLimit||60000);});
                // The place card already read these roads for its drive time.
                const card=gl && cardTrip && ends.length===2 && cardTrip.project===project && Date.now()-cardTrip.at<300000 && distance(cardTrip.from,t.from.point)<80 && distance(cardTrip.point,t.to.point)<2?cardTrip.built:null;
                const built=(card && await Promise.race([limit,card]).catch(()=>null)) || await Promise.race([limit,streetStream.trip(ends,{project,degrees,read,online:streaming && !!read,limit:8000,car:true,guide:gl?(z,x,y)=>gl.tiles.load(z,x,y):null})]).finally(()=>clearTimeout(wait));
                if(trip!==t)return;
                console.info("MRMAP "+JSON.stringify({type:"trip-tiles",tiles:built.tiles,full:built.full,main:built.main,fast:built.fast,rounds:built.rounds,fetched:built.fetched,missing:built.missing}));
                t.graph=built.graph||modeRouter.build(built.pieces,project);t.ready=built.route && {for:ends.join("|"),route:built.route};
                t.missing=built.missing;
                const traffic=window.discovery?.provider(localStorage.getItem("map.speedProvider"));
                t.trafficNote=!streaming?"Offline":!traffic?"Traffic service not configured":"Checking traffic";
                if(traffic && streaming){
                    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),3000);
                    t.request=controller;
                    discovery.request(traffic,{release:areaDownload.release},controller.signal).then(snapshot=>{
                        if(trip!==t || tracking || !streaming || controller.signal.aborted)return;
                        if(discovery.applyTraffic(t.graph,snapshot,Date.now(),areaDownload.release)){
                            t.trafficAt=snapshot.at;
                            t.expiry=setTimeout(()=>clearTraffic(t),Math.max(1,snapshot.at+300001-Date.now()));
                            planModes(t,"drive").then(()=>{
                                if(trip===t && !tracking && t.mode==="drive" && t.routes.drive){
                                    itinerary=t.routes.drive;tripSheet();render();
                                }
                            });
                        }
                        else t.trafficNote="No matching recent road speeds";
                    }).catch(()=>{t.trafficNote="Traffic service unavailable";}).finally(()=>{
                        clearTimeout(timer);
                        if(trip===t && !tracking && t.mode==="drive" && $(".trip") && !t.trafficAt)tripSheet();
                    });
                }
            }
            for(const m of list||(mode?[mode]:["drive","bike"])){
                // Walks and rides use every way: their own graph from the tiles along the trip.
                const own=m==="drive"?t.graph:await footGraph(t,ends);
                if(trip!==t)return;
                if(m!=="drive")t.footReady=own;
                if(!own){t.routes[m]=null;t.state[m]=t.footNote||"No route";continue;}
                const opts=m==="drive"?{avoid:t.options,traffic:road.speeds}:{};
                if(m==="drive" && ends.length===2){
                    // The fastest route at once; the other routes a moment later, on the same sheet.
                    const g=t.graph;
                    t.alternatives=modeRouter.routes(g,"drive",project(...ends[0]),project(...ends[1]),
                        // The tile choice already found this route, when no option or traffic changes it.
                        t.ready?.for===ends.join("|") && !opts.traffic?.size && !Object.values(t.options||{}).some(Boolean)?{...opts,found:t.ready.route}:opts,1);
                    t.choice=0;
                    const first=t.routes.drive=t.alternatives[0]||null;
                    if(first)setTimeout(async()=>{
                        const live=()=>trip===t && !tracking && t.graph===g && t.routes.drive===first;
                        if(!live())return;
                        const all=await modeRouter.alternatives(g,"drive",project(...ends[0]),project(...ends[1]),first,live);
                        if(!all || !live())return;
                        t.alternatives=[first,...all.filter(r=>r!==first)];
                        if(t.alternatives.length>1 && t.mode==="drive" && itinerary===first && $(".trip")){tripSheet();fitLine([...first.line]);}
                    },120);
                    t.state.drive=t.routes.drive?"":t.missing?"Streets not on this device":"No route";
                    continue;
                }
                const legs=[];
                for(let i=1;i<ends.length;i++){
                    const leg=modeRouter.route(own,m,project(...ends[i-1]),project(...ends[i]),opts);
                    if(!leg){legs.length=0;break;}
                    legs.push(leg);
                }
                t.routes[m]=legs.length?joinLegs(m,legs):null;
                // The last metres from the mapped way to the pin, drawn and said.
                if(m!=="drive" && t.routes[m] && gl)t.routes[m]={...reachPin(t.routes[m],project(...ends[0]),project(...ends.at(-1))),mode:m};
                if(m==="drive")t.alternatives=t.routes.drive?[t.routes.drive]:[];
                t.state[m]=legs.length?"":t.missing?"Streets not on this device":"No route";
            }
        }catch(error){
            // The time limit on the first reads in a new area (journey replay 0.1.49, Provo after Luxembourg): the tiles
            // read so far are cached, so one more try by itself often finishes.
            if(trip===t && streaming && !t.reread && /took too long/.test(error?.message||"")){t.reread=true;t.graph=null;t.foot=null;return planModes(t,mode,list);}
            for(const m of list||(mode?[mode]:["drive","bike"]))if(!t.routes[m])t.state[m]=String(error.message||"Unavailable").slice(0,80);
        }
        // Street tiles that did not come (the first reads in a new area, journey replay 0.1.49: 23 of 59 tiles):
        // read once more by itself before "Streets not on this device"; the tiles that came are cached.
        if(trip===t && t.missing && streaming && !t.reread && (list||(mode?[mode]:["drive","bike"])).some(m=>!t.routes[m])){
            t.reread=true;t.graph=null;t.foot=null;
            return planModes(t,mode,list);
        }
        if(trip===t && t.want && t.routes[t.want] && !tracking){t.mode=t.want;itinerary=t.routes[t.want];t.want=null;}
        if(trip===t && !tracking && $(".trip"))tripSheet();
    }
    function joinLegs(mode,legs){
        if(legs.length===1)return legs[0];
        const out={mode,line:[],steps:[],parts:[],segments:[],metres:0,seconds:0,freeSeconds:0,startGap:legs[0].startGap,endGap:legs.at(-1).endGap,incomplete:false,
            via:legs[0].via||"",tolls:legs.some(l=>l.tolls),unpaved:legs.some(l=>l.unpaved),stops:legs.length-1};
        for(const [i,leg] of legs.entries()){
            out.line.push(...(i?leg.line.slice(1):leg.line));
            out.steps.push(...leg.steps.map((s,j)=>({...s,offset:s.offset+out.metres,...(i && !j?{cue:"straight",label:"Stop "+i}:{})})));
            out.parts.push(...(leg.parts||[]).map(p=>({...p,offset:p.offset+out.metres})));
            out.segments.push(...(leg.segments||[]));
            out.metres+=leg.metres;out.seconds+=leg.seconds;out.freeSeconds+=leg.freeSeconds??leg.seconds;
        }
        return out;
    }
    // Directions (Google Maps): From and To in a card at the top; the sheet has the mode, the modes with their times, the
    // options as chips, the time and the arrival, and pulled up the other routes and the steps. The buttons stay below.
    let tripView="";
    function tripSheet(){
        if(trip.mode==="transit")return transitSheet();
        const t=trip,r=itinerary,mode=r.mode||t.mode,here=t.from.kind==="GPS" || t.from.name==="My location";
        const tabs=modeTabs(t,mode);
        endsCard(t);
        const note=r.unmapped?.end||r.unmapped?.start?"<p>"+escape((r.unmapped.end?"The last "+metres(r.unmapped.end)+" to "+t.to.name:"The first "+metres(r.unmapped.start))+
            " has no mapped path. It is a straight line on the map. Check access.")+"</p>":"";
        const drive=mode==="drive",o=t.options||{},slow=drive && r.freeSeconds && r.seconds>r.freeSeconds*1.15;
        const alts=t.alternatives||[],best=drive && alts.length>1 && r===alts[0];
        const chips=(drive?'<div class="filters">'+button("depart",t.when?"event":"schedule",whenText(t))+
            [["highways","Avoid highways"],["tolls","Avoid tolls"],["ferries","Avoid ferries"],["unpaved","Avoid unpaved"]].map(([k,label])=>'<button type="button" data-act="avoid-'+k+'" aria-pressed="'+(k==="ferries" || !!o[k])+'">'+(k==="ferries" || o[k]?icon("check"):"")+label+'</button>').join("")+'</div>':
            '<div class="filters">'+button("depart",t.when?"event":"schedule",whenText(t))+'</div>');
        const arrive=arrivalText(t,seconds(r)),climb=drive?"":routeClimb(r);
        const about=drive?(best?"Fastest route":alts.length>1?"Other route":"")+(trafficKnown()?" now, with traffic":""):mode==="walk" && r.climb && r.climb.ascent!==null?(r.climb.ascent<Math.max(12,r.metres*.012)?"Mostly flat":"Hilly"):"";
        const more='<div class="route-more">'+climb+
            '<h3>Steps</h3><div class="steps">'+stepRows(r)+'</div>'+
            (drive && alts.length>1?"<h3>Other routes</h3>"+alternativesHtml(t):"")+note+(drive?driveNotes(t,r):"")+
            (mode==="walk"?'<p class="hint">Use caution: walking directions may not always reflect real-world conditions.</p>':"")+
            (drive?"":button("trip-save","download","Save route area","item line")+button("preview-route","view_in_ar","3D preview","item line"))+'</div>';
        panel(modeNames[mode],"",
            (here?button("guide","navigation","Start","primary"):button("step-view","double_arrow","Preview","primary"))+button("trip-stop","add_location_alt","Add stops")+
                button("steps","format_list_numbered","Steps")+(here?button("step-view","double_arrow","Preview"):button("guide","navigation","Start")),
            '<div class="trip"><div class="modes" role="tablist">'+tabs+'</div>'+chips+
            '<div class="sum"><b class="'+(slow?"slow":drive?"good":"")+'">'+escape(duration(seconds(r)))+'</b><div><span>'+escape(arrive)+(about?' · '+escape(about):"")+'</span><small>'+
            escape(metres(r.metres)+(r.via?" · via "+r.via:"")+(r.tolls?" · Tolls":"")+(r.climb && !drive && r.climb.ascent!==null?" · ↑ "+climbText(r.climb.ascent)+" ↓ "+climbText(r.climb.descent):""))+'</small></div></div>'+more+'</div>',
            false,{kind:"trip",tools:button("trip-share","share","Share the route","tool",false)});
        if(r.climb?.profile && $("#profile"))terrain.drawProfile($("#profile"),r.climb.profile);
        const view=[mode,r.metres,t.stops.length].join();
        if(view!==tripView){tripView=view;fitTrip();}
    }
    const trafficKnown=()=>road.state==="ok" || !!trip?.trafficAt;
    // From, the stops and To: the fields themselves (Google Maps). Tap one to change it. A stop moves up or goes.
    function endsCard(t){
        let card=$(".ends-card");
        if(!card){card=document.createElement("div");card.className="ends-card";field.append(card);}
        const name=p=>p.name==="My location"?"Your location":p.label||p.name||"Pin";
        card.innerHTML='<div class="ends"><button type="button" class="back" aria-label="Back" data-act="trip-back">'+icon("arrow_back")+'</button><div>'+
            '<button type="button" class="end-field" data-act="trip-from">'+icon(t.from.name==="My location"?"my_location":"trip_origin")+'<b>'+escape(name(t.from))+'</b></button>'+
            t.stops.map((s,i)=>'<div class="end-field stop">'+icon("adjust")+'<b>'+escape(s.name||"Stop")+'</b>'+(gl?'<span class="drag" data-stop="'+i+'" role="img" aria-label="Drag to move '+escape(s.name||"stop")+'">'+icon("drag_handle")+'</span>':i?'<button type="button" aria-label="Move '+escape(s.name||"stop")+' up" data-act="stopup-'+i+'">'+icon("arrow_upward")+'</button>':"")+
                '<button type="button" aria-label="Remove '+escape(s.name||"stop")+'" data-act="stopdrop-'+i+'">'+icon("close")+'</button></div>').join("")+
            '<button type="button" class="end-field" data-act="trip-to">'+icon("location_on")+'<b>'+escape(name(t.to))+'</b></button></div>'+button("trip-swap","swap_vert","Swap","round",false)+'</div>';
        for(const h of card.querySelectorAll(".drag"))dragStop(h,card);
    }
    // A stop follows the finger from its handle; let go, and the trip goes through the stops in the new order. Dragged onto
    // the last row, it becomes the destination (Google Maps).
    function dragStop(handle,card){
        const from=+handle.dataset.stop,row=handle.closest(".end-field");
        handle.onpointerdown=e=>{
            e.preventDefault();handle.setPointerCapture(e.pointerId);
            const rows=[...card.querySelectorAll(".end-field")].slice(1),y0=e.clientY,mid=rows.map(r=>{const b=r.getBoundingClientRect();return (b.top+b.bottom)/2;});
            let to=from;row.classList.add("held");
            handle.onpointermove=m=>{
                const y=mid[from]+m.clientY-y0;row.style.transform="translateY("+(m.clientY-y0)+"px)";
                to=mid.reduce((best,v,i)=>Math.abs(v-y)<Math.abs(mid[best]-y)?i:best,0);
                rows.forEach((r,i)=>{if(r!==row)r.style.transform=i>from && i<=to?"translateY(-44px)":i<from && i>=to?"translateY(44px)":"";});
            };
            handle.onpointerup=handle.onpointercancel=u=>{
                handle.onpointermove=handle.onpointerup=handle.onpointercancel=null;row.classList.remove("held");
                for(const r of rows)r.style.transform="";
                if(u.type==="pointercancel" || to===from || !trip)return;
                const all=[...trip.stops,{name:trip.to.label||trip.to.name,point:trip.to.point,end:trip.to}],[one]=all.splice(from,1);all.splice(to,0,one);
                const last=all.pop();
                trip.stops=all.map(s=>({name:s.name,point:s.point}));
                if(!last.end)picked=trip.to={name:last.name,kind:"Place",point:last.point};
                replanStops();
            };
        };
    }
    function stepRows(r){
        return r.steps.map((s,i)=>'<button type="button" class="item step" data-act="play-'+i+'">'+icon(turnIcons[s.cue]||"straight")+'<span>'+escape(s.label+(s.name && !/^(footway|path|residential|service|unknown)$/i.test(s.name)?" · "+s.name:""))+
            '<small>'+(s.metres?metres(s.metres):"")+'</small></span></button>').join("");
    }
    // The whole route in the part of the map between the fields and the sheet.
    function fitTrip(){
        const r=itinerary;
        if(!r?.line?.length || tracking)return;
        fitLine([...(trip?.alternatives?.length>1 && r.mode==="drive"?trip.alternatives.flatMap(a=>a.line.filter((q,i)=>i%9===0)):[]),...r.line,picked?.point||r.line.at(-1)]);
    }
    function fitLine(path){
        if(!gl)return fit(path);
        width=field.clientWidth;height=field.clientHeight;
        const box=field.getBoundingClientRect(),card=$(".ends-card")?.getBoundingClientRect(),top=(card?card.bottom-box.top:120)+56,sheet=$(".panel").getBoundingClientRect(),bottom=Math.max(top+140,Math.min(height,sheet.top-box.top)-46);
        let lo=Infinity,hi=-Infinity,up=Infinity,down=-Infinity;
        for(const [x,y] of path){lo=Math.min(lo,x);hi=Math.max(hi,x);up=Math.min(up,y);down=Math.max(down,y);}
        bearing=0;pitch=0;overview=true;moved=true;
        zoom=Math.max(.000035,Math.min(4,(width-110)/Math.max(20,hi-lo),(bottom-top)/Math.max(20,down-up)));
        center=[(lo+hi)/2,(up+down)/2+(height*anchor-(top+bottom)/2)/zoom];
        render();
    }
    // Leave now, or a time to leave or to arrive. The travel time uses the road speeds: no free source forecasts traffic.
    function whenText(t){return !t.when?"Leave now":(t.when.type==="arrive"?"Arrive by ":"Leave at ")+shortTime(t.when.at);}
    const shortTime=at=>{const d=new Date(at),day=dayName(at);return (new Date().toDateString()===d.toDateString()?"":d>Date.now()?d.toLocaleDateString([],{weekday:"short"})+" ":day+" ")+d.toLocaleTimeString([],{hour:"numeric",minute:"2-digit",hour12:window.mapClockHour12?.()});};
    function arrivalText(t,s){
        if(!t.when)return "Arrive "+clock(s);
        return t.when.type==="arrive"?"Leave by "+shortTime(t.when.at-s*1000):"Arrive "+shortTime(t.when.at+s*1000);
    }
    function departSheet(type=trip?.when?.type||"leave"){
        const at=new Date((trip.when?.type===type && trip.when.at||Math.ceil((Date.now()+(type==="arrive" && itinerary?seconds(itinerary)*1000+600000:120000))/300000)*300000)-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);
        panel("When","","",'<div class="modes when" role="tablist">'+[["now","Leave now"],["leave","Leave at"],["arrive","Arrive by"]].map(([k,l])=>'<button type="button" role="tab" data-act="when-'+k+'" aria-selected="'+(k===type)+'">'+l+'</button>').join("")+'</div>'+
            (type==="now"?"":gl?wheelHtml():"")+'<input type="datetime-local" id="when-at" aria-label="Date and time"'+(gl?" hidden":"")+' value="'+at+'">'+
            '<p class="hint">The travel time uses the road speeds. There is no traffic forecast.</p><div class="sheet-end">'+button("explore","close","Cancel")+button("when-set","check","Done","primary")+'</div>',false,{kind:"depart"});
        $("#when-at").dataset.type=type;
        if(gl)wheels($("#when-at"));
    }
    // Day, hour and minute on wheels that snap, ready at once (Google Maps). The hidden field keeps the value.
    const wheelHtml=()=>'<div class="wheels" role="group" aria-label="Date and time">'+["day","hour","minute"].map(k=>'<div class="wheel" data-wheel="'+k+'" tabindex="0" role="listbox" aria-label="'+k+'"></div>').join("")+'</div>';
    function wheels(input){
        const box=$(".wheels");
        if(!box)return;
        const at=new Date(input.value),day0=new Date();day0.setHours(0,0,0,0);
        const h12=window.mapClockHour12?.()??true,lists={
            day:[...Array(14).keys()].map(i=>{const d=new Date(day0);d.setDate(d.getDate()+i);return i===0?"Today":d.toLocaleDateString([],{weekday:"short",month:"short",day:"numeric"});}),
            hour:[...Array(24).keys()].map(h=>h12?(h%12||12)+(h<12?" AM":" PM"):String(h).padStart(2,"0")),
            minute:[...Array(12).keys()].map(m=>String(m*5).padStart(2,"0"))};
        const pick={day:Math.max(0,Math.min(13,Math.round((new Date(at).setHours(0,0,0,0)-day0)/86400000))),hour:at.getHours(),minute:Math.floor(at.getMinutes()/5)};
        const write=()=>{
            const d=new Date(day0);d.setDate(d.getDate()+pick.day);d.setHours(pick.hour,pick.minute*5,0,0);
            input.value=new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
        };
        for(const el of box.children){
            const k=el.dataset.wheel,row=44;
            el.innerHTML=lists[k].map((t,i)=>'<div role="option" aria-selected="'+(i===pick[k])+'">'+t+'</div>').join("");
            el.scrollTop=pick[k]*row;
            let wait=0;
            el.onscroll=()=>{
                const i=Math.max(0,Math.min(lists[k].length-1,Math.round(el.scrollTop/row)));
                if(i!==pick[k]){el.children[pick[k]]?.setAttribute("aria-selected","false");el.children[i].setAttribute("aria-selected","true");pick[k]=i;clearTimeout(wait);wait=setTimeout(write,60);}
            };
            el.onclick=e=>{const i=[...el.children].indexOf(e.target);if(i>=0)el.scrollTo({top:i*row,behavior:"smooth"});};
        }
        write();
    }
    // One step at a time on the map (Google Maps: Route preview).
    let stepAt=0;
    function stepView(i=0){
        const r=itinerary,n=r.steps.length;
        stepAt=Math.max(0,Math.min(n-1,i));
        const st=r.steps[stepAt],p=st.point||pointAt(r,st.offset||0).point,ahead=pointAt(r,Math.min(r.metres,(st.offset||0)+5));
let top=$(".step-banner");
        if(gl){
            if(!top){top=document.createElement("div");top.className="step-banner";top.setAttribute("role","status");field.append(top);}
            top.innerHTML='<span class="icon turn">'+(turnIcons[st.cue]||"straight")+'</span><div><b>'+escape(st.label)+'</b><span>'+escape(st.name||st.ref||"")+'</span></div>';
        }
        panel("Route preview",(stepAt+1)+" of "+n+(st.metres?" · then "+metres(st.metres):""),button("step-prev","chevron_left","Back")+button("step-next","chevron_right","Next","primary"),
            gl?"":'<div class="step-now">'+icon(turnIcons[st.cue]||"straight")+'<div><b>'+escape(st.label+(st.name?" · "+st.name:""))+'</b><small>'+(st.metres?metres(st.metres):"")+'</small></div></div>',false,{kind:"step-view"});
        center=p.slice();if(gl){bearing=ahead.heading*Math.PI/180;pitch=45;}zoom=r.mode==="drive"?1.4:2.4;moved=true;render();
    }
    let navState=null;
    function navigationView(){
        const r=itinerary,n=navState,step=n?.step,left=Math.max(0,r.metres-(n?.along||0));
        const rate=seconds(r)/Math.max(1,r.metres),time=left*rate;
        let banner=$(".nav-banner");
        if(!banner){banner=document.createElement("div");banner.className="nav-banner";banner.setAttribute("role","status");field.append(banner);}
        banner.hidden=false;
        banner.innerHTML=step?'<span class="icon turn">'+(turnIcons[step.cue]||"straight")+'</span><div><b>'+escape(metres(Math.max(0,n.remaining)))+'</b><span>'+
            escape(step.label+(step.name && !/^(footway|path|residential|service|unknown)$/i.test(step.name)?" onto "+step.name:""))+'</span></div>'+
            (n.then?'<small>Then '+'<span class="icon">'+(turnIcons[n.then.cue]||"straight")+'</span></small>':""):
            '<span class="icon turn">navigation</span><div><b>'+escape(cueText||"Follow the route")+'</b></div>';
        // The bottom bar: the time left and Exit. Tap or swipe up the time for the rest (Google Maps).
        panel(duration(time),metres(left)+" · "+clock(time)+(r.mode==="drive"?"":batteryText()),
            button("mute",muted?"volume_off":"volume_up",muted?"Unmute":"Mute","fork",false)+button("stop-guide","close","Exit","exit"),
            etaMore(button("steps","format_list_numbered","Steps","item")+(r.mode==="drive"?"":guideHere("item"))),false,{noClose:true,kind:"walk"});
        etaBar();
    }
    // The guidance sheet's hidden part: shown when the time row is tapped or swiped up. The buttons stay in the page.
    const etaMore=html=>'<div class="eta-more">'+html+'</div>';
    function etaBar(){
        const row=$(".content .rowline");
        if(!row)return;
        row.dataset.act="eta-more";row.setAttribute("role","button");row.classList.add("eta-row");
        row.setAttribute("aria-expanded",String(field.classList.contains("eta-open")));
        row.setAttribute("aria-label",(field.classList.contains("eta-open")?"Hide":"Show")+" trip options");
        let start=null;
        row.onpointerdown=e=>{start=e.clientY;};
        row.onpointerup=e=>{
            if(start!==null && Math.abs(start-e.clientY)>16){
                field.classList.toggle("eta-open",start>e.clientY);row.setAttribute("aria-expanded",String(start>e.clientY));
                row.addEventListener("click",ev=>ev.stopPropagation(),{capture:true,once:true});
            }
            start=null;
        };
    }
    function hideBanner(){const b=$(".nav-banner");if(b)b.hidden=true;}
    // ---- Driving: drive times, the Drive sheet, guidance, traffic and reports (plans/drive-ux.md) ----
    const driving=()=>!!(tracking && itinerary?.mode==="drive" && drive);
    let drive=null,driveTimer=null;
    function driveOptions(){try{return JSON.parse(localStorage.getItem("map.drive.avoid")||"{}")||{};}catch(_){return {};}}
    // Countries where warning of cameras (and in some, of police) is against the law (Organic Maps / CoMaps lists,
    // speed_camera_prohibition.cpp, and TomTom's list). France allows only a "danger zone" over a stretch of road.
    const noWarnings={camera:["DE","CH","TR","MK","BA","LI","CY","KW"],police:["DE","CH","TR","MK","BA","LI","CY","KW"]};
    let countryCode=null;
    function reportShown(type){
        return !(noWarnings[type]||[]).includes(countryCode);
    }
    const reportNames={police:"Police",crash:"Crash",hazard:"Hazard",closure:"Closure",camera:"Speed camera"};
    const reportIcons={police:"local_police",crash:"car_crash",hazard:"warning",closure:"block",camera:"photo_camera"};
    const dangerZone=type=>countryCode==="FR" && (type==="camera"||type==="police");
    // A report's name: a city dispatch feed's police call is "Police activity", with its source.
    const reportName=r=>dangerZone(r.type)?"Danger zone":r.type==="police" && r.source==="feed"?"Police activity":reportNames[r.type];
    // Road information from the signed-in server: traffic speeds by Overture segment, and reports. The state says
    // honestly what the times are based on.
    let road={speeds:new Map(),reports:[],at:0,state:"unknown",sources:[],bounds:null};
    const roadRequest=(path,body)=>{
        const opt={cache:"no-store",headers:{Accept:"application/json","X-Requested-With":"XMLHttpRequest"}};
        if(body){opt.method="POST";opt.body=new URLSearchParams(body);}
        return window.fetch("/apps/Map/"+path,opt);
    };
    function trafficNote(){
        // A traffic snapshot from the speed provider set in Map settings (discovery.js) is said as it is.
        if(trip?.trafficAt && itinerary && window.discovery)return discovery.trafficStatus(itinerary,trip);
        const age=road.at?Math.max(0,Math.round((Date.now()-road.at)/60000)):0;
        return road.state==="ok"?(road.provider||"Traffic from MR Map drivers")+" · updated "+(age?age+" min ago":"now"):
            road.state==="none"?"No traffic data here · Times use road speeds":
            road.state==="offline"?"Traffic needs a connection · Times use road speeds":
            road.state==="signed-out"?"Sign in to your server for traffic and reports · Times use road speeds":
            road.state==="unsupported"?"Your server has no traffic data · Times use road speeds":"Checking traffic…";
    }
    // live: also ask the server's traffic provider, along the route ahead (at Start, then every 5 minutes of a drive).
    let liveAt=0;
    async function refreshRoadInfo(line,{live=false}={}){
        if(!line && drive && itinerary){
            // The route ahead, at most 30 km.
            let along=0;line=[];
            for(let i=1;i<itinerary.line.length;i++){const d=distance(itinerary.line[i-1],itinerary.line[i]);if(along+d>=drive.along && along<=drive.along+30000)line.push(itinerary.line[i-1],itinerary.line[i]);along+=d;}
        }
        if(live)liveAt=Date.now();
        const points=(line||itinerary?.line||[]).map(p=>degrees(p));
        if(!points.length)return;
        const lats=points.map(p=>p[0]),lons=points.map(p=>p[1]);
        const bounds=[Math.min(...lons)-.02,Math.min(...lats)-.02,Math.max(...lons)+.02,Math.max(...lats)+.02];
        try{
            await locationOverview.load();
            countryCode=locationOverview.country(...points[0]);
        }catch(_){}
        let res;
        // With live: the route ahead every 200 m or so, for traffic along it.
        let route="";
        if(live){let last=null;const kept=[];for(const q of points){if(!last || Math.abs(q[0]-last[0])+Math.abs(q[1]-last[1])>.002){kept.push(q);last=q;}}
            route=kept.slice(0,400).map(q=>q[0].toFixed(5)+","+q[1].toFixed(5)).join(";");}
        try{res=await roadRequest("roadInfo?"+new URLSearchParams({w:bounds[0].toFixed(4),s:bounds[1].toFixed(4),e:bounds[2].toFixed(4),n:bounds[3].toFixed(4),...(live?{live:"1",route}:{})}));}
        catch(_){road={...road,state:"offline"};return;}
        if(res.headers?.get?.("X-Moqui-Offline")){road={...road,state:"offline"};return;}
        if(res.status===401||res.status===403){road={...road,state:"signed-out"};return;}
        if(!res.ok){road={...road,state:"unsupported"};return;}
        let answer=null;
        try{answer=await res.json();}catch(_){}
        if(!answer || !Array.isArray(answer.reports)){road={...road,state:"unsupported"};return;}
        const speeds=new Map();
        for(const s of answer.speeds||[])if(s?.seg && Number.isFinite(+s.kmh))speeds.set(String(s.seg),+s.kmh);
        // A provider's flows are shapes, not Overture segments: each route part takes the speed of a flow within 20 m
        // of its middle.
        const flows=(answer.flows||[]).map(f=>({...f,line:(f.points||[]).map(q=>project(+q[0],+q[1]))})).filter(f=>f.line.length>1 && Number.isFinite(+f.kmh));
        if(flows.length)for(const r of new Set([itinerary,...(trip?.alternatives||[])].filter(Boolean)))for(const part of r.parts||[]){
            if(!part.seg || speeds.has(part.seg))continue;
            const mid=pointAt(r,part.offset+part.length/2).point;
            let best=null;
            for(const f of flows){const {gap}=alongRoute({line:f.line},mid,0,Infinity);if(gap<20 && (!best || gap<best.gap))best={gap,kmh:+f.kmh};}
            if(best)speeds.set(part.seg,best.kmh);
        }
        if(answer.providerNote)toast(answer.providerNote);
        road={speeds,at:Date.now(),state:speeds.size?"ok":"none",bounds,sources:answer.sources||[],provider:answer.providerAttribution||null,note:answer.providerNote||null,
            reports:answer.reports.filter(r=>reportNames[r.type] && Number.isFinite(+r.lat) && Number.isFinite(+r.lon)).slice(0,500)
                .map(r=>({...r,id:String(r.id),point:project(+r.lat,+r.lon)}))};
    }
    // Lanes at the turns and motorway exit numbers, from OpenStreetMap through the signed-in server (Overture has
    // neither). Asked once for a route; a tile the server has not read yet is asked again a minute later.
    async function laneInfo(route){
        if(!route?.line?.length || route.laned || !window.modeRouter?.laneList)return false;
        route.laned=true;
        const points=route.line.map(p=>degrees(p)),kept=[];
        const step=Math.max(1,Math.ceil(points.length/590));
        points.forEach((q,i)=>{if(i%step===0 || i===points.length-1)kept.push(q);});
        let answer=null;
        try{
            const res=await roadRequest("roadLanes",{route:kept.map(q=>q[0].toFixed(5)+","+q[1].toFixed(5)).join(";")});
            if(!res.ok || res.headers?.get?.("X-Moqui-Offline"))return false;
            answer=await res.json();
        }catch(_){return false;}
        if(answer?.pending?.length)setTimeout(()=>{route.laned=false;if(itinerary===route)laneInfo(route);},70000);
        const ways=(answer?.ways||[]).map(([f,b,c])=>({f,b,line:c.reduce((a,v,i)=>(i%2 || a.push(project(c[i],c[i+1])),a),[])})).filter(w=>w.line.length>1);
        let found=0;
        for(const s of route.steps){
            if(!(s.offset>0) || s.cue==="end" || /^Stop/.test(s.label||""))continue;
            // The way driven just before the turn, in the direction driven.
            const at=Math.max(0,s.offset-Math.min(12,s.offset/2)),{point,heading}=pointAt(route,at);
            let best=null;
            for(const w of ways){
                const {gap,at:along}=alongRoute({line:w.line},point,0,Infinity);
                if(gap>13 || (best && gap>=best.gap))continue;
                // Lane arrows are for the end of their way: a way that goes on past this turn says nothing about it.
                const long=w.line.reduce((n,q,i)=>i?n+distance(w.line[i-1],q):0,0);
                const dir=pointAt({line:w.line},along).heading,same=angleGap(dir,heading)<40,back=angleGap(dir,heading+180)<40;
                if((same?long-along:along)>Math.max(45,s.offset-at+30))continue;
                const text=same?w.f:back?w.b:"";
                if(text)best={gap,text};
            }
            const part=(route.parts||[]).find(p=>s.offset-1>=p.offset && s.offset-1<p.offset+p.length);
            if(best && part){const list=modeRouter.laneList(best.text);if(list){part.lanes=list;found++;}}
            if(s.exit && !s.exitNo && s.point){
                const x=(answer.exits||[]).map(e=>({n:e[2],gap:distance(project(e[0],e[1]),s.point)})).sort((a,b)=>a.gap-b.gap)[0];
                if(x && x.gap<90){s.exitNo=x.n;s.label="Take exit "+x.n;found++;}
            }
        }
        console.info("MRMAP "+JSON.stringify({type:"lanes",ways:ways.length,found}));
        // A drive under way: the turns still ahead get their lanes with the next plan of the route.
        if(found && drive && itinerary===route && drive.along<30)newDrivePlan(route,false);
        return found>0;
    }
    // Reports near the route ahead, with their distance along it.
    function reportsAlong(route){
        return road.reports.filter(r=>reportShown(r.type)).map(r=>{
            const {gap,at}=alongRoute(route,r.point,0,Infinity);
            return gap<=40?{...r,along:at,type:r.type,text:dangerZone(r.type)?"Danger zone ahead":r.type==="police" && r.source==="feed"?"Police activity ahead":undefined}:null;
        }).filter(Boolean);
    }
    // The distance along a route of the closest point to `p`, searched from `from - 30` to `from + window` metres.
    function alongRoute(route,p,from,window){
        let along=0,best={gap:Infinity,at:from};
        const line=route.line;
        for(let i=1;i<line.length;i++){
            const a=line[i-1],b=line[i],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
            if(!len)continue;
            if(along+len>=from-30 && along<=from+window){
                const t=Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(len*len)));
                const gap=distance(p,[a[0]+t*dx,a[1]+t*dy]),at=along+t*len;
                if(gap<best.gap && at>=from-30 && at<=from+window)best={gap,at};
            }
            along+=len;
        }
        return best;
    }
    // The point at a distance along a route, and the route's bearing there (degrees clockwise from north).
    function pointAt(route,d){
        const line=route.line;
        let along=0;
        for(let i=1;i<line.length;i++){
            const a=line[i-1],b=line[i],len=distance(a,b);
            if(along+len>=d || i===line.length-1){
                const t=len?Math.max(0,Math.min(1,(d-along)/len)):0;
                return {point:[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])],heading:(Math.atan2(b[0]-a[0],-(b[1]-a[1]))*180/Math.PI+360)%360};
            }
            along+=len;
        }
        return {point:line.at(-1),heading:0};
    }
    const angleGap=(a,b)=>Math.abs(((a-b+540)%360)-180);
    // Drive times from the car (or the map center) to nearby places, on the streets around them.
    let driveArea=null;
    async function areaGraph(origin,km){
        if(driveArea && driveArea.project===project && distance(driveArea.origin,origin)<400 && driveArea.km>=km)return driveArea.graph;
        const at=degrees(origin),read=window.mapReader?.();
        const built=await streetStream.corridor(at,at,{km,band:km*500,read,online:streaming && !!read,limit:8000,maxTiles:220});
        if(!built.pieces.length)return null;
        const graph=modeRouter.build(built.pieces,project);
        driveArea={origin:origin.slice(),km,graph,project};
        return graph;
    }
    async function driveTimes(origin,places){
        if(!places.length || !window.modeRouter || !window.streetStream)return false;
        const far=Math.max(...places.map(p=>distance(origin,p.point)));
        const graph=await areaGraph(origin,Math.min(16,Math.max(4,Math.ceil(far*2.2/1000)+1)));
        if(!graph)return false;
        const times=modeRouter.times(graph,"drive",origin,places.map(p=>p.point),{traffic:road.speeds});
        places.forEach((p,i)=>{p.drive=times[i];});
        return times.some(t=>t!==null);
    }
    // Drive is the default for a trip over 2 km or when the phone moves at car speed.
    let lastSpeed=0;
    const driveDefault=(a,b)=>distance(a,b)>2000 || lastSpeed>7;
    // Distances on the map's grid are true only near the latitude of the open map. A trip elsewhere gets its own
    // grid (a map with no data of its own, drawn from the streamed tiles), so drive times and cue timing are right.
    async function tripFrame(p,goal){
        const a=degrees(p.point),b=degrees(goal.point),lat=(a[0]+b[0])/2,want=111320*Math.cos(lat*Math.PI/180);
        if(Math.abs((data.region?.scale||80480)/want-1)<.01 && inside(p.point) && inside(goal.point))return [p,goal];
        const pad=.6,bounds=[Math.min(a[1],b[1])-pad,Math.min(a[0],b[0])-pad,Math.max(a[1],b[1])+pad,Math.max(a[0],b[0])+pad].map(v=>Math.round(v*1e4)/1e4);
        const view=degrees(center),z=zoom;
        await openRegion("trip:"+bounds.join(","),undefined,{virtual:true,region:{name:"Trip area",bounds,scale:want},land:[],roads:[],waterways:[],places:[],edges:[]});
        center=project(...view);zoom=z;moved=true;driveArea=null;
        return [{...p,point:project(...a)},{...goal,point:project(...b)}];
    }
    // A short trip opens on Walk: the walk first, then the times of the other modes. False when the tiles give no walk.
    async function walkTrip(p,goal){
        const request=locationRequest,asked=destination;
        panel("Getting walking directions",p.name+" → "+goal.name,button("cancel-start","close","Cancel"));
        const [a,b]=await tripFrame(p,goal);
        if(request!==locationRequest)return true;
        if(a.kind==="GPS"){gps=a.point;fixTime=Date.now();}
        const t={from:a,to:b,stops:[],mode:"walk",routes:{},graph:null,state:{drive:"…",walk:"…",bike:"…"},options:driveOptions(),choice:0};
        trip=t;
        await planModes(t,null,["walk"]);
        if(trip!==t || request!==locationRequest)return true;
        if(!t.routes.walk){trip=null;destination=b;asked.point=b.point;return false;}
        from=a;picked=b;destination=null;
        if(picked.kind!=="Last shared position")remember(picked);
        tel()?.waitEnd(TASK_PLAN_ROUTE);tel()?.step(TASK_PLAN_ROUTE);tel()?.end(TASK_PLAN_ROUTE,"ok");
        itinerary=t.routes.walk;$("input").blur();$("input").value="";
        fit([...itinerary.line,b.point]);explore();
        planModes(t,null,["drive","bike"]);transitQuiet(t);
        return true;
    }
    async function driveTrip(p,goal,autostart=false){
        [p,goal]=await tripFrame(p,goal);
        if(p.kind==="GPS"){gps=p.point;fixTime=Date.now();}
        const request=locationRequest;
        from=p;picked=goal;destination=null;itinerary=null;
        trip={from,to:picked,stops:[],mode:"drive",routes:{},graph:null,state:{drive:"…",walk:"…",bike:"…"},options:driveOptions(),choice:0,autostart};
        if(picked.kind!=="Last shared position")remember(picked);
        const t=trip;
        panel("Getting driving directions",p.name+" → "+goal.name,button("clear","close","Cancel"));
        const info=refreshRoadInfo([p.point,goal.point]).catch(()=>{});
        await planModes(t,null,["drive"]);
        // Traffic that comes after the first plan: plan again with it (the arrival time uses traffic).
        info.then(async()=>{
            if(trip!==t || tracking || !t.routes.drive)return;
            if(road.speeds.size){await planModes(t,null,["drive"]);if(trip!==t || tracking)return;itinerary=t.routes.drive||itinerary;}
            if($(".trip"))explore();
        });
        if(trip!==t || request!==locationRequest)return;
        if(!t.routes.drive){
            const reason=t.missing?"streets_missing":(t.state.drive==="No route"?"no_route":"directions_failed");
            tel()?.end(TASK_PLAN_ROUTE,"failed",reason);
            panel("Could not get driving directions",t.state.drive||"No route",button("retry-drive","refresh","Retry","primary")+button("clear","close","Cancel"));
            retryWalk=()=>driveTrip(p,goal,autostart);
            return;
        }
        tel()?.waitEnd(TASK_PLAN_ROUTE);
        tel()?.step(TASK_PLAN_ROUTE);
        tel()?.end(TASK_PLAN_ROUTE,"ok");
        itinerary=t.routes.drive;
        fit([...itinerary.line,picked.point]);explore();
        laneInfo(itinerary);
        planModes(t,null,["walk","bike"]);transitQuiet(t);
        if(autostart)tripGate(itinerary).then(ok=>{if(ok)startGuide();});
    }
    function alternativesHtml(t){
        const alts=t.alternatives||[];
        if(alts.length<2)return "";
        return '<div class="alts">'+alts.map((r,i)=>'<button class="item alt" data-act="alt-'+i+'" aria-pressed="'+(i===t.choice)+'">'+
            '<b>'+escape(duration(r.seconds))+'</b><span>'+escape(r.via?"via "+r.via:"Other roads")+'<small>'+escape(metres(r.metres)+(i===0?" · Fastest":" · +"+duration(r.seconds-alts[0].seconds))+(r.tolls?" · Tolls":""))+'</small></span></button>').join("")+'</div>';
    }
    function avoidHtml(t){
        const o=t.options||{};
        const chip=(k,label)=>'<button data-act="avoid-'+k+'" aria-pressed="'+!!o[k]+'">'+icon(o[k]?"check":"block")+label+'</button>';
        return '<div class="avoid">'+chip("highways","Avoid highways")+chip("tolls","Avoid tolls")+chip("unpaved","Avoid unpaved")+'</div>';
    }
    function driveNotes(t,r){
        const o=t.options||{},notes=[];
        if(r.relaxed)notes.push("No route avoids everything you chose. This route uses some of it.");
        if(o.tolls && t.graph && !t.graph.edges.some(e=>e.toll))notes.push("Toll roads are not marked in the map data here.");
        if(r.endGap>60)notes.push("The route ends at the closest road, "+metres(r.endGap)+" from the destination.");
        if(r.tolls)notes.push("This route has tolls.");
        if(r.unpaved)notes.push("This route has unpaved roads.");
        const ahead=reportsAlong(r);
        if(ahead.length)notes.push(ahead.length+" report"+(ahead.length>1?"s":"")+" on this route: "+[...new Set(ahead.map(reportName))].join(", ")+".");
        for(const a of ahead.filter(a=>a.source==="feed").slice(0,3))notes.push(reportName(a)+" · "+(a.ageMinutes<60?a.ageMinutes+" min":Math.round(a.ageMinutes/60)+" h")+" ago · "+(a.attribution||"Road agency")+".");
        notes.push(trafficNote()+".");
        notes.push("Driving directions use mapped road rules. Check signs and closures.");
        return notes.map(n=>"<p>"+escape(n)+"</p>").join("");
    }
    // The car's position drawn between fixes, the map turned to its heading, tilted, and zoomed by speed.
    function driveTick(frame=false){
        if(!drive || !itinerary)return;
        const now=Date.now();
        // No position for 10 seconds (a tunnel, a car park): say so, and show no old speed.
        if(!drive.lost && drive.fixAt && now-drive.gotAt>(window.mapGpsLost||10000)){drive.lost=true;drive.speed=0;drive.shownSpeed=undefined;driveView();}
        if(gl && !frame && !document.hidden){if(drive.plan)driveCues(drive.plan.tick(now));return;}
        if(!frame && drive.plan)driveCues(drive.plan.tick(now));
        const on=drive.misses===0 && drive.fixAt;
        const ahead=on?Math.min(itinerary.metres,drive.along+drive.speed*Math.min(3,(now-drive.fixAt)/1000)):null;
        const here=ahead!==null?pointAt(itinerary,ahead):null;
        drive.shown=here?.point||drive.point;
        const v0=drive.speed;
        if(drive.follow && drive.shown){
            center=drive.shown.slice();
            const target=drive.north?0:(drive.heading??here?.heading??0)*Math.PI/180;
            if(gl)pitch+=((drive.north?0:v0>24?58:52)-pitch)*.12;
            const delta=Math.atan2(Math.sin(target-bearing),Math.cos(target-bearing));
            bearing+=delta*(gl?.09:.25);
            const v=drive.speed,want=v<6?1.5:v<12?1.1:v<20?.7:v<28?.45:.32;
            zoom+=(want*(gl?1.5:1)-zoom)*(gl?.03:.08);
            moved=true;
        }
        render();
    }
    function driveLog(e){window.onDriveEvent?.({...e,t:Date.now()});}
    function driveCues(list){
        for(const c of list){
            driveLog({type:"cue",kind:c.kind,text:c.text,along:Math.round(drive?.along||0),speed:Math.round((drive?.speed||0)*10)/10});
            cueText=c.text;
            if(!muted && !trackRecorder.native)walkGuide.speakText?.(c.text,c.keys||[]);
        }
    }
    // The tiles a search or a zoom out needs next: the town around the middle of the map, read once when the map rests.
    let warmedAt="";
    function warmTiles(){
        if(!gl || !streaming || navigator.onLine===false || tracking)return;
        const [la,lo]=degrees(center),key=la.toFixed(1)+"|"+lo.toFixed(1);
        if(key===warmedAt)return;
        warmedAt=key;gl.tiles.warm(la,lo).catch(()=>{});
    }
    // A destination given as coordinates or a dropped pin: the name of the place there, else its address. The
    // arrival card, the banner and an ETA share then say a name, not numbers.
    const coordName=n=>n==="Dropped pin" || /^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(String(n||"").trim());
    const goalName=g=>g?(g.label||g.name||"the destination"):"the destination";
    // "Utah State Capitol 350 N State St,": some map data puts the address behind the name. The name is what counts.
    const bareName=n=>String(n||"").replace(/[\s,]+$/,"").replace(/^(\D{4,}?)\s+\d+\s+([NSEW]|North|South|East|West)\.?\s.*$/,"$1");
    async function pointName(point,themes=["places","addresses"]){
        const box=[point[0]-150,point[1]-150,point[0]+150,point[1]+150];
        let best=null;
        const take=places=>{
            for(const [name,kind,x,y,fields] of places){
                if(name==="My location")continue;
                const d=distance(point,[x,y]),address=kind==="Address";
                if(d>(address?150:60))continue;
                // "Utah State Capitol 350 N State St," is a building name before its address: the address stays.
                const clean=v=>String(v||"").replace(/[\s,]+$/,"").replace(/^\D+\s(?=\d+[A-Za-z]?\s+\S)/,""),street=clean(fields?.[0]);
                const label=address&&Array.isArray(fields)?[/^\d/.test(street) && fields[1] && street.startsWith(fields[1])?street:[fields[1],street].filter(Boolean).join(" "),fields[3]].filter(Boolean).join(", "):address?clean(name):bareName(name);
                // A place at the point comes before an address near it.
                const score=d+(address?40:0);
                if(label && (!best || score<best.score))best={score,label};
            }
        };
        if(!outside && themes.length>1)for(const p of api.points||[])take([[p.name,p.kind,...p.point,p.postal?[p.postal.street,p.postal.number,"",p.postal.locality]:undefined]]);
        if(stream)for(const theme of themes){
            try{await within(stream.search(geographic(box),theme,project,box,streaming,()=>true,take),5000);}catch(_){}
        }
        return best?.label||"";
    }
    function nameGoal(goal){
        if(!goal?.point || !coordName(goal.name) || goal.label)return;
        pointName(goal.point).then(label=>{if(label)goal.label=label;}).catch(()=>{});
    }
    async function startDrive(){
        nameGoal(picked);
        stopGuide();
        const id=guideId;
        // The voice starts on the tap. A page that may not play audio yet still guides on the screen.
        try{await Promise.race([walkGuide.enable(),new Promise(done=>setTimeout(done,1500))]);}catch(_){}
        if(id!==guideId)return;
        await within(laneInfo(itinerary),1500);
        if(id!==guideId)return;
        muted=false;tracking=true;
        gl?.set({drive:true});
        drive={along:0,speed:0,heading:null,misses:0,fixAt:0,gpsWaiting:true,point:null,follow:true,prompted:new Set(),parts:new Map(),samples:[],part:-1,started:Date.now(),offerAt:Date.now()};
        tel()?.start(TASK_NAVIGATE);
        tel()?.pointer(TASK_NAVIGATE);
        tel()?.waitStart(TASK_NAVIGATE);
        newDrivePlan(itinerary,false);
        field.classList.add("driving","follow");
        anchor=.76;bearing=0;
        cueText="Finding your location…";explore();
        watch=navigator.geolocation.watchPosition(pos=>{if(id===guideId)driveFix(pos);},error=>{
            if(id!==guideId)return;
            if(error?.code===1){tel()?.end(TASK_NAVIGATE,"failed","location_denied");stopGuide();explore();return toast("Guidance stopped. Allow location access to go on.");}
            if(drive)drive.gpsWaiting=true;
            tel()?.waitStart(TASK_NAVIGATE);
            cueText="Waiting for GPS…";driveView();
        },{enableHighAccuracy:true,maximumAge:0,timeout:20000});
        clearInterval(driveTimer);driveTimer=setInterval(driveTick,250);
        // On the drawn map the car and the map move every other frame while the screen is on.
        if(gl){let odd=false;const move=()=>{if(!drive || id!==guideId)return;if(odd=!odd)driveTick(true);requestAnimationFrame(move);};requestAnimationFrame(move);}
        refreshRoadInfo(null,{live:true}).then(()=>{if(drive && id===guideId){newDriveAlerts();driveView();}}).catch(()=>{});
        // The lock screen shows the next turn only with notifications on (Android 13 and later ask for them).
        (async()=>{
            let off=false;
            try{off=(await window.moquiDesktop?.pushCheck?.())?.permission===false;}catch(_){}
            const box=$(".alert");
            if(!off || !box || id!==guideId)return;
            box.innerHTML='<p>Turn on notifications for MR Map to see the next turn and the arrival time on the lock screen.</p>'+
                button("drive-notify","notifications","Turn on notifications","primary")+button("alert-close","close","Not now");
            box.hidden=false;
        })();
    }
    function newDrivePlan(route,reroute){
        if(reroute)laneInfo(route);
        driveGuide.units?.(miles());
        drive.route=route;drive.along=0;drive.part=-1;
        drive.plan=driveGuide.planner(route,picked.point,{log:driveLog});
        drive.reportCue=driveGuide.reportCues(route,()=>reportsAlong(route));
        guideService(route,reroute);
        newDriveAlerts();
    }
    function newDriveAlerts(){
        if(!drive?.route)return;
        // Speed cameras on the route, for the warning in the banner.
        drive.cameras=reportsAlong(drive.route).filter(r=>r.type==="camera").sort((a,b)=>a.along-b.along);
        const alerts=reportsAlong(drive.route).map(r=>({id:r.id,along:Math.round(r.along),
            text:r.text||{police:"Police reported ahead",crash:"Crash ahead",hazard:"Hazard ahead",closure:"Road closed ahead",camera:"Speed camera ahead"}[r.type]}));
        trackRecorder.alerts?.(alerts);
    }
    function driveFix(pos){
        const {latitude,longitude,accuracy,speed:gs,heading:gh}=pos.coords,now=pos.timestamp||Date.now();
        if(!(accuracy<=30)){if(drive)drive.gpsWaiting=true;tel()?.waitStart(TASK_NAVIGATE);cueText="Waiting for a reliable position";return driveView();}
        if(drive?.gpsWaiting){drive.gpsWaiting=false;tel()?.waitEnd(TASK_NAVIGATE);tel()?.step(TASK_NAVIGATE);}
        const p=project(latitude,longitude);
        let v=Number.isFinite(gs) && gs>=0?gs:null,h=Number.isFinite(gh) && gs>1?gh:null;
        if(drive.point){
            const dt=Math.max(.2,(now-drive.fixAt)/1000),d=distance(drive.point,p);
            if(v===null)v=d/dt;
            if(h===null && d>3)h=(Math.atan2(p[0]-drive.point[0],-(p[1]-drive.point[1]))*180/Math.PI+360)%360;
        }
        v??=0;lastSpeed=v;
        drive.speed=v;if(h!==null && v>1.5)drive.heading=h;
        window.mapTimeline?.add(latitude,longitude,{accuracy,mode:"drive"});
        drive.point=p;drive.fixAt=now;gps=p;fixTime=drive.gotAt=Date.now();drive.lost=false;
        const r=itinerary,{gap,at}=alongRoute(r,p,drive.along,Math.max(200,v*12+60));
        // Off the route: far from it, or going another way than the route (a ramp leaves at a small angle, so a car
        // 15 m off the line that heads 20° away from it has left).
        const turnAway=drive.heading!==null && v>4 ? angleGap(pointAt(r,at).heading,drive.heading) : 0;
        const wrongWay=(gap>12 && turnAway>75) || (gap>15 && turnAway>20 && v>8);
        // Before the car first reaches the route (a start in a parking lot or a plaza), it is not off the route:
        // "Head to the route", no "Rerouting", while it stays within 150 m of the route's start.
        if(!drive.joined && (gap>Math.max(30,accuracy*1.5)) && distance(p,r.line[0])<150){cueText="Head to the route";return driveView();}
        if(gap>Math.max(30,accuracy*1.5) || wrongWay){
            if(++drive.misses>=2)return reroute(p);
            return driveView();
        }
        drive.joined=true;
        drive.misses=0;drive.along=Math.max(drive.along,at);
        // A stop the car reached is passed: a reroute or a faster route never goes back to it.
        const reached=new Set(r.steps.filter(x=>x.label==="Stop" && x.offset<drive.along-10).map(x=>x.name));
        for(const st of trip?.stops||[])if(!st.passed && (reached.has(st.name) || distance(st.point,p)<40)){st.passed=true;driveLog({type:"stop-passed",name:st.name});}
        driveCues(drive.plan.update(drive.along,v,now));
        driveCues(drive.reportCue(drive.along,v));
        speedSample(r,drive.along,now);
        stillThere(r);
        if(r.metres-drive.along<15)return arrive();
        if(now-drive.offerAt>60000){drive.offerAt=now;fasterRoute().catch(()=>{});}
        driveView();
    }
    // A new route from the car's position, in its direction of travel: never a U-turn when a forward route exists.
    function reroute(p){
        drive.misses=0;
        tel()?.step(TASK_NAVIGATE);
        tel()?.backtrack(TASK_NAVIGATE);
        const started=performance.now();
        const h=drive.heading,heading=h===null?undefined:Math.atan2(-Math.cos(h*Math.PI/180),Math.sin(h*Math.PI/180));
        const ends=[p,...(trip?.stops||[]).filter(s=>!s.passed).map(s=>s.point),picked.point];
        const legs=[];
        for(let i=1;i<ends.length && trip?.graph;i++){
            const leg=modeRouter.route(trip.graph,"drive",ends[i-1],ends[i],{heading:i===1?heading:undefined,avoid:trip.options,traffic:road.speeds});
            if(!leg){legs.length=0;break;}
            legs.push(leg);
        }
        if(legs.length){
            const r=joinLegs("drive",legs);
            itinerary=trip.routes.drive=r;trip.alternatives=[r];trip.choice=0;
            newDrivePlan(r,true);
            driveLog({type:"reroute",stops:legs.length-1,ms:Math.round(performance.now()-started),heading:Math.round(pointAt(r,15).heading)});
            if(!muted && !trackRecorder.native)walkGuide.speakText?.("Rerouting.",["reroute"]);
            cueText="Rerouting";toast("Rerouting");
            return driveView();
        }
        // Off the streets read for this trip: read the streets from here to the destination.
        cueText="Rerouting · Reading streets…";driveView();
        if(drive.reading)return;
        drive.reading=true;
        const t=trip;
        t.graph=null;t.from={name:"My location",point:p};
        planModes(t,null,["drive"]).then(()=>{
            if(drive && trip===t && t.routes.drive){itinerary=t.routes.drive;newDrivePlan(itinerary,true);driveView();}
        }).finally(()=>{if(drive)drive.reading=false;});
    }
    // The seconds left on a route from `along`: each part at its traffic speed now (never over its free speed), else
    // at the speed it was planned with.
    function leftWithTraffic(r,along){
        if(!r.parts?.length)return (r.metres-along)*r.seconds/Math.max(1,r.metres);
        let t=0;
        for(const part of r.parts){
            const len=Math.min(part.length,Math.max(0,part.offset+part.length-along));
            if(len<=0)continue;
            const live=part.seg && road.speeds.has(part.seg)?road.speeds.get(part.seg):null;
            const kmh=Math.max(3,live!==null?Math.min(live,part.free||live):part.speed||part.free||30);
            t+=len/(kmh/3.6);
        }
        return t;
    }
    // While driving, a route that saves at least 2 min (and 10 %) is offered once; one tap takes it.
    async function fasterRoute(){
        if(!drive || !trip?.graph || drive.offer)return;
        await refreshRoadInfo(null,{live:Date.now()-liveAt>=300000});
        if(!drive)return;
        newDriveAlerts();
        if(road.state!=="ok")return;
        const p=drive.point,h=drive.heading,heading=h===null?undefined:Math.atan2(-Math.cos(h*Math.PI/180),Math.sin(h*Math.PI/180));
        if(!p)return;
        // From the car in its direction, through the stops not passed yet, to the destination, with traffic.
        const stops=(trip.stops||[]).filter(s=>!s.passed).map(s=>s.point);
        let best=null;
        if(!stops.length)best=modeRouter.routes(trip.graph,"drive",p,picked.point,{heading,avoid:trip.options,traffic:road.speeds},2)[0]||null;
        else{
            const ends=[p,...stops,picked.point],legs=[];
            for(let i=1;i<ends.length;i++){
                const leg=modeRouter.route(trip.graph,"drive",ends[i-1],ends[i],{heading:i===1?heading:undefined,avoid:trip.options,traffic:road.speeds});
                if(!leg)return;
                legs.push(leg);
            }
            best=joinLegs("drive",legs);
            for(const st of best.steps)if(/^Stop \d+$/.test(st.label||""))st.label="Stop";
        }
        if(!best || !drive)return;
        // The time left on the route now, with the traffic of now: a jam that came after Start counts.
        const left=leftWithTraffic(itinerary,drive.along);
        const saves=left-leftWithTraffic(best,0);
        driveLog({type:"faster-check",left:Math.round(left),best:Math.round(best.seconds),saves:Math.round(saves)});
        if(saves>=Math.max(120,left*.1)){
            drive.offer={route:best,saves};
            driveLog({type:"offer",saves:Math.round(saves)});
            const said="Faster route available. It saves "+duration(saves)+".";
            if(!muted && !trackRecorder.native)walkGuide.speakText?.(said);
            driveView();
        }
    }
    // Opt-in anonymous speeds: the Overture segment and the speed over it, for whole segments only, never the
    // first and last part of a trip, sent in a batch with no account or device link.
    function speedSample(r,along,now){
        if(localStorage.getItem("map.traffic.share")!=="on" || !r.parts?.length)return;
        const i=r.parts.findIndex(p=>along>=p.offset && along<p.offset+p.length);
        if(i<0 || i===drive.part)return;
        const prev=drive.parts.get(drive.part);
        if(prev && drive.part>0 && prev.part.length>=100 && prev.part.seg){
            const [lat,lon]=degrees(pointAt(r,prev.part.offset+prev.part.length/2).point);
            drive.samples.push({seg:prev.part.seg,kmh:Math.round(prev.part.length/Math.max(1,(now-prev.at)/1000)*3.6),lat:+lat.toFixed(3),lon:+lon.toFixed(3)});
        }
        drive.part=i;drive.parts.set(i,{part:r.parts[i],at:now});
        // The segment just entered is the last of the trip: drop the samples of the last part.
        if(drive.samples.length>=5 && i<r.parts.length-1){
            const batch=drive.samples.splice(0,drive.samples.length);
            roadRequest("roadSpeeds",{samples:JSON.stringify(batch)}).catch(()=>{});
        }
    }
    // "Still there?" when the car passes a report: one tap confirms or clears it.
    function stillThere(r){
        for(const rep of reportsAlong(r)){
            if(drive.prompted.has(rep.id) || drive.along<rep.along+20 || drive.along>rep.along+400)continue;
            drive.prompted.add(rep.id);
            const box=$(".alert");
            if(!box || rep.source==="feed")continue;
            box.innerHTML='<p>'+escape(reportName(rep)+" still there?")+'</p>'+
                button("rep-yes-"+rep.id,"thumb_up","Still there","primary big")+button("rep-no-"+rep.id,"thumb_down","Not there","big");
            box.hidden=false;
            setTimeout(()=>{if(box.innerHTML.includes("rep-yes-"+rep.id))box.hidden=true;},12000);
        }
    }
    function arrive(){
        const side=driveGuide.side(itinerary.line,picked.point);
        const said=side==="ahead"?"Your destination is ahead":"Your destination is on the "+side;
        if(!muted && !trackRecorder.native)walkGuide.speakText?.(said+".");
        driveLog({type:"arrived"});
        people?.tripEnd?.(true);
        tel()?.step(TASK_NAVIGATE);
        tel()?.end(TASK_NAVIGATE,"ok");
        const goal=picked;
        stopGuide();
        // The trip is over: only the pin stays on the map.
        if(gl){itinerary=trip=null;picked=goal;bearing=0;pitch=0;}
        // The X closes the card (no second Done button).
        const show=()=>panel("You have arrived",goalName(goal)+" · "+said,button("arrive-parking","local_parking","Parking nearby")+button("clear","check","Done","primary"),"",false,{kind:"arrived"});
        show();
        if(coordName(goal.name) && !goal.label)pointName(goal.point).then(label=>{
            if(!label)return;goal.label=label;
            if($(".content h2")?.textContent==="You have arrived")show();
        }).catch(()=>{});
        render();
    }
    function driveView(){
        if(!drive)return;
        const r=itinerary,st=drive.plan?.step,next=drive.plan?.next,along=drive.along||0;
        // The time left, with the traffic of now: a jam that came after Start moves the arrival time.
        const left=Math.max(0,r.metres-along),jam=road.speeds.size>0 && (r.parts||[]).some(p=>p.seg && road.speeds.has(p.seg)),time=jam?leftWithTraffic(r,along):left*r.seconds/Math.max(1,r.metres);
        let banner=$(".nav-banner");
        if(!banner){banner=document.createElement("div");banner.className="nav-banner";banner.setAttribute("role","status");field.append(banner);}
        banner.hidden=false;banner.classList.add("drive");
        const toTurn=st?Math.max(0,st.offset-along):0;
        const turnIcon=s=>s.cue==="end"?"flag":s.exit?"exit_to_app":s.merge?"merge":turnIcons[s.cue]||"straight";
        const name=s=>s.cue==="end"?goalName(picked):s.exit||s.merge?driveGuide.signText(s)||s.label||"":(s.name||s.ref||s.label||"");
        // The lanes of the road before the turn, left to right: each with its arrow, the ones to use lit.
        const arrows={left:"turn_left",right:"turn_right",slight_left:"turn_slight_left",slight_right:"turn_slight_right",sharp_left:"turn_sharp_left",
            sharp_right:"turn_sharp_right",through:"straight",reverse:"u_turn_left",merge_to_left:"merge",merge_to_right:"merge"};
        const laneWay={left:["left","slight_left","sharp_left"],right:["right","slight_right","sharp_right"],slightLeft:["slight_left","left"],slightRight:["slight_right","right"],straight:["through"]};
        const arrow=l=>{const turns=l.turns||[];const want=l.use?turns.find(t=>(laneWay[st.cue]||[]).includes(t)):null;return arrows[want||turns[0]]||"straight";};
        const lanes=st?.lanes?.length?'<div class="lanes" aria-label="Lanes: '+st.lanes.map(l=>l.use?"use":"no").join(" ")+'">'+st.lanes.map(l=>'<span class="icon'+(l.use?" use":"")+'">'+
            arrow(l)+'</span>').join("")+'</div>':"";
        // A speed camera within 1 km ahead (35 s at speed), with its limit when the map has one.
        const cam=(drive.cameras||[]).find(c=>c.along>=along-10 && c.along-along<=Math.max(400,Math.min(1500,drive.speed*35)));
        const camera=cam?'<div class="camera-ahead" role="alert">'+icon(dangerZone("camera")?"warning":"photo_camera")+'<span>'+
            escape((dangerZone("camera")?"Danger zone":"Speed camera")+" · "+metres(Math.max(0,Math.round((cam.along-along)/10)*10))+(cam.maxspeed?" · limit "+cam.maxspeed:""))+'</span></div>':"";
        // A report ahead, in words with its distance (the voice says it too).
        const ahead=cam?null:reportsAlong(r).filter(x=>x.type!=="camera" && x.along>=along-10 && x.along-along<=1000).sort((a,b)=>a.along-b.along)[0];
        const warned=ahead?'<div class="camera-ahead '+ahead.type+'" role="alert">'+icon(dangerZone(ahead.type)?"warning":reportIcons[ahead.type]||"warning")+'<span>'+
            escape(reportName(ahead)+(dangerZone(ahead.type)?"":" reported")+" · "+metres(Math.max(0,Math.round((ahead.along-along)/10)*10)))+'</span></div>':"";
        banner.innerHTML=(st?'<span class="icon turn">'+turnIcon(st)+'</span><div><b>'+escape(metres(Math.round(toTurn/10)*10))+'</b><span>'+escape(name(st))+'</span>'+lanes+'</div>'+
            (next?'<small>Then <span class="icon">'+turnIcon(next)+'</span></small>':""):
            '<span class="icon turn">navigation</span><div><b>'+escape(cueText||"Follow the route")+'</b></div>')+camera+warned+
            (drive.lost?'<div class="camera-ahead lost" role="alert">'+icon("location_off")+'<span>GPS signal lost</span></div>':"");
        let rail=$(".drive-rail");
        if(!rail){rail=document.createElement("aside");rail.className="drive-rail";field.append(rail);}
        // Search, sound and report on the side (Google Maps); Recenter only after the map was moved.
        rail.innerHTML=button("along","search","Search along route","round",false)+button("mute",muted?"volume_off":"volume_up",muted?"Unmute":"Mute","round"+(muted?" off":""),false)+
            (gl?'<button type="button" class="round north" aria-label="'+(drive.north?"Heading up":"North up")+'" data-act="drive-north" style="--turn:'+(-bearing*180/Math.PI).toFixed(0)+'deg">'+icon("navigation")+'</button>':"")+
            (["police","crash","hazard","closure","camera"].some(reportShown)?button("report","add_comment","Report","round",false):"");
        let again=$(".recenter");
        if(drive.follow)again?.remove();
        else if(!again){again=document.createElement("button");again.type="button";again.className="recenter";again.dataset.act="recenter";again.setAttribute("aria-label","Re-center");again.innerHTML=icon("navigation")+"Re-center";field.append(again);}
        let speedo=$(".speedo");
        if(!speedo){speedo=document.createElement("div");speedo.className="speedo";field.append(speedo);}
        // One unit for the whole route (mph where its limits are in mph), and a smoothed speed: a speed from two
        // noisy fixes jumps.
        r.mph??=(r.parts||[]).some(p=>p.limit?.unit==="mph");
        const part=driveGuide.partAt(r,along),limit=part?.limit,mph=r.mph,k=mph?2.23694:3.6;
        drive.shownSpeed=drive.shownSpeed===undefined?drive.speed:drive.shownSpeed*.6+drive.speed*.4;
        const now=Math.round(drive.shownSpeed*k),over=!drive.lost && limit && limit.unit===(mph?"mph":"km/h") && now>limit.value+(mph?2:3);
        speedo.innerHTML='<div class="speed'+(over?" over":"")+'"><b>'+(drive.fixAt && !drive.lost?now:"--")+'</b><small>'+(mph?"mph":"km/h")+'</small></div>'+
            (limit?'<div class="limit'+(limit.unit==="mph"?" us":"")+'" aria-label="Speed limit">'+(limit.unit==="mph"?"<small>SPEED<br>LIMIT</small>":"")+'<b>'+limit.value+'</b></div>':"");
        const offer=drive.offer?'<div class="offer">'+icon("bolt")+'<span>Faster route · saves '+escape(duration(drive.offer.saves))+'</span>'+
            button("take-faster","check","Take it","primary")+button("skip-faster","close","No thanks")+'</div>':"";
        const late=jam?time>left*(r.freeSeconds||r.seconds)/Math.max(1,r.metres)*1.15:r.freeSeconds && r.seconds>r.freeSeconds*1.15;
        // Another sheet (search along the route, a report, a card) stays open while the banner and the map update.
        if(drive.sheet && drive.sheet!=="main"){render();return;}
        people?.tripUpdate?.({eta:Date.now()+time*1000,metres:left});
        // The bottom bar: the time left and Exit. Tap or swipe up the time for add stop, share ETA, steps and the
        // route overview (Google Maps).
        panel(duration(time),metres(left)+" · "+clock(time)+(people?.tripActive?.()?" · ETA shared":""),
            button("overview","alt_route","Route overview","fork",false)+button("stop-guide","close","Exit","exit"),
            offer+etaMore((["police","crash","hazard","closure","camera"].some(reportShown)?button("report","add_comment","Add a report","item"):"")+
                (people?button("person-trip","share_location",people.tripActive?.()?"ETA shared":"Share trip progress","item"):"")+
                button("along","search","Search along route","item")+button("overview","alt_route","Route preview","item")+button("steps","format_list_numbered","Directions","item")+button("drive-settings","settings","Settings","item")+
                '<p class="drive-note'+(late?" late":"")+'">'+escape(trafficNote())+'</p>'),false,{noClose:true,kind:"drive"});
        field.classList.toggle("late",!!late);
        etaBar();
        render();
    }
    // Search along the route ahead: places within 1 km of it, with the time the detour adds.
    async function alongPanel(text=""){
        if(drive)drive.sheet="along";
        const kinds=[["Gas","local_gas_station"],["Food","restaurant"],["Coffee","local_cafe"],["Rest stops","airline_seat_recline_normal"],["EV charging","ev_station"],["Parking","local_parking"]];
        // The X goes back to the drive (it never ends it); before Start, Back goes to the directions.
        panel("Search along route","Ahead on your route",tracking?"":button("explore","arrow_back","Back"),
            '<div class="chips along">'+kinds.map(([k,i])=>button("along-"+k,i,k)).join("")+'</div><div id="along-results">'+(text?"<p>Searching…</p>":"")+'</div>');
        if(text)alongSearch(text);
        else if(gl)alongWarm();
    }
    // The place tiles along the route are read while the person looks at the kinds, so the list comes at once.
    function alongWarm(){
        const target=$("#along-results"),r=itinerary;
        if(!stream || !r)return;
        const rest=r.line.slice(-Math.max(2,r.line.length)),xs=rest.map(p=>p[0]),ys=rest.map(p=>p[1]);
        if(Math.max(...xs)-Math.min(...xs)>30000 || Math.max(...ys)-Math.min(...ys)>30000)return;
        stream.search(geographic([Math.min(...xs)-1000,Math.min(...ys)-1000,Math.max(...xs)+1000,Math.max(...ys)+1000]),"places",project,[1e12,1e12,-1e12,-1e12],streaming,()=>target?.isConnected,()=>{}).catch(()=>{});
    }
    async function alongSearch(text){
        const target=$("#along-results");
        if(!target)return;
        const r=itinerary,start=drive?drive.along:0;
        const ahead=[];
        let along=0;
        for(let i=1;i<r.line.length;i++){const d=distance(r.line[i-1],r.line[i]);if(along+d>=start && along<=start+30000)ahead.push(r.line[i-1],r.line[i]);along+=d;}
        if(ahead.length<2){target.innerHTML="<p>No route ahead.</p>";return;}
        const xs=ahead.map(p=>p[0]),ys=ahead.map(p=>p[1]),box=[Math.min(...xs)-1000,Math.min(...ys)-1000,Math.max(...xs)+1000,Math.max(...ys)+1000];
        const category=localMap.category(text),match=localMap.placeMatcher(text),hits=[];
        const near=pt=>{const {gap}=alongRoute({line:ahead},pt,0,Infinity);return gap;};
        const accept=places=>{
            for(const [name,kind,x,y,,town,state,address] of places){
                const k=localMap.fold(kind||"");
                if(category?!category.kind.test(k):!Number.isFinite(match(localMap.fold(name||""),k)))continue;
                const point=[x,y];
                if(hits.some(h=>h.name===name && distance(h.point,point)<30))continue;
                const gap=near(point);
                if(gap<=1000)hits.push({name,kind:[address,town,state].filter(Boolean).join(", ")||kind,point,gap});
            }
        };
        let status="";
        try{
            if(stream)status=await stream.search(geographic(box),"places",project,box,streaming,()=>target.isConnected,accept);
            venues??=await (await fetch("/shell/start/venues.json")).json().catch(()=>[]);
            for(const [name,kind,lat,lon,town,state,address] of venues||[]){const q=project(lat,lon);if(q[0]>=box[0]&&q[0]<=box[2]&&q[1]>=box[1]&&q[1]<=box[3])accept([[name,kind,...q,null,town,state,address]]);}
        }catch(_){}
        if(!target.isConnected)return;
        const origin=drive?.point||trip?.from?.point,graph=trip?.graph;
        const leftTime=(r.metres-start)*r.seconds/Math.max(1,r.metres);
        hits.sort((a,b)=>a.gap-b.gap);
        const top=hits.slice(0,12);
        if(graph && origin){
            const to=modeRouter.times(graph,"drive",origin,top.map(h=>h.point),{traffic:road.speeds});
            top.forEach((h,i)=>{
                const back=to[i]===null?null:modeRouter.times(graph,"drive",h.point,[picked.point],{traffic:road.speeds})[0];
                h.to=to[i];h.back=back;
                h.detour=to[i]!==null && back!==null?Math.max(0,to[i]+back-leftTime):null;
            });
            top.sort((a,b)=>(a.detour??1e9)-(b.detour??1e9));
        }
        console.info("MRMAP "+JSON.stringify({type:"along",hits:hits.length,graph:!!graph,origin:!!origin,detours:top.map(h=>h.detour==null?null:Math.round(h.detour)),
            to:top.map(h=>h.to==null?null:Math.round(h.to)),back:top.map(h=>h.back==null?null:Math.round(h.back)),left:Math.round(leftTime)}));
        results=top;
        target.innerHTML=top.length?top.map((h,i)=>'<button class="item" data-act="alongpick-'+i+'">'+icon("location_on")+'<span>'+escape(h.name)+'<small>'+escape(h.kind)+'</small></span><strong>'+
            escape(h.detour===null||h.detour===undefined?metres(h.gap)+" off route":"+"+duration(h.detour))+'</strong></button>').join(""):
            "<p>"+escape("Nothing found along the route"+(status?" · "+status:"."))+"</p>";
    }
    function alongCard(h){
        if(drive)drive.sheet="card";
        panel(h.name,(h.detour!=null?"+"+duration(h.detour)+" · ":"")+h.kind,button("add-stop","add_location_alt","Add stop","primary")+button("along","arrow_back","Back"));
        trip.pending=h;
    }
    // Add a stop and keep guidance on: the route goes from the car through the stop to the destination.
    function addStop(h){
        if(!trip || !h)return;
        trip.stops=[...trip.stops.filter(s=>!s.passed),{name:h.name,point:h.point.slice()}];
        trip.pending=null;
        if(!tracking){trip.routes.drive=null;trip.state.drive="…";planModes(trip,null,["drive"]).then(()=>{if(trip?.routes.drive){itinerary=trip.routes.drive;explore();}});return explore();}
        // From the car in its direction of travel, through the stops in their order along the route, to the destination.
        const p=drive.point||gps,legs=[],hd=drive.heading,heading=hd===null?undefined:Math.atan2(-Math.cos(hd*Math.PI/180),Math.sin(hd*Math.PI/180));
        const order=trip.stops.map(st=>({st,at:alongRoute(itinerary,st.point,drive.along,Infinity).at})).sort((a,b)=>a.at-b.at).map(x=>x.st);
        const ends=[p,...order.map(st=>st.point),picked.point];
        for(let i=1;i<ends.length;i++){
            const leg=modeRouter.route(trip.graph,"drive",ends[i-1],ends[i],{avoid:trip.options,traffic:road.speeds,heading:i===1?heading:undefined});
            if(!leg){trip.stops=trip.stops.filter(st=>st.name!==h.name || distance(st.point,h.point)>1);return toast("No route through this stop.");}
            legs.push(leg);
        }
        trip.stops=order;
        itinerary=trip.routes.drive=joinLegs("drive",legs);trip.alternatives=[itinerary];
        for(const st of itinerary.steps){const m=/^Stop (\d+)$/.exec(st.label||"");if(m){st.label="Stop";st.name=order[m[1]-1]?.name||st.name;}}
        driveLog({type:"stop-added",name:h.name,metres:Math.round(itinerary.metres),stops:order.length});
        newDrivePlan(itinerary,false);
        toast("Stop added: "+h.name);
        drive.sheet="main";driveView();
    }
    function reportCard(r){
        if(drive)drive.sheet="card";
        const age=r.ageMinutes<1?"Just now":r.ageMinutes<60?r.ageMinutes+" min ago":Math.round(r.ageMinutes/60)+" h ago";
        const who=r.source==="feed"?(r.attribution||"Road agency"):r.confirmations?r.confirmations+(r.confirmations===1?" person":" people")+" confirmed":"Reported by a driver";
        panel(reportName(r),age+" · "+who,(r.source==="feed"?"":button("rep-yes-"+r.id,"thumb_up","Still there","primary")+button("rep-no-"+r.id,"thumb_down","Not there"))+
            button(driving()?"back-drive":"explore","arrow_back","Back"),r.description?"<p>"+escape(r.description)+"</p>":"");
    }
    function reportPanel(){
        if(drive)drive.sheet="report";
        const types=["police","crash","hazard","closure","camera"].filter(reportShown);
        panel("Add a report","Only tap if it is safe to do so","",
            '<div class="report-grid">'+types.map(t=>'<button type="button" class="big" data-act="send-'+t+'">'+'<span class="disc r-'+t+'">'+icon(reportIcons[t])+"</span>"+escape(dangerZone(t)?"Danger zone":reportNames[t])+'</button>').join("")+'</div>',false,{kind:"report"});
    }
    async function sendReport(type){
        const at=drive?.point||gps;
        if(!at)return toast("No position yet.");
        const [lat,lon]=degrees(at);
        let ok=false;
        try{
            const res=await roadRequest("roadReport",{operation:"create",type,lat:lat.toFixed(6),lon:lon.toFixed(6),heading:drive?.heading!=null?Math.round(drive.heading):""});
            const a=await res.json().catch(()=>null);
            ok=res.ok && !res.headers?.get?.("X-Moqui-Offline") && !a?.error;
            if(ok && a?.report?.id!=null)drive?.prompted.add(String(a.report.id));   // never ask the person who reported it
            if(ok){if(a?.report && !a.merged)road.reports.push({...a.report,id:String(a.report.id),point:at.slice()});}
            else if(res.status===401 || a?.error?.code==="notSignedIn")return toast("Sign in to your server to report.");
            else if(res.status===429 || a?.error?.code==="tooSoon")return toast("You reported this here a moment ago.");
        }catch(_){}
        toast(ok?(dangerZone(type)?"Danger zone":reportNames[type])+" reported. Thank you.":"Could not send the report. Check the connection.");
        if(ok)newDriveAlerts();
        if(drive)drive.sheet="main";
        driveView();
    }
    async function voteReport(id,still){
        $(".alert").hidden=true;
        if(drive)drive.sheet="main";
        try{await roadRequest("roadReport",{operation:still?"confirm":"clear",reportId:id});}catch(_){}
        if(!still)road.reports=road.reports.filter(r=>r.id!==id);
        toast(still?"Thanks. The report stays.":"Thanks. Marked as gone.");
    }
    function driveAction(key){
        if(key.startsWith("alt-") && trip?.alternatives){trip.choice=+key.slice(4);itinerary=trip.routes.drive=trip.alternatives[trip.choice];return explore();}
        if(key==="avoid-ferries")return toast("Drives here never use a ferry: the road map has no ferry lines.");
        if(key.startsWith("avoid-") && trip){
            const k=key.slice(6);trip.options={...trip.options,[k]:!trip.options?.[k]};
            localStorage.setItem("map.drive.avoid",JSON.stringify(trip.options));
            trip.routes.drive=null;trip.state.drive="…";itinerary=null;
            panel("Getting driving directions","Updating the routes…",button("clear","close","Cancel"));
            return planModes(trip,null,["drive"]).then(()=>{if(trip?.routes.drive){itinerary=trip.routes.drive;trip.mode="drive";fit([...itinerary.line]);explore();}});
        }
        if(key.startsWith("along-"))return alongPanel(key.slice(6));
        if(key.startsWith("alongpick-"))return alongCard(results[+key.slice(10)]);
        if(key.startsWith("send-"))return sendReport(key.slice(5));
        if(key.startsWith("rep-yes-"))return voteReport(key.slice(8),true);
        if(key.startsWith("rep-no-"))return voteReport(key.slice(7),false);
        switch(key){
        case "along":field.classList.remove("eta-open");return alongPanel();
        case "add-stop":return addStop(trip?.pending);
        case "report":return reportPanel();
        case "back-drive":if(drive)drive.sheet="main";return driving()?driveView():explore();
        case "overview":field.classList.remove("eta-open");if(drive){drive.follow=false;field.classList.remove("follow");bearing=0;pitch=0;fitLine(itinerary.line.slice());driveView();}return;
        case "drive-north":if(drive){drive.north=!drive.north;drive.follow=true;field.classList.add("follow");driveView();}return;
        case "drive-settings":if(drive)drive.sheet="settings";return navSettings();
        case "recenter":if(drive){drive.follow=true;field.classList.add("follow");driveView();}return;
        case "take-faster":if(drive?.offer){const r=drive.offer.route;drive.offer=null;itinerary=trip.routes.drive=r;newDrivePlan(r,false);toast("Faster route");driveView();}return;
        case "skip-faster":if(drive){drive.offer={saves:0,skipped:true};drive.offer=null;drive.offerAt=Date.now()+240000;driveView();}return;
        case "retry-drive":return retryWalk?.();
        case "drive-notify":
            $(".alert").hidden=true;
            return window.moquiDesktop?.pushCheckFix?.("notifications")?.catch?.(()=>toast("Open Android Settings → Apps → MR Map → Notifications."));
        case "arrive-parking":
            // About 1 km around the destination.
            if(picked){center=picked.point.slice();zoom=.35;moved=true;render();if(gl){const found=placeResults("Parking",{origin:picked.point.slice(),area:true});placeSort="distance";return found;}return nearbyPlaces("Parking",picked.point);}
            return;
        case "drive-start":{
            if(!picked)return;
            const goal=picked;
            if(gps && Date.now()-fixTime<60000){picked=null;return driveTrip({point:gps,name:"My location",kind:"GPS"},goal,true);}
            destination=goal;picked=null;startAfterFix=true;return routeGPS();
        }
        }
    }
    let startAfterFix=false;
    let cardTrip=null;
    async function cardDrive(p){
        try{
            const far=distance(gps,p.point);
            if(gl){
                // The same roads and route as Directions, so the time is the same and Directions opens at once.
                if(far>60000 || tracking)return;
                const from=gps.slice(),at=[from,p.point].map(q=>degrees(q)),read=window.mapReader?.();
                const plan=cardTrip={point:p.point.slice(),from,project,at:Date.now(),
                    built:streetStream.trip(at,{project,degrees,read,online:streaming && !!read,limit:8000,car:true,guide:(z,x,y)=>gl.tiles.load(z,x,y)})};
                const built=await plan.built.catch(()=>null);
                const way=built?.graph && modeRouter.route(built.graph,"drive",from,p.point,{traffic:road.speeds,avoid:driveOptions()});
                if(way)p.drive=way.seconds;else p.noDrive=true;
                if(picked!==p)return;
                const box=$("#card-drive");
                if(box)box.innerHTML=way?icon("directions_car")+" "+escape(duration(p.drive)+" drive from your location"):"";
                return;
            }
            if(far>12000)return;
            const graph=await areaGraph(gps,Math.max(4,Math.ceil(far*2.2/1000)+1)),way=graph && modeRouter.route(graph,"drive",gps,p.point,{traffic:road.speeds,avoid:driveOptions()});
            if(!way || picked!==p)return;
            p.drive=way.seconds;
            const box=$("#card-drive");
            if(box)box.innerHTML=icon("directions_car")+" "+escape(duration(p.drive)+" drive from your location");
        }catch(_){}
    }
    // The route reaches the pin: a short straight leg joins the pin to the nearest mapped way at each end.
    // The note says that this part has no mapped path. Start stays available.
    function reachPin(route,start,end){
        if(!route || route.trail || route.plan)return route;
        const gapEnd=route.approach??route.endGap??0,gapStart=route.startGap??0;
        if(gapEnd>175 || gapStart>(gl?175:65))return route;
        const line=route.line.slice(),steps=route.steps.slice();
        if(gapStart>1){line.unshift(start);for(const s of steps)if(Number.isFinite(s.offset) && s!==steps[0])s.offset+=gapStart;}
        if(gapEnd>1){
            line.push(end);
            steps.push({point:end,name:"",metres:gapEnd,offset:(route.metres||0)+gapStart,cue:"straight",label:"Walk "+Math.round(gapEnd)+" m to the destination"});
        }
        // The parts keep their place on the longer line.
        const parts=gapStart>1?route.parts?.map(p=>({...p,offset:p.offset+gapStart})):route.parts;
        return {...route,...(parts?{parts}:{}),line,steps,metres:(route.metres||0)+(gapStart>1?gapStart:0)+(gapEnd>1?gapEnd:0),incomplete:false,accepted:true,
            approach:undefined,unmapped:{start:gapStart>1?gapStart:0,end:gapEnd>1?gapEnd:0}};
    }
    // A walk on the open map. `quiet`: answer false with no message when there is none, so the caller can try the
    // street tiles (a map saved for a drive covers both ends with no walking path between them).
    function showWalk(p,quiet=false){
        const direct=api.route(p.point,destination.point);
        const found=(!direct || direct.incomplete)?api.pathApproach(p.point,destination.point)||direct:direct;
        const route=reachPin(found,p.point,destination.point);
        if(!route && quiet)return false;
        if(!route){
            const gap=[p.point,destination.point].find(q=>!regionFiles.covers(data,q));
            tel()?.end(TASK_PLAN_ROUTE,"failed",gap?"streets_missing":"no_route");
            if(gap)return missingMap(gap,(gap===p.point?"The start":"The destination")+" is outside your downloaded walking maps.");
            explore();return toast("No connected walk here. Choose a mapped entrance.");
        }
        tel()?.waitEnd(TASK_PLAN_ROUTE);
        tel()?.step(TASK_PLAN_ROUTE);
        tel()?.end(TASK_PLAN_ROUTE,"ok");
        from=p;picked=destination;destination=null;itinerary=route;
        if(!route.trail && !route.plan && !route.track)startTrip(route);else trip=null;
        $("input").blur();$("input").value="";
        if(picked.kind!=="Last shared position")remember(picked);
        fit([...route.line,picked.point]);explore();
        return true;
    }
    function routeGPS(){
        const request=++locationRequest;
        const valid=()=>request===locationRequest && destination;
        const fallback=message=>{if(valid()){explore();toast(message);}};
        const start=()=>routeFrom({point:gps.slice(),name:"My location",kind:"GPS"});
        // The blue dot is live: its position is the start. A new question to the GPS can take 10 s.
        if(gl && gps && Date.now()-fixTime<=30000 && myAccuracy<=50)return start();
        if(!navigator.geolocation)return fallback("GPS unavailable. Search or tap a start.");
        toast("Finding your location…");
        navigator.geolocation.getCurrentPosition(pos=>{
            if(!valid())return;
            const {latitude,longitude,accuracy}=pos.coords;
            const point=project(latitude,longitude);

            if(!(accuracy<=50))return fallback("GPS is imprecise. Choose a start or retry.");
            $(".notice").textContent="";
            gps=point;fixTime=Date.now();routeFrom({point,name:"My location",kind:"GPS"});
        },()=>{
            // No new fix (indoors): the last one of these ten minutes is the start.
            if(gl && valid() && gps && Date.now()-fixTime<=600000){toast("No new GPS position. The route starts at your last one.");return start();}
            fallback("Could not get your location. Search or tap a start.");
        },{enableHighAccuracy:true,timeout:10000,...(gl?{maximumAge:10000}:{})});
    }
    function trailActions(p){
        return (api.trailLines(p).length?button("follow-trail","hiking","Follow trail"):"")+
            (api.trailheads(p).length?button("trailheads","flag","Trailheads"):"");
    }
    function showTrail(route){
        itinerary=route;
        from={name:"Trail start",point:route.line[0]};
        picked={name:route.steps[0].name,kind:"Path",point:route.line.at(-1)};
        $("input").value="";
        fit(route.line);explore();
        // Say before departure that the trail runs on past the downloaded files.
        const edge=[route.line[0],route.line.at(-1)].find(atMapEdge);
        if(edge)missingMap(edge,"This trail reaches the edge of your downloaded walking maps. Download the next area before you go.",true);
    }
    // A point within 60 m of the edge of the downloaded files, where no other file continues.
    const atMapEdge=q=>[[60,0],[-60,0],[0,60],[0,-60]].some(([dx,dy])=>!regionFiles.covers(data,[q[0]+dx,q[1]+dy]));
    // Hike planner: tap to add via points, drag a numbered point to move it. Each change is saved on the device.
    function hikeHeight(){
        return window.terrain?.ready?.() ? p=>window.terrain.height(...degrees(p)) : null;
    }
    function hikeUpdate(){
        hikePlan.save(hike);
        const points=hike.points.map(q=>project(...q));
        hike.result=points.length>1?hikePlan.legs(points,(a,b)=>api.route(a,b)):null;
        hike.stats=hike.result?.line.length?hikePlan.metrics(hike.result.line,hikeHeight()):null;
    }
    function openHike(){
        stopGuide();itinerary=destination=from=picked=null;$(".notice").textContent="";
        hike={points:hikePlan.load()?.points||[]};
        hikeMode=true;hikeUpdate();
        if(hike.result?.line.length)fit(hike.result.line);
        showHike();
    }
    function hikeSummary(stats){
        return metres(stats.metres)+" · "+hikePlan.duration(stats.seconds)+
            (stats.ascent===null?" · Climb unknown":" · ↑ "+climbText(stats.ascent)+" ↓ "+climbText(stats.descent));
    }
    function showHike(){
        tab="explore";
        const n=hike.points.length,gaps=hike.result?.gaps||[];
        const subtitle=n<2?"Tap the map to add "+(n?"the next point":"the start"):
            gaps.length?"No walking connection to point "+(gaps[0]+1)+". Move it onto a mapped path.":hikeSummary(hike.stats);
        panel("Plan a hike",subtitle,
            (n>1 && !gaps.length?button("hike-start","navigation","Use route","primary")+button("hike-export","download","Export GPX"):"")+
            (n?button("hike-undo","undo","Undo"):"")+(n>1?button("hike-reverse","swap_horiz","Reverse"):"")+
            (n?button("hike-clear","delete","Clear"):"")+button("hike-close","close","Close"),
            "<p>Tap the map to add a point. Drag a numbered point to move it. The plan stays on this device after a restart.</p>"+
            (hike.stats?.profile?'<div id="profile"></div>':"")+
            (hike.stats && hike.stats.ascent===null?"<p>Download elevation with the region for climb and a profile. Time assumes 5 km/h on flat ground.</p>":""));
        if(hike.stats?.profile)window.terrain?.drawProfile?.($("#profile"),hike.stats.profile);
        render();
    }
    function hikeAction(key){
        if(key==="hike-undo")hike.points.pop();
        if(key==="hike-clear"){if(!confirm("Clear this planned hike?"))return;hike.points=[];}
        if(key==="hike-reverse")hike.points.reverse();
        if(key==="hike-close"){hikeMode=false;return explore();}
        if(key==="hike-export"){
            if(!hike.result?.line.length)return;
            return exportGpx({name:"Planned hike",route:true,points:hike.result.line.map(p=>{
                const [lat,lon]=degrees(p),h=window.terrain?.height(lat,lon);return [lat,lon,Number.isFinite(h)?h:null,null,0,false];})});
        }
        if(key==="hike-start"){
            if(!hike.result?.line.length || hike.result.gaps.length)return;
            const line=hike.result.line;
            hikeMode=false;
            itinerary={...hike.result,trail:true,plan:true,startGap:0,endGap:0};
            from={name:"Plan start",point:line[0]};
            picked={name:"Planned hike",kind:"Plan",point:line.at(-1)};
            fit(line);return explore();
        }
        hikeUpdate();showHike();
    }
    function missingMap(point,message,keep=false){
        const [lat,lon]=degrees(point);
        const text=message+" Missing area: "+lat.toFixed(4)+", "+lon.toFixed(4)+".";
        if(keep){$(".notice").textContent=text;return;}
        panel("Download needed",text,button("get-missing","download","Download this area","primary")+button("close","close","Close"));
        $('[data-act="get-missing"]').onclick=()=>confirmDownload({lat,lon,name:"Map section",km:6});
    }
    function select(p){
        p=written(p);
        onMap=false;
        if(choosing){
            const k=choosing;choosing=null;
            if(k==="home"||k==="work"){keepStored("map."+k,fixedPlace(p));toast((k==="home"?"Home":"Work")+" set. It stays on this phone.");$("input").value="";return searchHome();}
        }
        noteRecent(p);
        if(compassAim){compassAim=false;compassTarget={name:p.name==="Dropped pin"?"Picked point":p.name||"Picked point",point:p.point.slice()};return compassView();}
        if(tel()?.isActive(TASK_FIND_PLACE)){
            tel()?.pointer(TASK_FIND_PLACE);
            tel()?.step(TASK_FIND_PLACE);
            tel()?.end(TASK_FIND_PLACE,"ok");
        }
        if(trip?.adding && itinerary && !tracking){
            trip.adding=false;trip.stops.push({name:p.name==="Dropped pin"?p.near||"Dropped pin":p.name||"Stop",point:p.point.slice()});
            $("input").value="";$("input").blur();
            if(trip.mode==="drive")return replanStops();
            const t=trip,mode=t.mode,walk=t.routes.walk;
            // A walk with stops is joined from walking legs on the open map, or from the street tiles.
            const ends=[t.from.point,...t.stops.map(s=>s.point),t.to.point];
            const legs=ends.slice(1).map((q,i)=>reachPin(api.route(ends[i],q)||{line:[],steps:[],metres:0,incomplete:true},ends[i],q));
            t.routes.walk=legs.every(l=>l && !l.incomplete && l.line.length)?joinLegs("walk",legs.map(l=>({...l,seconds:l.metres/1.25}))):walk;
            // A stop anywhere on the map: read the roads around it too (streetStream.trip).
            t.routes.drive=t.routes.bike=null;t.state.drive=t.state.bike="…";t.graph=null;t.foot=null;
            itinerary=t.routes[mode==="walk"?"walk":"walk"];t.mode="walk";
            planModes(t).then(()=>{if(trip===t && mode!=="walk" && t.routes[mode]){t.mode=mode;itinerary=t.routes[mode];if(!tracking)explore();}});
            fit([...itinerary.line]);return explore();
        }
        if(destination)return routeFrom(p);
        if(from && !itinerary){
            const origin=from;
            from=null;destination=p;
            $("input").blur();
            return routeFrom(origin);
        }
        if(p.original)return chooseArea(p.areaId,p.original);
        leaveOverview();
        if(!inside(p.point)){
            stopGuide();itinerary=destination=from=null;
            if(!p.usedAt && p.kind!=="Coordinates")remember(p);
            if(!gl){center=p.point.slice();zoom=.18;}else if(p.name!=="Dropped pin"){center=p.point.slice();zoom=Math.max(.6,Math.min(zoom,3));}
            moved=true;picked=p;$("canvas").setAttribute("aria-label","Map of "+p.name);render();
            $("input").blur();explore();return nearAddress(p);
        }
        stopGuide();
        picked=p; if(p.kind!=="Coordinates" || p.name!=="Dropped pin" || !gl){center=p.point.slice(); zoom=Math.max(.94,zoom);} itinerary=null; $("input").blur(); explore();
        nearAddress(p);
    }
    // The address at a dropped pin.
    function nearAddress(p){
        if(!gl || p.near!==undefined || p.city || p.name==="My location")return;
        // A place with no address of its own shows the one next to it.
        const place=p.kind!=="Coordinates";
        if(place && (placeAddress(p) || p.address || p.kind==="Address"))return;
        p.near="";
        // A dropped pin shows an address (Google Maps); with none near, the name of the place there.
        pointName(p.point,["addresses"]).then(label=>label||place?label:pointName(p.point)).then(label=>{if(!label || label===p.name)return;p.near=label;if(picked===p && !itinerary && tab==="explore")explore();}).catch(()=>{});
    }
    // A place tapped on the drawn map: its card at once, then its address, phone, website and hours from the place tiles.
    async function selectShown(hit){
        const place={name:hit.name,kind:String(hit.sub||hit.cls||"Place").replaceAll("_"," ").replace(/^./,c=>c.toUpperCase()),point:project(hit.lat,hit.lon)};
        select(place);
        return fillPlace(place);
    }
    // The address, phone, website and hours of the shown place from the place tiles, when its card has none.
    async function fillPlace(place){
        if(!stream || picked!==place)return;
        const p=place.point,box=[p[0]-120,p[1]-120,p[0]+120,p[1]+120],fold=localMap.fold,name=fold(place.name);
        let best=null;
        const take=rows=>{for(const row of rows){
            if(row[1]==="Address")continue;
            // The same name; or one name that starts with the other, close by ("Harmons", "Harmons Grocery"). Never a shop
            // that only has this name inside its own ("Boxing Gym Trolley Square" for Trolley Square).
            const other=fold(row[0]),gap=distance(p,[row[2],row[3]]),rank=other===name?0:gap<50 && (other.startsWith(name+" ") || name.startsWith(other+" "))?1:9;
            if(rank<9 && gap<120 && (!best || rank<best.rank || (rank===best.rank && gap<best.gap)))best={gap,rank,row};
        }};
        try{await within(stream.search(geographic(box),"places",project,box,streaming,()=>picked===place,take),8000);}catch(_){}
        if(picked!==place || !best)return;
        const meta=window.placeSearch?.rowDetails(best.row)||{};
        Object.assign(place,{meta,address:[meta.a||best.row[7],meta.l||best.row[5]].filter(Boolean).join(", ")});
        if(best.row[1] && best.row[1]!=="Place")place.kind=best.row[1].replace(/^./,c=>c.toUpperCase());
        hoursLater([place]);resort=()=>{if(picked===place && !itinerary && tab==="explore")explore();};
        if(!itinerary && tab==="explore")explore();
    }
    const savedAnywhere=p=>{try{const [lat,lon]=degrees(p.point);return !!bookmarkLists.at(marks||bookmarkLists.load(),lat,lon,p.name);}catch(_){return false;}};
    // The bookmarks of the lists shown on the map, as this map's pins.
    function markPins(){
        return bookmarkLists.visible(marks||bookmarkLists.load()).map(m=>({name:m.name,kind:m.kind,point:project(m.lat,m.lon),mark:m.id,symbol:listIcon(bookmarkLists.list(marks||bookmarkLists.load(),m.list)?.name),
            ...(m.address?{address:m.address}:{})}));
    }
    function storeMarks(done){
        try{bookmarkLists.save(marks);pins=markPins();done?.();render();return true;}
        catch(_){marks=bookmarkLists.load();toast("Could not save on this device.");return false;}
    }
    // Saved: the lists, each with its count and its switch for the map (Organic Maps' bookmark lists, Google Maps' You).
    // You (Google Maps): the lists, Home and Work, the places used lately and the tools for them.
    const STARTERS=[["Favorites","favorite"],["Want to go","flag"],["Travel plans","luggage"],["Starred places","star"]];
    const placesOf=n=>n+" place"+(n===1?"":"s");
    const PIN_COLORS={favorite:"#d13b78",flag:"#2a8a4a",luggage:"#2f73d8",star:"#c98500",bookmark:"#0b6f63"};
    const listIcon=name=>STARTERS.find(([n])=>n===name)?.[1]||"bookmark";
    function savedLists(){
        tab="saved";markList=null;shortRows=[];
        marks=bookmarkLists.load();
        const rows=marks.lists.map((l,i)=>'<div class="item bm-list"><button type="button" class="item line" data-act="bmopen-'+i+'"><span class="disc l-'+listIcon(l.name)+'">'+icon(listIcon(l.name))+'</span><span>'+escape(l.name)+
            '<small>'+(l.shown===false?"Hidden on the map · ":"Private · ")+bookmarkLists.count(marks,l.id)+" place"+(bookmarkLists.count(marks,l.id)===1?"":"s")+'</small></span></button>'+
            button("bmshow-"+i,l.shown===false?"visibility_off":"visibility",l.shown===false?"Show "+l.name+" on the map":"Hide "+l.name+" on the map","",false)+'</div>').join("")+
            // The lists everybody starts with; each is made with its first use.
            STARTERS.map(([n,symbol],k)=>marks.lists.some(l=>l.name===n)?"":'<button type="button" class="item line" data-act="bmseed-'+k+'"><span class="disc l-'+symbol+'">'+icon(symbol)+'</span><span>'+n+'<small>Private · 0 places</small></span></button>').join("");
        const parked=stored("map.parking",null);
        panel("You","","",'<div class="head-row"><h3>Your lists</h3>'+button("bm-new","add","New list","pill")+'</div>'+rows+
            (parked?'<h3>Parking</h3>'+placeLine({...asPlace(parked),name:"Parked here"},"local_parking",(parked.address||parked.name)+" · "+dayName(parked.at)):"")+
            (gl && window.mapTimeline?'<button type="button" class="item line" data-act="timeline"><span class="disc">'+icon("timeline")+'</span><span>Timeline<small>'+(mapTimeline.on()?"Your days, on this phone":"Off · your days, on this phone")+'</small></span></button>':"")+
            '<h3>Home and Work</h3>'+homeWork()+
            (recentPlaces().length?'<div class="head-row"><h3>Recent places</h3>'+button("clear-recent","delete","Clear","pill")+'</div>'+recentRows(20):"")+
            (history().length?button("history","history","Destinations on this map","item line"):""),false,{kind:"you",size:"full"});
    }
    function savedList(i){
        marks=bookmarkLists.load();
        const l=marks.lists[i];
        if(!l)return savedLists();
        markList=l.id;
        const items=marks.marks.filter(m=>m.list===l.id);
        results=items.map(m=>({name:m.name,kind:m.kind,point:project(m.lat,m.lon),mark:m.id,...(m.address?{address:m.address}:{})}));
        panel(l.name,"Private list · "+items.length+" place"+(items.length===1?"":"s")+(l.shown===false?" · Hidden on the map":""),"",
            (items.length?items.map((m,j)=>'<div class="item bm-mark"><button type="button" class="item line" data-act="pick'+j+'"><span class="disc l-'+listIcon(l.name)+'">'+icon(listIcon(l.name))+'</span><span>'+escape(m.name)+
                '<small>'+escape([m.kind,m.address].filter(Boolean).join(" · "))+'</small>'+(m.note?'<small class="note">'+escape(m.note)+'</small>':"")+'</span></button>'+button("bmmove-"+j,"drive_file_move","Move "+m.name,"",false)+button("bmdrop-"+j,"close","Remove "+m.name,"",false)+'</div>').join(""):
                '<p class="hint">No places in this list. Open a place and tap Save.</p>')+button("bm-add","add","Add places","item line"),false,
            {kind:"list",tools:button("bm-share","share","Share the list","tool",false)+button("bm-more","more_vert","List options","tool",false)});
        if(gl && items.length){const at=results.map(r=>r.point),pad=400;fitLine(at.length>1?at:[[at[0][0]-pad,at[0][1]-pad],[at[0][0]+pad,at[0][1]+pad]]);}
    }
    function listOptions(i){
        const l=marks.lists[i];
        panel(l.name,"","",button("bm-showmap","map","Show on map","item line")+button("bm-rename","edit","Rename","item line")+button("bm-gpx","download","Export GPX","item line")+button("bm-kml","download","Export KML","item line")+
            button("bm-delete","delete","Delete list","item line danger")+button("bmopen-"+i,"arrow_back","Back","item line"),false,{kind:"list-options"});
    }
    // Save to list (Google Maps): a check on each list, a note, Done.
    function saveSheet(){
        const p=picked;
        marks=bookmarkLists.load();
        const [lat,lon]=degrees(p.point),old=bookmarkLists.at(marks,lat,lon,p.name);
        const names=[...marks.lists.map(l=>l.name),...STARTERS.map(([n])=>n).filter(n=>!marks.lists.some(l=>l.name===n))];
        panel("Save to list","",button("bm-new","add","New list"),
            names.map((n,i)=>{
                const l=marks.lists[i],on=!!l && old?.list===l.id;
                return '<button type="button" class="item line check" role="checkbox" aria-checked="'+on+'" aria-label="'+attr(n)+'" data-act="'+(l?"bmsave-"+i:"bmstart-"+(STARTERS.findIndex(([x])=>x===n)))+'"><span class="disc l-'+listIcon(n)+'">'+icon(listIcon(n))+'</span><span>'+escape(n)+'<small>Private · '+placesOf(l?bookmarkLists.count(marks,l.id):0)+'</small></span>'+icon(on?"check_circle":"radio_button_unchecked")+'</button>'+
                    (on?'<input id="bm-note" type="text" maxlength="200" aria-label="Note" placeholder="Add a note" value="'+attr(old.note||"")+'">':"");
            }).join(""),false,{kind:"save",noClose:true,tools:button("bm-done","check","Done","primary done")});
        const note=$("#bm-note");
        if(note)note.onchange=()=>{const m=bookmarkLists.at(marks,lat,lon,p.name);if(m){m.note=note.value.replace(/[<>]/g," ").trim().slice(0,200);storeMarks();}};
    }
    async function exportList(kind){
        const l=bookmarkLists.list(marks,markList);
        if(!l)return savedLists();
        const text=kind==="kml"?bookmarkLists.kml(marks,l.id):bookmarkLists.gpx(marks,l.id);
        try{
            const name=await trackRecorder.exportGpx(l.name,text,kind);
            toast(name?"Saved "+name+(trackRecorder.native?" in Downloads":""):"Could not save the file.");
        }catch(_){toast("Could not save the file.");}
    }
    // A list name typed in the sheet: the app's own pages may not open prompt() dialogs on Android.
    let nameDone=null;
    function askName(title,value,done,back,what="Name of the list"){
        nameDone={done,back};
        panel(title,what,button("bm-name-ok","check","Save","primary")+button("bm-name-cancel","close","Cancel"),
            '<input id="bm-name" type="text" maxlength="80" aria-label="List name" autocomplete="off" value="'+escape(value||"")+'">');
        const input=$("#bm-name");
        input.focus();
        input.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();bookmarkAction("bm-name-ok");}};
    }
    function bookmarkAction(key){
        if(key==="bm-name-ok" || key==="bm-name-cancel"){
            const n=nameDone,value=$("#bm-name")?.value??"";
            nameDone=null;
            if(!n)return savedLists();
            return key==="bm-name-ok"?n.done(value):n.back();
        }
        marks=bookmarkLists.load();
        const index=+key.replace(/^\D+/,"");
        const current=bookmarkLists.list(marks,markList);
        if(key==="bm-new")return askName("New list","",name=>{
            marks=bookmarkLists.load();
            try{bookmarkLists.create(marks,name);}catch(e){toast(e.message);return;}
            const goal=picked && !itinerary && tab==="explore"?picked:null;
            storeMarks(goal?saveSheet:savedLists);
        },picked && tab==="explore"?saveSheet:savedLists);
        if(key.startsWith("bmopen-"))return savedList(index);
        if(key.startsWith("bmshow-")){
            const l=marks.lists[index];
            if(l){bookmarkLists.shown(marks,l.id,l.shown===false);storeMarks(savedLists);}
            return;
        }
        if(key.startsWith("bmsave-") || key.startsWith("bmstart-")){
            if(!picked)return savedLists();
            let l=marks.lists[index];
            if(key.startsWith("bmstart-"))try{l=bookmarkLists.create(marks,STARTERS[index][0]);}catch(e){return toast(e.message);}
            if(!l)return;
            const [lat,lon]=degrees(picked.point),old=bookmarkLists.at(marks,lat,lon,picked.name);
            // A tap on the checked list takes the place out of it.
            if(old && old.list===l.id){bookmarkLists.drop(marks,old.id);return storeMarks(saveSheet);}
            try{bookmarkLists.add(marks,l.id,{name:picked.label||(picked.name==="Dropped pin"&&picked.near?picked.near:picked.name),kind:placeKind(picked),lat,lon,address:typeof picked.address==="string"?picked.address:placeAddress(picked)||picked.near||""});}catch(e){return toast(e.message);}
            return storeMarks(()=>{toast("Saved in "+l.name);saveSheet();});
        }
        if(key.startsWith("bmseed-")){
            try{bookmarkLists.create(marks,STARTERS[index][0]);}catch(e){return toast(e.message);}
            return storeMarks(()=>savedList(marks.lists.findIndex(l=>l.name===STARTERS[index][0])));
        }
        if(key==="bm-done"){$("#bm-note")?.onchange?.();return explore();}
        if(!current)return savedLists();
        const at=marks.lists.indexOf(current);
        if(key.startsWith("bmdrop-")){
            const m=marks.marks.filter(x=>x.list===current.id)[index];
            if(m){bookmarkLists.drop(marks,m.id);storeMarks(()=>{toast("Removed from "+current.name+".");savedList(at);});}
            return;
        }
        switch(key){
            case "bm-more":return listOptions(at);
            case "bm-add":$("input").value="";searchHome();return $("input").focus();
            case "bm-share":{
                const items=marks.marks.filter(m=>m.list===current.id);
                if(!items.length)return toast("No places in this list.");
                // One link that opens the whole list on a map: the places are in the link itself, after the #, so no server gets them.
                const open=items.length<=60?"https://geojson.io/#data=data:application/json,"+encodeURIComponent(JSON.stringify({type:"FeatureCollection",features:items.map(m=>({type:"Feature",properties:{name:m.name,...(m.address?{address:m.address}:{})},geometry:{type:"Point",coordinates:[+m.lon.toFixed(5),+m.lat.toFixed(5)]}}))})):"";
                return shareText(current.name,current.name+(open?"\n"+open:"")+"\n"+items.slice(0,100).map(m=>"\n"+m.name+(m.address?" · "+m.address:"")+"\n"+mapLink(m.lat,m.lon)).join("\n"));
            }
            case "bm-rename":return askName("Rename "+current.name,current.name,name=>{
                marks=bookmarkLists.load();
                try{bookmarkLists.rename(marks,current.id,name);}catch(e){toast(e.message);return;}
                storeMarks(()=>savedList(at));
            },()=>savedList(at));
            case "bm-delete":{
                const n=bookmarkLists.count(marks,current.id);
                if(!confirm("Delete the list "+current.name+(n?" and its "+n+" place"+(n===1?"":"s"):"")+" from this device?"))return;
                bookmarkLists.remove(marks,current.id);
                return storeMarks(savedLists);
            }
            case "bm-gpx":return exportList("gpx");
            case "bm-kml":return exportList("kml");
            case "bm-showmap":{
                bookmarkLists.shown(marks,current.id,true);
                if(!storeMarks())return;
                const points=marks.marks.filter(m=>m.list===current.id).map(m=>project(m.lat,m.lon));
                if(!points.length)return toast("No places in this list.");
                picked=from=itinerary=destination=null;results=[];
                fit(points.length>1?points:[[points[0][0]-300,points[0][1]-300],[points[0][0]+300,points[0][1]+300]]);
                return panel(current.name,points.length+" place"+(points.length===1?"":"s")+" on the map",button("saved","arrow_back","Lists"));
            }
        }
        if(key.startsWith("bmmove-")){
            const m=marks.marks.filter(x=>x.list===current.id)[index];
            if(!m)return savedList(at);
            const others=marks.lists.filter(l=>l.id!==current.id);
            if(!others.length)return toast("Make another list first.");
            return panel("Move "+m.name,"From "+current.name+" to",button("bmopen-"+at,"arrow_back","Back"),
                others.map(l=>'<button type="button" class="item" data-act="bmto-'+marks.lists.indexOf(l)+'-'+m.id+'">'+icon("bookmarks")+'<span>'+escape(l.name)+
                    '<small>'+bookmarkLists.count(marks,l.id)+' places</small></span></button>').join(""));
        }
        if(key.startsWith("bmto-")){
            const [, i, id]=/^bmto-(\d+)-(.+)$/.exec(key)||[];
            const l=marks.lists[+i];
            if(!l)return savedList(at);
            try{bookmarkLists.move(marks,id,l.id);}catch(e){return toast(e.message);}
            return storeMarks(()=>{toast("Moved to "+l.name);savedList(at);});
        }
    }
    function list(title,items){
        results=items;
        const controls=title==="Saved on this device"?button("history","history","Destinations"):
            title==="Destination history"?button("erase","delete","Clear history"):"";
        panel(title,title==="Destination history"?"On this device · "+regionName:items.length?"Choose a point to see it on the map":"No matches in "+regionName,controls,items.map((p,i)=>
            '<button class="item" data-act="pick'+i+'">'+icon(p.kind==="Address"?"home_pin":"location_on")+'<span>'+escape(p.name)+
            '<small>'+escape((p.note?p.note+" · ":"")+p.kind)+" · "+coord(p.point)+(p.usedAt?" · "+new Date(p.usedAt).toLocaleString([], {hour12:window.mapClockHour12?.()}):"")+'</small></span></button>').join(""));
    }
    const bundled=[
        {id:"",name:"Central Florence",bounds:[11.245,43.765,11.265,43.78],aliases:["florence","firenze","central florence","italy","italia"]},
        {id:"utah",name:"Provo River Parkway, Utah",bounds:[-111.685,40.253,-111.651,40.282],aliases:["utah","ut","provo"]},
        {id:"orem",name:"Orem, Utah",bounds:[-111.712,40.2835,-111.676,40.3105],aliases:["orem","orem ut"]},
        {id:"missouri",name:"Columbia MKT Trail, Missouri",bounds:[-92.36,38.929,-92.327,38.952],aliases:["missouri","mo","columbia"]}
    ];
    let areas=[],others=[],searchTimer,opening=0;
    const searchIndexes=new Map();
    function localQuery(text,area){
        if(!area || (area.id && /\d/.test(text)) || /^[-+]?\d+(?:[.]\d+)?\s*,/.test(text.trim()))return text;
        let q=window.localMap.fold(text);
        for(let i=0;i<3;i++){
            const suffix=area.aliases.find(a=>q.endsWith(" "+a));
            if(!suffix)break;
            q=q.slice(0,-suffix.length-1);
        }
        return q;
    }
    function areaRow(a,i){
        return '<button class="item area" data-act="area-'+i+'">'+icon("map")+
            '<span>'+escape(a.name)+'<small>'+(a.id===activeId?"Recenter":"Open offline map")+
            (a.id && !a.id.startsWith("[")?" · Limited area":"")+'</small></span></button>';
    }
    function viewBox(){
        width=canvas0().clientWidth||field.clientWidth;height=canvas0().clientHeight||field.clientHeight;
        const top=$("canvas").getBoundingClientRect().top;
        return [...world(0,$("form").getBoundingClientRect().bottom-top),
            ...world(width,Math.max($(".panel").getBoundingClientRect().top-top,height*.66))];
    }
    function geographic(box){
        const [north,west]=degrees(box.slice(0,2)),[south,east]=degrees(box.slice(2));
        return [west,south,east,north];
    }
    function visibleHits(index,text,origin,box){
        return /\d/.test(text)?index.search(text,origin,false,box).map(p=>({...p,gap:distance(origin,p.point)})):
            index.nearby(text,origin,Number.MAX_VALUE,box);
    }
    let springIndex;
    async function springs(){
        if(!springIndex){
            const response=await fetch("/shell/start/springs.json");
            if(!response.ok)throw Error("Spring index unavailable");
            springIndex=await response.json();
        }
        return springIndex;
    }
    // Sort chips and result rows for place results: name, category, distance, open or closed, address.
    let placeSort="relevance",placeText="",resort=null;
    const hour12=()=>window.mapClockHour12?.()??true;
    const attr=s=>escape(s).replaceAll('"',"&quot;");
    function sortPlaces(list){
        hoursLater(list);
        return window.placeSearch?placeSearch.sort(list,placeSort,{hour12:hour12()}):list;
    }
    // OpenStreetMap hours for the places listed (hours.js): from the device, and from the signed-in server for missing
    // tiles when Stream map is on. A join redraws the list. Each place is tried once per hours update.
    let hoursTried=new WeakSet();
    function hoursLater(list){
        if(!window.placeHours)return;
        const need=list.filter(p=>p && p.kind!=="Address" && !p.meta?.h && !hoursTried.has(p.meta||p));
        if(!need.length)return;
        for(const p of need)hoursTried.add(p.meta||p);
        const map={degrees,project};
        placeHours.join(need,{...map,online:streaming && navigator.onLine}).then(n=>{if(n)resort?.();}).catch(()=>{});
    }
    // The hours of every installed section and saved map, kept with it: after a download, at start and when the
    // phone is online again. Tiles the server is still reading are asked again later, with a growing wait.
    let hoursTimer=0,hoursWait=0,hoursRunning=false,hoursAgain=false;
    async function hoursSections(){
        const list=bundled.filter(a=>a.bounds).map(a=>({id:"bundled:"+(a.id||"starter"),bounds:a.bounds}));
        try{for(const s of await streetStream.sections())if(streetStream.complete(s))
            list.push({id:s.id,bounds:s.bounds,only:()=>streetStream.placeAreas(s.bounds)});}catch(_){}
        try{for(const id of await regionFiles.list())list.push({id,bounds:JSON.parse(id)});}catch(_){}
        return list;
    }
    async function hoursSweep(){
        if(!window.placeHours || !navigator.onLine)return;
        if(hoursRunning){hoursAgain=true;return;}
        hoursRunning=true;hoursAgain=false;clearTimeout(hoursTimer);
        try{
            const out=await placeHours.sweep(await hoursSections());
            if(out.ready){hoursTried=new WeakSet();if(api?.points)hoursForMap();}
            if(out.pending && out.state==="ok"){hoursWait=Math.min(900000,hoursWait?hoursWait*2:window.mapHoursRetry||45000);hoursTimer=setTimeout(hoursSweep,hoursWait);}
            else hoursWait=0;
            console.info("MRMAP "+JSON.stringify({type:"hours-sweep",...out}));
        }catch(error){console.warn("Opening hours not updated: "+String(error?.message||error).slice(0,120));}
        finally{hoursRunning=false;if(hoursAgain)hoursSweep();}
    }
    // The open map's own places get their hours from the device, for the card of a place tapped on the map.
    function hoursForMap(){
        if(!window.placeHours || !api?.points)return;
        const ticket=opening,map={degrees,project};
        placeHours.join(api.points,map).then(n=>{if(n && ticket===opening)render();}).catch(()=>{});
    }
    // The kinds of place among the results, the most frequent first: one tap keeps only that kind.
    let kindPick="",kindList=[];
    function kindsOf(list){
        const n=new Map();for(const p of list){const k=placeKind(p);n.set(k,(n.get(k)||0)+1);}
        kindList=gl && n.size>1?[...n].sort((a,b)=>b[1]-a[1]).slice(0,5).map(x=>x[0]):[];
        if(kindPick && !kindList.includes(kindPick))kindList.unshift(kindPick);
        return kindList;
    }
    function sortChips(kinds=[]){
        return '<div class="sorts" role="group" aria-label="Sort results">'+[["relevance","Relevance"],["open","Open now"],["distance","Distance"]]
            .map(([key,label])=>'<button type="button" data-act="sort-'+key+'" aria-pressed="'+(placeSort===key)+'">'+label+'</button>').join("")+kinds.map((k,i)=>'<button type="button" data-act="kind-'+i+'" aria-pressed="'+(kindPick===k)+'">'+escape(k)+'</button>').join("")+'</div>';
    }
    function placeKind(p){
        const kind=String(p.kind||"Place");
        return kind.charAt(0).toUpperCase()+kind.slice(1);
    }
    // "South State Street 451" as people write it there: "451 S State St". Other countries keep the street first.
    const written=p=>p?.kind==="Address" && p.postal?.number && ["us","ca"].includes(p.postal.country)?
        {...p,name:localMap.addressLabel(p.postal),postal:{...p.postal,locality:localMap.localityLabel(p.postal)}}:p;
    function placeAddress(p){return placeLineOf(p).replace(/[\s,]+$/,"");}
    function placeLineOf(p){
        const m=p.meta||{},line=p.address||[m.a,m.l].filter(Boolean).join(", ");
        return line && !String(p.kind||"").includes(line)?line:"";
    }
    function placeRow(p,i,right,extra=""){
        const address=placeAddress(p);
        return '<button class="item" data-act="pick'+i+'"><b>'+(i+1)+'</b><span>'+escape(p.name)+
            '<small>'+escape(placeKind(p)+(extra?" · "+extra:""))+'</small>'+
            (p.hours?'<small class="'+(p.hours.open?"open":"closed")+'">'+escape(p.hours.label)+'</small>':"")+
            (address?'<small>'+escape(address)+'</small>':"")+'</span><strong>'+right+'</strong></button>';
    }
    // The places of a saved file or a sample map, ready to search. Online the map tiles hold the same places, and opening
    // each file takes seconds: only a phone with no network (or Stream map off) searches the files.
    const filesToSearch=list=>gl && streaming && navigator.onLine!==false?[]:list;
    const packIndexes=new Map();
    async function packIndex(id){
        if(packIndexes.has(id))return packIndexes.get(id);
        let pack;
        if(id && id.startsWith("[")){pack=JSON.parse((await regionFiles.read(id)).raw);regionFiles.validate(pack);}else pack=await loadRegion(id);
        const made={grid:projection(pack.region),index:localMap.index({...pack,edges:[]})};
        packIndexes.set(id,made);
        if(packIndexes.size>6)packIndexes.delete(packIndexes.keys().next().value);
        return made;
    }
    const within=(promise,ms)=>Promise.race([promise,new Promise(resolve=>setTimeout(()=>resolve(undefined),ms))]);
    // A business, brand or place name: start at the person (or the map center) and widen the square until there are
    // enough strong matches. Reads the open map, other saved maps, the bundled directories and the place tiles on the
    // device; streaming reads missing tiles. The query never leaves the device.
    async function placeResults(text,{origin:start,area=false}={}){
        clearTimeout(searchTimer);
        tab="explore";
        const intent=placeSearch.understand(text),fold=placeSearch.fold;
        const fresh=!area && (start?start===gps:gps && !outside && Date.now()-fixTime<=120000);
        const origin=(start||(fresh?gps:center)).slice();
        if(placeText!==text){placeSort="relevance";kindPick="";placeText=text;}
        const request=near={text,origin,gps:!!fresh,zoom,center:center.slice(),places:true};
        field.classList.add("nearby");field.classList.remove("searching","changed");
        expandResults(false);
        const live=()=>near===request;
        const title=intent.category?.title||text.trim();
        const pool=new Map(),started=Date.now(),limit=window.mapSearchLimit||12000;
        let ranked=[],status="Searching…",radius=0;
        const worth=placeSearch.probe(intent);
        // "Harmons City Creek": the map knows the shop as Harmons. A place whose whole name or brand starts the query
        // counts when nothing has the full name.
        let directory=null,exactHit=false,exactTimer=0,exactDone=null;
        const landmark=p=>gl && !intent.category && asked.includes(" ") && fold(p.name)===asked && fold(p.meta?.b||"")!==asked && !directory?.length;
        const named1=p=>gl && !intent.category && fold(p.name)===asked;
        const branchPlace=(brand,kind,[lat,lon,town,state,country,street,branch])=>({name:branch && !fold(branch).startsWith(fold(brand))?brand+" · "+branch:brand,kind:kind+" store",point:project(lat,lon),
            address:[street,town,state].filter(Boolean).join(", "),meta:{b:brand,c:kind+" store",n:country,r:state}});
        const asked=fold(text),loose=new Map(),starts=n=>{const f=fold(n||"");return f.length>=4 && asked.startsWith(f+" ");};
        function add(p){
            if(!p?.name || p.kind==="Address" || !Array.isArray(p.point))return;
            const lead=intent.category?"":starts(p.name)?fold(p.name):starts(p.meta?.b)?fold(p.meta.b):"";
            if(lead)loose.set(fold(p.name)+"|"+Math.round(p.point[0]/40)+"|"+Math.round(p.point[1]/40),{...p,lead:lead.length,meta:{...(p.meta||{})},gap:distance(origin,p.point)});
            if(!worth(p))return;
            // The one place with exactly this name ("Liberty Park"): no need to read farther out.
            if(landmark(p)){exactHit=true;clearTimeout(exactTimer);exactTimer=setTimeout(()=>exactDone?.(""),500);}
            const key=fold(p.name)+"|"+Math.round(p.point[0]/40)+"|"+Math.round(p.point[1]/40);
            const old=pool.get(key);
            // Its own details object: the hours join (hoursLater) fills it in place for the ranked copies too.
            if(!old || Object.keys(p.meta||{}).length>Object.keys(old.meta||{}).length)pool.set(key,{...p,meta:{...(p.meta||{})},gap:distance(origin,p.point)});
        }
        function show(){
            if(!live())return;
            results=sortPlaces(kindPick?ranked.filter(p=>placeKind(p)===kindPick):ranked).slice(0,24);
            const rows=results.map((p,i)=>placeRow(p,i,metres(p.gap))).join("");
            const where=request.gps?"My location":area?"This area":"Map center";
            const searching=status==="Searching…";
            panel(title,(gl?[request.gps?"Near you":area?"In this area":"Near the map center",rows?(status==="Straight line"?"":status):searching?status:ranked.length?"":"Nothing found"]:
                [where,radius?"Within "+metres(radius):"",rows||searching?status:"Nothing found"+(status?" · "+status:"")]).filter(Boolean).join(" · "),"",
                // Near me only when the list is not already around you; Search all maps at the end of the list.
                (request.gps?"":button("near-gps","my_location","Near me"))+(ranked.length?sortChips(kindsOf(ranked)):"")+
                (rows||'<p>'+(searching?"Searching…":ranked.length?"None of these places is open now by its mapped hours.":"No matching places nearby.")+'</p>')+
                button("all-maps","search","Search all maps","item more-results"),true);
            render();
        }
        // Open now looks farther out when nothing near is open (one round of the radii at a time).
        let done=false,ringAt=0;
        const openNow=()=>placeSort!=="open" || sortPlaces(ranked).length>=3;
        resort=()=>{show();if(done && !openNow() && ringAt+1<placeSearch.radii.length && placeSearch.radii[ringAt]<25000){done=false;status="Searching…";show();rings(ringAt+1);}};
        let soonTimer=0;
        const soon=()=>{if(!soonTimer)soonTimer=setTimeout(()=>{soonTimer=0;if(!live() || done)return;ranked=placeSearch.rank([...pool.values()],intent,origin);if(ranked.length>=3){show();early();}},220);};
        // The map moves to the first good results at once, and again at the end if the person did not move it.
        let shownAll=false;
        const early=()=>{if(!gl || shownAll || !live() || distance(request.center,center)>1)return;shownAll=true;showAll(request);};
        // The open map answers at once, before any other map or tile is read.
        if(!outside){
            const t0=performance.now();
            for(const p of api.points||[])add(p);
            ranked=placeSearch.rank([...pool.values()],intent,origin);
            console.info("MRMAP "+JSON.stringify({type:"place-search",ms:Math.round(performance.now()-t0),places:api.points?.length||0,hits:ranked.length}));
        }
        show();
        let saved=[];directory=null;
        try{saved=(await within(regionFiles.list(),limit))||[];}catch(_){}
        try{
            if(!retail){const response=await within(fetch("/shell/start/retail.json"),limit);if(response?.ok)retail=await response.json();}
            if(!venues){const response=await within(fetch("/shell/start/venues.json"),limit);if(response?.ok)venues=await response.json();}
        }catch(_){}
        if(!live())return;
        // Chains of the bundled directory whose brand matches the query, with their branches.
        directory=(retail||[]).filter(([brand,kind])=>placeSearch.textScore({name:brand,kind:kind+" store",meta:{b:brand}},intent)>=.9);
        // The branches of a known chain are on the phone: the ones a drive away show at once, before any tile is read.
        if(directory.length){
            for(const [brand,kind,branches] of directory)for(const row of branches){const p=branchPlace(brand,kind,row);if(distance(origin,p.point)<=40000)add(p);}
            ranked=placeSearch.rank([...pool.values()],intent,origin);show();
            if(ranked.length)early();
        }
        const loaded=new Map(),readTiles=new Set();
        let partial="",began=started;
        return rings(0);
        async function rings(first){
        if(first)began=Date.now();
        for(const [at,r] of placeSearch.radii.entries()){
            if(at<first)continue;
            ringAt=at;
            if(!live())return;
            if(Date.now()-began>limit){partial="Results so far · Some maps did not answer";break;}
            radius=r;
            const box=[origin[0]-r,origin[1]-r,origin[0]+r,origin[1]+r],bounds=geographic(box);
            const [w,s,e,n]=bounds,inBox=pt=>pt[0]>=box[0] && pt[1]>=box[1] && pt[0]<=box[2] && pt[1]<=box[3];
            for(const [brand,kind,branches] of directory)for(const [lat,lon,town,state,country,street,branch] of branches){
                if(lon<w || lon>e || lat<s || lat>n)continue;
                add(branchPlace(brand,kind,[lat,lon,town,state,country,street,branch]));
            }
            for(const [name,kind,lat,lon,town,state,address] of venues||[]){
                if(lon<w || lon>e || lat<s || lat>n)continue;
                add({name,kind,point:project(lat,lon),address:[address,town,state].filter(Boolean).join(", ")});
            }
            for(const area of filesToSearch([...bundled,...saved.map(id=>({id,bounds:JSON.parse(id)}))])){
                const [l,b,rr,t]=area.bounds;
                if(area.id===activeId || l>e || rr<w || b>n || t<s)continue;
                try{
                    if(!loaded.has(area.id)){
                        const pack=gl?await within(packIndex(area.id),limit):await within(loadRegion(area.id),limit);
                        if(!live())return;
                        loaded.set(area.id,!pack?null:gl?pack:{grid:projection(pack.region),index:localMap.index({...pack,edges:[]})});
                    }
                    const other=loaded.get(area.id);
                    if(!other)continue;
                    for(const hit of other.index.points){
                        const point=project(...other.grid.degrees(hit.point));
                        if(inBox(point))add({...hit,areaId:area.id,original:hit,point});
                    }
                }catch(_){loaded.set(area.id,null);}
            }
            // The names of the map itself: parks, peaks, stations.
            const named=gl && r<=4000?gl.tiles.names(bounds,rows=>{for(const [name,kind,lat,lon] of rows)add({name,kind,point:project(lat,lon)});soon();},live,
                // Most car parks have no name: they count when parking is what is asked for.
                /^parking/.test(asked)?{parking:"Parking lot"}:undefined).catch(()=>{}):null;
            if(stream){
                try{
                    // Up to 10 km: every tile once, the nearest first. Farther out: a sample of the area.
                    const tiles=gl && r<=10000 && streetStream.nearTiles?await streetStream.nearTiles(bounds,"places",readTiles):undefined;
                    for(const t of tiles||[])readTiles.add(t.key);
                    const read=stream.search(bounds,"places",project,box,streaming,live,rows=>{
                        for(const row of rows){
                            if(row[1]==="Address")continue;
                            const meta=placeSearch.rowDetails(row)||undefined;
                            add({name:row[0],kind:row[1],point:[row[2],row[3]],meta,
                                address:[meta?.a||row[7],meta?.l||row[5]].filter(Boolean).join(", ")});
                        }
                        soon();
                    },tiles);
                    const answer=await within(Promise.race([read,new Promise(resolve=>{exactDone=resolve;if(exactHit)setTimeout(()=>resolve(""),500);})]),Math.max(50,limit-(Date.now()-began)));
                    if(answer===undefined)partial="Results so far · Some maps did not answer";
                    else if(answer)partial=answer;
                }catch(_){partial="Partial map coverage";}
            }
            await within(named,exactHit || placeSearch.enough(placeSearch.rank([...pool.values()],intent,origin),r)?200:2500);
            if(!live())return;
            ranked=placeSearch.rank([...pool.values()],intent,origin);
            show();
            if((placeSearch.enough(ranked,r) || (exactHit && ranked.length) || (directory.length && ranked.length && r>=4000)) && openNow())break;
            if(!ranked.length && r>=4000 && loose.size)break;
        }
        if(!live())return;
        if(!ranked.length && loose.size){
            // The longest name first, then a place in the part of town the rest of the words name, then the nearest.
            const rest=p=>asked.split(" ").filter(w=>w.length>2 && !fold(p.name).split(" ").includes(w)),
                of=p=>{const where=fold([p.address,p.meta?.a,p.meta?.l].filter(Boolean).join(" ")),words=rest(p);return words.length?words.filter(w=>where.includes(w)).length/words.length:0;};
            ranked=[...loose.values()].sort((a,b)=>b.lead-a.lead||of(b)-of(a)||!!b.meta.b-!!a.meta.b||a.gap-b.gap);
        }
        // Nothing here: the general search names a reason, other maps and cities.
        if(!ranked.length)return search(text,true,false,false,true);
        done=true;status=partial||"Straight line";
        // One place has exactly the name asked for: its card at once, as Google Maps does.
        const same=ranked.filter(p=>named1(p));
        if(same.length && (!directory.length || ranked.length===1) && near===request && same.every(p=>distance(p.point,same[0].point)<1500)){
            near=null;results=[];field.classList.remove("nearby");
            const one=same.sort((a,b)=>Object.keys(b.meta||{}).length-Object.keys(a.meta||{}).length)[0];
            select(one);
            return one.meta?.p || one.meta?.u?undefined:fillPlace(one);
        }
        show();
        if(!shownAll || distance(request.center,center)<1)showAll(request);
        }
    }
    // The map moves out until the best places show above the sheet.
    function showAll(request){
        if(!gl || near!==request || !results.length)return;
        fitLine([request.origin,...results.slice(0,8).map(p=>p.point)]);
        zoom=Math.min(zoom,1.2);request.zoom=zoom;request.center=center.slice();render();
    }
    // A street address at any zoom: around the person (else the map center), in squares of 1.5, 4 and 10 km read
    // nearest tile first, then 25 and 60 km from the tiles on the device. The exact house number wins; without
    // it, the nearest number on that street. The map flies to the result and opens its card.
    let addressRun=null;
    async function addressResults(text){
        clearTimeout(searchTimer);
        tab="explore";
        const key=localMap.addressKey(text);
        if(!key)return search(text,true,false,false,true);
        const fresh=gps && !outside && Date.now()-fixTime<=120000;
        const origin=(fresh?gps:center).slice(),request=addressRun={text};
        const live=()=>addressRun===request && $("input").value.trim()===text.trim();
        const started=Date.now(),limit=window.mapSearchLimit||12000,fold=localMap.fold;
        panel("Search results","Searching addresses near "+(fresh?"my location":"the map center")+"…","",'<div id="other"></div>');
        const rows=[],seen=new Set(),done=new Set(),found=[],elsewhere=[];
        const keep=list=>{
            for(const r of list){
                if(r[1]!=="Address" || !Array.isArray(r[4]) || !fold(r[4][0]+" "+r[4][1]).includes(key.word))continue;
                const id=r[0]+"|"+Math.round(r[2])+"|"+Math.round(r[3]);
                if(!seen.has(id)){seen.add(id);rows.push(r);}
            }
        };
        const add=hit=>{if(!found.some(h=>h.name===hit.name && distance(h.point,hit.point)<5))found.push({...hit,gap:distance(origin,hit.point)});};
        const exact=()=>found.filter(h=>!/^Nearest match/.test(h.note||""));
        // The address of a business is an address too: it knows the second name of a street (Broadway for 300 South)
        // that the address list does not have.
        let early=()=>{};
        const fromPlaces=list=>{
            for(const r of list){
                const typed=r[7] && localMap.addressKey(r[7])?.query;
                if(!typed || (key.query!==typed && !(key.query.startsWith(typed+" ") && townWords(r).has(key.query.slice(typed.length+1)))))continue;
                add({name:r[7],kind:"Address",point:[r[2],r[3]],address:[r[5],r[6]].filter(Boolean).join(", ")});early();
            }
        };
        const townWords=r=>{const city=localMap.canonical(r[5]||""),state=localMap.canonical(r[6]||"");return new Set([city,state,city+" "+state].filter(Boolean));};
        // Installed maps first: the open map and the saved ones.
        if(!outside)for(const hit of api.search(text,origin))if(hit.kind==="Address")add(hit);
        let saved=[];
        try{saved=(await within(regionFiles.list(),limit))||[];}catch(_){}
        for(const area of filesToSearch([...bundled.filter(a=>a.id!==activeId),...saved.filter(id=>id!==activeId).map(id=>({id}))])){
            if(!live() || exact().length)break;
            try{
                const pack=await within(loadRegion(area.id),limit);
                if(!pack)continue;
                const grid=projection(pack.region),index=localMap.index({...pack,edges:[]},true);
                for(const hit of index.search(text,grid.project(...degrees(origin))))if(hit.kind==="Address"){
                    const point=project(...grid.degrees(hit.point));
                    // A map saved for another part of the world answers only with the exact number, and only when nothing near does.
                    const far=distance(origin,point)>150000,one={...hit,areaId:area.id,original:hit,point};
                    if(!far)add(one);else if(!/^Nearest match/.test(hit.note||""))elsewhere.push({...one,gap:distance(origin,point)});
                }
            }catch(_){}
        }
        let status="";
        if(stream)for(const r of placeSearch?.radii||[1500,4000,10000,25000,60000]){
            if(!live())return;
            if(exact().length || Date.now()-started>limit)break;
            const stored=r>10000,box=[origin[0]-r,origin[1]-r,origin[0]+r,origin[1]+r],bounds=geographic(box);
            const small=$(".content small");
            if(small)small.textContent="Searching addresses within "+metres(r)+"…";
            const tiles=await streetStream.nearTiles(bounds,"addresses",done,stored);
            for(const t of tiles)done.add(t.key);
            // Stop reading at the first exact number.
            const hit=new Promise(resolve=>{early=()=>resolve("");});
            const read=[];
            if(tiles.length)read.push(stream.search(bounds,"addresses",project,box,streaming && !stored,live,list=>{
                keep(list);
                if(list.some(a=>Array.isArray(a[4]) && localMap.addressKey(a[4][1]+" "+a[4][0])?.query===key.query))early();
            },tiles,key.plain));
            if(r<=4000)read.push(stream.search(bounds,"places",project,box,streaming,live,fromPlaces,undefined,key.plain).then(()=>""));
            if(read.length){
                const answer=await within(Promise.race([hit,Promise.all(read).then(a=>a[0])]),Math.max(50,limit-(Date.now()-started)));
                if(answer)status=answer;
            }
            if(!live())return;
            if(rows.length)for(const hit of localMap.index({places:rows,edges:[]},true).search(text,origin))if(hit.kind==="Address")add(hit);
        }
        if(!live())return;
        const best=(exact().length?exact():elsewhere.length?elsewhere:found.filter(h=>h.gap<25000 || !gl)).sort((a,b)=>a.gap-b.gap)[0];
        // Not an address after all ("24 hour fitness"), or nowhere on the device: the place search.
        if(!best)return window.placeSearch?placeResults(text):search(text,true,false,false,true);
        $("input").value=text;
        select(best);
        if(best.note)toast(best.note+(status?" · "+status:""));
    }
    // While typing: the places used lately, then the cities, that start with these letters.
    function suggest(text,q){
        const out=$("#mine"),towns=$("#cities"),fold=localMap.fold,starts=n=>fold(n).startsWith(q)||fold(n).split(" ").some((w,i,a)=>a.slice(i).join(" ").startsWith(q));
        shortRows=[];
        const mine=[["home","Home","home"],["work","Work","work"]].map(([k,label,symbol])=>[stored("map."+k,null),label,symbol]).filter(([h,label])=>h && fold(label).startsWith(q));
        out.innerHTML=mine.map(([h,label,symbol])=>placeLine({...asPlace(h),name:label},symbol,h.address||h.name)).join("")+
            stored("map.labels",[]).filter(l=>starts(l.label)).slice(0,3).map(l=>placeLine({...asPlace(l),name:l.name,label:l.label},"label",l.label)).join("")+
            recentPlaces().filter(r=>starts(r.name)).slice(0,3).map(r=>{const p=asPlace(r);return placeLine(p,"schedule",(r.address||placeKind(p))+(gps?" · "+metres(distance(gps,p.point)):""));}).join("");
        if(/\d/.test(q) || q.length<3)return;
        locationOverview.load().then(()=>{
            if(!towns.isConnected)return;
            const [la,lo]=degrees(gps||center);
            const found=locationOverview.cities(text).filter(c=>fold(c.name).startsWith(q)).sort((a,b)=>Math.hypot(a.lat-la,a.lon-lo)-Math.hypot(b.lat-la,b.lon-lo))
                // One row for one town: the list can have it as "UT" and as "Utah", and it can be a recent place above.
                .filter((c,i,a)=>{const name=x=>fold(x.name.split(", ")[0]),same=x=>name(x)===name(c) && Math.hypot(x.lat-c.lat,x.lon-c.lon)<.2;
                    return a.findIndex(same)===i && !recentPlaces().slice(0,40).some(p=>fold(p.name)===name(c) && starts(p.name) && distance(asPlace(p).point,project(c.lat,c.lon))<20000);}).slice(0,2);
            for(const c of found){const [name,...rest]=c.name.split(", ");const row=sectionRow(name,rest.join(", "),()=>{$("input").value=name;$("input").blur();showCity(c);});if(gl){row.className="item line";row.innerHTML='<span class="disc">'+icon("location_city")+"</span>"+row.innerHTML.replace(/^<span class="icon[^>]*>[^<]*<\/span>/,"");}else row.querySelector(".icon").textContent="location_city";towns.append(row);}
        }).catch(()=>{});
    }
    let widened={text:"",at:0};
    async function nearbyPlaces(text,origin=center,useGPS=false){
        clearTimeout(searchTimer);
        if(localMap.isAddress?.(text))return addressResults(text);
        tab="explore";
        if(useGPS && outside){origin=center=project(outside.latitude,outside.longitude);useGPS=false;}
        if(useGPS && (!gps || (!near?.gps && Date.now()-fixTime>60000)))return locate(false,{text});
        const title=localMap.category(text)?.title||text.trim();
        if(placeText!==text){placeSort="relevance";placeText=text;}
        const request=near={text,origin:origin.slice(),gps:useGPS,zoom,center:center.slice()};
        field.classList.add("nearby");field.classList.remove("searching","changed");
        expandResults(false);
        const box=viewBox(),bounds=geographic(box);
        const current=()=>near===request && request.zoom===zoom && distance(request.center,center)*zoom<1;
        const clipped=!inside(box.slice(0,2)) || !inside(box.slice(2));
        let pool=[];
        const all=[],seen=new Map();
        function merge(more){
            for(const p of more){
                const key=localMap.fold(p.name),same=seen.get(key)||[];
                if(same.some(q=>distance(q.point,p.point)<25))continue;
                same.push(p);seen.set(key,same);all.push(p);
            }
            all.sort((a,b)=>a.gap-b.gap);
            // Preserve nearby results and reserve room for more distant parts of the view.
            const cells=new Set(),chosen=new Set(all.slice(0,12));
            for(const p of all){
                const [x,y]=pixel(p.point),cell=Math.floor(x/58)+"|"+Math.floor(y/58);
                if(!cells.has(cell)){chosen.add(p);cells.add(cell);}
            }
            pool=title==="Hot springs"?all.slice():all.filter((p,i)=>i<24 || chosen.has(p)).slice(0,120);
            results=pool;
        }
        merge(visibleHits(api,text,origin,box));
        let ranked=false,shownStatus="";
        function show(status){
            if(!current())return;
            shownStatus=status;
            if(ranked)pool.sort((a,b)=>(a.drive??Infinity)-(b.drive??Infinity)||a.gap-b.gap);
            results=sortPlaces(pool);
            const rows=results.map((p,i)=>placeRow(p,i,ranked && p.drive!=null?escape(duration(p.drive)):metres(p.gap),ranked && p.drive!=null?metres(p.gap):"")).join("");
            const searching=status==="Searching…";
            panel(title,(useGPS?"My location":"Visible map")+" · "+(rows||searching?(ranked?"By drive time":status||"Straight line"):"Nothing found"+(status?" · "+status:"")),"",
                (useGPS?"":button("near-gps","my_location","Near me"))+(pool.length?sortChips():"")+
                (rows||'<p>'+(status==="Searching…"?status:pool.length?"None of these places is open now by its mapped hours.":"No matches in this view. Move or zoom the map.")+'</p>')+
                button("all-maps","search","Search all maps","item more-results"),true);
            render();
        }
        resort=()=>show(shownStatus);
        show(clipped?"Searching…":"");
        let finished=false;
        // Nearby places by drive time on the streets around the origin, when the streets can be read.
        const rank=async status=>{
            try{
                const near=pool.slice(0,40);
                if(near.length && await driveTimes(origin,near) && current()){ranked=true;show(status);}
            }catch(_){}
        };
        // A name with no match in view: search every map at once (Google Maps searches farther by itself), so the
        // person needs no "Search all maps" tap. A kind of place (coffee, gas) stays in view.
        // Once per typed search: the wider search may come back here with nothing, and must not go round again.
        const widen=()=>{if(!pool.length && !localMap.category(text) && near===request && !(widened.text===text && Date.now()-widened.at<15000)){widened={text,at:Date.now()};$("input")?.blur();search(text,true,false,true);return true;}return false;};
        const finish=status=>{finished=true;clearTimeout(guard);if(widen())return;show(status);rank(status);};
        const guard=setTimeout(()=>{if(!finished)finish(pool.length?"Results so far · Some maps did not answer":"Nothing found in time · Some maps did not answer");},window.mapSearchLimit||12000);
        const [w,s,e,n]=bounds;
        if(!localMap.category(text) && text.trim().length>=3){
            try{
                const stores=await branches(text,origin,useGPS?null:bounds);
                if(!current())return;
                if(stores.length){merge(stores);show("Straight line");}
            }catch(_){ /* Keep the local and streamed map results. */ }
        }
        if(stream && !/\d/.test(text)){
            try{
                await locationOverview.load();
                venues??=await (await fetch("/shell/start/venues.json")).json();
                if(!current())return;
                const category=localMap.category(text),match=localMap.placeMatcher(text),hits=[];
                for(const [name,kind,lat,lon,town,state,address] of venues){
                    if(lon<w || lon>e || lat<s || lat>n)continue;
                    if(category?!category.kind.test(kind):!Number.isFinite(match(localMap.fold(name),kind)))continue;
                    const point=project(lat,lon);
                    hits.push({name,kind:[address,town,state].filter(Boolean).join(", ")||kind,point,gap:distance(origin,point)});
                }
                if(hits.length){merge(hits);show("Searching…");}
            }catch(_){}
        }
        if(clipped){
            let saved=[];
            try{saved=await regionFiles.list();}catch(_){}
            for(const area of [...bundled,...saved.map(id=>({id,bounds:JSON.parse(id)}))]){
                if(!current())return;
                const [l,b,r,t]=area.bounds;
                if(area.id===activeId || l>e || r<w || b>n || t<s)continue;
                try{
                    const pack=await loadRegion(area.id);
                    if(!current())return;
                    const grid=projection(pack.region);
                    const localBox=[...grid.project(n,w),...grid.project(s,e)];
                    const local=visibleHits(localMap.index({...pack,edges:[]}),text,grid.project(...degrees(origin)),localBox);
                    merge(local.map(hit=>{
                        const point=project(...grid.degrees(hit.point));
                        return {...hit,areaId:area.id,original:hit,point,gap:distance(origin,point)};
                    }));
                    if(local.length)show("");
                }catch(_){continue;}
            }
        }
        const thermal=title==="Hot springs",matchSpring=localMap.springMatcher(text);
        if(thermal || text.trim().length>=3 && !localMap.category(text) && (!pool.length || /spring|thermal|onsen/i.test(text))){
            try{
                const sites=await springs();
                if(!current())return;
                const hits=[];
                for(const site of sites){
                    const [lon,lat,name]=site;
                    if(!thermal && !Number.isFinite(matchSpring(site)))continue;
                    if(lon<w || lon>e || lat<s || lat>n)continue;
                    const point=project(lat,lon);
                    hits.push({name,point,kind:"Thermal spring · Approximate location · Access unknown",gap:distance(origin,point)});
                }
                merge(hits);
                if(hits.length || thermal)show("Mapped springs · Access unknown");
            }catch(_){if(current())show("Spring index unavailable");}
        }
        const trails=["Trails","Trailheads"].includes(title);
        if(!current())return;
        // Springs, streams and drinking water drawn from the base tiles already on screen or in the cache.
        if(stream && localMap.category(text)?.water){
            const shown=stream.water(project);
            const hits=visibleHits(localMap.index({...shown,edges:[]}),text,origin,box);
            if(hits.length){merge(hits);show("Straight line");}
        }
        if(!stream || (!thermal && !trails && !clipped && pool.length))return finish(thermal?"Mapped springs · Access unknown":clipped?"Partial map coverage":"");
        let status;
        try{
            status=await stream.search(bounds,/\d/.test(text)?"addresses":"places",project,box,streaming,current,places=>{
                const hits=visibleHits(localMap.index({places,edges:[]}),text,origin,box);
                if(hits.length){merge(hits);show("Searching…");}
            });
        }catch(_){status="Partial map coverage";}
        finish(thermal && pool.length?"Mapped springs · Access unknown":status);
    }
    let typedHits=[];
    const typedRow=(h,i,ranked=false)=>'<button class="item line" data-act="typed-'+i+'"><span class="disc">'+icon("location_on")+'</span><span>'+escape(h.name)+
        '<small>'+escape(h.kind)+" · "+metres(h.gap)+'</small></span><strong>'+(ranked && h.drive!=null?escape(duration(h.drive)):"")+'</strong></button>';
    // What was typed first: the whole name, a name that starts with it, then the rest; the closest first in each.
    function rankTyped(hits,text){
        const q=localMap.fold(text),of=h=>{const n=localMap.fold(h.name);return n===q?0:n.startsWith(q)?1:(" "+n).includes(" "+q)?2:3;};
        const step=h=>of(h)+(h.gap>2500 && of(h)?.5:0);
        return hits.slice().sort((a,b)=>step(a)-step(b)||a.name.length*60+a.gap*.05-b.name.length*60-b.gap*.05);
    }
    async function nearTyped(text,target){
        const live=()=>target?.isConnected && $("input").value.trim()===text.trim();
        await new Promise(done=>setTimeout(done,250));
        if(!live())return;
        // No place has an address as its name: 36 place tiles here would only hold up the address search after Search.
        if(localMap.isAddress?.(text))return;
        // About 5 km around the car (or the map center), whatever the zoom: a place to drive to. 36 place tiles at most,
        // so the search reads every tile instead of a sample.
        const origin=gps && Date.now()-fixTime<=120000?gps:center.slice();
        const box=[origin[0]-5000,origin[1]-5000,origin[0]+5000,origin[1]+5000],bounds=geographic(box);
        const match=localMap.placeMatcher(text),hits=[];
        const add=(name,kind,point,detail)=>{
            // The same place from two sources, and a place already in the rows above (used lately): one row.
            const key=localMap.fold(name),mine=gl?shortRows:[];
            if(hits.some(h=>gl?localMap.fold(h.name)===key && distance(h.point,point)<400:h.name===name && distance(h.point,point)<30))return;
            if(mine.some(m=>m && localMap.fold(m.name)===key && distance(m.point,point)<600))return;
            hits.push({name,kind:detail||kind,point,gap:distance(origin,point)});
        };
        let drawn=0;
        const named=gl?gl.tiles.names(geographic([origin[0]-2600,origin[1]-2600,origin[0]+2600,origin[1]+2600]),rows=>{
            for(const [name,kind,la,lo] of rows)if(Number.isFinite(match(localMap.fold(name),localMap.fold(kind))))add(name,kind.replace(/^./,c=>c.toUpperCase()),project(la,lo));
        },live).catch(()=>{}):null;
        // Rows show as they come, best first; the network can take seconds for the farther tiles.
        const early=()=>{
            if(!live() || !hits.length || Date.now()-drawn<250)return;
            drawn=Date.now();
            typedHits=rankTyped(hits,text).slice(0,8);
            target.innerHTML=typedHits.map((h,i)=>typedRow(h,i)).join("");
        };
        try{
            await stream.search(bounds,"places",project,box,streaming,live,places=>{
                setTimeout(early);
                for(const [name,kind,x,y,,town,state,address] of places){
                    if(kind==="Address" || !Number.isFinite(match(localMap.fold(name||""),localMap.fold(kind||""))))continue;
                    add(name,kind,[x,y],[address,town,state].filter(Boolean).join(", ")||kind);
                }
            });
        }catch(_){}
        try{for(const h of await branches(text,origin,bounds))add(h.name,h.kind,h.point);}catch(_){}
        await within(named,2500);
        console.info("MRMAP "+JSON.stringify({type:"typed",hits:hits.length,live:live()}));
        if(!live() || !hits.length)return;
        const top=rankTyped(hits,text).slice(0,8);
        const show=ranked=>{
            if(!live())return;
            typedHits=top;
            target.innerHTML=(gl?"":'<div class="eyebrow">Near you</div>')+top.map((h,i)=>typedRow(h,i,ranked)).join("");
        };
        show(false);
        // The rows keep their places under the finger: the drive times only fill in.
        try{if(await driveTimes(origin,top)){if(!gl)top.sort((a,b)=>(a.drive??Infinity)-(b.drive??Infinity));show(true);}}catch(_){}
    }
    async function searchAddress(text,target){
        const current=()=>target.isConnected && $("input").value.trim()===text.trim();
        if(!stream || !current())return;
        await locationOverview.load();
        if(!current())return;
        const city=locationOverview.addressCity(text);
        const origin=city?project(city.lat,city.lon):center.slice();
        const [x,y]=origin, box=[x-5000,y-5000,x+5000,y+5000];
        const hits=[];
        $(".content small").textContent="Checking address tiles…";
        const accept=places=>{
            const index=localMap.index({places,edges:[]},true);
            for(const hit of index.search(text,origin)){
                if(hit.kind!=="Address" || hits.some(p=>p.name===hit.name && distance(hit.point,p.point)<5))continue;
                hits.push(hit);
            }
        };
        let status="";
        for(const allow of streaming?[false,true]:[false]){
            for(const theme of ["places","addresses"]){
                if(!current())return;
                const live=()=>current() && !hits.length;
                status=await stream.search(geographic(box),theme,project,box,allow,live,accept);
                if(hits.length)break;
            }
            if(hits.length)break;
        }
        if(!current())return;
        if(hits.length)return list("Address results",hits.sort((a,b)=>distance(a.point,origin)-distance(b.point,origin)).slice(0,24));
        $(".content small").textContent="No address found"+(status?" · "+status:". Check the street and city.");
    }
    let venues,retail,schoolIndex,queryController,placeIndex;
    function signal(code){window.moquiIssueReport?.postMessage(code);}
    async function discover(text,node,submitted){
        queryController?.abort();
        if(!node || !window.discovery || text.length<3)return;
        if(submitted)tel()?.ensureStarted(TASK_FIND_PLACE);
        const token=queryController=new AbortController();
        const current=()=>node.isConnected && queryController===token && $("input").value.trim()===text.trim();
        if(submitted)signal("I00");
        const seen=new Set();
        let privateMatch=false;
        const show=([name,kind,lat,lon,town,state,address])=>{
            const id=[name,lat,lon].join("|");
            if(seen.has(id))return;
            seen.add(id);
            const detail=[kind,address,town,state].filter(Boolean).join(" · ");
            node.append(sectionRow(name,detail,()=>select({name,kind:detail,point:project(lat,lon)})));
            const status=$(".content small");
            if(status && /^(Nothing found|No address|Searching offline)/.test(status.textContent))status.textContent="Places";
        };
        try{
            const saved=pins.map(p=>[p.name,p.kind||"Saved",...degrees(p.point)]);
            for(const hit of discovery.lookup(discovery.index(saved),text,degrees(gps||center)))show(hit.row);
            privateMatch=seen.size>0;
            try{
                if(!schoolIndex)schoolIndex=discovery.index(await (await fetch("/shell/start/schools.json")).json());
                if(!current())return;
                for(const hit of discovery.lookup(schoolIndex,text,degrees(gps||center)))show(hit.row);
            }catch(_){if(!current())return;if(submitted)signal("D02");}
            if(submitted && !privateMatch){
                if(!placeIndex){
                    venues??=await (await fetch("/shell/start/venues.json")).json();
                    if(!current())return;
                    const built=await discovery.places(venues,current);
                    if(!current())return;
                    placeIndex=built;
                }
                if(!current())return;
                for(const hit of discovery.matches(placeIndex,text,degrees(gps||center)))show(hit.row);
            }
            if(submitted)signal("D01");
        }catch(_){if(current() && submitted)signal("D02");}
        if(!submitted || !current())return;
        const url=discovery.provider(localStorage.getItem("map.searchProvider"));
        if(url && streaming && !privateMatch){
            const timeout=setTimeout(()=>token.abort(),6000);
            try{
                const rows=await discovery.search(url,text,token.signal);
                if(!current())return;
                signal("S01");
                rows.forEach(show);
            }catch(_){
                if(current()){signal("S02");toast("Online search unavailable. Showing local matches.");}
            }finally{clearTimeout(timeout);}
        }
        if(current() && !seen.size && !results.length && !url && streaming){
            const setup=sectionRow("Search beyond saved maps","Set up global search · Sends submitted searches only",()=>
                setProvider("map.searchProvider","Pelias search receives submitted queries when streaming is on"));
            setup.dataset.setup="1";
            node.append(setup);
        }
        if(current()){
            signal(seen.size || results.length?"U01":"U00");
            tel()?.waitEnd(TASK_FIND_PLACE);
            tel()?.search("discover",seen.size+results.length,false);
        }
    }
    // Settings (the menu in the search bar). The app's own pages cannot open prompt() on Android: an endpoint is typed
    // in the sheet.
    // Settings (Google Maps): a short list of groups, each opens its own page.
    let settingsPage="";
    function settingsPanel(page=settingsPage){
        tab="explore";settingsPage=page;
        const on=v=>v?"On":"Off";
        const sw=(act,symbol,label,value,note="")=>'<button type="button" class="item line switch" role="switch" aria-checked="'+!!value+'" aria-label="'+attr(label)+'" data-act="'+act+'">'+icon(symbol)+'<span>'+escape(label)+(note?'<small>'+escape(note)+'</small>':"")+'</span><i></i></button>';
        const go=(act,symbol,label,note="")=>'<button type="button" class="item line" data-act="'+act+'">'+icon(symbol)+'<span>'+escape(label)+(note?'<small>'+escape(note)+'</small>':"")+'</span>'+icon("chevron_right")+'</button>';
        const choice=(name,key,value,list)=>'<h3>'+name+'</h3><div class="choices" role="radiogroup" aria-label="'+attr(name)+'">'+list.map(([v,l])=>'<button type="button" role="radio" aria-checked="'+(v===value)+'" data-act="'+key+'-'+v+'">'+l+'</button>').join("")+'</div>';
        const pages={
            display:["App and display",()=>choice("Theme","theme",theme(),[["auto","Same as phone"],["light","Light"],["dark","Dark"]])+
                choice("Distance units","units",localStorage.getItem("map.units")||"auto",[["auto","Automatic"],["mi","Miles"],["km","Kilometers"]])],
            navigation:["Navigation",()=>go("voice-model","volume_up","Voice","Test the spoken directions")+
                Object.entries({tolls:"Avoid tolls",highways:"Avoid highways",unpaved:"Avoid unpaved roads"}).map(([k,l])=>sw("keep-"+k,{tolls:"toll",highways:"add_road",unpaved:"landscape"}[k],l,driveOptions()[k])).join("")],
            privacy:["Location and privacy",()=>sw("toggle-traffic","traffic","Share anonymous speeds",localStorage.getItem("map.traffic.share")==="on","While you drive: the speed on each whole road segment, never the first or last of a trip, with no account or device.")+
                go("account","manage_accounts","Sharing account")+go("clear-recent-set","delete","Clear recent places")],
            offline:["Offline maps and data",()=>go("data","offline_pin","Offline maps","Download, update, delete")+
                sw("toggle-stream","cloud","Stream map",streaming,"Reads the map of the area you look at from OpenFreeMap and Overture and keeps recent parts.")+go("clear-stream","delete_sweep","Clear browsing cache")],
            services:["Search and traffic services",()=>go("search-provider","search","Global search · "+(localStorage.getItem("map.searchProvider")?"Configured":"Device index"))+
                go("speed-provider","traffic","Traffic endpoint · "+(localStorage.getItem("map.speedProvider")?"Configured":"Off"))]
        };
        if(pages[page]){
            const [name,body]=pages[page];
            return panel(name,"","",body(),false,{kind:"settings-"+page,size:"full",tools:button("settings-top","arrow_back","All settings","tool",false)});
        }
        settingsPage="";
        panel("Settings","","",go("set-display","map","App and display","Theme, distance units")+go("set-navigation","navigation","Navigation","Voice, route options")+
            go("set-privacy","person_pin_circle","Location and privacy","Anonymous speeds, recent places")+go("set-offline","offline_pin","Offline maps","Downloads, streaming, cache")+
            go("set-services","dns","Search and traffic services","Global search, traffic endpoint")+go("credits","info","About and data licenses"),false,{kind:"settings",size:"full"});
    }
    // Settings during a drive: the sheet goes back to the drive.
    function navSettings(){
        panel("Navigation settings","","",button("mute",muted?"volume_off":"volume_up",muted?"Voice is off. Turn on":"Voice is on. Turn off","item line")+button("drive-north","navigation",drive?.north?"Turn the map heading up":"Keep the map north up","item line"),false,{kind:"drive-settings"});
    }
    function setProvider(key,label){
        const name=key==="map.speedProvider"?"Traffic endpoint":"Global search";
        panel(name,label,button("provider-save","check","Save","primary")+button("set-services","arrow_back","Back"),
            '<form class="provider-form"><input type="url" id="provider-url" inputmode="url" autocomplete="off" placeholder="https://" aria-label="'+attr(name)+' HTTPS endpoint" value="'+attr(localStorage.getItem(key)||"")+'"></form>'+
            '<p>Type an HTTPS endpoint, then tap Save. Leave it blank and Save to turn it off.</p>');
        const save=()=>{
            const v=($("#provider-url")?.value||"").trim();
            if(!v)localStorage.removeItem(key);
            else if(discovery.provider(v))localStorage.setItem(key,v);
            else return toast("Enter an HTTPS endpoint without credentials.");
            if(key==="map.speedProvider")clearTraffic(trip);else queryController?.abort();
            toast(v?name+" saved":name+" off");
            settingsPanel();
        };
        $(".provider-form").onsubmit=e=>{e.preventDefault();save();};
        $('[data-act="provider-save"]').onclick=e=>{e.stopPropagation();save();};
        $("#provider-url").focus();
    }
    async function branches(text,origin,bounds){
        if(!retail){
            const response=await fetch("/shell/start/retail.json");
            if(!response.ok)return [];
            retail=await response.json();
        }
        return localMap.retailMatches(retail,text,degrees(origin),bounds)
            .map(hit=>({...hit,point:project(hit.lat,hit.lon)}));
    }
    async function businessResults(text,target,wide){
        const current=()=>target.isConnected && $("input").value.trim()===text.trim();
        await locationOverview.load();
        if(!current())return;
        const fold=localMap.fold,city=locationOverview.businessCity(text,...degrees(center));
        const existing=results.length || others.length;
        if(results.length && !city && !wide)return false;
        const query=city?.query||fold(text),match=localMap.placeMatcher(query);
        const origin=city?project(city.lat,city.lon):center.slice();
        const hits=[],group=localMap.category(query);
        function accept(name,kind,point,town,state,address){
            const key=fold(name);
            const rank=match(key,fold(kind));
            if(group?!group.kind.test(fold(kind)):!Number.isFinite(rank))return;
            if(city && ((town && fold(town)!==city.city)||(state && city.region && fold(state)!==city.region && fold(state)!==localMap.states[city.region])))return;
            const gap=distance(origin,point);
            if(!city && !wide && gap>30000)return;
            if(results.some(h=>fold(h.name)===key && distance(h.point,point)<25))return;
            if(hits.some(h=>h.key===key && distance(h.point,point)<25))return;
            const detail=town && fold(address).includes(fold(town)+" "+fold(state))?address:[address,town,state].filter(Boolean).join(", ")||kind;
            hits.push({name,kind:detail,point,key,gap,rank:rank===0 || key.startsWith(query+" ")?rank:rank+1});
        }
        if(!venues){
            const response=await fetch("/shell/start/venues.json");
            if(response.ok)venues=await response.json();
        }
        if(!current())return;
        for(const [name,kind,lat,lon,town,state,address] of venues||[]){
            if(city && (Math.abs(lat-city.lat)>.5 || Math.abs(lon-city.lon)>2))continue;
            accept(name,kind,project(lat,lon),town,state,address);
        }
        let status="";
        if(stream && (wide || ((city || others.length) && !hits.length))){
            const [x,y]=origin,box=city || wide?[x-5000,y-5000,x+5000,y+5000]:viewBox();
            $(".content small").textContent="Checking places…";
            status=await stream.search(geographic(box),"places",project,box,streaming,current,rows=>{
                for(const [name,kind,x,y,,town,state,address] of rows)
                    if(kind!=="Address")accept(name,kind,[x,y],town,state,address);
            });
        }
        if(!current())return;
        if(existing && city){
            const exact=hits.filter(hit=>hit.rank===0);
            if(!exact.length)return false;
            hits.splice(0,hits.length,...exact);
        }
        if(!hits.length && !city)return false;
        hits.sort((a,b)=>a.rank-b.rank||a.gap-b.gap);
        $(".content small").textContent=hits.length?"Places":"No matching places near the city center"+(status?" · "+status:"");
        for(const hit of hits.slice(0,24)){
            $("#business").append(sectionRow(hit.name,hit.kind,()=>select(hit)));
        }
        return true;
    }
    // Typed coordinates never wait for a map read. They work in the overview, with no download and in any map.
    function showCoordinates({lat,lon,valid},submitted){
        areas=[];others=[];results=[];
        if(!valid)return panel("Search results","Nothing found. Latitude is -90 to 90 and longitude is -180 to 180.");
        const point=project(lat,lon),label=lat.toFixed(5)+", "+lon.toFixed(5),here=!outside && inside(point);
        const covers=([w,s,e,n])=>lon>=w && lon<=e && lat>=s && lat<=n;
        results=[{name:label,kind:"Coordinates",point}];
        panel("Search results",here?"Coordinates · "+regionName:"Coordinates · Outside the open map","",
            '<button class="item" data-act="pick0">'+icon("location_on")+'<span>'+escape(label)+'<small>'+
            (here?"Show on map":"Show on map · Get detail in Maps → Download")+'</small></span></button><div id="other"></div>');
        const target=$("#other");
        const open=(id,name)=>target.append(sectionRow("Open "+name,"Offline map at "+label,async()=>{
            await chooseArea(id);
            if(activeId===id)select({name:label,kind:"Coordinates",point:project(lat,lon)});
        }));
        if(!here)for(const area of bundled)if(area.id!==activeId && covers(area.bounds))open(area.id,area.name);
        if(!here)regionFiles.list().then(async ids=>{
            for(const id of ids){
                if(id===activeId || !covers(JSON.parse(id)) || !target.isConnected)continue;
                const entry=await regionFiles.read(id).catch(()=>null);
                if(target.isConnected)open(id,entry?.name||"walking section");
            }
        }).catch(()=>{});
        if(submitted && here)select(results[0]);
    }
    const universalHits=()=>($("#universal")?.querySelectorAll(".item:not([data-setup])").length||0);
    // Every search ends with results or a reason. A read that never answers stops at the limit.
    const pendingStatus=/…$/;
    async function settle(target,text,body){
        const live=()=>target.isConnected && $("input").value.trim()===text.trim();
        let timer,outcome;
        const limit=new Promise(resolve=>{timer=setTimeout(()=>resolve("timeout"),window.mapSearchLimit||12000);});
        try{outcome=await Promise.race([body(),limit]);}catch(_){outcome="error";}
        clearTimeout(timer);
        const small=$(".content small");
        if(!live() || !small || !pendingStatus.test(small.textContent))return;
        const found=universalHits()+results.length+others.length+areas.length+target.childElementCount+($("#business")?.childElementCount||0);
        tel()?.waitEnd(TASK_FIND_PLACE);
        tel()?.search("place",found,outcome==="timeout"||outcome==="error");
        small.textContent=found?(outcome==="timeout"?"Results so far · Some maps did not answer":"Available offline"):
            outcome==="timeout"?"Nothing found in time. Some maps did not answer.":
            outcome==="error"?"Nothing found. Some maps could not be searched.":
            "Nothing found. Check the spelling, or download this area in Maps.";
    }
    function search(text,submitted=true,spoken=false,all=false,general=false){
        clearTimeout(searchTimer);locationRequest++;$(".notice").textContent="";
        if(submitted && String(text||"").trim()){
            tel()?.start(TASK_FIND_PLACE);
            tel()?.input(TASK_FIND_PLACE);
            tel()?.waitStart(TASK_FIND_PLACE);
        }
        tab="explore"; if($("input").value!==text)$("input").value=text;
        const q=window.localMap.fold(text);
        const position=window.localMap.coordinates(text);
        if(position)return showCoordinates(position,submitted);
        if(!all && (window.localMap.category(text) || (submitted && q.endsWith(" near me")))){
            if(gl && submitted && window.placeSearch && !["Trails","Trailheads"].includes(localMap.category(text)?.title) && !localMap.category(text)?.water && localMap.category(text)?.title!=="Hot springs")
                return placeResults(text.replace(/ near me$/i,""),gps && Date.now()-fixTime<=300000 && (q.endsWith(" near me") || distance(gps,center)*zoom<width)?{origin:gps}:{origin:center,area:true});
            const useGPS=q.endsWith(" near me") || (gps && distance(gps,center)<10 && Date.now()-fixTime<=60000);
            return nearbyPlaces(text,useGPS&&gps?gps:center,useGPS);
        }
        // A submitted street address: found around the person at any zoom.
        if(submitted && !all && !general && localMap.isAddress?.(text) && !(streaming && window.discovery?.provider(localStorage.getItem("map.searchProvider"))))return addressResults(text);
        // A city or town by its name (Google Maps: "Park City" opens the city).
        if(submitted && !all && !general && gl && q.length>=3 && !/\d/.test(q) && window.locationOverview){
            return locationOverview.load().then(()=>{
                const [la,lo]=degrees(gps||center),same=locationOverview.cities(text).filter(c=>{const [name,...rest]=c.name.split(", ");return localMap.fold(name)===q || localMap.fold(c.name)===q || localMap.fold([name,rest[0]].join(" "))===q;});
                const near=c=>Math.hypot(c.lat-la,(c.lon-lo)*Math.cos(la*Math.PI/180));
                const city=same.sort((a,b)=>near(a)-near(b))[0];
                if($("input").value.trim()!==text.trim())return;
                if(city && !localMap.category(text))return showCity(city);
                return window.placeSearch && !bundled.some(a=>localMap.fold(a.name).includes(q) || a.aliases.includes(q))?placeResults(text):search(text,true,spoken,false,true);
            });
        }
        // A submitted business, brand or place name: ranked places near the person, as a map app's search.
        if(submitted && !all && !general && window.placeSearch && q.length>=3 && !/^\d/.test(q) &&
            !bundled.some(a=>window.localMap.fold(a.name).includes(q) || a.aliases.includes(q)))return placeResults(text);
        const matches=a=>q && (window.localMap.fold(a.name).includes(q)||a.aliases.includes(q));
        areas=bundled.filter(matches);others=[];
        const active=bundled.find(a=>a.id===activeId);
        const query=localQuery(text,active);
        results=api.search(query,center,spoken).map(written);
        const local=results.map((p,i)=>'<button class="item" data-act="pick'+i+'">'+icon(p.kind==="Address"?"home_pin":"location_on")+
            '<span>'+escape(p.name)+'<small>'+escape((p.note?p.note+" · ":"")+(p.postal?.locality||p.kind))+' · '+escape(regionName)+'</small></span></button>').join("");
        panel("Search results",areas.length?"Offline maps":results.length?regionName:"Searching offline maps…","",
            (!areas.length && q?button("near-name","travel_explore","Search this area","near-name"):"")+
            '<div id="mine"></div><div id="near"></div><div id="cities"></div><div id="universal"></div><div id="business"></div><div id="areas">'+areas.map(areaRow).join("")+'</div>'+local+'<div id="other"></div>');
        const target=$("#other");
        discover(text,$("#universal"),submitted);
        if(!q){
            if(!results.length)$(".content small").textContent="Enter a place or address";
            return;
        }
        if(q.length>=2 && !submitted && gl)suggest(text,q);
        // While typing: places near the car first, by drive time.
        if(stream && q.length>=3 && !/^\d/.test(q) && !areas.length)nearTyped(text,$("#near")).catch(()=>{});
        // A new panel detaches the old target. Do not replace newer results after an asynchronous read.
        searchTimer=setTimeout(()=>settle(target,text,async()=>{
            if(!target.isConnected)return;
            if(q.length>=3 && !/^\d+ /.test(q) && !areas.length){
                try{
                    const stores=await branches(text,center);
                    if(!target.isConnected)return;
                    if(stores.length){
                        $(".content small").textContent="Stores · Straight line from map center";
                        for(const hit of stores.slice(0,12)){
                            $("#business").append(sectionRow(hit.name,metres(hit.gap)+" · "+hit.kind,()=>select(hit)));
                        }
                        if(!submitted)return;
                    }
                }catch(_){ /* Continue with installed places. */ }
                try{
                    const sites=await springs();
                    if(!target.isConnected)return;
                    const matches=[];
                    const match=localMap.springMatcher(q);
                    for(const site of sites){
                        const [lon,lat,name,area]=site,rank=match(site);
                        if(!Number.isFinite(rank) || localMap.category(name))continue;
                        const point=project(lat,lon);
                        matches.push({name,point,area,rank,kind:"Thermal spring · Approximate location · Access unknown",gap:distance(center,point)});
                    }
                    for(const site of matches.sort((a,b)=>a.rank-b.rank||a.gap-b.gap).slice(0,8)){
                        target.append(sectionRow(site.name,site.area+" · Thermal spring · "+coord(site.point),()=>{$("input").blur();select(site);}));
                    }
                }catch(_){ /* Continue with installed places. */ }
            }
            // Imported map IDs encode their validated bounds. Read one file at a time.
            if(stream && !/\d/.test(q) && q.length>=3){
                try{
                    const tree=await loadCatalog();
                    if(!target.isConnected)return;
                    for(const {node,path} of catalogMatches(q,tree).filter(r=>localMap.fold(r.node.name)===q)){
                        target.append(sectionRow(node.name,path.slice(1).map(n=>n.name).join(" · ")||"Show on map",()=>{
                            const parts=sectionLeaves(node);
                            openSection({name:node.name,bounds:[Math.min(...parts.map(p=>p.bounds[0])),Math.min(...parts.map(p=>p.bounds[1])),
                                Math.max(...parts.map(p=>p.bounds[2])),Math.max(...parts.map(p=>p.bounds[3]))]},false);
                        }));
                    }
                }catch(_){}
            }
            let incomplete=false,ids=[];
            try{ids=await regionFiles.list();}catch(_){incomplete=true;}
            // The sample maps of other parts of the world do not answer a search made somewhere else.
            const here=gl && gps?degrees(gps):null,faraway=a=>here && a.bounds && Math.hypot(a.bounds[1]-here[0],(a.bounds[0]-here[1])*Math.cos(here[0]*Math.PI/180))>1.5;
            for(const area of [...filesToSearch(bundled.filter(a=>!faraway(a))),...filesToSearch(ids.map(id=>({id,aliases:[]})))]){
                if(!target.isConnected)return;
                try{
                    let entry;
                    if(!area.name){
                        entry=await regionFiles.read(area.id);
                        if(!target.isConnected)return;
                        if(!entry)continue;
                        area.name=entry.name;
                        if(matches(area))$("#areas").insertAdjacentHTML("beforeend",areaRow(area,areas.push(area)-1));
                    }
                    if(area.id===activeId)continue;
                    let index=searchIndexes.get(area.id);
                    if(!index){
                        const pack=entry?JSON.parse(entry.raw):await loadRegion(area.id);
                        if(!target.isConnected)return;
                        index=window.localMap.index(pack,true);
                        if(!area.id.startsWith("["))searchIndexes.set(area.id,index);
                    }
                    const hits=index.search(localQuery(text,area),[0,0],spoken).map(written);
                    for(const hit of hits.slice(0,5)){
                        const i=others.push({area,hit})-1;
                        target.insertAdjacentHTML("beforeend",'<button class="item" data-act="other-'+i+'">'+icon("location_on")+
                            '<span>'+escape(hit.name)+'<small>'+escape(hit.postal?.locality||hit.kind)+' · '+escape(area.name)+'</small></span></button>');
                    }
                }catch(_){incomplete=true;}
            }
            if(target.isConnected && !areas.length && !results.length && !others.length && q.length>=3 && !$("#cities")?.children.length){
                try{
                    await locationOverview.load();
                    if(!target.isConnected)return;
                    for(const city of locationOverview.cities(text).slice(0,4)){
                        const row=document.createElement("button");row.className="item";
                        row.innerHTML=icon("location_on")+"<span>"+escape(city.name)+"<small>Show on map</small></span>";
                        row.onclick=()=>openSection({name:city.name,bounds:[city.lon-.04,city.lat-.035,city.lon+.04,city.lat+.035]},false);
                        target.append(row);
                    }
                    if(target.childElementCount){$(".content small").textContent="Places";if(!submitted)return;}
                }catch(_){incomplete=true;}
            }
            // A submitted name searches nearby place tiles even when a different map already matched.
            // The explicit area filter still uses the visible box.
            const wide=submitted && !/^\d/.test(q) && q.length>=3 && (!areas.length || all);
            if(target.isConnected && stream && q.length>=3 && !/^\d/.test(q) && (wide || (!areas.length && ((!results.length && !target.childElementCount) || others.length || (q.includes(" ") && results.length))))){
                try{if(await businessResults(text,target,wide))return;}catch(_){incomplete=true;}
            }
            if(target.isConnected && (submitted || q.length>=3 && !/\d/.test(q)) && !target.childElementCount && !areas.length && !others.length && !results.length && stream){
                if(/\d/.test(text)){
                    await searchAddress(text,target).catch(()=>{if(target.isConnected)toast("Address tiles unavailable.");});
                    if(target.isConnected && universalHits())$(".content small").textContent="Places";
                    return;
                }
                if(universalHits()){$(".content small").textContent="Places";return;}
                if(wide){
                    if($("#business").childElementCount){$(".content small").textContent="Places";return;}
                }else if(gl && !submitted){
                    // Still typing: the rows near the person come by themselves (nearTyped); the map results only after Search.
                    $(".content small").textContent=$("#near")?.childElementCount?"":"Tap Search on the keyboard to look farther";return;
                }else if(q.length>=3)return nearbyPlaces(text);
            }
            if(target.isConnected && !results.length)$(".content small").textContent=areas.length||others.length||target.childElementCount||universalHits()||$("#business").childElementCount?"Available offline":
                incomplete?"Nothing found. Some maps could not be searched.":"Nothing found in offline maps. Check coverage in Maps.";
        }),160);
    }
    async function chooseArea(id,hit){
        if(hit && (destination || (from && !itinerary))){
            const pending=destination||from;
            const pack=await loadRegion(id);
            const origin=projection(pack.region).degrees(hit.point);
            if(pending===(destination||from))return select({...hit,point:project(...origin)});
            return;
        }
        if(id!==activeId && (tracking||from||itinerary||destination) && !confirm("Switch maps and end this route?"))return;
        if(id===activeId){leaveOverview();home();$("input").value="";return explore();}
        const query=$("input").value;
        try{
            if(!await openRegion(id))return;
            if(hit){$("input").value=query;select(hit);}
        }
        catch(_){toast("Could not open this offline map.");}
    }
    function leaveOverview(){
        if(!outside)return;
        outside=null;home();
        field.classList.remove("overview");
        $("canvas").setAttribute("aria-label","Street map of "+regionName);
        $(".credit").textContent=data.region?"© OpenStreetMap contributors · Overture · Maps":"© OpenStreetMap contributors · Overture · ANNCSU";
        render();
    }
    function locate(startup=false,nearRequest=null){
        if(tracking){if(gps){center=gps.slice();render();}return;}
        moved=false;
        const request=++locationRequest;
        const current=()=>request===locationRequest;
        const failed=error=>{
            if(!current())return;
            $(".notice").textContent="";
            panel(error?.code===1?"Location permission needed":"Location unavailable",
                error?.code===1?"Allow Location while using MR Map in Android settings, or choose an offline map.":
                    "Turn on device location and retry, or choose an offline map.",
                button("gps","my_location","Retry","primary")+button("data","map","Offline maps"));
        };
        if(!navigator.geolocation)return failed();
        if(startup && gl){
            // The map opens where it was, and moves to the position when the phone has one (Google Maps).
            const last=stored("map.camera",null);
            if(last && Number.isFinite(last.lat) && Number.isFinite(last.lon)){center=project(last.lat,last.lon);zoom=last.zoom||1;moved=true;}
            explore();
        }else if(startup)panel("Finding your location…","Using this device’s GPS. Your position stays on this device.",
            button("data","map","Choose an offline map"));
        else toast("Finding your position…");
        navigator.geolocation.getCurrentPosition(async pos=>{
            if(!current())return;
            const {latitude,longitude,accuracy}=pos.coords;
            if(![latitude,longitude,accuracy].every(Number.isFinite)||Math.abs(latitude)>90||Math.abs(longitude)>180||accuracy<0)return failed();
            const label=latitude.toFixed(5)+", "+longitude.toFixed(5)+" · ±"+metres(accuracy);
            $(".notice").textContent="";
            const covers=([w,s,e,n])=>longitude>=w&&longitude<=e&&latitude>=s&&latitude<=n;
            const local=inside(project(latitude,longitude));
            let match;
            if(!local || (startup && !activeId.startsWith("["))){
                try{
                    const area=id=>{const [w,s,e,n]=JSON.parse(id);return (e-w)*(n-s);};
                    match=(await regionFiles.list()).filter(id=>covers(JSON.parse(id))).sort((a,b)=>area(b)-area(a))[0];
                }catch(_){}
                if(!current())return;
            }
            if(!local || match!==undefined){
                match??=bundled.find(a=>covers(a.bounds))?.id;
                if(!current())return;
                if((from||itinerary) && !confirm("Switch maps and end this route?"))return;
                if(match===undefined){
                    stopGuide();gps=picked=from=itinerary=null;
                    if(gl){
                        // The drawn map covers the world: a grid of its own around the position, and the map centres on you.
                        const pack=gridAt(latitude,longitude);
                        if(!await openRegion("trip:"+pack.region.bounds.join(","),request,pack))return;
                        moved=true;
                    }else{
                    outside={latitude,longitude,accuracy,label};center=project(latitude,longitude);zoom=.10;moved=false;
                    field.classList.add("overview");
                    $("canvas").setAttribute("aria-label","Offline overview centered on my location");
                    $(".credit").textContent="Natural Earth · Regional overview";
                    explore();
                    if(nearRequest)return nearbyPlaces(nearRequest.text,center);
                    try{await locationOverview.load();render();}
                    catch(_){if(current())toast("Overview unavailable. Your coordinates are below.");}
                    return;
                    }
                }else
                try{if(!await openRegion(match,request))return;}
                catch(_){return failed();}
            }
            leaveOverview();
            gps=project(latitude,longitude);fixTime=Date.now();center=gps.slice();zoom=Math.max(1.25,zoom);
            if(nearRequest){
                $("input").value=nearRequest.text;
                return nearRequest.places?placeResults(nearRequest.text,{origin:gps}):nearbyPlaces(nearRequest.text,gps,true);
            }
            locationOverview.load().then(()=>{country=locationOverview.country(latitude,longitude);if(country && country!==localStorage.getItem("map.country")){localStorage.setItem("map.country",country);applyTheme();}countryCode??=country;}).catch(()=>{});
            // At start the map only centres on you (Google Maps): no card. Tap the blue dot or Locate for it.
            if(startup){
                picked=null;explore();
                if(!gl){const line=$(".content small");if(line)line.textContent="Long-press the map to drop a pin";}
            }else if(gl && !choosing && !from){moved=true;render();}
            else select({name:"My location",kind:"GPS ±"+metres(accuracy),point:gps});
        },failed,{enableHighAccuracy:true,timeout:15000,maximumAge:0});
    }
    function stopVoice(){
        voiceSeq++;hearing("");if(!recorder)return;recorder.stop();recorder=null;clearTimeout(speech);
        $('[data-act="mic"] .icon').textContent="mic";
        $('[data-act="mic"]').setAttribute("aria-label","Voice search");
    }
    // The voice sheet, over the bottom of the map: what the phone hears, and one tap to stop.
    function hearing(title,hint=""){
        let box=$(".hearing");
        if(!title){box?.remove();return;}
        if(!box){box=document.createElement("div");box.className="hearing";box.setAttribute("role","dialog");box.setAttribute("aria-label","Voice search");
            box.innerHTML='<b aria-live="polite"></b><small></small>'+button("mic","mic","Stop listening","round ear");field.append(box);
            const ear=box.querySelector("button");ear.innerHTML=icon("mic");ear.setAttribute("aria-label","Stop listening");delete ear.dataset.act;ear.dataset.act="hear-stop";}
        box.querySelector("b").textContent=title;box.querySelector("small").textContent=hint;box.classList.toggle("on",title!=="Getting ready…");
    }
    const spoken=text=>(text||"").trim().replace(/^(find|search for)\s+/i,"").replace(/[.?!]+$/,"").trim();
    async function listen(){
        if(recorder) {stopVoice();toast("Voice search stopped");return;}
        const bridge=window.localVoice, id=++voiceSeq;
        let words="";
        if(!bridge) return toast("Voice search requires Android WebView. Type a place instead.");
        recorder={pending:true,stop(){bridge.onmessage=null;bridge.postMessage("cancel:"+id);}};
        bridge.onmessage=event=>{
            const {id:request,state,text}=JSON.parse(event.data);
            if(id!==voiceSeq || request!==id)return;
            if(state==="listening"){recorder.pending=false;return hearing("Listening…","Say a place, a street address or a kind of place");}
            if(state==="partial"){words=text;return hearing(text,"Pause to search");}
            stopVoice();
            if(state==="cancelled")return;
            if(state==="preparing")return toast("Voice search downloads automatically on unmetered Wi-Fi. Type a place for now.");
            if(state==="denied")return toast("Allow microphone access in Android app settings to search by voice.");
            if(state==="busy" || state==="microphone")return toast("Microphone unavailable. Try again.");
            const query=spoken(text);
            if(state!=="done" || !query)return toast(state==="done"?"Did not hear a place. Try again or type it.":"Voice search failed. Try again or type a place.");
            search(query,true,true);
        };
        // At the limit, the words heard so far are the search.
        speech=setTimeout(()=>{stopVoice();if(spoken(words))search(spoken(words),true,true);else toast("Voice search timed out. Try again.");},window.mapVoiceLimit||45000);
        $('[data-act="mic"] .icon').textContent="stop_circle";
        $('[data-act="mic"]').setAttribute("aria-label","Cancel voice search");
        hearing("Getting ready…","Voice search runs on this phone");
        bridge.postMessage("start:"+id);
    }
    let walkFix=null,watch=null,guideId=0,tracking=false,cueText="",muted=false;
    // The same route for the background guidance service, in degrees.
    function guideService(route,reroute=false){
        trackRecorder.mute?.(muted);
        const drive=route.mode==="drive";
        // kx: this map's metres per degree of longitude. The service measures along the route in the same metres as the
        // step offsets; with its own scale it fell 100 m behind on an 80 km drive and a cue came 7 s late.
        const p0=route.line[0],kx=p0?project(degrees(p0)[0],degrees(p0)[1]+1)[0]-p0[0]:0;
        window.driveGuide?.units?.(miles());walkGuide.units?.(miles());
        trackRecorder.guide({miles:miles(),line:route.line.map(p=>degrees(p)),metres:route.metres,mode:route.mode||"walk",seconds:seconds(route),reroute,kx:Math.abs(kx),
            steps:route.steps.map(s=>({offset:s.offset,label:s.label,name:String(s.name||""),cue:s.cue})),
            ...(drive?{cues:driveGuide.cueList(route,picked?.point),parts:(route.parts||[]).filter(p=>p.seg).map(p=>[Math.round(p.offset),p.seg])}:{})});
    }
    function stopGuide(){
        if(tel()?.isActive(TASK_NAVIGATE)){
            if(drive && (drive.gpsWaiting || !drive.fixAt))tel()?.end(TASK_NAVIGATE,"failed","gps_wait");
            else tel()?.end(TASK_NAVIGATE,"abandoned");
        }
        guideId++;navState=null;hideBanner?.();
        clearInterval(driveTimer);driveTimer=null;
        if(drive){drive=null;gl?.set({drive:false});bearing=0;pitch=0;anchor=.44;$(".recenter")?.remove();field.classList.remove("driving","follow","late");$(".drive-rail")?.remove();$(".speedo")?.remove();$(".nav-banner")?.classList.remove("drive");}
        if(watch!==null)navigator.geolocation.clearWatch(watch);
        watch=null;walkFix=null;if(tracking){trackRecorder.stopGuide();if(gl && !driving()){bearing=0;pitch=0;anchor=.44;}}tracking=false;cueText="";walkGuide.reset();
    }
    async function startGuide(){
        if(!itinerary || itinerary.incomplete || (itinerary.approach && !itinerary.accepted))return;
        if(!navigator.geolocation?.watchPosition)return toast("GPS unavailable on this device.");
        if(itinerary.mode==="drive" && trip?.graph)return startDrive();
        stopGuide();
        const id=guideId;
        try{await walkGuide.enable();}catch(_){return toast("Could not start offline voice. Use Steps.");}
        if(id!==guideId)return;
        muted=false;tracking=true;guideService(itinerary);
        let track=walkGuide.tracker(itinerary),lastStatus="",waitingForStart=!!itinerary.trail;
        cueText="Finding your location…";explore();walkGuide.prepare(itinerary.steps,itinerary.mode);if(!waitingForStart && !trackRecorder.native)walkGuide.say("start",itinerary.steps[0]);
        let webFixAt=0;
        // The guidance service has its own GPS, also with the screen locked: its position moves the map when the page's own
        // watch gives none (a phone just unlocked, airplane mode).
        walkFix=m=>{if(id===guideId && m.accuracy<=30 && Date.now()-webFixAt>2500)onFix({coords:{latitude:m.lat,longitude:m.lon,accuracy:m.accuracy??10}});};
        const onFix=pos=>{
            if(id!==guideId)return;
            const {latitude,longitude,accuracy}=pos.coords;
            compass?.fix(pos.coords);
            const p=project(latitude,longitude);
            if(accuracy<=30 && !inside(p) && !itinerary.mode?.match(/drive|bike/)){stopGuide();explore();return toast("Outside this map. Guidance stopped.");}
            if(waitingForStart && accuracy<=30){
                gps=p;fixTime=Date.now();
                const gap=distance(p,from.point);
                if(gap>20){cueText=metres(gap)+" to trail start · Straight line";explore();return;}
                waitingForStart=false;
                if(!muted && !trackRecorder.native)walkGuide.say("start",itinerary.steps[0]);
            }
            const result=track(p,accuracy);
            const say=(...cues)=>{if(!muted && !trackRecorder.native)walkGuide.say(...cues);};
            if(result.status==="pause"||result.status==="uncertain"){
                cueText="Waiting for a reliable position";
                if(result.status==="pause" && lastStatus!=="pause")say("pause");
            }else if(result.status==="lost"){
                const byMode=trip?.footReady && itinerary.mode && (gl || itinerary.mode!=="walk");
                const raw=byMode?modeRouter.route(trip.footReady,itinerary.mode,p,picked.point):!itinerary.trail && api.route(p,itinerary.approach?itinerary.line.at(-1):picked.point);
                const updated=byMode && gl && raw?reachPin(raw,p,picked.point):!byMode && itinerary.unmapped && raw?reachPin(raw.incomplete?api.pathApproach(p,picked.point)||raw:raw,p,picked.point):raw;
                if(updated && !updated.incomplete){
                    if(itinerary.approach)Object.assign(updated,{approach:itinerary.approach,accepted:true});
                    if(itinerary.mode)updated.mode=itinerary.mode;
                    itinerary=updated;if(trip && updated.mode)trip.routes[updated.mode]=updated;track=walkGuide.tracker(updated);guideService(updated);walkGuide.prepare(updated.steps,updated.mode);say("reroute",updated.steps[0]);cueText="Route updated";
                }else{
                    if(lastStatus!=="lost")say("lost");
                    cueText=itinerary.trail?"Off trail · Check your position":"Off route · no connected path nearby";
                    if(itinerary.trail){gps=p;fixTime=Date.now();render();}
                }
            }else if(result.status==="end"){
                stopGuide();say("end");explore();return toast("End of mapped route. Check the destination pin.");
            }else{
                window.mapTimeline?.add(latitude,longitude,{accuracy,mode:itinerary.mode==="bike"?"bike":"walk"});
                gps=p;fixTime=Date.now();center=p.slice();zoom=Math.max(zoom,itinerary.mode==="drive"?.5:1.6);
                // The way ahead points up and the map leans, as on a drive (Google Maps).
                if(gl && Number.isFinite(result.along) && result.along<itinerary.metres-3){
                    const want=pointAt(itinerary,Math.min(itinerary.metres-1,result.along+12)).heading*Math.PI/180,off=Math.atan2(Math.sin(want-bearing),Math.cos(want-bearing));
                    bearing+=Math.abs(off)>.9?off:off*.5;pitch=48;anchor=.62;
                }
                if(lastStatus==="lost")say("onRoute");
                navState=result;
                const step=result.step;
                cueText=metres(Math.max(0,result.remaining))+" · "+(step?step.label+" · "+step.name:"End of mapped route");
                if(result.status==="ahead")say("ahead",step,result.remaining);
                if(result.status==="turn")say("turn",step);
            }
            lastStatus=result.status;
            if(tab==="explore" && $('[data-act="stop-guide"]'))explore();else render();
        };
        watch=navigator.geolocation.watchPosition(pos=>{webFixAt=Date.now();onFix(pos);},error=>{
            if(id!==guideId)return;
            // Only a refused permission ends guidance. A slow fix (a tunnel, a canyon, a locked screen) waits for the next one.
            if(error?.code===1){stopGuide();explore();return toast("Guidance stopped. Allow location access to go on.");}
            cueText="Waiting for GPS…";
            if(tab==="explore" && $('[data-act="stop-guide"]'))explore();else render();
        },
        {enableHighAccuracy:true,maximumAge:0,timeout:20000});
    }
    function history(){
        return JSON.parse(localStorage.getItem(personalKey+".destinations")||"[]");
    }
    function remember(p){
        try{
            const saved=history();
            saved.unshift({name:p.name,kind:p.kind,point:p.point,usedAt:Date.now()});
            localStorage.setItem(personalKey+".destinations",JSON.stringify(saved));
        }catch(_){toast("Device storage is full or unavailable. Destination not saved.");}
    }
    function action(key) {
        if(key!=="mic") stopVoice();
        if(!tracking && key!=="voice-test" && !key.startsWith("play-"))walkGuide.silence();
        if(!["route-gps","get-walk"].includes(key))locationRequest++;
        // An action from the open time bar closes it, as in Google Maps: the open bar covers the car.
        if(key!=="eta-more" && field.classList.contains("eta-open")){field.classList.remove("eta-open");$(".eta-row")?.setAttribute("aria-expanded","false");$(".eta-row")?.setAttribute("aria-label","Show trip options");}
        if(key.startsWith("person-"))return people?.handle(key.slice(7));
        if(/^bm/.test(key))return bookmarkAction(key);
        if(key.startsWith("sos-")){if(key==="sos-open"||key==="sos-position"){tab="people";$("input")?.blur();field.classList.add("people-open");}return sos?.handle(key.slice(4));}
        if(/^(alt-|avoid-|along|alongpick-|send-|rep-yes-|rep-no-)/.test(key) || ["add-stop","report","back-drive","overview","recenter","take-faster","skip-faster","drive-north","drive-settings","retry-drive","arrive-parking","drive-start","drive-notify"].includes(key))return driveAction(key);
        if(key==="close" && field.classList.contains("people-open"))return explore();
        if(key==="close" && ["more","save","layers","depart","list-options"].includes(field.dataset.view)){
            if(field.dataset.view==="list-options")return savedList(marks.lists.findIndex(l=>l.id===markList));
            return explore();
        }
        if(key==="close" && ["you","settings"].includes(field.dataset.view)){tab="explore";return explore();}
        if(key==="close" && field.dataset.view?.startsWith("settings-"))return settingsPanel("");
        if(key==="close" && field.dataset.view==="list")return savedLists();
        if(key==="close" && ["trip","transit"].includes(field.dataset.view))return action("trip-back");
        // During a drive the X of a sheet (search along the route, a report, a card) goes back to the drive.
        if(key==="close" && driving())return driveAction("back-drive");
        if(outside && key==="saved")leaveOverview();
        if(key==="all-maps"){
            const query=(near?.text||$("input").value).replace(/ near me$/i,"");
            near=null;$("input").blur();
            return search(query,true,false,true);
        }
        if(key==="hear-stop")return stopVoice();
        if(/^kind-\d$/.test(key)){const k=kindList[+key.slice(5)];kindPick=kindPick===k?"":k;return resort?.();}
        if(key.startsWith("sort-")){placeSort=key.slice(5);return resort?.();}
        if(near?.places && (key==="near-name" || key==="near-center")){
            $("input").blur();
            return placeResults(near.text,{origin:center,area:true});
        }
        if(key==="near-name" || key==="near-center"){
            $("input").blur();
            return nearbyPlaces(near?.text||$("input").value);
        }
        if(near && key==="near-gps"){
            $("input").blur();
            if(!gps || Date.now()-fixTime>60000)return locate(false,near);
            center=gps.slice();
            return near.places?placeResults(near.text,{origin:gps}):nearbyPlaces(near.text,gps,true);
        }
        if(near && key==="close"){$("input").value="";$("input").blur();return explore();}
        if(key.startsWith("play-")){
            const cue=itinerary?.steps[Number(key.slice(5))];
            if(cue)return walkGuide.enable().then(()=>walkGuide.say("preview",cue)).catch(()=>toast("Audio unavailable."));
        }
        if(/^area-\d+$/.test(key))return chooseArea(areas[Number(key.slice(5))].id);
        if(key.startsWith("other-")){
            const {area,hit}=others[Number(key.slice(6))];
            return chooseArea(area.id,hit);
        }
        if(key.startsWith("region-"))return chooseArea(regionIds[Number(key.slice(7))]);
        if(key.startsWith("pick"))return select(results[+key.slice(4)]);
        if(key.startsWith("typed-"))return select(typedHits[+key.slice(6)]);
        if(key.startsWith("find-")){
            const kind=key.slice(5);
            if(gl && window.placeSearch && !["Trails","Water","Hot springs"].includes(kind)){
                const close=gps && Date.now()-fixTime<=300000 && distance(gps,center)*zoom<width;
                $("input").value=kind==="Food"?"Restaurants":kind;
                return placeResults(kind,close?{origin:gps}:{origin:center,area:true});
            }
            return search(kind);
        }
        if(key.startsWith("hike-"))return hikeAction(key);
        if(key.startsWith("trk-") || key.startsWith("bg-"))return trackAction(key);
        if(key==="gpx-import")return $("#gpx-file").click();
        if(key==="gpx-export")return shownTrack?exportGpx(shownTrack):undefined;
        if(key==="track" || key==="alert-track"){$(".alert").hidden=true;return trackPanel();}
        if(key==="alert-close"){$(".alert").hidden=true;return;}
        if(key==="update-open"){$(".alert").hidden=true;return regions();}
        if(key==="hike")return openHike();
        if(key==="eta-more"){const open=!field.classList.contains("eta-open");field.classList.toggle("eta-open",open);const row=$(".eta-row");row?.setAttribute("aria-expanded",String(open));row?.setAttribute("aria-label",(open?"Hide":"Show")+" trip options");return;}
        if(key.startsWith("when-")){
            const k=key.slice(5),input=$("#when-at");
            if(k==="now"){trip.when=null;return explore();}
            if(k!=="set")return departSheet(k);
            const at=new Date(input?.value||"").getTime();
            if(!Number.isFinite(at))return toast("Choose a date and a time.");
            trip.when={type:input.dataset.type==="arrive"?"arrive":"leave",at};
            if(trip.mode==="transit")trip.transit=undefined;
            return explore();
        }
        if(key.startsWith("stopup-")||key.startsWith("stopdrop-")){
            const i=+key.replace(/^\D+/,"");
            if(key.startsWith("stopup-"))trip.stops.splice(i-1,0,...trip.stops.splice(i,1));else trip.stops.splice(i,1);
            return replanStops();
        }
        if(/^transit-\d+$/.test(key) && trip){trip.transitPick=+key.slice(8);return transitSheet();}
        if(key.startsWith("tlstop-")){const x=timelineDay?.items[+key.slice(7)];return x && select({name:stopNames.get(x.lat.toFixed(4)+x.lon.toFixed(4))||"Stop",kind:"Visit",point:project(x.lat,x.lon)});}
        if(key.startsWith("short-")){const p=shortRows[+key.slice(6)];$("input").value="";return p && select(p);}
        if(key.startsWith("type-"))return setLook({type:key.slice(5)}),layersSheet();
        if(key.startsWith("detail-")){const k=key.slice(7);setLook({details:{[k]:!gl.look.details[k]}});return layersSheet();}
        if(key==="set-home"||key==="set-work"){choosing=key.slice(4);return searchHome();}
        if(key==="home-place"||key==="work-place"){keepStored("map."+key.slice(0,4),fixedPlace(picked));toast((key==="home-place"?"Home":"Work")+" set. It stays on this phone.");return explore();}
        switch(key){
        case "timeline":return timelinePanel(Date.now());
        case "timeline-on":case "timeline-off":mapTimeline.turn(key==="timeline-on");toast(key==="timeline-on"?"Timeline on. It stays on this phone.":"Timeline off.");return timelinePanel();
        case "timeline-before":{const d=new Date(timelineAt);d.setDate(d.getDate()-1);return timelinePanel(d.getTime());}
        case "timeline-after":{const d=new Date(timelineAt);d.setDate(d.getDate()+1);return timelinePanel(d.getTime());}
        case "timeline-erase":if(confirm("Delete this day from this phone?")){mapTimeline.erase(timelineAt);timelinePanel();}return;
        case "timeline-clear":if(confirm("Delete all of your timeline from this phone?")){mapTimeline.clear();timelinePanel();}return;
        case "mode-transit":return trip && !tracking?transitPlan():undefined;
        case "transit-ok":localStorage.setItem("map.transit.ok","yes");return transitPlan();
        case "transit-list":trip.transitPick=null;return transitSheet();
        case "layers":return layersSheet();
        case "help":return panel("Help","","",[["search","Find a place","Type a name, a kind of place or an address in the bar at the top. The microphone listens on this phone."],["directions","Get directions","Open a place and tap Directions. Tap another route on the map to choose it. Add stops puts places on the way."],
            ["navigation","While you drive","Swipe the bar at the bottom up for reports, search along the route and sharing your trip."],["layers","Change the map","Layers has satellite, terrain, traffic and cycling. Turn and tilt with two fingers; the compass turns north up."],
            ["offline_pin","Use it with no network","Menu, Offline maps, Select your own map. Search, directions and voice then work with no signal."],["sos","SOS","Add your contacts first. Then hold SOS for 3 seconds. Practice sends only a test text."]].map(([i,h,t])=>'<details class="fact help"><summary>'+icon(i)+'<span>'+h+'</span>'+icon("expand_more")+'</summary><p>'+t+'</p></details>').join("")+
            (window.moquiIssueReport?.postMessage?button("issue-report","feedback","Report an issue","item line"):""),false,{kind:"help"});
        case "depart":return departSheet();
        case "step-view":return stepView(0);
        case "step-prev":return stepAt?stepView(stepAt-1):(tripView="",explore());
        case "step-next":return stepAt<itinerary.steps.length-1?stepView(stepAt+1):(tripView="",explore());
        case "trip-back":{const back=trip?.to;stopGuide();locationRequest++;itinerary=trip=from=destination=null;tripView="";picked=back||null;if(gl){bearing=pitch=0;}return explore();}
        case "trip-share":{
            const r=itinerary,to=trip.to,[lat,lon]=degrees(to.point);
            return shareText("Route to "+goalName(to),[modeNames[r.mode||trip.mode]+" to "+goalName(to)+": "+duration(seconds(r))+", "+metres(r.metres)+(r.via?" via "+r.via:""),mapLink(lat,lon)].join("\n"));
        }
        case "north":bearing=0;pitch=0;return render();
        case "go":{
            // Directions from here to a place to choose: the search page asks for the destination.
            stopGuide();itinerary=destination=picked=trip=null;
            if(gps && Date.now()-fixTime<300000){from={point:gps.slice(),name:"My location",kind:"GPS"};return explore();}
            choosing="go";searchHome("Choose a destination");return;
        }
        case "search-back":case "search-clear":{
            const typed=$("input").value;$("input").value="";
            if(key==="search-clear" && field.classList.contains("searching")){$("input").focus();return searchHome();}
            $("input").blur();choosing=null;onMap=false;
            if(trip?.adding){trip.adding=false;return explore();}
            if(destination && tripBack){const t=tripBack;tripBack=null;destination=null;trip=t;from=t.from;picked=t.to;itinerary=t.routes[t.mode];return explore();}
            if(from && !itinerary && tripBack){const t=tripBack;tripBack=null;trip=t;picked=t.to;itinerary=t.routes[t.mode];return explore();}
            if(near || field.dataset.view==="place")return action("close");
            destination=from=null;return typed && picked?explore():explore();
        }
        case "pick-on-map":onMap=true;$("input").value="";$("input").blur();
            if(choosing||trip?.adding)return panel(trip?.adding?"Add a stop":"Set "+choosing,"Tap the map",button("search-back","close","Cancel"),"",false,{kind:"on-map"});
            return explore();
        case "use-here":if(!gps)return toast("No position yet.");return select({point:gps.slice(),name:"My location",kind:"GPS"});
        case "clear-recent":if(confirm("Clear the places you used lately from this phone?"))localStorage.removeItem("map.recent");return searchHome();
        case "place-more":return placeMore();
        case "label-place":{
            const goal=picked;
            return askName("Label for "+goal.name,goal.label||"",name=>{
                const f=fixedPlace(goal),labels=stored("map.labels",[]).filter(l=>!(Math.abs(l.lat-f.lat)<1e-5 && Math.abs(l.lon-f.lon)<1e-5));
                const text=String(name||"").replace(/[<>]/g,"").trim().slice(0,60);
                if(text)labels.unshift({...f,label:text});
                keepStored("map.labels",labels.slice(0,200));goal.label=text||undefined;picked=goal;explore();
            },()=>{picked=goal;explore();},"Label");
        }
        case "parking-place":keepStored("map.parking",{...fixedPlace(picked),at:Date.now()});toast("Parking location saved.");return explore();
        case "parking-clear":localStorage.removeItem("map.parking");toast("Parking location cleared.");return explore();
        case "own-map":return frameView();
        case "frame-get":return frameGet();
        case "area-place":if(gl){const p=picked;center=p.point.slice();zoom=p.city?.03:.06;return frameView(p.city?p.name:p.label||p.name==="Dropped pin"?p.near||"":p.name);}{const [lat,lon]=degrees(picked.point);return confirmDownload({lat,lon,name:picked.name,km:6});}
        case "mode-drive":case "mode-walk":case "mode-bike":{
            const m=key.slice(5);
            if(!trip || tracking)return;
            trip.transitPick=null;routeShown="";
            if(!trip.routes[m] && trip.state[m]==="…"){
                trip.want=m;
                for(const b of field.querySelectorAll(".mode"))b.setAttribute("aria-selected",String(b.dataset.act===key));
                return toast("Finding the way…");
            }
            if(!trip.routes[m])return toast(modeNames[m]+": "+(trip.state[m]||"Still planning…"));
            trip.mode=m;itinerary=trip.routes[m];fit([...itinerary.line]);return explore();
        }
        case "trip-swap":{
            if(!trip || tracking)return;
            const a=trip.from,b=trip.to;
            trip=null;itinerary=null;picked=null;from=null;
            destination={...a,name:a.name==="My location"?"My location":a.name};
            return routeFrom({...b});
        }
        case "trip-from":case "trip-to":{
            // Change one end: the other end stays; search or tap the map for the new one (the "Choose" sheets).
            if(!trip || tracking)return;
            const a=trip.from,b=trip.to;
            tripBack=trip;
            trip=null;itinerary=null;picked=null;from=null;$("input").value="";
            if(key==="trip-from"){destination={...b};explore();}
            else{from={...a};explore();}
            return $("input").focus();
        }
        case "trip-stop":
            if(!trip || tracking)return;
            trip.adding=true;$("input").value="";searchHome("Add a stop");return $("input").focus();
        case "retry-section":if(lastJob){const job=lastJob;lastJob=null;return backgroundJob(job);}return regions();
        case "stop-guide":people?.tripEnd?.(false);stopGuide();return explore();
        case "guide":return tripGate(itinerary).then(ok=>{if(ok)return startGuide();});
        case "trip-anyway":if(itinerary)itinerary.checked=true;return startGuide();
        case "trip-get":return tripGet();
        case "compass":return compass?compassView():toast("Compass unavailable.");
        case "compass-pick":compassAim=true;explore();return toast("Tap the map to pick a point for the compass.");
        case "compass-clear":compassTarget=null;return compassView();
        case "trip-save":return (async()=>{
            const route=itinerary;
            if(!route?.line?.length)return;
            try{
                const parts=discovery.tripSections(route.line.map(p=>degrees(p)),discovery.downloadMode(route));
                const installed=new Map((await streetStream.sections()).map(s=>[s.id,s]));
                if(route!==itinerary)return;
                const missing=parts.filter(part=>!streetStream.complete(installed.get(part.id)));
                if(!missing.length)return toast("Area saved. Check directions offline before leaving.");
                return confirmSection(missing,()=>{if(route===itinerary)explore();else regions();});
            }catch(error){toast(error.message);return;}
        })();
        case "search-provider":return setProvider("map.searchProvider","Pelias search receives submitted queries when streaming is on");
        case "speed-provider":return setProvider("map.speedProvider","Traffic service receives the road data release only");
        case "preview-route":if(itinerary && !tracking)journey.preview(field,data,itinerary,picked.name);return;
        case "mute":muted=!muted;if(muted)walkGuide.silence();trackRecorder.mute?.(muted);toast(muted?"Voice off":"Voice on");return explore();
        case "history":return list("Destination history",history());
        case "erase":if(confirm("Clear destination history for this map on this device?"))localStorage.removeItem(personalKey+".destinations");return action("saved");
        case "get-walk":return routeRequest?.();
        case "retry-walk":return retryWalk?.();
        case "abort-walk":routeRequest?.();return action("cancel-start");
        case "use-path":if(itinerary?.approach){itinerary.accepted=true;return explore();}return;
        case "follow-trail":{
            if(!picked || itinerary)return;
            const [route,reverse]=api.trailRoutes(picked,gps && Date.now()-fixTime<=60000?gps:picked.point);
            if(!route)return toast("No continuous walking section here. Choose a trailhead or use Directions.");
            if(reverse){route.reverse=reverse;reverse.reverse=route;}
            return showTrail(route);
        }
        case "reverse-trail":if(!tracking && itinerary?.reverse)showTrail(itinerary.reverse);return;
        case "trailheads":
            if(picked)return list("Trailheads",api.trailheads(picked));
            return;
        case "route-from":
            from=picked;picked=null;$("input").value="";explore();render();return;
        case "directions":
            // From is My location (Google Maps): straight to the route with a fresh fix, no "Choose a start" sheet.
            destination=picked;picked=null;$("input").value="";
            // While a fresh fix comes: the directions are on their way. "Choose a start" only when there is no fix.
            panel("Getting directions","My location → "+destination.name,button("cancel-start","close","Cancel"));return routeGPS();
        case "route-gps":return routeGPS();
        case "cancel-start":{
            locationRequest++;$(".notice").textContent="";
            const shared=destination?.kind==="Last shared position";
            picked=shared?null:destination;destination=null;routeRequest=null;
            if(shared && people)return openAccount();
            return explore();
        }
        case "close":
            if(outside && $(".content h2").textContent==="My location")return panel("Explore","Long-press the map to drop a pin");
            if(field.classList.contains("searching")){
                $("input").blur();$("input").value="";return explore();
            }
            // The preview of the steps closes to the route it belongs to.
            if(field.dataset.view==="step-view" && itinerary){explore();return fitLine([...itinerary.line]);}
        case "clear": $("input").placeholder="Search here";bearing=0;pitch=0;stopGuide();locationRequest++;destination=picked=from=itinerary=trip=null; $("input").value=""; return explore();
        case "explore":return explore();
        case "saved":return savedLists();
        case "people":return openAccount();
        case "voice-model":return voiceModel();
        case "voice-test":
            toast("Preparing a sample direction…");
            return walkGuide.enable().then(()=>walkGuide.say("preview",{cue:"left",name:"Main Street",metres:120}))
                .then(result=>{if(result)toast(result==="generated"?"Playing a spoken turn with the street name":"Playing the short turn cue");})
                .catch(()=>toast("Could not play the sample direction."));
        case "voice-stop":walkGuide.silence();return toast("Playback stopped");
        case "nearby":return nearby();
        case "browse":return browse();
        case "catalog":return loadCatalog().then(root=>sectionMenu(root)).catch(()=>toast("Catalog unavailable."));
        case "catalog-info":return fetch("/shell/start/catalog-notices.txt").then(r=>r.text()).then(text=>panel("Catalog licenses","Organic Maps Project",button("catalog","map","Regions"),"<pre style='white-space:pre-wrap'>"+escape(text)+"</pre>"));
        case "pause-section":return sectionJob?.control.abort();
        case "show-section":return sectionProgress();
        case "resize-section":return confirmDownload(candidate);
        case "plan-center":return planCenter(center);
        case "clear-stream":
            if(stream)stream.clear().then(()=>toast("Browsing cache cleared. Downloads kept."),()=>toast("Could not clear browsing cache."));
            return;
        case "settings":return settingsPanel("");
        case "settings-top":return settingsPanel("");
        case "set-display":case "set-navigation":case "set-privacy":case "set-offline":case "set-services":return settingsPanel(key.slice(4));
        case "keep-tolls":case "keep-highways":case "keep-unpaved":{const o=driveOptions(),k=key.slice(5);o[k]=!o[k];localStorage.setItem("map.drive.avoid",JSON.stringify(o));return settingsPanel();}
        case "theme-auto":case "theme-light":case "theme-dark":localStorage.setItem("map.theme",key.slice(6));applyTheme();render();return settingsPanel();
        case "units-auto":case "units-mi":case "units-km":localStorage.setItem("map.units",key.slice(6));applyTheme();return settingsPanel();
        case "clear-recent-set":if(confirm("Clear the places you used lately from this phone?")){localStorage.removeItem("map.recent");toast("Recent places cleared.");}return;
        case "toggle-traffic":
            localStorage.setItem("map.traffic.share",localStorage.getItem("map.traffic.share")==="on"?"off":"on");return settingsPanel();
        case "toggle-stream":
            streaming=!streaming;moved=streaming;
            if(!streaming){queryController?.abort();clearTraffic(trip);}
            localStorage.setItem("map.stream",streaming?"on":"off");render();return settingsPanel();
        case "size-3":case "size-6":case "size-12":case "size-24":
            return confirmDownload({...candidate,km:Number(key.slice(5))});
        case "get-area":return startDownload();
        case "cancel-download":job?.abort();return regions();
        case "data":return regions().catch(()=>toast("Could not access device storage."));
        case "import":return $("#map-file").click();
        case "starter":return chooseArea("");
        case "utah":case "orem":case "missouri":return chooseArea(key);
        case "remove-region":return removeCurrent().catch(()=>toast("Could not remove the map."));
        case "credits":return (data.region ? Promise.resolve(data.region.credits) : fetch("/shell/start/credits.txt").then(r=>r.text()))
            .then(s=>panel("Map credits",regionName,"","<pre style='white-space:pre-wrap;overflow-wrap:anywhere'>"+escape(s)+"</pre>"));
        case "walk":itinerary=api.route(from.point,picked.point);if(!itinerary)return toast("No connected walk found. Try a nearby entrance.");if(picked.kind!=="Last shared position")remember(picked);fit(itinerary.line);return explore();
        case "steps":if(itinerary?.incomplete)return explore();return panel(({drive:"Driving",bike:"Cycling"}[itinerary.mode]||"Walking")+" directions",metres(itinerary.metres)+" · Tap a step to hear it",button("explore","map","Map","primary"),
            itinerary.steps.map((s,i)=>'<button class="item" data-act="play-'+i+'">'+icon(turnIcons[s.cue]||"straight")+'<span>'+escape(s.label+(s.name?" · "+s.name:""))+
                '<small>'+metres(s.metres)+'</small></span></button>').join(""));
        case "save":{
            if(!picked || picked.kind==="Last shared position")return;
            return saveSheet();
        }
        case "share":{
            if(!outside && (!picked || picked.kind==="Last shared position"))return;
            const [lat,lon]=outside?[outside.latitude,outside.longitude]:degrees(picked.point),title=outside?"My location":picked.label||picked.name;
            return shareText(title,[outside?"":picked.meta||picked.address?picked.name:"",outside?"":placeAddress(picked)||picked.near||(typeof picked.address==="string"?picked.address:""),lat.toFixed(5)+", "+lon.toFixed(5),mapLink(lat,lon)].filter(Boolean).join("\n"));
        }
        case "issue-report":
            if($(".issue-menu"))$(".issue-menu").open=false;
            return window.moquiIssueReport.postMessage("open");
        case "account":return openAccount();
        case "mic":return listen().catch(()=>{stopVoice();toast("Voice input unavailable.");});
        case "gps":return destination?routeGPS():gl && !hikeMode && !planning?locateTap():locate();
        case "plus":case "minus":
            moved=true;
            overview=false;zoom=Math.min(6,Math.max(.000035,zoom*(key==="plus"?1.5:1/1.5)));return render();
        case "home":if(outside){center=project(outside.latitude,outside.longitude);zoom=.003;return render();}home();return action("clear");
        }
    }
    // The signed-in map runs in this same window. Never pass a live position to an external URL.
    window.walkToSharedPoint=({lat,lon,label})=>{
        if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return;
        field.hidden=false;
        stopGuide();leaveOverview();
        const point=project(lat,lon);
        picked=from=destination=itinerary=null;
        const goal={point,name:String(label||"Shared location"),kind:"Last shared position",usedAt:true};
        destination=goal;center=point;explore();routeGPS();
    };
    const people=window.mapPeople?.({field,panel,escape,button,render,toast,
        focus(lat,lon){leaveOverview();center=project(lat,lon);zoom=.38;moved=true;render();},
        directions(lat,lon,label){window.walkToSharedPoint({lat,lon,label});},
        // the map center, for a circle's place or a privacy zone added there
        here(){return center?degrees(center).map(v=>Math.round(v*1e6)/1e6):null;},
        // the drive now, for an ETA share: the destination, the arrival time and the route (at most 400 points)
        tripInfo(){
            if(!drive || !itinerary || !picked)return null;
            const r=itinerary,left=Math.max(0,r.metres-(drive.along||0)),time=left*r.seconds/Math.max(1,r.metres);
            const [lat,lon]=degrees(picked.point),line=r.line||[],step=Math.max(1,Math.ceil(line.length/400));
            return {name:goalName(picked),lat,lon,eta:Date.now()+time*1000,metres:left,
                route:line.filter((_,i)=>i%step===0||i===line.length-1).map(q=>degrees(q).map(v=>Math.round(v*1e5)/1e5))};
        },
        // People's sheet over the drive (choosing who sees the ETA): the drive's own sheet waits, then comes back
        sheet(on){if(!drive)return;drive.sheet=on?"people":null;if(!on)driveView();}
    });
    // SOS (sos.js): the rail's button and People's, with the native hold screen, texts and states (MapSos.kt)
    const sos=window.mapSosPage?.({field,panel,escape,button,render});
    function openAccount(){
        if(!people || !$(".content"))return toast("People is unavailable.");
        tab="people";$("input")?.blur();return people.open();
    }
    function expandResults(open){
        field.classList.toggle("expanded",open);
        const grip=$(".sheet-grip");
        if(!grip)return;
        grip.setAttribute("aria-expanded",String(open));
        grip.setAttribute("aria-label",open?"Show map":"Show list");
        if(field.dataset.view==="idle")field.dataset.sheet=open?"half":"peek";
    }
    // The sheet follows the finger from its grip or its title: up to a page, down to half, and from half down to close
    // the card (Google Maps). A tap on the grip switches.
    function resultsSheet(){
        const grip=$(".sheet-grip"),sheet=$(".panel");
        let start=null,drag=null,held=false;
        const usable=e=>!field.classList.contains("searching") && !["drive","walk"].includes(field.dataset.view) && (e.target===grip || grip.contains(e.target) || e.target.closest(".rowline")) && !e.target.closest(".rowline button");
        // The body of the sheet pulls it too (Google Maps): up while it is half, down from full when its text is at the top.
        const body=e=>gl && e.target.closest(".content") && !e.target.closest(".rowline button,input,textarea,select") && !field.classList.contains("searching") &&
            field.dataset.sheet!=="full" && !["drive","walk","frame"].includes(field.dataset.view);
        const atTop=e=>{for(let el=e.target;el && el!==sheet;el=el.parentElement)if(el.scrollTop>0)return false;return true;};
        const whole=d=>gl && ["depart","layers","more","list-options","save","report","frame"].includes(field.dataset.view) && !field.classList.contains("expanded") && d.all<=d.h+8;
        let pulls=0;
        sheet.addEventListener("touchstart",e=>{pulls=e.touches.length===1?e.touches[0].clientY:0;},{passive:true});
        sheet.addEventListener("touchmove",e=>{
            if(e.cancelable && pulls && start!==null && (drag || (field.classList.contains("expanded") && e.touches[0].clientY-pulls>0 && atTop(e))))e.preventDefault();
        },{passive:false});
        grip.onclick=()=>expandResults(!field.classList.contains("expanded"));
        sheet.addEventListener("pointerdown",e=>{
            if(!usable(e)){
                if(!body(e) || (field.classList.contains("expanded") && !atTop(e)))return;
                start=e.clientY;drag=null;held=true;return;
            }
            held=false;
            start=e.clientY;drag=null;
            try{(e.target.closest(".sheet-grip,.rowline")||grip).setPointerCapture(e.pointerId);}catch(_){}
        });
        sheet.addEventListener("pointermove",e=>{
            if(start===null || (!drag && Math.abs(e.clientY-start)<(held?9:6)))return;
            if(held && !drag){
                if(e.clientY<start && field.classList.contains("expanded")){start=null;return;}   // full: the text scrolls
                try{grip.setPointerCapture(e.pointerId);}catch(_){}
            }
            const content=$(".content");
            if(!drag){drag={h:content.getBoundingClientRect().height,all:content.scrollHeight,y:start,t:performance.now()};field.classList.add("dragging");}
            content.style.height=Math.max(40,Math.min(field.clientHeight-90,whole(drag)?drag.h+12:Infinity,drag.h-(e.clientY-start)))+"px";
            fitSheet();
        });
        const end=e=>{
            if(start===null)return;
            if(held && !drag){start=null;return;}   // a tap on a button of the sheet
            const moved=start-e.clientY,was=field.classList.contains("expanded"),view=field.dataset.view;
            start=null;field.classList.remove("dragging");$(".content").style.height="";
            if(e.type==="pointercancel" || (Math.abs(moved)<=16)){drag=null;return fitSheet();}
            // All of its text shows already: it has no taller form.
            const all=whole(drag);drag=null;
            if(moved>0){if(!all)expandResults(true);}
            else if(was)expandResults(false);
            else if(["place","layers","more","list-options","save","depart","report"].includes(view))action("close");
            // A drag can also emit a click. Consume only that click.
            const suppress=event=>{event.stopImmediatePropagation();};
            sheet.addEventListener("click",suppress,{capture:true,once:true});
            requestAnimationFrame(()=>sheet.removeEventListener("click",suppress,true));
        };
        sheet.addEventListener("pointerup",end);sheet.addEventListener("pointercancel",end);
        window.ResizeObserver && new ResizeObserver(fitSheet).observe(sheet);
    }
    function gestures(canvas){
        const fingers=new Map();
        let tap, span, hold=null, lastTap=null, twist=null, tilt=null, speed=null, flight=0, scrub=null;
        // The map glides on after a quick pan and slows down (the drawn map only).
        const glide=()=>{
            cancelAnimationFrame(flight);
            if(!gl || !speed)return;
            let [vx,vy]=speed,last=performance.now();
            const step=now=>{
                const dt=Math.min(40,now-last);last=now;
                const k=Math.exp(-dt/260);vx*=k;vy*=k;
                if(Math.hypot(vx,vy)<.02)return;
                panBy(vx*dt,vy*dt);moved=true;render();flight=requestAnimationFrame(step);
            };
            flight=requestAnimationFrame(step);
        };
        const panBy=(dx,dy)=>{
            if(!gl){center=center.map((v,i)=>v-(i?dy:dx)/zoom);return;}
            const y0=height*anchor,a=world(width/2,y0),b=world(width/2+dx,y0+dy);
            center=[center[0]+a[0]-b[0],center[1]+a[1]-b[1]];
        };
        // Long-press drops a pin (Google Maps). Android's WebView also sends contextmenu on a long press.
        const dropPin=(x,y)=>{
            clearTimeout(hold);hold=null;tap=null;
            if(hikeMode || planning || tracking)return;
            navigator.vibrate?.(20);
            select({point:world(x,y),name:"Dropped pin",kind:"Coordinates"});
        };
        canvas.oncontextmenu=e=>{e.preventDefault();if(fingers.size<=1)dropPin(e.clientX,e.clientY);};
        // Mouse wheel and double-tap zoom, as on the web map; pinch with two fingers.
        const zoomAt=(x,y,k)=>{
            zoomAbout(x,y,k);
            moved=true;overview=false;bound();render();
        };
        // Scale about a point of the screen. The drawn map moves its camera first, then the point is put back.
        function zoomAbout(x,y,k){
            const before=world(x,y);
            zoom=Math.max(.000035,Math.min(gl?9:6,zoom*k));
            if(gl)place();
            const after=world(x,y);center=center.map((v,i)=>v+before[i]-after[i]);
            if(gl)place();
        }
        function place(){const [latitude,longitude]=degrees(center);gl.camera({latitude,longitude,scale:zoom,bearing,pitch,anchor,width,height});}
        canvas.onwheel=e=>{e.preventDefault();zoomAt(e.clientX,e.clientY,e.deltaY<0?1.5:1/1.5);};
        canvas.ondblclick=e=>{e.preventDefault();zoomAt(e.clientX,e.clientY,2);};
        canvas.onpointerdown=e=>{
            locationRequest++;cancelAnimationFrame(flight);speed=null;
            canvas.setPointerCapture(e.pointerId);fingers.set(e.pointerId,[e.clientX,e.clientY]);
            // The second tap held down and moved: zoom with one finger.
            scrub=gl && fingers.size===1 && lastTap && Date.now()-lastTap.at<300 && distance(lastTap.p,[e.clientX,e.clientY])<40?{y:e.clientY,p:lastTap.p,on:false}:null;
            tap=fingers.size===1?[e.clientX,e.clientY]:null;
            clearTimeout(hold);hold=tap?setTimeout(()=>{if(tap)dropPin(...tap);},550):null;
            if(fingers.size===2){span=distance(...fingers.values());const [a,b]=fingers.values();twist={at:Math.atan2(b[1]-a[1],b[0]-a[0]),on:false};tilt={y:(a[1]+b[1])/2,dy:Math.abs(a[1]-b[1]),span,on:false};scrub=null;}
            // In the hike planner, a finger on a numbered point drags that point instead of the map.
            dragging=null;
            if(hikeMode && fingers.size===1)hike.points.forEach((q,i)=>{
                if(distance(pixel(project(...q)),[e.clientX,e.clientY])<=24)dragging=i;
            });
        };
        canvas.onpointermove=e=>{
            const old=fingers.get(e.pointerId);if(!old)return;
            if(dragging!==null){
                fingers.set(e.pointerId,[e.clientX,e.clientY]);
                if(tap&&distance(tap,[e.clientX,e.clientY])>6)tap=null;
                if(!tap){hike.points[dragging]=degrees(world(e.clientX,e.clientY));render();}
                return;
            }
            if(drive?.follow && fingers.size){drive.follow=false;field.classList.remove("follow");driveView();}
            if(!gl)gesture??={center:center.slice(),zoom};
            if(following && !tap && fingers.size===1)follow("");
            const p=[e.clientX,e.clientY],now=performance.now(); fingers.set(e.pointerId,p);
            if(scrub){
                if(!scrub.on && Math.abs(p[1]-scrub.y)<8)return;
                scrub.on=true;tap=null;clearTimeout(hold);hold=null;
                zoomAbout(...scrub.p,Math.exp((p[1]-old[1])/120));moved=true;overview=false;return render();
            }
            if(tap&&distance(tap,p)>6){tap=null;clearTimeout(hold);hold=null;}
            if(gl && tap)return;
            if(fingers.size===1){
                panBy(p[0]-old[0],p[1]-old[1]);
                const dt=Math.max(1,now-(speed?.t||now-16)),k=.6;
                speed=Object.assign([(speed?.[0]||0)*(1-k)+(p[0]-old[0])/dt*k,(speed?.[1]||0)*(1-k)+(p[1]-old[1])/dt*k],{t:now});
            }
            if(fingers.size===2){
                const [a,b]=fingers.values(), next=distance(a,b);
                const mid=[(a[0]+b[0])/2,(a[1]+b[1])/2];
                if(gl){
                    speed=null;
                    // Both fingers up or down together tilt the map; turning them turns it; a pinch zooms and moves it.
                    const angle=Math.atan2(b[1]-a[1],b[0]-a[0]),turn=Math.atan2(Math.sin(angle-twist.at),Math.cos(angle-twist.at));
                    if(!tilt.on && !twist.on && Math.abs(next-tilt.span)<14 && Math.abs(turn)<.12 && Math.abs(mid[1]-tilt.y)>22 && tilt.dy<90)tilt.on=true;
                    if(tilt.on){pitch=Math.max(0,Math.min(65,pitch-(mid[1]-tilt.y)*.35));tilt.y=mid[1];span=next;moved=true;return render();}
                    const was=[(mid[0]*2-p[0]+old[0])/2,(mid[1]*2-p[1]+old[1])/2];
                    if(!twist.on && Math.abs(turn)>.2){twist.on=true;twist.at=angle;}
                    const keep=world(...was);
                    zoom=Math.max(.000035,Math.min(9,zoom*next/Math.max(span,1)));span=next;
                    if(twist.on){bearing-=Math.atan2(Math.sin(angle-twist.at),Math.cos(angle-twist.at));twist.at=angle;}
                    place();
                    const after=world(...mid);center=center.map((v,i)=>v+keep[i]-after[i]);
                }else{
                    const before=world(...mid);
                    zoom=Math.max(.000035,Math.min(6,zoom*next/Math.max(span,1)));span=next;
                    const after=world(...mid);center=center.map((v,i)=>v+before[i]-after[i]);
                }
            }
            moved=true;overview=false;bound();render();
        };
        function release(e){
            fingers.delete(e.pointerId);
            if(!fingers.size && gesture){gesture=null;render();}
            if(!fingers.size && gl){
                // A small turn or tilt snaps back to north up and flat.
                if(twist?.on && Math.abs(Math.atan2(Math.sin(bearing),Math.cos(bearing)))<.12){bearing=0;render();}
                if(tilt?.on && pitch<8){pitch=0;render();}
                if(speed && performance.now()-speed.t<60 && Math.hypot(...speed)>.15)glide();
                if(!tap)idleMoved();
            }
            if(fingers.size===1){speed=null;twist=tilt=null;}
        }
        canvas.onpointercancel=e=>{release(e);tap=null;clearTimeout(hold);hold=null;};
        canvas.onpointerup=e=>{
            const moving=dragging;dragging=null;
            clearTimeout(hold);hold=null;
            if(scrub?.on){scrub=null;tap=null;return release(e);}
            scrub=null;
            if(tap)lastTap={p:tap,at:Date.now()};
            release(e);
            if(hikeMode && moving!==null && !tap){hikeUpdate();return showHike();}
            if(!tap){if(planning)updateSelection();return;}
            const p=world(...tap),tapPoint=tap;tap=null;
            if(planning){center=p;bound();return updateSelection();}
            if(hikeMode){
                if(moving===null && hike.points.length<50)hike.points.push(degrees(p));
                hikeUpdate();return showHike();
            }
            // A report icon: its card with the type, the age and the confirmations.
            const rep=road.reports.find(r=>reportShown(r.type) && distance(pixel(r.point),tapPoint)<24);
            if(rep && (itinerary?.mode==="drive" || tracking))return reportCard(rep);
            if(!tracking && itinerary?.mode==="drive" && trip?.alternatives?.length>1){
                const tapped=[...tapPoint],tag=trip.alternatives.findIndex(r=>r.tag && tapped[0]>=r.tag[0] && tapped[0]<=r.tag[0]+r.tag[2] && tapped[1]>=r.tag[1] && tapped[1]<=r.tag[1]+r.tag[3]);
                if(tag>=0){trip.choice=tag;itinerary=trip.routes.drive=trip.alternatives[tag];return explore();}
                const pick=trip.alternatives.map((r,i)=>({i,gap:Math.min(...r.line.map(q=>distance(pixel(q),tapped)))})).sort((a,b)=>a.gap-b.gap)[0];
                if(pick && pick.gap<26){trip.choice=pick.i;itinerary=trip.routes.drive=trip.alternatives[pick.i];return explore();}
            }
            if(near){
                const hit=near.groups?.find(g=>distance(g.point,p)<=20/zoom || (gl && Math.abs(g.x-tapPoint[0])<16 && tapPoint[1]>g.y-42 && tapPoint[1]<g.y+6));
                if(hit?.items.length===1)select(hit.items[0]);
                else if(hit){
                    const text=near.text,places=near.places;
                    center=hit.point.slice();zoom=Math.min(6,zoom*3);moved=true;render();
                    if(places)placeResults(text,{origin:center,area:true});else nearbyPlaces(text);
                }
                return;
            }
            // A sheet that asks for a point (a start, a destination, a stop, a compass point): a tap gives it.
            const asking=destination || (from && !itinerary) || trip?.adding || compassAim;
            // The blue dot: My location, with Share, Text my position and Compass.
            if(!asking && gps && !itinerary && distance(pixel(gps),tapPoint)<26)
                return select({point:gps.slice(),name:"My location",kind:"GPS"});
            let found=null,gap=16/zoom;
            if(!outside && inside(p))for(const point of api.points){const d=distance(p,point.point); if(d<gap){found=point;gap=d;}}
            const shown=gl && !tracking?gl.poi(...tapPoint):null;
            if(shown && !(found && gap*zoom<8))return selectShown(shown);
            if(found || asking)return select(found||{point:p,name:"Dropped pin",kind:"Coordinates"});
            // A tap on an empty part of the map closes the card (Google Maps); a long press drops a pin.
            if(picked && !itinerary){picked=null;return explore();}
            if(outside && $(".content h2")?.textContent==="My location")return panel("Explore","Long-press the map to drop a pin");
        };
    }
    function voiceModel(){
        panel("Offline voice","English · Direction clips included",
            button("voice-test","play_arrow","Test directions","primary")+button("voice-stop","stop","Stop"),
            "<p id='model-status' style='white-space:pre-line'></p><p>Tap the microphone to search. Tap a walking step to hear it. Keep the map open during guidance.</p>"+
            (window.localVoice?button("voice-model","refresh","Refresh status","item"):""));
        const bridge=window.localVoice, output=$("#model-status");
        if(!bridge || recorder || !output)return;
        const id=++voiceSeq;
        bridge.onmessage=event=>{
            const reply=JSON.parse(event.data);
            if(reply.id===id && reply.state==="status" && output.isConnected)output.textContent=reply.text;
        };
        bridge.postMessage("status:"+id);
    }
    let candidate,job,transfer="";
    function nearby(){
        if(job)return downloadStatus();
        const point=outside?[outside.latitude,outside.longitude]:gps?degrees(gps):null;
        const here=([lat,lon])=>offer({lat,lon,name:"Near "+lat.toFixed(3)+", "+lon.toFixed(3)});
        if(point)return here(point);
        if(!navigator.geolocation)return toast("Location unavailable. Search for a city instead.");
        const request=++locationRequest;
        toast("Finding your position…");
        navigator.geolocation.getCurrentPosition(pos=>{
            if(request===locationRequest)here([pos.coords.latitude,pos.coords.longitude]);
        },()=>{if(request===locationRequest)toast("Location unavailable. Search for a city instead.");},
            {enableHighAccuracy:true,timeout:15000,maximumAge:0});
    }
    let catalog,sectionJob;
    const transferPort=window.mapTransfer;
    // "Preparing…" lasts until the service answers. Without an answer the job ends with a message and Retry.
    function backgroundJob(payload){
        if(!sectionJob){
            const job=sectionJob={status:"Preparing…",payload,control:{abort:()=>transferPort.postMessage("pause")}};
            transferPort.postMessage(JSON.stringify(payload));
            setTimeout(()=>{
                if(sectionJob!==job || job.status!=="Preparing…")return;
                sectionJob=null;
                try{transferPort.postMessage("pause");}catch(_){}
                const shown=$('[data-act="pause-section"]');
                if(shown)panel("Download did not start","The background download did not answer in 20 seconds. Check the connection and storage, then retry.",
                    button("retry-section","refresh","Retry","primary")+button("data","map","Maps"));
                else toast("Download did not start. Open Maps to retry.");
                lastJob=payload;
            },window.mapPrepareLimit||20000);
        }
        sectionProgress();
    }
    let lastJob=null;
    function connectTransfers(){
        if(!transferPort)return;
        transferPort.onmessage=event=>{
            const update=JSON.parse(event.data);
            const visible=$('[data-act="pause-section"]');
            if(update.state==="running"){
                sectionJob={status:update.label,control:{abort:()=>transferPort.postMessage("pause")}};
                if(visible)$(".content small").textContent=update.label;
                const row=$('[data-act="show-section"]');
                if(row)row.textContent=update.label;
            }else if(sectionJob){
                sectionJob=null;
                if(update.state==="done"){hoursWait=0;hoursSweep();}
                // a download from the trip check: back to the route, which checks again at Start
                if(tripMissing?.waiting && tripMissing.route===itinerary){tripMissing.waiting=false;if(visible)explore();}
                else if(visible || $('[data-act="show-section"]'))regions();
                toast(update.label||"Check downloads in Maps.");
            }
        };
        transferPort.postMessage("status");
        document.addEventListener("visibilitychange",()=>{if(!document.hidden)transferPort.postMessage("status");});
    }
    const sectionLeaves=node=>node.children?node.children.flatMap(sectionLeaves):[node];
    function sectionRow(label,detail,run){
        const row=document.createElement("button");
        row.className="item";
        row.innerHTML=icon("map")+'<span>'+escape(label)+'<small>'+escape(detail)+'</small></span>';
        row.onclick=run;
        return row;
    }
    const attribution=()=>'<small>© OpenStreetMap contributors · Organic Maps Project</small>'+button("catalog-info","info","Catalog licenses");
    function openSection(item,stored=true){
        const [w,s,e,n]=item.bounds;
        center=project((s+n)/2,(w+e)/2);
        zoom=Math.max(.000035,Math.min(.3,width*.8/((e-w)*111320),height*.4/((n-s)*111110)));
        moved=true;overview=false;outside=null;field.classList.remove("overview");
        picked=from=itinerary=destination=null;stopGuide();$("input").value="";
        panel(item.name,stored?"Stored on this device":"Show on map",button("data","map","Maps"));
        render();
    }
    async function sectionMenu(node,path=[]){
        const parts=sectionLeaves(node),parent=path.at(-1);
        const up=()=>parent?sectionMenu(parent,path.slice(0,-1)):browse();
        const names=[...path,node].map(n=>n.name).filter(n=>n!=="World");
        const label=names.slice(-2).join(" · ");
        const installed=await streetStream.sections();
        const byId=new Map(installed.map(s=>[s.id,s]));
        const done=p=>streetStream.complete(byId.get(p.id));
        const mapOnly=p=>{const a=byId.get(p.id);return a && a.release===areaDownload.release && a.done===a.total && !a.dem;};
        const all=parts.every(done);
        const old=p=>streetStream.outdated(byId.get(p.id));
        const state=p=>byId.get(p.id)?.update?"Update paused · Resume":old(p)?"Out of date · Update":done(p)?"Downloaded":mapOnly(p)?"Downloaded · Add elevation":byId.has(p.id)?"Paused · Resume":"Download";
        panel(node.name,node===catalog?"Choose a country or region":names.slice(0,-1).join(" · ")||"Offline region","",
            '<div id="region-list"></div>'+attribution());
        const list=$("#region-list");
        if(parent)list.append(sectionRow("Back",parent.name,up));
        const stale=parts.filter(old).map(p=>byId.get(p.id));
        if(stale.length)list.append(updateRow(stale));
        if(node!==catalog && (!node.children || node.children.every(n=>!n.children))){
            const action=all?"Open "+node.name:node.children?"Download all of "+node.name:state(node)+" · "+node.name;
            list.append(sectionRow(action,parts.length+" section"+(parts.length===1?"":"s")+" · Map, places and addresses",()=>{
                if(all)return openSection({name:node.name,bounds:[Math.min(...parts.map(p=>p.bounds[0])),Math.min(...parts.map(p=>p.bounds[1])),Math.max(...parts.map(p=>p.bounds[2])),Math.max(...parts.map(p=>p.bounds[3]))]});
                const pending=parts.filter(p=>!done(p)).map(p=>({...p,name:node.children?node.name+" · "+p.name:label}));
                confirmSection(pending,()=>sectionMenu(node,path));
            }));
            const one=byId.get(node.id);
            if(gl && !node.children && one && done(node)){
                $(".content .rowline small").textContent=((one.bytes+(one.dem?.bytes||0))/1048576).toFixed(1)+" MB · Map data "+releaseDate(one.release)+(one.updatedAt?" · Saved "+dayName(one.updatedAt).toLowerCase():"");
                list.append(sectionRow("Update",old(node)?"New map data: "+releaseDate(areaDownload.release):"This map has the newest data",()=>old(node)?installSections([{id:one.id,name:one.name,bounds:one.bounds,elevation:one.elevation}],()=>sectionMenu(node,path)):toast("Up to date. New map data comes about once a month.")));
            }
            if(!node.children && byId.has(node.id))list.append(sectionRow("Remove download",label,async()=>{
                if(sectionJob){toast("Wait for the current download to end or pause it first.");return;}
                if(!confirm("Remove "+label+" from this device?"))return;
                panel(node.name,"Removing "+label+"…","",'<p role="status">Removing the map from this device…</p>');
                try{await streetStream.removeSection(node.id);toast("Removed "+label+".");}
                catch(error){console.warn("Remove section failed",error);toast("Could not remove "+label+". Try again.");}
                sectionMenu(node,path);
            }));
        }
        for(const child of node.children||[])list.append(sectionRow(child.name,child.children?child.children.length+" areas":state(child),
            ()=>sectionMenu(child,[...path,node])));
    }
    // The download names its elevation size before it starts. The size comes from the source file headers.
    // Before Start (plans/plan.md 2.5): the parts of the route with no downloaded map, or no elevation on a hike
    // (tripcheck.js), and all of them in one tap. Start anyway goes on as before; a checked route is not asked again.
    let tripMissing=null;
    async function tripCheckRoute(route){
        const line=route.line.map(p=>degrees(p)),mode=discovery.downloadMode(route);
        const parts=discovery.tripSections(line,mode);
        const sections=(await streetStream.sections()).map(s=>({bounds:s.bounds,elevation:s.elevation,complete:streetStream.complete(s)}));
        return tripCheck.check({line,parts,sections,areas:bundled.map(a=>a.bounds),elevation:mode==="hike",
            height:(lat,lon)=>window.terrain?.height?.(lat,lon)??null});
    }
    async function tripGate(route){
        if(!route?.line?.length || route.checked || !window.tripCheck || !window.streetStream || tracking)return true;
        let result=null,problem="";
        try{result=await tripCheckRoute(route);}catch(error){problem=String(error?.message||error).slice(0,200);}
        if(route!==itinerary)return false;
        if(result?.ok){route.checked=true;return true;}
        // A drive with the network and streaming on starts at once, as in Google Maps: the route and its voice are
        // already on the phone, and the map streams on the way. A walk or a hike keeps the check (no signal there).
        // A walk or a ride on streets starts at once too; with 400 m or more on trails it asks first.
        const trail=(route.parts||[]).reduce((n,p)=>n+(["path","track","bridleway"].includes(p.edge?.cls)?p.length:0),0);
        if(result && (route.mode==="drive" || gl && route.parts && trail<400) && streaming && navigator.onLine!==false){
            route.checked=true;
            setTimeout(()=>toast("Not downloaded: the map streams on the way."),1500);
            return true;
        }
        tripMissing={route,result,waiting:false};
        const back=button("explore","arrow_back","Back");
        if(!result){
            panel("Downloads not checked",problem,button("trip-anyway","navigation","Start anyway","primary")+back,
                "<p>MR Map could not check this route against your downloads. Download its area in Maps before you go.</p>");
            return false;
        }
        const size=result.download.reduce((n,p)=>n+streetStream.ranges(p.bounds).reduce((t,b)=>t+b.count,0),0);
        panel("Not downloaded here",result.download.length+" part"+(result.download.length===1?"":"s")+" to download · about "+size.toLocaleString()+" tiles",
            button("trip-get","download","Download missing parts","primary")+button("trip-anyway","navigation","Start anyway")+back,
            tripCheck.words(result,metres).map(t=>"<p>"+escape(t)+"</p>").join("")+
            '<ul class="trip-missing">'+result.download.slice(0,8).map(p=>"<li>"+escape(p.name+(result.map.includes(p)?" · map":"")+(result.elevation.includes(p)?" · elevation":""))+"</li>").join("")+
            (result.download.length>8?"<li>"+(result.download.length-8)+" more</li>":"")+"</ul>"+
            "<p>Use Wi-Fi. The download goes on in the background.</p>");
        return false;
    }
    function tripGet(){
        const m=tripMissing;
        if(!m?.result || m.route!==itinerary)return explore();
        m.waiting=true;
        return installSections(m.result.download,()=>{if(m.route===itinerary)explore();else regions();});
    }
    // "2026-11-18.0" as "Nov 2026".
    const releaseDate=r=>{const m=/^(\d{4})-(\d{2})/.exec(r||"");return m?new Date(+m[1],+m[2]-1,1).toLocaleDateString([],{month:"short",year:"numeric"}):"unknown";};
    function updateRow(old){
        const row=sectionRow("Update "+old.length+" map"+(old.length===1?"":"s"),"Map data "+releaseDate(old[0].release)+" → "+releaseDate(areaDownload.release)+
            " · Your maps stay until the update is in · Use Wi-Fi",()=>installSections(old.map(x=>({id:x.id,name:x.name,bounds:x.bounds,elevation:x.elevation})),regions));
        row.dataset.act="update-maps";
        return row;
    }
    // Once per catalog release, at start: downloaded maps from an older release are out of date.
    async function updateNotice(){
        if(!stream || localStorage.getItem("map.update.noticed")===areaDownload.release)return;
        let old=[];
        try{old=(await streetStream.sections()).filter(streetStream.outdated);}catch(_){return;}
        if(!old.length)return;
        const box=$(".alert");
        if(!box)return;
        box.innerHTML='<p>'+escape(old.length+" downloaded map"+(old.length===1?" is":"s are")+" out of date (map data "+releaseDate(old[0].release)+"). They work until you update them.")+'</p>'+
            button("update-open","download","Update maps","primary")+button("alert-close","close","Not now");
        box.hidden=false;
        localStorage.setItem("map.update.noticed",areaDownload.release);
    }
    function confirmSection(parts,back){
        const total=parts.reduce((n,p)=>n+streetStream.ranges(p.bounds).reduce((s,b)=>s+b.count,0),0);
        panel("Download offline",parts.length>3?parts.length+" route sections":parts.map(p=>p.name).join(", "),"",
            "<p>Map: "+total.toLocaleString()+" tiles before reuse. Large regions can take several GB. Use Wi-Fi.</p>"+
            '<p id="dem-size">Elevation (Copernicus GLO-30, about 30 m): checking size…</p>'+
            "<p>Includes roads, places, addresses, contour lines and climb. Download a walking section separately for turn-by-turn routes.</p>"+
            '<div id="section-actions"></div>');
        const actions=$("#section-actions"),note=$("#dem-size");
        const start=sectionRow("Download",parts.length+" section"+(parts.length===1?"":"s")+" · Checking size…",()=>installSections(parts,back));
        start.disabled=true;
        actions.append(start,sectionRow("Cancel","Return to list",back));
        const read=window.mapReader?.();
        const ready=text=>{if(!note.isConnected)return;note.textContent=text;start.disabled=false;
            start.querySelector("small").textContent=parts.length+" section"+(parts.length===1?"":"s");};
        if(parts.every(p=>p.elevation===false))return ready("Roads, places and addresses. Elevation skipped for driving.");
        if(!read)return ready("Elevation size unknown on this device.");
        let wait;
        Promise.race([Promise.all(parts.map(p=>streetStream.elevationPlan(p.bounds,read))),
            new Promise((_,reject)=>{wait=setTimeout(()=>reject(Error("timeout")),window.mapSearchLimit||15000);})])
            .then(plans=>{
                const bytes=plans.reduce((n,p)=>n+p.bytes,0);
                ready("Elevation (Copernicus GLO-30, about 30 m): "+(bytes?(bytes/1048576).toFixed(bytes<1048576*10?1:0)+" MB":"none here (open sea)")+
                    ". Saved after the map tiles, shared with regions that touch.");
            })
            .catch(()=>ready("Elevation size unknown: the source did not answer. The download checks it again before the elevation part."))
            .finally(()=>clearTimeout(wait));
    }
    function sectionProgress(){
        if(!sectionJob)return regions();
        const starting=sectionJob.status==="Preparing…";
        panel("Downloading offline",starting?"Starting the background download…":sectionJob.status,"",
            (transferPort?"<p>The download goes on in the background. You can leave the app or lock the phone. Pause and resume it here.</p>":
                "<p>This device cannot download in the background. Keep this window open during the transfer.</p>")+button("pause-section","pause","Pause"));
    }
    async function installSections(parts,back){
        if(sectionJob)return sectionProgress();
        const control=new AbortController();
        if(transferPort)return backgroundJob({parts});
        const task=sectionJob={control,status:"Preparing…"};
        sectionProgress();
        try{
            for(const part of parts){
                if(control.signal.aborted)break;
                task.status=part.name;
                await streetStream.install(part,window.mapReader?.(),s=>{
                    task.status=part.name+" · "+streetStream.describe(s).label;
                    if($('[data-act="pause-section"]'))$(".content small").textContent=task.status;
                },control.signal);
            }
            if($('[data-act="pause-section"]'))back();
            toast(control.signal.aborted?"Download paused":"Region available offline");
            if(!control.signal.aborted){hoursWait=0;hoursSweep();}
        }catch(e){
            if($('[data-act="pause-section"]'))back();
            toast("Download paused. Check storage and connection, then resume.");
        }finally{sectionJob=null;}
    }
    async function loadCatalog(){
        catalog??=await (await fetch("/shell/start/catalog.json")).json();
        return catalog;
    }
    function catalogMatches(q,root=catalog,path=[]){
        if(!root)return [];
        const matches=[];
        for(const node of root.children||[]){
            const next=[...path,root];
            if(localMap.fold(node.name).startsWith(localMap.fold(q)))matches.push({node,path:next});
            else if(node.children)matches.push(...catalogMatches(q,node,next));
        }
        return matches.slice(0,12);
    }
    async function browse(){
        if(job)return downloadStatus();
        panel("Download a map","Choose a region, city or coordinates.","",
            '<input id="city" type="search" placeholder="State, country, city or coordinates" aria-label="City or coordinates">'+
            '<div id="towns"></div>'+button("catalog","public","All countries and regions")+button("nearby","my_location","Use my location"));
        const input=$("#city"),target=$("#towns");
        input.focus();
        if(stream)loadCatalog().then(()=>{if(input.isConnected)input.oninput?.();}).catch(()=>{});
        try{await locationOverview.load();}catch(_){target.textContent="City list unavailable. Enter coordinates.";}
        if(!input.isConnected)return;
        input.oninput=()=>{
            const q=input.value.trim();
            target.replaceChildren();
            if(q.length<2)return;
            const pair=/^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/.exec(q);
            const choices=pair?[{name:q,lat:+pair[1],lon:+pair[2]}]:locationOverview.cities(q);
            const named=catalogMatches(q);
            for(const {node,path} of named)target.append(sectionRow(node.name,path.slice(1).map(n=>n.name).join(" · ")||"Region",()=>sectionMenu(node,path)));
            for(const choice of choices){
                const row=document.createElement("button");
                row.className="item";row.textContent=choice.name;
                row.onclick=()=>offer(choice);
                target.append(row);
            }
            if(!choices.length && !named.length)target.textContent="City not listed. Try coordinates or use your location.";
        };
        input.oninput();
    }
    async function offer(place){
        $(".notice").textContent="";
        if(job)return downloadStatus();
        try{areaDownload.create(place.name,place.lat,place.lon);}
        catch(err){return toast(err.message);}
        const ticket=locationRequest;
        let saved=[];
        try{saved=await regionFiles.list();}catch(_){return toast("Device storage unavailable.");}
        if(ticket!==locationRequest||job)return;
        const existing=saved.find(key=>{
            const [w,s,e,n]=JSON.parse(key);
            return place.lon>=w && place.lon<=e && place.lat>=s && place.lat<=n;
        });

        candidate=place;
        if(existing){
            panel("Already covered","An installed map includes this location.",
                button("reuse","map","Open map","primary")+button("new-center","download","Download new area"));
            $('[data-act="reuse"]').onclick=()=>chooseArea(existing);
            $('[data-act="new-center"]').onclick=()=>confirmDownload(place);
            return;
        }
        confirmDownload(place);
    }
    // "Select your own map" (Google Maps: Download this map?): a frame on the map, which moves under it, the size of the
    // download, Cancel and Download. Without the drawn map the square of confirmDownload does this job.
    let framed=null,frameTimer=0;
    function frameBox(){
        const top=(parseFloat(field.style.getPropertyValue("--safe"))||0)+76,sheet=$(".panel").getBoundingClientRect().top-field.getBoundingClientRect().top;
        return [20,top,width-20,Math.max(top+120,sheet-22)];
    }
    function frameView(name=""){
        if(sectionJob)return sectionProgress();
        follow(null);bearing=0;pitch=0;overview=false;
        zoom=Math.max(.008,Math.min(zoom,.09));
        framed={name,bounds:null,tiles:0,key:"",sizes:new Map()};
        panel("Download this map?","Move the map to choose the area","",'<p id="frame-size" role="status">Working out the size…</p><div class="sheet-end">'+
            button("data","close","Cancel")+button("frame-get","download","Download","primary")+'</div>',false,{kind:"frame",noClose:true});
        render();frameSize();
    }
    // The size: some tiles of the frame are read and packed as the download packs them, then taken for all of them.
    function frameSize(){
        clearTimeout(frameTimer);
        frameTimer=setTimeout(async()=>{
            const f=framed;
            if(!f || field.dataset.view!=="frame")return;
            const [x0,y0,x1,y1]=frameBox(),[n,w]=degrees(world(x0,y0)),[s,e]=degrees(world(x1,y1)),bounds=[w,s,e,n].map(v=>+v.toFixed(5)),key=bounds.join();
            if(f.key===key)return;
            f.key=key;f.bounds=bounds;
            const out=$("#frame-size"),go=$('[data-act="frame-get"]'),wide=(e-w)*111.32*Math.cos((n+s)/2*Math.PI/180),high=(n-s)*111.1;
            if(!out)return;
            const big=wide*high>4000;
            go.disabled=big;
            if(big){out.textContent="This area is too large. Zoom in.";return;}
            out.textContent="Working out the size…";
            const ranges=streetStream.ranges(bounds),read=window.mapReader?.();let bytes=0;
            // The wide zooms are about 5 MB for any area. The rest: five tiles of each kind, spread over the frame.
            bytes=5*1048576;
            await Promise.all([...ranges.filter(r=>r.z>=12).map(async r=>{
                const high=r.count/r.width,some=[[.5,.5],[.25,.3],[.75,.7],[.7,.25],[.3,.75]].map(([u,v])=>[r.l+Math.floor(r.width*u),r.t+Math.floor(high*v)]);
                const sizes=await Promise.all(some.map(async([x,y])=>{
                    const id=[r.theme,r.z,x,y].join("/");
                    if(!f.sizes.has(id))f.sizes.set(id,await within(streetStream.packedSize(r.theme,r.z,x,y,read),9000).catch(()=>null)??60000);
                    return f.sizes.get(id);
                }));
                bytes+=sizes.reduce((a,b)=>a+b,0)/sizes.length*r.count;
            }),within(streetStream.elevationPlan(bounds,read),9000).then(p=>{bytes+=p?.bytes||0;}).catch(()=>{})]);
            if(framed!==f || f.key!==key || !out.isConnected)return;
            const mb=bytes/1048576;f.wide=wide;
            out.textContent="About "+(mb<10?mb.toFixed(0)||1:Math.round(mb/5)*5)+" MB · "+metres(wide*1000)+" × "+metres(high*1000)+(navigator.onLine===false?" · No network":"");
        },350);
    }
    const cityName=c=>String(c.find((v,i)=>i>1 && typeof v==="string" && /[a-z]{2}/i.test(v))||"").split(", ")[0];
    async function frameGet(){
        const f=framed;
        if(!f?.bounds)return;
        const [w,s,e,n]=f.bounds;let name=f.name;
        if(!name)try{
            await locationOverview.load();
            const at=[(s+n)/2,(w+e)/2],gap=c=>Math.hypot(c[1]-at[0],(c[0]-at[1])*Math.cos(at[0]*Math.PI/180));
            const near=locationOverview.within([w-.15,s-.15,e+.15,n+.15]).sort((a,b)=>gap(a)-gap(b))[0];
            name=near?cityName(near):"";
            if(!name)name=at.map(v=>v.toFixed(2)).join(", ");
        }catch(_){}
        framed=null;render();
        const lists=await streetStream.sections().catch(()=>[]);
        const ownId="own-"+[w,s,e,n].map(v=>v.toFixed(3)).join("_"),again=lists.find(x=>x.id===ownId);
        let title=again?.name||name||"My map",k=2;while(!again && lists.some(x=>x.name===title))title=(name||"My map")+" "+k++;
        return installSections([{id:ownId,name:title,bounds:f.bounds,elevation:f.wide<=40}],regions);
    }
    function planCenter(p){
        if(job)return downloadStatus();
        const [lat,lon]=degrees(p);
        return confirmDownload({lat,lon,name:"Map section",km:zoom<.012?24:zoom<.03?12:zoom<.08?6:3});
    }
    function updateSelection(){
        const [lat,lon]=degrees(center);
        if(Math.abs(lat-candidate.lat)>.00001 || Math.abs(lon-candidate.lon)>.00001){
            candidate={...candidate,name:"Map section",lat,lon};
            $(".content h2").textContent=candidate.name;
        }
        $(".content small").textContent=candidate.km+" × "+candidate.km+" km · "+lat.toFixed(4)+", "+lon.toFixed(4);
        render();
    }
    function confirmDownload(place){
        candidate={km:3,...place};
        panel(place.name,"",button("get-area","download","Download","primary")+button("browse","search","Change area"),
            '<div class="radii">'+[3,6,12,24].map(k=>'<button data-act="size-'+k+'" aria-pressed="'+(k===candidate.km)+'">'+k+' km</button>').join("")+'</div>'+
            "<p>Pan to position the square. Save streets, walking routes, places and addresses where available.</p>"+
            "<p>Use Wi-Fi. Transfers can exceed 100 MB. Overture and AWS receive map file requests for this area.</p>");
        planning=true;field.classList.add("planning");moved=true;center=project(place.lat,place.lon);
        zoom=Math.max(.001,Math.min(width*.72,height*.31)/(candidate.km*1000));
        updateSelection();
    }
    function downloadStatus(){
        panel("Downloading map",candidate.name,button("cancel-download","close","Cancel download"),
            '<progress aria-label="Download in progress"></progress><p id="transfer">'+escape(transfer)+'</p>');
    }
    async function startDownload(){
        if(job)return downloadStatus();
        tel()?.start(TASK_DOWNLOAD_REGION);
        tel()?.pointer(TASK_DOWNLOAD_REGION);
        tel()?.waitStart(TASK_DOWNLOAD_REGION);
        const controller=new AbortController();
        job=controller;transfer="Connecting to Overture…";downloadStatus();
        try{
            const bounds=areaDownload.create(candidate.name,candidate.lat,candidate.lon,candidate.km).pack.region.bounds;
            const savedId=JSON.stringify(bounds);
            const covering=(await regionFiles.list()).find(key=>{
                const [w,s,e,n]=JSON.parse(key);
                return w<=bounds[0] && s<=bounds[1] && e>=bounds[2] && n>=bounds[3];
            });
            if(covering || await regionFiles.read(savedId)){
                if(!controller.signal.aborted){
                    await openRegion(covering||savedId);
                    tel()?.waitEnd(TASK_DOWNLOAD_REGION);
                    tel()?.step(TASK_DOWNLOAD_REGION);
                    tel()?.end(TASK_DOWNLOAD_REGION,"ok");
                }
                return;
            }
            if(controller.signal.aborted){tel()?.end(TASK_DOWNLOAD_REGION,"cancelled");return;}
            const sectionName=candidate.name==="Map section" ? candidate.lat.toFixed(3)+", "+candidate.lon.toFixed(3) : candidate.name;
            if(transferPort)return backgroundJob({area:{lat:candidate.lat,lon:candidate.lon,km:candidate.km,
                name:sectionName.slice(0,66)+" · "+candidate.km+" km"}});
            const pack=await areaDownload.download({...candidate,name:sectionName.slice(0,66)+" · "+candidate.km+" km",signal:controller.signal,progress:(stage,count)=>{
                transfer=stage+" · "+(count/1048576).toFixed(1)+" MB received";
                if($("#transfer"))$("#transfer").textContent=transfer;
            }});
            if(controller.signal.aborted){tel()?.end(TASK_DOWNLOAD_REGION,"cancelled");return;}
            const file=new File([JSON.stringify(pack)],"area.json");
            if(file.size>32*1024*1024)throw Error("This section exceeds 32 MB. Choose a smaller square.");
            const id=await regionFiles.install(file);
            if(!regionIds.includes(id))regionIds.push(id);
            hoursWait=0;hoursSweep();
            tel()?.waitEnd(TASK_DOWNLOAD_REGION);
            tel()?.step(TASK_DOWNLOAD_REGION);
            tel()?.end(TASK_DOWNLOAD_REGION,"ok");
            if($("#transfer") && !controller.signal.aborted){
                const here=outside?[outside.latitude,outside.longitude]:gps?degrees(gps):null;
                if(!await openRegion(id))return;
                if(here && inside(project(...here))){
                    gps=project(...here);center=gps.slice();render();
                }
                toast("Available offline · "+pack.places.length+" searchable places and addresses");
            }else toast("Map saved. Open it in Maps.");
        }catch(error){
            if(controller.signal.aborted){
                tel()?.end(TASK_DOWNLOAD_REGION,"cancelled");
            }else{
                const reason=tel()?.downloadFailureReason(error)||"download_failed";
                tel()?.end(TASK_DOWNLOAD_REGION,"failed",reason);
                if($("#transfer"))panel("Download failed",String(error.message||error).slice(0,200),
                    button("get-area","refresh","Retry","primary")+button("resize-section","crop_free","Resize section")+button("data","map","Offline maps"));
                else toast("Map download failed. Your previous maps are unchanged.");
            }
        }finally{job=null;}
    }
    // "On this map": the catalog region of the area shown, the part of the map above the sheet. It follows the map
    // when it moves. Region boxes overlap, so the smallest box that holds the point names it.
    let suggestedAt="";
    function shownPoint(){
        const sheet=$(".content")?.getBoundingClientRect?.(),top=field.getBoundingClientRect().top;
        const bottom=sheet && sheet.top>top+80 && sheet.top-top<height?sheet.top-top:height;
        return degrees(world(width/2,bottom/2));
    }
    function suggestRegion(){
        const out=$("#suggested");
        if(!out)return;
        const [lat,lon]=shownPoint();
        const key=lat.toFixed(2)+","+lon.toFixed(2);
        if(key===suggestedAt)return;
        suggestedAt=key;
        loadCatalog().then(root=>{
            if(!out.isConnected || suggestedAt!==key)return;
            const choices=[];
            const area=b=>(b[2]-b[0])*(b[3]-b[1]);
            function visit(node,path){
                if(node.children)for(const child of node.children)visit(child,[...path,node]);
                else{
                    const [w,s,e,n]=node.bounds;
                    if(lon>=w && lon<=e && lat>=s && lat<=n)choices.push({node,path});
                }
            }
            visit(root,[]);
            choices.sort((a,b)=>area(a.node.bounds)-area(b.node.bounds));
            const seen=new Set();
            out.replaceChildren();
            for(const {node,path} of choices){
                const group=path.length>1?path.at(-1):node;
                if(seen.has(group))continue;
                seen.add(group);
                out.append(sectionRow(group.name,"On this map · "+(group===node?"Download":node.name),
                    ()=>sectionMenu(group,group===node?path:path.slice(0,-1))));
            }
        }).catch(()=>{});
    }
    async function regions(){
        tab="explore";framed=null;render();
        panel("Offline maps",job?transfer:"Choose a country, region or city","",
            (gl && stream?button("own-map","crop_free","Select your own map","item own-map"):"")+'<div id="installed-first"></div>'+
            '<input type="search" id="region-query" placeholder="Search countries, regions and cities" aria-label="Search countries, regions and cities">'+
            '<div id="region-options"></div><div id="suggested"></div>'+
            (sectionJob?button("show-section","download",sectionJob.status):button("catalog","public","Countries and regions","item"))+
            (gl?'<details><summary>'+icon("tune")+'More map files</summary>':"")+
            '<details><summary>Walking sections</summary>'+
            button("browse","search",job?"View download":"City or coordinates")+button("nearby","my_location","Near me")+
            button("plan-center","crop_free","Download walking section","item")+"</details>"+
            '<div id="installed"></div>'+
            (activeId.startsWith("[")?button("remove-region","delete","Remove current map"):"")+
            '<details><summary>Included sample maps</summary><div id="samples"></div></details>'+
            '<input id="map-file" type="file" accept=".json,application/json" hidden>'+button("import","file_open","Import file","item")+(gl?"</details>":"")+button("settings","settings","Settings","item"));
        // Drawn map: the downloads come first, under the button for a new one.
        const target=gl?$("#installed-first"):$("#installed"),trips=[];
        const input=$("#region-query"),matches=$("#region-options");
        input.oninput=async()=>{
            matches.replaceChildren();
            const text=input.value.trim();
            if(text.length<2)return;
            try{
                const tree=await loadCatalog();
                await locationOverview.load();
                if(!input.isConnected || input.value.trim()!==text)return;
                for(const {node,path} of catalogMatches(text,tree))matches.append(sectionRow(node.name,
                    path.slice(1).map(n=>n.name).join(" · ")||"Country or region",()=>sectionMenu(node,path)));
                for(const city of locationOverview.cities(text).slice(0,6))matches.append(sectionRow(city.name,"Choose a walking section",()=>offer(city)));
                if(!matches.childElementCount)matches.textContent="No name found. Choose a section on the map.";
            }catch(_){matches.textContent="Region list unavailable. Choose a section on the map.";}
        };
        suggestedAt="";
        if(stream)suggestRegion();
        if(stream)streetStream.sections().then(items=>{
            // Maps from an older catalog release: one tap updates them all; each stays usable until its update is in.
            const old=items.filter(streetStream.outdated);
            for(const item of items)target.prepend(sectionRow(item.name,item.update?"Updating · "+streetStream.describe(item).label.replace(/^Update · /,""):
                streetStream.outdated(item)?"Out of date · map data "+releaseDate(item.release)+" · Update available":
                streetStream.complete(item)?(item.elevation===false?"Offline road map · ":"Offline map with elevation · ")+((item.bytes+(item.dem?.bytes||0))/1048576).toFixed(1)+" MB":
                item.done===item.total && !item.dem?"Offline map · "+(item.bytes/1048576).toFixed(1)+" MB · Add elevation":"Paused · Resume",
                ()=>sectionMenu(item)));
            if(old.length)target.prepend(updateRow(old));
        }).catch(()=>{});
        $("#map-file").onchange=async e=>{
            const file=e.target.files[0];
            if(!file)return;
            try {await switchRegion(await regionFiles.install(file));}
            catch(_){toast("Map not installed. Check the file, size and available storage.");}
        };
        $("#samples").innerHTML=bundled.map(a=>button(a.id||"starter",a.id===activeId&&!outside?"check_circle":"map",a.name,"item")).join("");
        regionIds=await regionFiles.list();
        for(const [i,id] of regionIds.entries()){
            const record=await regionFiles.read(id);
            if(!record)continue;
            // The small files saved for each trip fold into one row.
            if(gl && record.name==="Route map"){trips.push([i,new Blob([record.raw]).size,JSON.parse(id)]);continue;}
            const row=document.createElement("button");
            row.dataset.act="region-"+i;row.className="item";
            row.innerHTML=icon(id===activeId&&!outside?"check_circle":"offline_pin")+"<span>"+escape(record.name)+
                "<small>"+(new Blob([record.raw]).size/1048576).toFixed(1)+" MB · On device</small></span>";
            target.prepend(row);
        }
        if(trips.length){await locationOverview.load().catch(()=>{});tripFiles(target,trips);}
    }
    // The trip files of the page above, in one row that opens.
    function tripFiles(target,trips){
        if(!trips.length)return;
        const box=document.createElement("details"),mb=n=>(n/1048576).toFixed(1)+" MB";
        box.innerHTML="<summary>"+icon("route")+"Saved with your trips · "+trips.length+" · "+mb(trips.reduce((n,t)=>n+t[1],0))+"</summary>"+
            trips.map(([i,size,[w,s,e,n]])=>{const near=locationOverview.within?.([w-.2,s-.2,e+.2,n+.2])?.[0];
                return '<button class="item" data-act="region-'+i+'">'+icon("offline_pin")+'<span>'+escape(near?"Near "+cityName(near):"Trip area")+'<small>'+mb(size)+'</small></span></button>';}).join("");
        target.append(box);
    }
    async function removeCurrent(){
        if(!activeId || !confirm("Remove this map? Saved pins will stay on this device."))return;
        const old=activeId;
        await openRegion("");
        await regionFiles.remove(old);
        // Its opening hours tiles go with it, unless another map keeps them.
        try{await streetStream.removeSection(old);}catch(_){}
    }
    async function switchRegion(id){
        try { await openRegion(id); }
        catch(_){toast("Could not open the selected map.");}
    }
    async function loadRegion(id){
        let next;
        if(id && bundled.some(a=>a.id===id)){
            next=await (await fetch("/shell/start/"+id+"-walk.json")).json();
            regionFiles.validate(next);
        }else if(id){
            const entry=await regionFiles.read(id);
            next=JSON.parse(entry.raw);
            if(regionFiles.validate(next)!==id)throw Error("Wrong map");
        }else{
            const response=await fetch("/shell/start/florence.json");
            if(!response.ok)throw Error("No starter data");
            next=await response.json();
        }
        return id?joinNeighbours(next,id):next;
    }
    // Open installed walking files beside this one as one map, so routes cross file edges.
    async function joinNeighbours(next,id){
        let ids=[];
        try{ids=await regionFiles.list();}catch(_){return next;}
        const [w,s,e,n]=next.region.bounds,others=[];
        for(const other of ids){
            if(other===id)continue;
            const [a,b,c,d]=JSON.parse(other);
            // Chains of files join transitively. Read only files within about 50 km.
            if(a>e+.6 || c<w-.6 || b>n+.45 || d<s-.45)continue;
            try{
                const pack=JSON.parse((await regionFiles.read(other)).raw);
                regionFiles.validate(pack);others.push(pack);
            }catch(_){console.warn("Skipped an unreadable map file");}
        }
        return others.length?regionFiles.join(next,others):next;
    }
    async function openRegion(id,request,pack){
        const ticket=++opening;
        const next=pack||await loadRegion(id);
        if(ticket!==opening || (request!==undefined && request!==locationRequest))return false;
        leaveOverview();
        stopGuide();moved=false;planning=false;field.classList.remove("planning");data=next;activeId=id;
        // A plain name: "Utah", "Utah and 1 more map"; a map saved for a route is a "Route area".
        regionName=String(data.region?.name || "Central Florence").replace(/^Route map$/,"Route area")+
            (data.joined?.length>1?" and "+(data.joined.length-1)+" more map"+(data.joined.length>2?"s":""):"");
        ({degrees,project,inside,size}=projection(data.region));
        personalKey="map.device.pins.v1"+id;
        pins=[];
        try {
            if(!next.virtual)localStorage.setItem("map.active",id);
            pins=JSON.parse(localStorage.getItem(personalKey)||"[]");
        }catch(_){}
        // Bookmarks live in named lists for every map (bookmarks.js); this map's older pins join "Saved" once.
        marks=bookmarkLists.load();
        try{if(bookmarkLists.migrate(marks,personalKey,pins,degrees))bookmarkLists.save(marks);}catch(_){}
        pins=markPins();
        locationRequest++;destination=picked=from=itinerary=gps=null;results=[];home();
        api=window.localMap.index(data);gesture=null;near=null;
        hoursForMap();
        gl?.refresh();
        labelsInView=api.points.filter(p=>p.kind!=="Address" && p.name.length<=34);
        waterPoints=api.points.filter(p=>waterPoint(p.kind));
        window.terrain?.set(data);contourIndex=regionIndex=null;if(stream)window.terrain?.useSource?.(key=>streetStream.item(key));if(hike)hike.result=null;
        for(const item of [...data.land,...data.roads,...(data.waterways||[])]){
            const path=item[typeof item[1]==="string"?2:1];
            const xs=path.map(p=>p[0]),ys=path.map(p=>p[1]);
            item.box=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
        }
        field.innerHTML='<canvas aria-label="Street map of central Florence"></canvas><div id="people-pins"></div><div class="top"><form>'+button("search-back","arrow_back","Back","back",false)+icon("search")+
            '<input aria-label="Search Florence" type="search" placeholder="Search Florence" autocomplete="off">'+button("search-clear","close","Clear search","clear",false)+button("mic","mic","Voice search","",false)+
            appMenu()+'</form>'+
            // Category chips only search, as in Google Maps; the rest of the app is behind the menu in the search bar.
            '<div class="chips">'+button("find-Food","restaurant","Restaurants")+button("find-Gas","local_gas_station","Gas")+
            button("find-Coffee","local_cafe","Coffee")+button("find-Hotels","hotel","Hotels")+button("find-Grocery","local_grocery_store","Grocery")+button("find-Parking","local_parking","Parking")+
            button("find-EV charging","ev_station","EV charging")+button("find-Trails","hiking","Trails")+button("find-Water","water_drop","Water")+button("find-Hot springs","hot_tub","Hot springs")+button("find-Museum","museum","Museums")+'</div>'+
            (gl?button("layers","layers","Layers","round layers",false)+button("north","navigation","North up","round north",false):"")+'</div>'+
            button("near-center","refresh","Search this area","area-refresh")+
            // Pinch or double-tap to zoom, as in Google Maps: no zoom buttons. SOS stays one tap away on the map. The side
            // buttons sit on the sheet's edge and move with it.
            '<section class="panel"><aside class="rail">'+(sos?.available?'<button type="button" class="round sos-rail" aria-label="SOS" data-act="sos-open">SOS</button>':"")+button("gps","my_location","Locate","round",false)+
            button("go","directions","Directions to a place","round go",false)+'</aside>'+
            '<div class="ruler"></div><span class="tile-state" hidden></span><div class="credit">© OpenStreetMap contributors · Overture · ANNCSU</div><div class="notice" role="status"></div><div class="alert" role="alert" hidden></div><button type="button" class="sheet-grip" aria-label="Show list" aria-expanded="false"><span></span></button><div class="content"></div><nav>'+
            button("explore","location_on","Explore")+button("saved","bookmark","You")+'<button type="button" data-act="people">'+icon("group")+'<span id="people-status">People</span></button></nav></section>';
        $("canvas").setAttribute("aria-label","Street map of "+regionName);
        $("input").placeholder="Search here";$("input").onfocus=()=>{if(!$("input").value.trim() && !field.classList.contains("searching"))searchHome();};
        $("input").setAttribute("aria-label","Search places, addresses or maps");
        if(data.region)$(".credit").textContent="© OpenStreetMap contributors · Overture · Maps";
        field.onclick=e=>{
            const b=e.target.closest("[data-act]");
            // A menu item closes the menu; a tap outside the open menu closes it too.
            const menu=$(".app-menu");
            if(menu?.open && (b || !e.target.closest(".app-menu")))menu.open=false;
            if(b)action(b.dataset.act);
        };
        if(trackNotice){const text=trackNotice;trackNotice=null;setTimeout(()=>toast(text));}
        $("form").onsubmit=e=>{e.preventDefault();stopVoice();$("input").blur();search($("input").value);};
        $("input").oninput=e=>{locationRequest++;stopVoice();if(e.target.value.trim().length>=2)search(e.target.value,false); else if(field.classList.contains("searching"))searchHome();else explore();};
        resultsSheet();gestures($("canvas"));explore();return true;
    }
    // A map with no data of its own: a grid in metres around a point, drawn from the tiles.
    function gridAt(latitude,longitude){
        const scale=111320*Math.cos(latitude*Math.PI/180),pad=.6,bounds=[longitude-pad,Math.max(-85,latitude-pad),longitude+pad,Math.min(85,latitude+pad)].map(v=>Math.round(v*1e4)/1e4);
        return {virtual:true,region:{name:"Map",bounds,scale},land:[],roads:[],waterways:[],places:[],edges:[]};
    }
    function startup(message){
        field.innerHTML='<div class="top">'+issueMenu()+'</div><div class="loading">'+message+'</div>';
        field.onclick=e=>{
            const key=e.target.closest("[data-act]")?.dataset.act;
            if(key==="account" || key==="issue-report")action(key);
        };
    }
    async function boot(){
        startup("Opening offline map…");
        // The bar and the sheet stand where they will be, so the map comes up behind them; the words only when it takes long.
        if(gl){field.classList.add("starting");field.innerHTML='<div class="top"><form class="ghost" aria-hidden="true">'+icon("search")+'<span>Search here</span></form></div><div class="loading late">Opening the map…</div><div class="panel ghost" aria-hidden="true"></div>';}
        const shot=gl && localStorage.getItem("map.shot");
        if(shot){field.style.backgroundImage="url("+shot+")";field.style.backgroundSize="cover";field.classList.add("shot");}
        let id;
        try {id=localStorage.getItem("map.active");}catch(_){}
        // The drawn map needs no map file to start: a grid around the place shown last. A downloaded walking map still opens.
        const last=gl && (!String(id||"").startsWith("[") || (streaming && navigator.onLine!==false))?stored("map.camera",null)||{lat:39.5,lon:-98.35,zoom:.00025}:null;
        if(last && Number.isFinite(last.lat) && Number.isFinite(last.lon)){
            await openRegion("trip:start",undefined,gridAt(last.lat,last.lon));
            center=project(last.lat,last.lon);zoom=last.zoom||1;moved=true;
        }else if(id) {
            try {await openRegion(id);}
            catch(_){await openRegion("");toast("Could not restore the selected map.");}
        } else await openRegion("");
        if(people && sessionStorage.getItem("map.return.people")==="yes")tab="people";
        else locate(true);
        watchIdle();
        document.addEventListener("visibilitychange",()=>{if(document.hidden)restIdle();else watchIdle();});
        people?.boot();
        sos?.boot();
        connectTransfers();
        // Opening hours for the installed maps, now and when the phone is online again.
        hoursSweep();
        updateNotice().catch(()=>{});
        window.addEventListener("online",()=>{hoursWait=0;hoursSweep();});
        // With the Android guidance service, guidance and recording go on with the map hidden or the screen locked.
        document.addEventListener("visibilitychange",()=>{
            trackRecorder.visible(!document.hidden);
            if(document.hidden){if(!recorder?.pending)stopVoice();if(tracking && !trackRecorder.native){stopGuide();explore();toast("Guidance stopped. Keep the map open.");}else walkGuide.silence();}
            else if(tracking)toast("Guidance continued in the background.");
            // Back from Android settings: show the new location permission.
            if(!document.hidden && tab==="track" && $(".content h2")?.textContent==="Track recording")trackPanel();
        });
        trackRecorder.onUpdate(trackUpdate);recoverTrack();
        window.addEventListener("resize",render);
    }
    boot().catch(err=>{
        console.error(err);
        startup("Starter map unavailable. "+button("account","person","Open account","primary"));
    });
})();
