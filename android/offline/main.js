(() => {
    "use strict";
    const {projection,distance} = window.localMap;
    let {degrees,project,inside,size} = projection();
    let regionName,activeId,regionIds=[];
    const field = document.createElement("main");
    field.id = "field";
    document.body.append(field);
    const icon = name => '<span class="icon" aria-hidden="true">'+name+'</span>';
    const button = (action,symbol,label,cl="",text=true) => '<button type="button" class="'+cl+'" aria-label="'+label+'" data-act="'+action+'">'+icon(symbol)+(text?label:"")+'</button>';
    const issueMenu = () => (window.moquiIssueReport?.postMessage?'<details class="issue-menu"><summary aria-label="More options">⋮</summary>'+
             button("issue-report","feedback","Report an issue")+'</details>':'');
    const escape = s => String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
    const $ = sel => field.querySelector(sel);
    const coord = p => degrees(p).map(n=>n.toFixed(5)).join(", ");
    const metres = d => d < 1000 ? Math.round(d)+" m" : (d/1000).toFixed(2)+" km";
    let personalKey;
    let pins=[],marks=null,markList=null;

    let destination=null, locationRequest=0, outside=null;
    let data, api, center=size.map(v=>v/2), zoom=.82, picked=null, from=null, itinerary=null, gps=null, tab="explore";
    let width, height, ctx, frame=0, toastId, results=[], speech, recorder, voiceSeq=0;
    const home = () => { center=size.map(v=>v/2); zoom=.82; };
    const toast = msg => { const area=$(".notice"); if(!area) return; clearTimeout(toastId); area.textContent=msg; toastId=setTimeout(()=>area.textContent="",5500); };
    const render = () => { if(!frame) frame=requestAnimationFrame(draw); };
    // The heading (compass.js, MapCompass.kt): read while the app is in front and the map knows where you are.
    const compass=window.mapCompass?.create({onChange:()=>render()});
    document.addEventListener("visibilitychange",()=>{if(document.hidden)compass?.stop();else if(gps && Date.now()-fixTime<120000)compass?.start(degrees(gps));});
    const canvas0 = () => field.querySelector("canvas") || field;
    // While driving the map turns so the car's heading is up (bearing, radians clockwise from north) and the car sits
    // low on the screen (anchor). Everything drawn goes through pixel(), so labels and markers stay upright.
    let bearing=0,anchor=.44;
    const pixel = p => {
        const dx=(p[0]-center[0])*zoom,dy=(p[1]-center[1])*zoom;
        if(!bearing)return [dx+width/2,dy+height*anchor];
        const c=Math.cos(bearing),s=Math.sin(bearing);
        return [dx*c+dy*s+width/2,-dx*s+dy*c+height*anchor];
    };
    const world = (x,y) => {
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
    const waterKind=kind=>/^(?:seasonal )?(?:spring|stream|river|lake|pond)$|^(?:hot spring|reservoir|canal|ditch|waterfall|drinking water)$/i.test(kind||"");
    let streaming=localStorage.getItem("map.stream")!=="off";
    const stream=window.streetStream?.create(window.moquiDesktop?.packages?.overture,render);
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
    function draw() {
        frame=0;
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
        for(const p of pins) marker(p.point,"#e1942c",5);
        if(near){
            field.classList.toggle("changed",near.zoom!==zoom || distance(near.center,center)*zoom>1);
            ctx.font="bold 12px system-ui";ctx.textAlign="center";ctx.textBaseline="middle";
            near.groups=[];
            for(const [i,result] of results.entries()){
                const point=result.point;
                const group=near.groups.find(g=>distance(g.point,point)*zoom<36);
                if(group)group.items.push(result);
                else near.groups.push({point,index:i,items:[result]});
            }
            for(const {point,index,items} of near.groups){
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
        marker(from?.point,"#115848",8);marker((picked||destination)?.point,"#d84f3e",9);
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
                ctx.beginPath();ctx.moveTo(0,-20);ctx.lineTo(7,-10);ctx.lineTo(-7,-10);ctx.closePath();ctx.fillStyle="#186eda";ctx.fill();
                ctx.restore();
            }
            marker(me,"#186eda",8);
        }
        compassUpdate();
        if(planning){
            const radius=candidate.km*500*zoom;
            const [u,v]=pixel(center);
            ctx.save();ctx.fillStyle="#155b551c";ctx.strokeStyle="#124e4a";ctx.lineWidth=2;
            ctx.fillRect(u-radius,v-radius,2*radius,2*radius);
            ctx.strokeRect(u-radius,v-radius,2*radius,2*radius);ctx.restore();
        }
        people?.draw((lat,lon)=>pixel(project(lat,lon)));
        const scale=Math.max(1,10**Math.floor(Math.log10(94/zoom)));
        const step=scale*([5,2,1].find(n=>scale*n*zoom<=94)||1);
        const ruler=$(".ruler");
        ruler.style.width=Math.max(28,step*zoom)+"px";ruler.textContent=metres(step);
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
    function panel(title,subtitle,actions="",body="",keepNearby=false){
        if(field.classList.contains("people-open") && !body.includes('class="people-sheet"')){
            people.leave();if(tab==="people")tab="explore";
        }
        if(planning){planning=false;field.classList.remove("planning");render();}
        if(hikeMode && title!=="Plan a hike"){hikeMode=false;render();}
        if(near && !keepNearby){near=null;render();}
        if(!keepNearby)expandResults(false);
        field.classList.toggle("nearby",keepNearby);
        field.classList.toggle("downloads",title==="Offline maps"||title==="Download a map"||body.includes('id="region-list"'));
        field.classList.toggle("locating",title==="Finding your location…" && !itinerary);
        field.classList.toggle("searching",title==="Search results");
        $(".content").innerHTML='<div class="rowline"><div><h2>'+escape(title)+'</h2><small>'+escape(subtitle)+'</small></div>'+
            (title===regionName&&!picked&&!from&&!body?button("data","offline_pin","Map details","",false):button("close","close","Close","",false))+
            '</div>'+(actions?'<div class="actions">'+actions+'</div>':"")+body;
        $(".content").scrollTop=0;
        field.querySelectorAll("nav button").forEach(b=>b.classList.toggle("on",b.dataset.act===tab));
    }
    function distanceLabel(point){
        if(!gps || Date.now()-fixTime>60000)return coord(point);
        const rad=Math.PI/180;
        const [a,b]=degrees(gps),[c,d]=degrees(point);
        const h=Math.sin((c-a)*rad/2)**2+Math.cos(a*rad)*Math.cos(c*rad)*Math.sin((d-b)*rad/2)**2;
        return metres(12742000*Math.asin(Math.sqrt(Math.min(1,h))))+" straight line";
    }
    // The battery on the guidance sheet of a walk or hike, with a warning at 20 % (Battery Status API in the WebView).
    let battery=null;
    navigator.getBattery?.().then(b=>{
        const update=()=>{battery={level:Math.round(b.level*100),charging:b.charging};
            if(tracking && tab==="explore" && $('[data-act="stop-guide"]') && !driving())explore();};
        update();b.addEventListener("levelchange",update);b.addEventListener("chargingchange",update);
    }).catch(()=>{});
    const batteryText=()=>!battery?"":" · Battery "+battery.level+"%"+(battery.charging?" (charging)":battery.level<=20?" · Low: text your position now":"");
    const guideHere=()=>(window.mapSos?button("sos-position","sms","Text my position"):"")+(compass?button("compass","explore","Compass"):"");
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
    function explore(){
        tab="explore";
        if(outside){
            panel("My location",outside.label,
                button("data","map","Maps")+button("share","share","Share pin")+hereActions());
        }else if(destination){
            panel("Choose a starting point","To "+destination.name+" · Search or tap the map",
                button("route-gps","my_location","My location","primary")+button("cancel-start","close","Cancel"));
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
                (tracking?button("stop-guide","pause","Stop GPS")+button("mute","volume_up",muted?"Unmute":"Mute")+guideHere():button("guide","navigation","Start","primary"))+
                (!tracking && itinerary.reverse?button("reverse-trail","swap_horiz","Reverse"):"")+
                (tracking?"":button("preview-route","directions_car","3D preview"))+button("steps","format_list_numbered","Steps")+button("clear","close","End route"),
                (itinerary.unmapped?.end||itinerary.unmapped?.start?"<p>"+escape([itinerary.unmapped.start?"The first "+metres(itinerary.unmapped.start)+" from the start":"",
                    itinerary.unmapped.end?"the last "+metres(itinerary.unmapped.end)+" to "+picked.name:""].filter(Boolean).join(" and ").replace(/^t/,"T")+
                    " has no mapped path. It is a straight line on the map. Check access.")+"</p>":"")+
                routeClimb(itinerary));
            if(itinerary.climb?.profile)terrain.drawProfile($("#profile"),itinerary.climb.profile);
        } else if(picked) {
            const place=!["GPS","Coordinates","Path","Track","Plan","Address"].includes(picked.kind) && !/^GPS/.test(picked.kind||"") && !waterKind(picked.kind);
            const far=gps && Date.now()-fixTime<=60000 && driveDefault(gps,picked.point);
            panel(picked.name,(picked.note?picked.note+" · ":"")+(picked.postal?.locality||picked.kind)+" · "+distanceLabel(picked.point),
                (from?button("walk","directions_walk","Walk here","primary"):button("directions",far?"directions_car":"directions_walk","Directions","primary"))+
                (!from && picked.name!=="My location"?button("drive-start","navigation","Start"):"")+
                (place?placeLinks(picked):"")+
                button("save","bookmark",pins.some(p=>coord(p.point)===coord(picked.point))||savedAnywhere(picked)?"Remove":"Save")+button("route-from","flag","Route from")+button("share","share","Share","",false)+trailActions(picked)+(picked.name==="My location"?hereActions():""),
                (waterKind(picked.kind)?'<p class="water-note">'+escape(waterNote(picked.kind))+"</p>":"")+
                (place?placeFacts(picked):""));
            if(place && picked.drive==null && gps && Date.now()-fixTime<=60000)cardDrive(picked);
        } else if(from) panel("Choose a destination","From "+from.name,button("clear","close","Cancel"));
        else panel(regionName,"Available offline · "+metres(size[0])+" × "+metres(size[1]),
            button("gps","my_location","My location","primary")+button("data","map","Offline maps"));
        render();
    }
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
        const week=now?placeSearch.week(m.h,{hour12:hour12()}):[];
        const brand=m.b && !fold(p.name).includes(fold(m.b))?" · "+m.b:"";
        return '<div class="place-facts"><p>'+escape(placeKind(p)+brand)+'</p>'+
            (address?'<p>'+escape(address)+'</p>':"")+
            (now?'<details><summary class="'+(now.open?"open":"closed")+'">'+escape(now.label)+'</summary><ol>'+
                week.map(line=>'<li>'+escape(line)+'</li>').join("")+'</ol><p class="source">Hours from OpenStreetMap'+(zone?" · "+escape(zone.replace(/_/g," ")):"")+'. Check before you go.</p></details>':
                '<p>'+escape(window.placeHours?placeHours.missing():"Hours: not in the map data. Check before you go.")+'</p>')+
            (m.p?'<p>'+escape(m.p)+'</p>':"")+
            (/^https?:\/\//i.test(m.u||"")?'<p>'+escape(m.u.replace(/^https?:\/\/(www\.)?/i,"").replace(/\/$/,""))+'</p>':"")+
            ((m.s||[]).length?'<div class="place-links">'+m.s.map(url=>'<a href="'+attr(url)+'" rel="noopener noreferrer">'+icon("public")+escape(socialName(url))+'</a>').join("")+'</div>':"")+
            '<p id="card-drive">'+(p.drive!=null?icon("directions_car")+" "+escape(duration(p.drive)+" drive"):"")+'</p></div>';
    }
    // Private track recording. Points stay on this device until the track is deleted.
    function trackUpdate(m){
        if(m.type==="status"){if(recording?.paused || !recording)trackGap=true;recording=m.recording?m:null;}
        // The recorder drops a fix with poor accuracy or an impossible jump (recorded: false) and starts a new part after it.
        if(m.type==="fix" && recording && !recording.paused && m.recorded!==false){
            activeTrack.push([m.lat,m.lon,null,0,0,trackGap || !!m.part]);trackGap=false;recording.points=(recording.points||0)+1;
            // Refresh the recording panel only. Another panel on the Record tab (an explanation) stays.
            if(tab==="track" && $(".content h2")?.textContent==="Track recording")trackPanel(false);else render();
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
        return "<p>"+escape(hikeSummary(route.climb))+"</p><div id=\"profile\"></div>";
    }
    // What the map data can and cannot say about a water source.
    function waterNote(kind){
        const k=kind.toLowerCase();
        const source=/drinking/.test(k)?"Mapped drinking water. Check that it is turned on before you rely on it.":
            /spring/.test(k)?"Mapped spring. Flow is not known.":"Mapped "+k+". Flow and access are not known.";
        return (k.startsWith("seasonal")?"Seasonal: it can be dry. ":"")+source+
            (/drinking/.test(k)?"":" Treat or filter the water before you drink it.");
    }
    let routeRequest,retryWalk;
    async function routeFrom(p){
        const request=++locationRequest;
        const goal=destination;
        const autostart=startAfterFix;startAfterFix=false;
        if(window.modeRouter && window.driveGuide && (autostart || driveDefault(p.point,goal.point)))return driveTrip(p,goal,autostart);
        const valid=()=>request===locationRequest && destination===goal;
        $(".notice").textContent="";
        if(regionFiles.covers(data,p.point) && regionFiles.covers(data,goal.point))return showWalk(p);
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
        for(const area of [...ids.map(id=>({id,bounds:JSON.parse(id)})),...bundled]){
            if(!valid())return;
            if(covers(area.bounds))try{if(await use(area.id))return;}catch(_){}
        }
        if(!valid())return;
        const lat=(start[0]+end[0])/2,lon=(start[1]+end[1])/2;
        const extent=Math.max(Math.abs(start[0]-end[0])*111110,Math.abs(start[1]-end[1])*111320*Math.cos(lat*Math.PI/180));
        const km=[3,6,12,24].find(k=>k*1000>=extent+1000);
        const cancel=button("cancel-start","close","Cancel");
        if(!km)return panel("Walking route unavailable","This walk exceeds the 24 km map limit.",button("data","map","Maps")+cancel);
        // Route on the device first. Read only the street tiles along the trip, with progress and a time limit.
        routeRequest=async()=>{
            const controller=new AbortController();
            routeRequest=()=>controller.abort();
            panel("Getting walking directions","Reading streets on this device…",button("abort-walk","close","Cancel"));
            let wait;
            try{
                const limit=new Promise((_,reject)=>{wait=setTimeout(()=>{controller.abort();reject(Error("Directions took too long. Check the connection and retry."));},window.mapRouteLimit||45000);});
                const read=window.moquiDesktop?.packages?.overture;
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
                    retryWalk=()=>routeFrom(p);
                    panel("Could not get directions",String(error.message).slice(0,200),button("retry-walk","refresh","Retry","primary")+cancel);
                }
            }finally{clearTimeout(wait);}
        };
        return routeRequest();
    }
    // Directions like a phone map app: from and to with Swap, Drive, Walk and Bike with their times, time, distance
    // and arrival, Start, Steps and Add stop. Drive and bike routes come from the street tiles along the trip.
    let trip=null;
    const modeNames={drive:"Drive",walk:"Walk",bike:"Bike"},modeIcons={drive:"directions_car",walk:"directions_walk",bike:"directions_bike"};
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
    async function planModes(t,mode,list){
        const ends=[t.from.point,...t.stops.filter(s=>!s.passed).map(s=>s.point),t.to.point].map(p=>degrees(p));
        const [a,b]=[ends[0],ends.at(-1)],length=ends.slice(1).reduce((m,p,i)=>m+localMap.distance(project(...ends[i]),project(...p)),0);
        try{
            if(!t.graph){
                const read=window.moquiDesktop?.packages?.overture;
                const km=Math.min(80,Math.ceil(length/1000)+4),band=Math.max(1200,Math.min(6000,length*.25));
                let wait;
                const limit=new Promise((_,reject)=>{wait=setTimeout(()=>reject(Error("Directions took too long. Check the connection and retry.")),window.mapRouteLimit||45000);});
                const built=await Promise.race([limit,streetStream.corridor(a,b,{km,band,read,online:streaming && !!read,limit:8000})]).finally(()=>clearTimeout(wait));
                if(trip!==t)return;
                t.graph=modeRouter.build(built.pieces,project);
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
                const opts=m==="drive"?{avoid:t.options,traffic:road.speeds}:{};
                if(m==="drive" && ends.length===2){
                    t.alternatives=modeRouter.routes(t.graph,"drive",project(...ends[0]),project(...ends[1]),opts,3);
                    t.choice=0;
                    t.routes.drive=t.alternatives[0]||null;
                    t.state.drive=t.routes.drive?"":t.missing?"Streets not on this device":"No route";
                    continue;
                }
                const legs=[];
                for(let i=1;i<ends.length;i++){
                    const leg=modeRouter.route(t.graph,m,project(...ends[i-1]),project(...ends[i]),opts);
                    if(!leg){legs.length=0;break;}
                    legs.push(leg);
                }
                t.routes[m]=legs.length?joinLegs(m,legs):null;
                if(m==="drive")t.alternatives=t.routes.drive?[t.routes.drive]:[];
                t.state[m]=legs.length?"":t.missing?"Streets not on this device":"No route";
            }
        }catch(error){
            for(const m of list||(mode?[mode]:["drive","bike"]))if(!t.routes[m])t.state[m]=String(error.message||"Unavailable").slice(0,80);
        }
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
    function tripSheet(){
        const t=trip,r=itinerary,mode=r.mode||t.mode;
        const tabs=["drive","walk","bike"].map(m=>{
            const route=t.routes[m],time=route?duration(seconds(route)):t.state[m]||"…";
            return '<button role="tab" class="mode" aria-selected="'+(m===mode)+'" data-act="mode-'+m+'">'+icon(modeIcons[m])+
                '<span>'+modeNames[m]+'<small>'+escape(time)+'</small></span></button>';
        }).join("");
        const ends='<div class="ends"><div><small>From</small><b>'+escape(t.from.name||"Start")+'</b>'+
            t.stops.map((s,i)=>'<small>Stop '+(i+1)+'</small><b>'+escape(s.name||"Stop")+'</b>').join("")+
            '<small>To</small><b>'+escape(t.to.name||"Destination")+'</b></div>'+button("trip-swap","swap_vert","Swap","round",false)+'</div>';
        const note=r.unmapped?.end||r.unmapped?.start?"<p>"+escape((r.unmapped.end?"The last "+metres(r.unmapped.end)+" to "+t.to.name:"The first "+metres(r.unmapped.start))+
            " has no mapped path. It is a straight line on the map. Check access.")+"</p>":"";
        if(mode==="drive"){
            panel(duration(seconds(r))+" ("+metres(r.metres)+")","Drive · Arrive "+clock(seconds(r))+(r.via?" · via "+r.via:""),
                button("guide","navigation","Start","primary")+button("steps","format_list_numbered","Steps")+button("trip-stop","add_location_alt","Add stop")+
                    button("along","search","Along route")+button("clear","close","End route"),
                '<div class="trip">'+ends+'<div class="modes" role="tablist">'+tabs+'</div>'+alternativesHtml(t)+avoidHtml(t)+note+driveNotes(t,r)+'</div>');
            return;
        }
        panel(duration(seconds(r))+" · "+metres(r.metres),modeNames[mode]+" · Arrive "+clock(seconds(r)),
            button("guide","navigation","Start","primary")+button("steps","format_list_numbered","Steps")+button("trip-stop","add_location_alt","Add stop")+button("trip-save","download","Save route area")+
                button("preview-route","view_in_ar","3D preview")+button("clear","close","End route"),
            '<div class="trip">'+ends+'<div class="modes" role="tablist">'+tabs+'</div>'+note+routeClimb(r)+'</div>');
        if(r.climb?.profile)terrain.drawProfile($("#profile"),r.climb.profile);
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
        panel(duration(time),metres(left)+" · Arrive "+clock(time)+(r.mode==="drive"?"":batteryText()),
            button("stop-guide","close","Exit","primary")+button("mute",muted?"volume_off":"volume_up",muted?"Unmute":"Mute")+button("steps","format_list_numbered","Steps")+(r.mode==="drive"?"":guideHere()),"");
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
        const at=degrees(origin),read=window.moquiDesktop?.packages?.overture;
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
            panel("Could not get driving directions",t.state.drive||"No route",button("retry-drive","refresh","Retry","primary")+button("clear","close","Cancel"));
            retryWalk=()=>driveTrip(p,goal,autostart);
            return;
        }
        itinerary=t.routes.drive;
        fit([...itinerary.line,picked.point]);explore();
        planModes(t,null,["walk","bike"]);
        if(autostart)tripGate(itinerary).then(ok=>{if(ok)startGuide();});
    }
    function alternativesHtml(t){
        const alts=t.alternatives||[];
        if(alts.length<2)return "";
        return '<div class="alts">'+alts.map((r,i)=>'<button class="item alt" data-act="alt-'+i+'" aria-pressed="'+(i===t.choice)+'">'+icon(i===t.choice?"radio_button_checked":"radio_button_unchecked")+
            '<span>'+escape(duration(r.seconds)+" · "+metres(r.metres))+'<small>'+escape((r.via?"via "+r.via:"Other roads")+(i===0?" · Fastest":" · +"+duration(r.seconds-alts[0].seconds)))+'</small></span></button>').join("")+'</div>';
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
    function driveTick(){
        if(!drive || !itinerary)return;
        const now=Date.now();
        if(drive.plan)driveCues(drive.plan.tick(now));
        const on=drive.misses===0 && drive.fixAt;
        const ahead=on?Math.min(itinerary.metres,drive.along+drive.speed*Math.min(3,(now-drive.fixAt)/1000)):null;
        const here=ahead!==null?pointAt(itinerary,ahead):null;
        drive.shown=here?.point||drive.point;
        if(drive.follow && drive.shown){
            center=drive.shown.slice();
            const target=(drive.heading??here?.heading??0)*Math.PI/180;
            const delta=Math.atan2(Math.sin(target-bearing),Math.cos(target-bearing));
            bearing+=delta*.25;
            const v=drive.speed,want=v<6?1.5:v<12?1.1:v<20?.7:v<28?.45:.32;
            zoom+=(want-zoom)*.08;
            moved=true;
        }
        render();
    }
    function driveLog(e){console.info("MRMAP "+JSON.stringify({...e,t:Date.now()}));}
    function driveCues(list){
        for(const c of list){
            driveLog({type:"cue",kind:c.kind,text:c.text,along:Math.round(drive?.along||0),speed:Math.round((drive?.speed||0)*10)/10});
            cueText=c.text;
            if(!muted && !trackRecorder.native)walkGuide.speakText?.(c.text);
        }
    }
    async function startDrive(){
        stopGuide();
        const id=guideId;
        // The voice starts on the tap. A page that may not play audio yet still guides on the screen.
        try{await Promise.race([walkGuide.enable(),new Promise(done=>setTimeout(done,1500))]);}catch(_){}
        if(id!==guideId)return;
        muted=false;tracking=true;
        drive={along:0,speed:0,heading:null,misses:0,fixAt:0,point:null,follow:true,prompted:new Set(),parts:new Map(),samples:[],part:-1,started:Date.now(),offerAt:Date.now()};
        newDrivePlan(itinerary,false);
        field.classList.add("driving","follow");
        anchor=.76;bearing=0;
        cueText="Finding your location…";explore();
        watch=navigator.geolocation.watchPosition(pos=>{if(id===guideId)driveFix(pos);},error=>{
            if(id!==guideId)return;
            if(error?.code===1){stopGuide();explore();return toast("Guidance stopped. Allow location access to go on.");}
            cueText="Waiting for GPS…";driveView();
        },{enableHighAccuracy:true,maximumAge:0,timeout:20000});
        clearInterval(driveTimer);driveTimer=setInterval(driveTick,250);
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
    // The route in the log, in chunks a log line holds: for a simulated drive on a test device (synthetic GPS).
    function logRoute(route){
        const text=JSON.stringify({metres:Math.round(route.metres),seconds:Math.round(route.seconds),
            steps:route.steps.map(s=>[Math.round(s.offset),s.cue,s.name||""]),line:route.line.map(p=>degrees(p).map(v=>Math.round(v*1e6)/1e6))});
        const id=Date.now(),n=Math.ceil(text.length/3000);
        for(let i=0;i<n;i++)console.info("MRMAP-ROUTE "+id+" "+(i+1)+"/"+n+" "+text.slice(i*3000,(i+1)*3000));
    }
    function newDrivePlan(route,reroute){
        logRoute(route);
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
        if(!(accuracy<=30)){cueText="Waiting for a reliable position";return driveView();}
        const p=project(latitude,longitude);
        let v=Number.isFinite(gs) && gs>=0?gs:null,h=Number.isFinite(gh) && gs>1?gh:null;
        if(drive.point){
            const dt=Math.max(.2,(now-drive.fixAt)/1000),d=distance(drive.point,p);
            if(v===null)v=d/dt;
            if(h===null && d>3)h=(Math.atan2(p[0]-drive.point[0],-(p[1]-drive.point[1]))*180/Math.PI+360)%360;
        }
        v??=0;lastSpeed=v;
        drive.speed=v;if(h!==null && v>1.5)drive.heading=h;
        drive.point=p;drive.fixAt=now;gps=p;fixTime=Date.now();
        const r=itinerary,{gap,at}=alongRoute(r,p,drive.along,Math.max(200,v*12+60));
        // Off the route: far from it, or going another way than the route (a ramp leaves at a small angle, so a car
        // 15 m off the line that heads 20° away from it has left).
        const turnAway=drive.heading!==null && v>4 ? angleGap(pointAt(r,at).heading,drive.heading) : 0;
        const wrongWay=(gap>12 && turnAway>75) || (gap>15 && turnAway>20 && v>8);
        if(gap>Math.max(30,accuracy*1.5) || wrongWay){
            if(++drive.misses>=2)return reroute(p);
            return driveView();
        }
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
            driveLog({type:"reroute",ms:Math.round(performance.now()-started),heading:Math.round(pointAt(r,15).heading)});
            if(!muted && !trackRecorder.native)walkGuide.speakText?.("Rerouting.");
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
        const saves=left-best.seconds;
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
        const goal=picked;
        stopGuide();
        panel("You have arrived",goal.name+" · "+said,button("arrive-parking","local_parking","Parking nearby","primary")+button("clear","check","Done"),"");
        render();
    }
    function driveView(){
        if(!drive)return;
        const r=itinerary,st=drive.plan?.step,next=drive.plan?.next,along=drive.along||0;
        const left=Math.max(0,r.metres-along),time=left*r.seconds/Math.max(1,r.metres);
        let banner=$(".nav-banner");
        if(!banner){banner=document.createElement("div");banner.className="nav-banner";banner.setAttribute("role","status");field.append(banner);}
        banner.hidden=false;banner.classList.add("drive");
        const toTurn=st?Math.max(0,st.offset-along):0;
        const turnIcon=s=>s.cue==="end"?"flag":s.exit?"exit_to_app":s.merge?"merge":turnIcons[s.cue]||"straight";
        const name=s=>s.cue==="end"?picked.name:(s.name||s.label||"");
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
        banner.innerHTML=(st?'<span class="icon turn">'+turnIcon(st)+'</span><div><b>'+escape(metres(Math.round(toTurn/10)*10))+'</b><span>'+escape(name(st))+'</span>'+lanes+'</div>'+
            (next?'<small>Then <span class="icon">'+turnIcon(next)+'</span></small>':""):
            '<span class="icon turn">navigation</span><div><b>'+escape(cueText||"Follow the route")+'</b></div>')+camera;
        let rail=$(".drive-rail");
        if(!rail){rail=document.createElement("aside");rail.className="drive-rail";field.append(rail);}
        rail.innerHTML=button("along","search","Search along route","round",false)+button("mute",muted?"volume_off":"volume_up",muted?"Unmute":"Mute","round",false)+
            button("overview","route","Route overview","round",false)+(drive.follow?"":button("recenter","navigation","Recenter","round",false))+
            (["police","crash","hazard","closure","camera"].some(reportShown)?button("report","add_comment","Report","report",true):"");
        let speedo=$(".speedo");
        if(!speedo){speedo=document.createElement("div");speedo.className="speedo";field.append(speedo);}
        const part=driveGuide.partAt(r,along),limit=part?.limit,mph=limit?.unit==="mph",k=mph?2.23694:3.6;
        const now=Math.round(drive.speed*k),over=limit && now>limit.value+(mph?2:3);
        speedo.innerHTML='<div class="speed'+(over?" over":"")+'"><b>'+(drive.fixAt?now:"--")+'</b><small>'+(mph?"mph":"km/h")+'</small></div>'+
            (limit?'<div class="limit'+(mph?" us":"")+'" aria-label="Speed limit">'+(mph?"<small>SPEED<br>LIMIT</small>":"")+'<b>'+limit.value+'</b></div>':"");
        const offer=drive.offer?'<div class="offer">'+icon("bolt")+'<span>Faster route · saves '+escape(duration(drive.offer.saves))+'</span>'+
            button("take-faster","check","Take it","primary")+button("skip-faster","close","No thanks")+'</div>':"";
        const late=r.freeSeconds && r.seconds>r.freeSeconds*1.15;
        // Another sheet (search along the route, a report, a card) stays open while the banner and the map update.
        if(drive.sheet && drive.sheet!=="main"){render();return;}
        people?.tripUpdate?.({eta:Date.now()+time*1000,metres:left});
        panel(duration(time),metres(left)+" · "+clock(time),
            button("stop-guide","close","Exit","exit")+button("steps","format_list_numbered","Steps")+button("along","search","Along route")+
            (people?button("person-trip","share_location",people.tripActive?.()?"ETA shared":"Share ETA"):""),
            offer+'<p class="drive-note'+(late?" late":"")+'">'+escape(trafficNote())+'</p>');
        render();
    }
    // Search along the route ahead: places within 1 km of it, with the time the detour adds.
    async function alongPanel(text=""){
        if(drive)drive.sheet="along";
        const kinds=[["Gas","local_gas_station"],["Food","restaurant"],["Coffee","local_cafe"],["Rest stops","airline_seat_recline_normal"],["EV charging","ev_station"],["Parking","local_parking"]];
        panel("Search along route","Ahead on your route",button(tracking?"back-drive":"explore","arrow_back","Back"),
            '<div class="chips along">'+kinds.map(([k,i])=>button("along-"+k,i,k)).join("")+'</div><div id="along-results">'+(text?"<p>Searching…</p>":"")+'</div>');
        if(text)alongSearch(text);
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
        panel("What do you see?","Reported at your position for other drivers",button("back-drive","close","Cancel"),
            '<div class="report-grid">'+types.map(t=>'<button type="button" class="big" data-act="send-'+t+'">'+icon(reportIcons[t])+escape(dangerZone(t)?"Danger zone":reportNames[t])+'</button>').join("")+'</div>');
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
        case "along":return alongPanel();
        case "add-stop":return addStop(trip?.pending);
        case "report":return reportPanel();
        case "back-drive":if(drive)drive.sheet="main";return driving()?driveView():explore();
        case "overview":if(drive){drive.follow=false;field.classList.remove("follow");bearing=0;fit(itinerary.line.slice());driveView();}return;
        case "recenter":if(drive){drive.follow=true;field.classList.add("follow");driveView();}return;
        case "take-faster":if(drive?.offer){const r=drive.offer.route;drive.offer=null;itinerary=trip.routes.drive=r;newDrivePlan(r,false);toast("Faster route");driveView();}return;
        case "skip-faster":if(drive){drive.offer={saves:0,skipped:true};drive.offer=null;drive.offerAt=Date.now()+240000;driveView();}return;
        case "retry-drive":return retryWalk?.();
        case "drive-notify":
            $(".alert").hidden=true;
            return window.moquiDesktop?.pushCheckFix?.("notifications")?.catch?.(()=>toast("Open Android Settings → Apps → MR Map → Notifications."));
        case "arrive-parking":
            // About 1 km around the destination.
            if(picked){center=picked.point.slice();zoom=.35;moved=true;render();return nearbyPlaces("Parking",picked.point);}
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
    async function cardDrive(p){
        try{
            if(!await driveTimes(gps,[p]) || picked!==p || p.drive==null)return;
            const box=$("#card-drive");
            if(box)box.innerHTML=icon("directions_car")+" "+escape(duration(p.drive)+" drive from your location");
        }catch(_){}
    }
    // The route reaches the pin: a short straight leg joins the pin to the nearest mapped way at each end.
    // The note says that this part has no mapped path. Start stays available.
    function reachPin(route,start,end){
        if(!route || route.trail || route.plan)return route;
        const gapEnd=route.approach??route.endGap??0,gapStart=route.startGap??0;
        if(gapEnd>175 || gapStart>65)return route;
        const line=route.line.slice(),steps=route.steps.slice();
        if(gapStart>1){line.unshift(start);for(const s of steps)if(Number.isFinite(s.offset) && s!==steps[0])s.offset+=gapStart;}
        if(gapEnd>1){
            line.push(end);
            steps.push({point:end,name:"",metres:gapEnd,offset:(route.metres||0)+gapStart,cue:"straight",label:"Walk "+Math.round(gapEnd)+" m to the destination"});
        }
        return {...route,line,steps,metres:(route.metres||0)+(gapStart>1?gapStart:0)+(gapEnd>1?gapEnd:0),incomplete:false,accepted:true,
            approach:undefined,unmapped:{start:gapStart>1?gapStart:0,end:gapEnd>1?gapEnd:0}};
    }
    function showWalk(p){
        const direct=api.route(p.point,destination.point);
        const found=(!direct || direct.incomplete)?api.pathApproach(p.point,destination.point)||direct:direct;
        const route=reachPin(found,p.point,destination.point);
        if(!route){
            const gap=[p.point,destination.point].find(q=>!regionFiles.covers(data,q));
            if(gap)return missingMap(gap,(gap===p.point?"The start":"The destination")+" is outside your downloaded walking maps.");
            explore();return toast("No connected walk here. Choose a mapped entrance.");
        }
        from=p;picked=destination;destination=null;itinerary=route;
        if(!route.trail && !route.plan && !route.track)startTrip(route);else trip=null;
        $("input").blur();$("input").value="";
        if(picked.kind!=="Last shared position")remember(picked);
        fit([...route.line,picked.point]);explore();
    }
    function routeGPS(){
        const request=++locationRequest;
        const valid=()=>request===locationRequest && destination;
        const fallback=message=>{if(valid()){explore();toast(message);}};
        if(!navigator.geolocation)return fallback("GPS unavailable. Search or tap a start.");
        toast("Finding your location…");
        navigator.geolocation.getCurrentPosition(pos=>{
            if(!valid())return;
            const {latitude,longitude,accuracy}=pos.coords;
            const point=project(latitude,longitude);

            if(!(accuracy<=50))return fallback("GPS is imprecise. Choose a start or retry.");
            $(".notice").textContent="";
            gps=point;fixTime=Date.now();routeFrom({point,name:"My location",kind:"GPS"});
        },()=>fallback("Could not get your location. Search or tap a start."),{enableHighAccuracy:true,timeout:10000});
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
            (stats.ascent===null?" · Climb unknown":" · ↑ "+Math.round(stats.ascent)+" m ↓ "+Math.round(stats.descent)+" m");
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
        if(compassAim){compassAim=false;compassTarget={name:p.name==="Dropped pin"?"Picked point":p.name||"Picked point",point:p.point.slice()};return compassView();}
        if(trip?.adding && itinerary && !tracking){
            trip.adding=false;trip.stops.push({name:p.name||"Stop",point:p.point.slice()});
            const t=trip,mode=t.mode,walk=t.routes.walk;
            // A walk with stops is joined from walking legs on the open map, or from the street tiles.
            const ends=[t.from.point,...t.stops.map(s=>s.point),t.to.point];
            const legs=ends.slice(1).map((q,i)=>reachPin(api.route(ends[i],q)||{line:[],steps:[],metres:0,incomplete:true},ends[i],q));
            t.routes.walk=legs.every(l=>l && !l.incomplete && l.line.length)?joinLegs("walk",legs.map(l=>({...l,seconds:l.metres/1.25}))):walk;
            t.routes.drive=t.routes.bike=null;t.state.drive=t.state.bike="…";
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
            center=p.point.slice();zoom=.18;moved=true;picked=p;$("canvas").setAttribute("aria-label","Map of "+p.name);render();
            $("input").blur();return explore();
        }
        stopGuide();
        picked=p; center=p.point.slice(); zoom=Math.max(.94,zoom); itinerary=null; $("input").blur(); explore();
    }
    const savedAnywhere=p=>{try{const [lat,lon]=degrees(p.point);return !!bookmarkLists.at(marks||bookmarkLists.load(),lat,lon);}catch(_){return false;}};
    // The bookmarks of the lists shown on the map, as this map's pins.
    function markPins(){
        return bookmarkLists.visible(marks||bookmarkLists.load()).map(m=>({name:m.name,kind:m.kind,point:project(m.lat,m.lon),mark:m.id,
            ...(m.address?{address:m.address}:{})}));
    }
    function storeMarks(done){
        try{bookmarkLists.save(marks);pins=markPins();done?.();render();return true;}
        catch(_){marks=bookmarkLists.load();toast("Could not save on this device.");return false;}
    }
    // Saved: the lists, each with its count and its switch for the map (Organic Maps' bookmark lists, Google Maps' You).
    function savedLists(){
        tab="saved";markList=null;
        marks=bookmarkLists.load();
        const rows=marks.lists.map((l,i)=>'<div class="item bm-list"><button type="button" class="item" data-act="bmopen-'+i+'">'+icon("bookmarks")+'<span>'+escape(l.name)+
            '<small>'+bookmarkLists.count(marks,l.id)+" place"+(bookmarkLists.count(marks,l.id)===1?"":"s")+(l.shown===false?" · Hidden on the map":"")+'</small></span></button>'+
            button("bmshow-"+i,l.shown===false?"visibility_off":"visibility",l.shown===false?"Show "+l.name+" on the map":"Hide "+l.name+" on the map","",false)+'</div>').join("");
        panel("Saved",marks.lists.length+" list"+(marks.lists.length===1?"":"s")+" · On this device",button("bm-new","add","New list")+button("history","history","Destinations"),rows);
    }
    function savedList(i){
        marks=bookmarkLists.load();
        const l=marks.lists[i];
        if(!l)return savedLists();
        markList=l.id;
        const items=marks.marks.filter(m=>m.list===l.id);
        results=items.map(m=>({name:m.name,kind:m.kind,point:project(m.lat,m.lon),mark:m.id,...(m.address?{address:m.address}:{})}));
        panel(l.name,items.length+" place"+(items.length===1?"":"s")+(l.shown===false?" · Hidden on the map":""),
            button("bm-showmap","map","Show on map","primary")+button("bm-rename","edit","Rename")+button("bm-gpx","download","Export GPX")+button("bm-kml","download","Export KML")+
            button("bm-delete","delete","Delete list")+button("saved","arrow_back","Lists"),
            items.length?items.map((m,j)=>'<div class="item bm-mark"><button type="button" class="item" data-act="pick'+j+'">'+icon("location_on")+'<span>'+escape(m.name)+
                '<small>'+escape(m.kind+" · "+m.lat.toFixed(5)+", "+m.lon.toFixed(5))+'</small></span></button>'+button("bmmove-"+j,"drive_file_move","Move "+m.name,"",false)+'</div>').join(""):
                "<p>No places in this list. Choose a place and tap Save.</p>");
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
    function askName(title,value,done,back){
        nameDone={done,back};
        panel(title,"Name of the list",button("bm-name-ok","check","Save","primary")+button("bm-name-cancel","close","Cancel"),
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
            storeMarks(savedLists);
        },savedLists);
        if(key.startsWith("bmopen-"))return savedList(index);
        if(key.startsWith("bmshow-")){
            const l=marks.lists[index];
            if(l){bookmarkLists.shown(marks,l.id,l.shown===false);storeMarks(savedLists);}
            return;
        }
        if(key.startsWith("bmsave-")){
            const l=marks.lists[index];
            if(!l || !picked)return;
            const [lat,lon]=degrees(picked.point);
            try{bookmarkLists.add(marks,l.id,{name:picked.name,kind:picked.kind,lat,lon,address:typeof picked.address==="string"?picked.address:""});}catch(e){return toast(e.message);}
            return storeMarks(()=>{toast("Saved in "+l.name);explore();});
        }
        if(!current)return savedLists();
        const at=marks.lists.indexOf(current);
        switch(key){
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
            ...world(width,$(".panel").getBoundingClientRect().top-top)];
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
    function sortChips(){
        return '<div class="sorts" role="group" aria-label="Sort results">'+[["relevance","Relevance"],["open","Open now"],["distance","Distance"]]
            .map(([key,label])=>'<button type="button" data-act="sort-'+key+'" aria-pressed="'+(placeSort===key)+'">'+label+'</button>').join("")+'</div>';
    }
    function placeKind(p){
        const kind=String(p.kind||"Place");
        return kind.charAt(0).toUpperCase()+kind.slice(1);
    }
    function placeAddress(p){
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
        if(placeText!==text){placeSort="relevance";placeText=text;}
        const request=near={text,origin,gps:!!fresh,zoom,center:center.slice(),places:true};
        field.classList.add("nearby");field.classList.remove("searching","changed");
        expandResults(false);
        const live=()=>near===request;
        const title=intent.category?.title||text.trim();
        const pool=new Map(),started=Date.now(),limit=window.mapSearchLimit||12000;
        let ranked=[],status="Searching…",radius=0;
        const worth=placeSearch.probe(intent);
        function add(p){
            if(!p?.name || p.kind==="Address" || !Array.isArray(p.point) || !worth(p))return;
            const key=fold(p.name)+"|"+Math.round(p.point[0]/40)+"|"+Math.round(p.point[1]/40);
            const old=pool.get(key);
            // Its own details object: the hours join (hoursLater) fills it in place for the ranked copies too.
            if(!old || Object.keys(p.meta||{}).length>Object.keys(old.meta||{}).length)pool.set(key,{...p,meta:{...(p.meta||{})},gap:distance(origin,p.point)});
        }
        function show(){
            if(!live())return;
            results=sortPlaces(ranked).slice(0,24);
            const rows=results.map((p,i)=>placeRow(p,i,metres(p.gap))).join("");
            const where=request.gps?"My location":area?"This area":"Map center";
            const searching=status==="Searching…";
            panel(title,[where,radius?"Within "+metres(radius):"",rows||searching?status:"Nothing found"+(status?" · "+status:"")].filter(Boolean).join(" · "),"",
                button("near-gps","my_location","Near me")+button("all-maps","search","Search all maps")+(ranked.length?sortChips():"")+
                (rows||'<p>'+(searching?"Searching…":ranked.length?"None of these places is open now by its mapped hours.":"No matching places nearby.")+'</p>'),true);
            render();
        }
        resort=show;
        // The open map answers at once, before any other map or tile is read.
        if(!outside){
            const t0=performance.now();
            for(const p of api.points||[])add(p);
            ranked=placeSearch.rank([...pool.values()],intent,origin);
            console.info("MRMAP "+JSON.stringify({type:"place-search",ms:Math.round(performance.now()-t0),places:api.points?.length||0,hits:ranked.length}));
        }
        show();
        let saved=[],directory=null;
        try{saved=(await within(regionFiles.list(),limit))||[];}catch(_){}
        try{
            if(!retail){const response=await within(fetch("/shell/start/retail.json"),limit);if(response?.ok)retail=await response.json();}
            if(!venues){const response=await within(fetch("/shell/start/venues.json"),limit);if(response?.ok)venues=await response.json();}
        }catch(_){}
        if(!live())return;
        // Chains of the bundled directory whose brand matches the query, with their branches.
        directory=(retail||[]).filter(([brand,kind])=>placeSearch.textScore({name:brand,kind,meta:{b:brand}},intent)>=.9);
        const loaded=new Map();
        let partial="";
        for(const r of placeSearch.radii){
            if(!live())return;
            if(Date.now()-started>limit){partial="Results so far · Some maps did not answer";break;}
            radius=r;
            const box=[origin[0]-r,origin[1]-r,origin[0]+r,origin[1]+r],bounds=geographic(box);
            const [w,s,e,n]=bounds,inBox=pt=>pt[0]>=box[0] && pt[1]>=box[1] && pt[0]<=box[2] && pt[1]<=box[3];
            for(const [brand,kind,branches] of directory)for(const [lat,lon,town,state,country,street,branch] of branches){
                if(lon<w || lon>e || lat<s || lat>n)continue;
                add({name:branch && !fold(branch).startsWith(fold(brand))?brand+" · "+branch:brand,kind:kind+" store",point:project(lat,lon),
                    address:[street,town,state].filter(Boolean).join(", "),meta:{b:brand,c:kind+" store",n:country,r:state}});
            }
            for(const [name,kind,lat,lon,town,state,address] of venues||[]){
                if(lon<w || lon>e || lat<s || lat>n)continue;
                add({name,kind,point:project(lat,lon),address:[address,town,state].filter(Boolean).join(", ")});
            }
            for(const area of [...bundled,...saved.map(id=>({id,bounds:JSON.parse(id)}))]){
                const [l,b,rr,t]=area.bounds;
                if(area.id===activeId || l>e || rr<w || b>n || t<s)continue;
                try{
                    if(!loaded.has(area.id)){
                        const pack=await within(loadRegion(area.id),limit);
                        if(!live())return;
                        loaded.set(area.id,pack?{grid:projection(pack.region),index:localMap.index({...pack,edges:[]})}:null);
                    }
                    const other=loaded.get(area.id);
                    if(!other)continue;
                    for(const hit of other.index.points){
                        const point=project(...other.grid.degrees(hit.point));
                        if(inBox(point))add({...hit,areaId:area.id,original:hit,point});
                    }
                }catch(_){loaded.set(area.id,null);}
            }
            if(stream){
                try{
                    const read=stream.search(bounds,"places",project,box,streaming,live,rows=>{
                        for(const row of rows){
                            if(row[1]==="Address")continue;
                            const meta=placeSearch.rowDetails(row)||undefined;
                            add({name:row[0],kind:row[1],point:[row[2],row[3]],meta,
                                address:[meta?.a||row[7],meta?.l||row[5]].filter(Boolean).join(", ")});
                        }
                    });
                    const answer=await within(read,Math.max(50,limit-(Date.now()-started)));
                    if(answer===undefined)partial="Results so far · Some maps did not answer";
                    else if(answer)partial=answer;
                }catch(_){partial="Partial map coverage";}
            }
            if(!live())return;
            ranked=placeSearch.rank([...pool.values()],intent,origin);
            show();
            if(placeSearch.enough(ranked,r))break;
        }
        if(!live())return;
        // Nothing here: the general search names a reason, other maps and cities.
        if(!ranked.length)return search(text,true,false,false,true);
        status=partial||"Straight line";
        show();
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
        const rows=[],seen=new Set(),done=new Set(),found=[];
        const keep=list=>{
            for(const r of list){
                if(r[1]!=="Address" || !Array.isArray(r[4]) || !fold(r[4][0]+" "+r[4][1]).includes(key.word))continue;
                const id=r[0]+"|"+Math.round(r[2])+"|"+Math.round(r[3]);
                if(!seen.has(id)){seen.add(id);rows.push(r);}
            }
        };
        const add=hit=>{if(!found.some(h=>h.name===hit.name && distance(h.point,hit.point)<5))found.push({...hit,gap:distance(origin,hit.point)});};
        const exact=()=>found.filter(h=>!/^Nearest match/.test(h.note||""));
        // Installed maps first: the open map and the saved ones.
        if(!outside)for(const hit of api.search(text,origin))if(hit.kind==="Address")add(hit);
        let saved=[];
        try{saved=(await within(regionFiles.list(),limit))||[];}catch(_){}
        for(const area of [...bundled.filter(a=>a.id!==activeId),...saved.filter(id=>id!==activeId).map(id=>({id}))]){
            if(!live() || exact().length)break;
            try{
                const pack=await within(loadRegion(area.id),limit);
                if(!pack)continue;
                const grid=projection(pack.region),index=localMap.index({...pack,edges:[]},true);
                for(const hit of index.search(text,grid.project(...degrees(origin))))if(hit.kind==="Address"){
                    const point=project(...grid.degrees(hit.point));
                    add({...hit,areaId:area.id,original:hit,point});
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
            if(tiles.length){
                const answer=await within(stream.search(bounds,"addresses",project,box,streaming && !stored,live,keep,tiles),Math.max(50,limit-(Date.now()-started)));
                if(answer)status=answer;
            }
            if(!live())return;
            if(rows.length)for(const hit of localMap.index({places:rows,edges:[]},true).search(text,origin))if(hit.kind==="Address")add(hit);
        }
        if(!live())return;
        const best=(exact().length?exact():found).sort((a,b)=>a.gap-b.gap)[0];
        // Not an address after all ("24 hour fitness"), or nowhere on the device: the place search.
        if(!best)return window.placeSearch?placeResults(text):search(text,true,false,false,true);
        $("input").value=text;
        select(best);
        if(best.note)toast(best.note+(status?" · "+status:""));
    }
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
                button("near-gps","my_location","Near me")+button("all-maps","search","Search all maps")+(pool.length?sortChips():"")+
                (rows||'<p>'+(status==="Searching…"?status:pool.length?"None of these places is open now by its mapped hours.":"No matches in this view. Tap Search all maps to look farther.")+'</p>'),true);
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
        const finish=status=>{finished=true;clearTimeout(guard);show(status);rank(status);};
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
    async function nearTyped(text,target){
        const live=()=>target?.isConnected && $("input").value.trim()===text.trim();
        await new Promise(done=>setTimeout(done,250));
        if(!live())return;
        // About 5 km around the car (or the map center), whatever the zoom: a place to drive to. 36 place tiles at most,
        // so the search reads every tile instead of a sample.
        const origin=gps && Date.now()-fixTime<=120000?gps:center.slice();
        const box=[origin[0]-5000,origin[1]-5000,origin[0]+5000,origin[1]+5000],bounds=geographic(box);
        const match=localMap.placeMatcher(text),hits=[];
        const add=(name,kind,point,detail)=>{
            if(hits.some(h=>h.name===name && distance(h.point,point)<30))return;
            hits.push({name,kind:detail||kind,point,gap:distance(origin,point)});
        };
        try{
            await stream.search(bounds,"places",project,box,streaming,live,places=>{
                for(const [name,kind,x,y,,town,state,address] of places){
                    if(kind==="Address" || !Number.isFinite(match(localMap.fold(name||""),localMap.fold(kind||""))))continue;
                    add(name,kind,[x,y],[address,town,state].filter(Boolean).join(", ")||kind);
                }
            });
        }catch(_){}
        try{for(const h of await branches(text,origin,bounds))add(h.name,h.kind,h.point);}catch(_){}
        console.info("MRMAP "+JSON.stringify({type:"typed",hits:hits.length,live:live()}));
        if(!live() || !hits.length)return;
        hits.sort((a,b)=>a.gap-b.gap);
        const top=hits.slice(0,8);
        const show=ranked=>{
            if(!live())return;
            typedHits=top;
            target.innerHTML='<div class="eyebrow">Near you</div>'+top.map((h,i)=>'<button class="item" data-act="typed-'+i+'">'+icon("location_on")+'<span>'+escape(h.name)+
                '<small>'+escape(h.kind)+" · "+metres(h.gap)+'</small></span><strong>'+(ranked && h.drive!=null?escape(duration(h.drive)):"")+'</strong></button>').join("");
        };
        show(false);
        try{if(await driveTimes(origin,top)){top.sort((a,b)=>(a.drive??Infinity)-(b.drive??Infinity));show(true);}}catch(_){}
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
            node.append(sectionRow("Search beyond saved maps","Set up global search · Sends submitted searches only",()=>
                setProvider("map.searchProvider","Pelias search receives submitted queries when streaming is on")));
        }
        if(current())signal(seen.size || results.length?"U01":"U00");
    }
    function setProvider(key,label){
        const v=prompt(label+" · HTTPS endpoint. Leave blank to disable.",localStorage.getItem(key)||"");
        if(v===null)return;
        if(!v.trim())localStorage.removeItem(key);
        else if(discovery.provider(v.trim()))localStorage.setItem(key,v.trim());
        else return toast("Enter an HTTPS endpoint without credentials.");
        if(key==="map.speedProvider")clearTraffic(trip);else queryController?.abort();
        regions();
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
        const found=($("#universal")?.childElementCount||0)+results.length+others.length+areas.length+target.childElementCount+($("#business")?.childElementCount||0);
        small.textContent=found?(outcome==="timeout"?"Results so far · Some maps did not answer":"Available offline"):
            outcome==="timeout"?"Nothing found in time. Some maps did not answer.":
            outcome==="error"?"Nothing found. Some maps could not be searched.":
            "Nothing found. Check the spelling, or download this area in Maps.";
    }
    function search(text,submitted=true,spoken=false,all=false,general=false){
        clearTimeout(searchTimer);locationRequest++;$(".notice").textContent="";
        tab="explore"; if($("input").value!==text)$("input").value=text;
        const q=window.localMap.fold(text);
        const position=window.localMap.coordinates(text);
        if(position)return showCoordinates(position,submitted);
        if(!all && (window.localMap.category(text) || (submitted && q.endsWith(" near me")))){
            const useGPS=q.endsWith(" near me") || (gps && distance(gps,center)<10 && Date.now()-fixTime<=60000);
            return nearbyPlaces(text,useGPS&&gps?gps:center,useGPS);
        }
        // A submitted street address: found around the person at any zoom.
        if(submitted && !all && !general && localMap.isAddress?.(text))return addressResults(text);
        // A submitted business, brand or place name: ranked places near the person, as a map app's search.
        if(submitted && !all && !general && window.placeSearch && q.length>=3 && !/^\d/.test(q) &&
            !bundled.some(a=>window.localMap.fold(a.name).includes(q) || a.aliases.includes(q)))return placeResults(text);
        const matches=a=>q && (window.localMap.fold(a.name).includes(q)||a.aliases.includes(q));
        areas=bundled.filter(matches);others=[];
        const active=bundled.find(a=>a.id===activeId);
        const query=localQuery(text,active);
        results=api.search(query,center,spoken);
        const local=results.map((p,i)=>'<button class="item" data-act="pick'+i+'">'+icon(p.kind==="Address"?"home_pin":"location_on")+
            '<span>'+escape(p.name)+'<small>'+escape((p.note?p.note+" · ":"")+(p.postal?.locality||p.kind))+' · '+escape(regionName)+'</small></span></button>').join("");
        panel("Search results",areas.length?"Offline maps":results.length?regionName:"Searching offline maps…","",
            (!areas.length && q?button("near-name","travel_explore","Search this area","near-name"):"")+
            '<div id="near"></div><div id="universal"></div><div id="business"></div><div id="areas">'+areas.map(areaRow).join("")+'</div>'+local+'<div id="other"></div>');
        const target=$("#other");
        discover(text,$("#universal"),submitted);
        if(!q){
            if(!results.length)$(".content small").textContent="Enter a place or address";
            return;
        }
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
            for(const area of [...bundled,...ids.map(id=>({id,aliases:[]}))]){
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
                    const hits=index.search(localQuery(text,area),[0,0],spoken);
                    for(const hit of hits.slice(0,5)){
                        const i=others.push({area,hit})-1;
                        target.insertAdjacentHTML("beforeend",'<button class="item" data-act="other-'+i+'">'+icon("location_on")+
                            '<span>'+escape(hit.name)+'<small>'+escape(hit.postal?.locality||hit.kind)+' · '+escape(area.name)+'</small></span></button>');
                    }
                }catch(_){incomplete=true;}
            }
            if(target.isConnected && !areas.length && !results.length && !others.length && q.length>=3){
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
                    if(target.isConnected && $("#universal")?.childElementCount)$(".content small").textContent="Places";
                    return;
                }
                if($("#universal")?.childElementCount){$(".content small").textContent="Places";return;}
                if(wide){
                    $(".content small").textContent=$("#business").childElementCount?"Places":"Nothing found nearby or in saved maps.";
                    return;
                }
                if(q.length>=3)return nearbyPlaces(text);
            }
            if(target.isConnected && !results.length)$(".content small").textContent=areas.length||others.length||target.childElementCount||$("#universal")?.childElementCount||$("#business").childElementCount?"Available offline":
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
        if(startup)panel("Finding your location…","Using this device’s GPS. Your position stays on this device.",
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
                try{if(!await openRegion(match,request))return;}
                catch(_){return failed();}
            }
            leaveOverview();
            gps=project(latitude,longitude);fixTime=Date.now();center=gps.slice();zoom=Math.max(1.25,zoom);
            if(nearRequest){
                $("input").value=nearRequest.text;
                return nearRequest.places?placeResults(nearRequest.text,{origin:gps}):nearbyPlaces(nearRequest.text,gps,true);
            }
            if(startup){
                picked={name:"My location",kind:"GPS ±"+metres(accuracy),point:gps};
                explore();
                panel("My location",regionName+" · "+label,
                    button("share","share","Share pin")+hereActions());
            }else select({name:"My location",kind:"GPS ±"+metres(accuracy),point:gps});
        },failed,{enableHighAccuracy:true,timeout:15000,maximumAge:0});
    }
    function stopVoice(){
        voiceSeq++;if(!recorder)return;recorder.stop();recorder=null;clearTimeout(speech);
        $('[data-act="mic"] .icon').textContent="mic";
        $('[data-act="mic"]').setAttribute("aria-label","Voice search");
    }
    async function listen(){
        if(recorder) {stopVoice();toast("Voice search stopped");return;}
        const bridge=window.localVoice, id=++voiceSeq;
        if(!bridge) return toast("Voice search requires Android WebView. Type a place instead.");
        recorder={pending:true,stop(){bridge.onmessage=null;bridge.postMessage("cancel:"+id);}};
        bridge.onmessage=event=>{
            const {id:request,state,text}=JSON.parse(event.data);
            if(id!==voiceSeq || request!==id)return;
            if(state==="listening"){recorder.pending=false;return toast("Listening offline… Pause to search.");}
            if(state==="partial")return toast(text);
            stopVoice();
            if(state==="cancelled")return;
            if(state==="preparing")return toast("Voice search downloads automatically on unmetered Wi-Fi. Type a place for now.");
            if(state==="denied")return toast("Allow microphone access in Android app settings to search by voice.");
            if(state==="busy" || state==="microphone")return toast("Microphone unavailable. Try again.");
            const query=(text||"").trim().replace(/^(find|search for)\s+/i,"").replace(/[.?!]+$/,"").trim();
            if(state!=="done" || !query)return toast("Could not recognize a place. Try again or type it.");
            search(query,true,true);
        };
        speech=setTimeout(()=>{stopVoice();toast("Voice search timed out. Try again.");},45000);
        $('[data-act="mic"] .icon').textContent="stop_circle";
        $('[data-act="mic"]').setAttribute("aria-label","Cancel voice search");
        toast("Starting offline voice search…");
        bridge.postMessage("start:"+id);
    }
    let watch=null,guideId=0,tracking=false,cueText="",muted=false;
    // The same route for the background guidance service, in degrees.
    function guideService(route,reroute=false){
        trackRecorder.mute?.(muted);
        const drive=route.mode==="drive";
        trackRecorder.guide({line:route.line.map(p=>degrees(p)),metres:route.metres,mode:route.mode||"walk",seconds:seconds(route),reroute,
            steps:route.steps.map(s=>({offset:s.offset,label:s.label,name:String(s.name||""),cue:s.cue})),
            ...(drive?{cues:driveGuide.cueList(route,picked?.point),parts:(route.parts||[]).filter(p=>p.seg).map(p=>[Math.round(p.offset),p.seg])}:{})});
    }
    function stopGuide(){
        guideId++;navState=null;hideBanner?.();
        clearInterval(driveTimer);driveTimer=null;
        if(drive){drive=null;bearing=0;anchor=.44;field.classList.remove("driving","follow");$(".drive-rail")?.remove();$(".speedo")?.remove();$(".nav-banner")?.classList.remove("drive");}
        if(watch!==null)navigator.geolocation.clearWatch(watch);
        watch=null;if(tracking)trackRecorder.stopGuide();tracking=false;cueText="";walkGuide.reset();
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
        cueText="Finding your location…";explore();walkGuide.prepare(itinerary.steps,itinerary.mode);if(!waitingForStart)walkGuide.say("start",itinerary.steps[0]);
        watch=navigator.geolocation.watchPosition(pos=>{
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
                if(!muted)walkGuide.say("start",itinerary.steps[0]);
            }
            const result=track(p,accuracy);
            const say=(...cues)=>{if(!muted)walkGuide.say(...cues);};
            if(result.status==="pause"||result.status==="uncertain"){
                cueText="Waiting for a reliable position";
                if(result.status==="pause" && lastStatus!=="pause")say("pause");
            }else if(result.status==="lost"){
                const byMode=trip?.graph && itinerary.mode && itinerary.mode!=="walk";
                const raw=byMode?modeRouter.route(trip.graph,itinerary.mode,p,picked.point):!itinerary.trail && api.route(p,itinerary.approach?itinerary.line.at(-1):picked.point);
                const updated=!byMode && itinerary.unmapped && raw?reachPin(raw.incomplete?api.pathApproach(p,picked.point)||raw:raw,p,picked.point):raw;
                if(updated && !updated.incomplete){
                    if(itinerary.approach)Object.assign(updated,{approach:itinerary.approach,accepted:true});
                    if(itinerary.mode)updated.mode=itinerary.mode;
                    itinerary=updated;track=walkGuide.tracker(updated);guideService(updated);walkGuide.prepare(updated.steps,updated.mode);say("reroute",updated.steps[0]);cueText="Route updated";
                }else{
                    if(lastStatus!=="lost")say("lost");
                    cueText=itinerary.trail?"Off trail · Check your position":"Off route · no connected path nearby";
                    if(itinerary.trail){gps=p;fixTime=Date.now();render();}
                }
            }else if(result.status==="end"){
                stopGuide();say("end");explore();return toast("End of mapped route. Check the destination pin.");
            }else{
                gps=p;fixTime=Date.now();center=p.slice();zoom=Math.max(zoom,itinerary.mode==="drive"?.5:1.6);
                if(lastStatus==="lost")say("onRoute");
                navState=result;
                const step=result.step;
                cueText=metres(Math.max(0,result.remaining))+" · "+(step?step.label+" · "+step.name:"End of mapped route");
                if(result.status==="ahead")say("ahead",step,result.remaining);
                if(result.status==="turn")say("turn",step);
            }
            lastStatus=result.status;
            if(tab==="explore" && $('[data-act="stop-guide"]'))explore();else render();
        },error=>{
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
        if(key.startsWith("person-"))return people?.handle(key.slice(7));
        if(/^bm/.test(key))return bookmarkAction(key);
        if(key.startsWith("sos-")){if(key==="sos-open"||key==="sos-position"){tab="people";$("input")?.blur();field.classList.add("people-open");}return sos?.handle(key.slice(4));}
        if(/^(alt-|avoid-|along|alongpick-|send-|rep-yes-|rep-no-)/.test(key) || ["add-stop","report","back-drive","overview","recenter","take-faster","skip-faster","retry-drive","arrive-parking","drive-start","drive-notify"].includes(key))return driveAction(key);
        if(key==="close" && field.classList.contains("people-open"))return explore();
        if(outside && key==="saved")leaveOverview();
        if(key==="all-maps"){
            const query=(near?.text||$("input").value).replace(/ near me$/i,"");
            near=null;$("input").blur();
            return search(query,true,false,true);
        }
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
        if(key.startsWith("area-"))return chooseArea(areas[Number(key.slice(5))].id);
        if(key.startsWith("other-")){
            const {area,hit}=others[Number(key.slice(6))];
            return chooseArea(area.id,hit);
        }
        if(key.startsWith("region-"))return chooseArea(regionIds[Number(key.slice(7))]);
        if(key.startsWith("pick"))return select(results[+key.slice(4)]);
        if(key.startsWith("typed-"))return select(typedHits[+key.slice(6)]);
        if(key.startsWith("find-"))return search(key.slice(5));
        if(key.startsWith("hike-"))return hikeAction(key);
        if(key.startsWith("trk-") || key.startsWith("bg-"))return trackAction(key);
        if(key==="gpx-import")return $("#gpx-file").click();
        if(key==="gpx-export")return shownTrack?exportGpx(shownTrack):undefined;
        if(key==="track" || key==="alert-track"){$(".alert").hidden=true;return trackPanel();}
        if(key==="alert-close"){$(".alert").hidden=true;return;}
        if(key==="update-open"){$(".alert").hidden=true;return regions();}
        if(key==="hike")return openHike();
        switch(key){
        case "mode-drive":case "mode-walk":case "mode-bike":{
            const m=key.slice(5);
            if(!trip || tracking)return;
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
        case "trip-stop":
            if(!trip || tracking)return;
            trip.adding=true;return toast("Tap the map or search to add a stop.");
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
            destination=picked;picked=null;$("input").value="";explore();return routeGPS();
        case "route-gps":return routeGPS();
        case "cancel-start":{
            locationRequest++;$(".notice").textContent="";
            const shared=destination?.kind==="Last shared position";
            picked=shared?null:destination;destination=null;routeRequest=null;
            if(shared && people)return openAccount();
            return explore();
        }
        case "close":
            if(outside && $(".content h2").textContent==="My location")return panel("Explore","Tap the map to drop a pin");
            if(field.classList.contains("searching")){
                $("input").blur();$("input").value="";return explore();
            }
        case "clear": stopGuide();locationRequest++;destination=picked=from=itinerary=trip=null; $("input").value=""; return explore();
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
        case "toggle-traffic":
            localStorage.setItem("map.traffic.share",localStorage.getItem("map.traffic.share")==="on"?"off":"on");return regions();
        case "toggle-stream":
            streaming=!streaming;moved=streaming;
            if(!streaming){queryController?.abort();clearTraffic(trip);}
            localStorage.setItem("map.stream",streaming?"on":"off");render();return regions();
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
            marks=bookmarkLists.load();
            const [lat,lon]=degrees(picked.point),old=bookmarkLists.at(marks,lat,lon);
            if(old){bookmarkLists.drop(marks,old.id);return storeMarks(explore);}
            if(marks.lists.length>1)return panel("Save "+picked.name,"Choose a list",button("explore","arrow_back","Back"),
                marks.lists.map((l,i)=>'<button type="button" class="item" data-act="bmsave-'+i+'">'+icon("bookmarks")+'<span>'+escape(l.name)+
                    '<small>'+bookmarkLists.count(marks,l.id)+' places</small></span></button>').join(""));
            if(!confirm("Save this pin on this device? Anyone who opens this app can see it."))return;
            return bookmarkAction("bmsave-0");
        }
        case "share":{
            if(!outside && (!picked || picked.kind==="Last shared position"))return;
            const text=outside?outside.latitude.toFixed(5)+", "+outside.longitude.toFixed(5):
                [picked.meta||picked.address?picked.name:"",placeAddress(picked)||picked.address||"",coord(picked.point)].filter(Boolean).join("\n");
            if(navigator.share)return navigator.share({text}).catch(err=>{if(err.name!=="AbortError")toast(text);});
            if(navigator.clipboard)return navigator.clipboard.writeText(text).then(()=>toast("Coordinates copied"),()=>toast(text));
            return toast(text);
        }
        case "issue-report":
            $(".issue-menu").open=false;
            return window.moquiIssueReport.postMessage("open");
        case "account":return openAccount();
        case "mic":return listen().catch(()=>{stopVoice();toast("Voice input unavailable.");});
        case "gps":return destination?routeGPS():locate();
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
            return {name:picked.name||"the destination",lat,lon,eta:Date.now()+time*1000,metres:left,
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
    }
    function resultsSheet(){
        const grip=$(".sheet-grip");
        let start=null;
        grip.onclick=()=>expandResults(!field.classList.contains("expanded"));
        grip.onpointerdown=e=>{start=e.clientY;grip.setPointerCapture(e.pointerId);};
        grip.onpointercancel=()=>{start=null;};
        grip.onpointerup=e=>{
            if(start!==null && Math.abs(start-e.clientY)>16){
                expandResults(start>e.clientY);
                // A drag can also emit a click. Consume only that click.
                const suppress=event=>{event.stopImmediatePropagation();};
                grip.addEventListener("click",suppress,{capture:true,once:true});
                requestAnimationFrame(()=>grip.removeEventListener("click",suppress,true));
            }
            start=null;
        };
    }
    function gestures(canvas){
        const fingers=new Map();
        let tap, span;
        canvas.onpointerdown=e=>{
            locationRequest++;
            canvas.setPointerCapture(e.pointerId);fingers.set(e.pointerId,[e.clientX,e.clientY]);
            tap=fingers.size===1?[e.clientX,e.clientY]:null;
            if(fingers.size===2)span=distance(...fingers.values());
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
            gesture??={center:center.slice(),zoom};
            const p=[e.clientX,e.clientY]; fingers.set(e.pointerId,p);
            if(tap&&distance(tap,p)>6)tap=null;
            if(fingers.size===1)center=center.map((v,i)=>v+(old[i]-p[i])/zoom);
            if(fingers.size===2){
                const [a,b]=fingers.values(), next=distance(a,b);
                const mid=[(a[0]+b[0])/2,(a[1]+b[1])/2], before=world(...mid);
                zoom=Math.max(.000035,Math.min(6,zoom*next/Math.max(span,1)));span=next;
                const after=world(...mid);center=center.map((v,i)=>v+before[i]-after[i]);
            }
            moved=true;overview=false;bound();render();
        };
        function release(e){
            fingers.delete(e.pointerId);
            if(!fingers.size && gesture){gesture=null;render();}
        }
        canvas.onpointercancel=e=>{release(e);tap=null;};
        canvas.onpointerup=e=>{
            const moving=dragging;dragging=null;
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
                const tapped=[...tapPoint];
                const pick=trip.alternatives.map((r,i)=>({i,gap:Math.min(...r.line.map(q=>distance(pixel(q),tapped)))})).sort((a,b)=>a.gap-b.gap)[0];
                if(pick && pick.gap<26){trip.choice=pick.i;itinerary=trip.routes.drive=trip.alternatives[pick.i];return explore();}
            }
            if(near){
                const hit=near.groups?.find(g=>distance(g.point,p)<=20/zoom);
                if(hit?.items.length===1)select(hit.items[0]);
                else if(hit){
                    const text=near.text,places=near.places;
                    center=hit.point.slice();zoom=Math.min(6,zoom*3);moved=true;render();
                    if(places)placeResults(text,{origin:center,area:true});else nearbyPlaces(text);
                }
                return;
            }
            if(outside || !inside(p))return select({point:p,name:"Dropped pin",kind:"Coordinates"});
            let found=null,gap=16/zoom;
            for(const point of api.points){const d=distance(p,point.point); if(d<gap){found=point;gap=d;}}
            select(found||{point:p,name:"Dropped pin",kind:"Coordinates"});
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
        const read=window.moquiDesktop?.packages?.overture;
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
                await streetStream.install(part,window.moquiDesktop?.packages?.overture,s=>{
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
                if(!controller.signal.aborted)await openRegion(covering||savedId);
                return;
            }
            if(controller.signal.aborted)return;
            const sectionName=candidate.name==="Map section" ? candidate.lat.toFixed(3)+", "+candidate.lon.toFixed(3) : candidate.name;
            if(transferPort)return backgroundJob({area:{lat:candidate.lat,lon:candidate.lon,km:candidate.km,
                name:sectionName.slice(0,66)+" · "+candidate.km+" km"}});
            const pack=await areaDownload.download({...candidate,name:sectionName.slice(0,66)+" · "+candidate.km+" km",signal:controller.signal,progress:(stage,count)=>{
                transfer=stage+" · "+(count/1048576).toFixed(1)+" MB received";
                if($("#transfer"))$("#transfer").textContent=transfer;
            }});
            if(controller.signal.aborted)return;
            const file=new File([JSON.stringify(pack)],"area.json");
            if(file.size>32*1024*1024)throw Error("This section exceeds 32 MB. Choose a smaller square.");
            const id=await regionFiles.install(file);
            if(!regionIds.includes(id))regionIds.push(id);
            hoursWait=0;hoursSweep();
            if($("#transfer") && !controller.signal.aborted){
                const here=outside?[outside.latitude,outside.longitude]:gps?degrees(gps):null;
                if(!await openRegion(id))return;
                if(here && inside(project(...here))){
                    gps=project(...here);center=gps.slice();render();
                }
                toast("Available offline · "+pack.places.length+" searchable places and addresses");
            }else toast("Map saved. Open it in Maps.");
        }catch(error){
            if(!controller.signal.aborted){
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
        tab="explore";
        panel("Offline maps",job?transfer:"Choose a country, region or city","",
            '<input type="search" id="region-query" placeholder="Search countries, regions and cities" aria-label="Search countries, regions and cities">'+
            '<div id="region-options"></div><div id="suggested"></div>'+
            (sectionJob?button("show-section","download",sectionJob.status):button("catalog","public","Countries and regions","item"))+
            '<details><summary>Walking sections</summary>'+
            button("browse","search",job?"View download":"City or coordinates")+button("nearby","my_location","Near me")+
            button("plan-center","crop_free","Download walking section","item")+"</details>"+
            '<div id="installed"></div>'+
            (activeId.startsWith("[")?button("remove-region","delete","Remove current map"):"")+
            '<details><summary>Included sample maps</summary><div id="samples"></div></details>'+
            button("voice-model","volume_up","Offline voice","item")+
            '<details><summary>Map settings</summary>'+
            button("search-provider","search","Global search · "+(localStorage.getItem("map.searchProvider")?"Configured":"Device index"))+
            button("speed-provider","traffic","Traffic · "+(localStorage.getItem("map.speedProvider")?"Configured":"Off"))+
            button("toggle-stream","cloud","Stream map · "+(streaming?"On":"Off"))+
            '<small>Streaming saves recent tiles and sends visible map areas to Overture on AWS.</small>'+
            button("toggle-traffic","traffic","Share anonymous speeds · "+(localStorage.getItem("map.traffic.share")==="on"?"On":"Off"))+
            '<small>While you drive, the app sends your server the speed on each whole road segment, never the first or last of a trip, with no account or device. Other drivers see traffic from it.</small>'+
            '<input id="map-file" type="file" accept=".json,application/json" hidden>'+
            button("credits","info","Data licenses")+
            button("clear-stream","delete_sweep","Clear browsing cache")+button("import","file_open","Import file")+button("account","person","Sharing account")+"</details>");
        const target=$("#installed");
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
            const row=document.createElement("button");
            row.dataset.act="region-"+i;row.className="item";
            row.innerHTML=icon(id===activeId&&!outside?"check_circle":"offline_pin")+"<span>"+escape(record.name)+
                "<small>"+(new Blob([record.raw]).size/1048576).toFixed(1)+" MB · On device</small></span>";
            target.prepend(row);
        }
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
        regionName=(data.region?.name || "Central Florence")+(data.joined?.length>1?" + "+(data.joined.length-1)+" joined":"");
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
        labelsInView=api.points.filter(p=>p.kind!=="Address" && p.name.length<=34);
        waterPoints=api.points.filter(p=>waterPoint(p.kind));
        window.terrain?.set(data);contourIndex=regionIndex=null;if(stream)window.terrain?.useSource?.(key=>streetStream.item(key));if(hike)hike.result=null;
        for(const item of [...data.land,...data.roads,...(data.waterways||[])]){
            const path=item[typeof item[1]==="string"?2:1];
            const xs=path.map(p=>p[0]),ys=path.map(p=>p[1]);
            item.box=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
        }
        field.innerHTML='<canvas aria-label="Street map of central Florence"></canvas><div id="people-pins"></div><div class="top"><form>'+icon("search")+
            '<input aria-label="Search Florence" type="search" placeholder="Search Florence" autocomplete="off">'+button("mic","mic","Voice search","",false)+
            issueMenu()+'</form>'+
            '<div class="chips">'+button("data","offline_pin","Maps")+button("find-Gas","local_gas_station","Gas")+button("find-Food","restaurant","Food")+
            button("find-Coffee","local_cafe","Coffee")+button("find-Grocery","local_grocery_store","Grocery")+button("find-Parking","local_parking","Parking")+
            button("find-EV charging","ev_station","EV charging")+button("find-Trails","hiking","Trails")+button("find-Water","water_drop","Water")+button("hike","route","Plan hike")+button("track","fiber_manual_record","Record")+button("find-Hot springs","hot_tub","Hot springs")+button("find-Museum","museum","Museums")+'</div></div>'+
            button("near-center","refresh","Search this area","area-refresh")+
            '<aside class="rail">'+button("gps","my_location","Locate","round",false)+button("plus","add","Zoom in","round",false)+button("minus","remove","Zoom out","round",false)+button("home","center_focus_strong","Reset","round",false)+(compass?button("compass","explore","Compass","round",false):"")+(sos?.available?'<button type="button" class="round sos-rail" aria-label="SOS" data-act="sos-open">SOS</button>':"")+'</aside>'+
            '<section class="panel"><div class="ruler"></div><span class="tile-state" hidden></span><div class="credit">© OpenStreetMap contributors · Overture · ANNCSU</div><div class="notice" role="status"></div><div class="alert" role="alert" hidden></div><button type="button" class="sheet-grip" aria-label="Show list" aria-expanded="false"><span></span></button><div class="content"></div><nav>'+
            button("explore","explore","Explore")+button("saved","bookmarks","Saved")+'<button type="button" data-act="people">'+icon("group")+'<span id="people-status">People</span></button></nav></section>';
        $("canvas").setAttribute("aria-label","Street map of "+regionName);
        $("input").placeholder="Search places, addresses or maps";
        $("input").setAttribute("aria-label","Search places, addresses or maps");
        if(data.region)$(".credit").textContent="© OpenStreetMap contributors · Overture · Maps";
        field.onclick=e=>{const b=e.target.closest("[data-act]");if(b)action(b.dataset.act);};
        if(trackNotice){const text=trackNotice;trackNotice=null;setTimeout(()=>toast(text));}
        $("form").onsubmit=e=>{e.preventDefault();stopVoice();$("input").blur();search($("input").value);};
        $("input").oninput=e=>{locationRequest++;stopVoice();if(e.target.value.trim().length>=2)search(e.target.value,false); else explore();};
        resultsSheet();gestures($("canvas"));explore();return true;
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
        let id;
        try {id=localStorage.getItem("map.active");}catch(_){}
        if(id) {
            try {await openRegion(id);}
            catch(_){await openRegion("");toast("Could not restore the selected map.");}
        } else await openRegion("");
        if(people && sessionStorage.getItem("map.return.people")==="yes")tab="people";
        else locate(true);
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
