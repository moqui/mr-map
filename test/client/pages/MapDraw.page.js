// Synthetic shapes only. Tile 14/9122/8236 is near 0.99°S 20.4°E.
const Z=14,X=9122,Y=8236;
const read=bytes=>vectorMaps.decode(bytes);
const feature=(type,properties,points)=>({type,extent:4096,properties,loadGeometry:()=>[points.map(([x,y])=>({x,y}))]});
const layer=list=>({length:list.length,feature:i=>list[i]});
test("A written tile reads back: names, classes, numbers, lines and closed areas",()=>{
    const bytes=mapTiles.encode({transportation:[{type:2,rings:[[[0,0],[100,50],[4096,60]]],properties:{class:"primary",ramp:0,name:"Rue Été"}}],
        water:[{type:3,rings:[[[10,10],[500,10],[500,500],[10,500]]],properties:{class:"lake",depth:2.5}}]});
    const layers=read(bytes),road=layers.transportation.feature(0),lake=layers.water.feature(0);
    assert.deepEqual([road.type,road.properties.class,road.properties.ramp,road.properties.name],[2,"primary",0,"Rue Été"]);
    assert.deepEqual(road.loadGeometry()[0].map(p=>[p.x,p.y]),[[0,0],[100,50],[4096,60]]);
    assert.equal(lake.properties.depth,2.5);
    assert.equal(lake.loadGeometry()[0].length,5,"the ring is closed");
});
test("Downloaded tiles draw with the same classes: roads with their number and one-way, parks, water, ranked places",async()=>{
    const decode=vectorMaps.decode,tiles={
        transportation:{segment:layer([feature(2,{class:"motorway","@name":"Coast Freeway",routes:'[{"ref":"15","network":"US:I"}]',access_restrictions:'[{"access_type":"denied","when":{"heading":"backward"}}]'},[[0,100],[4096,100]]),
            feature(2,{class:"footway",subtype:"road"},[[0,200],[900,200]]),feature(2,{subtype:"rail",class:"standard_gauge"},[[0,300],[4096,300]])])},
        base:{land_use:layer([feature(3,{class:"park"},[[0,0],[4096,0],[4096,4096],[0,4096],[0,0]])]),water:layer([feature(3,{class:"lake"},[[0,0],[800,0],[800,800],[0,800],[0,0]])])},
        places:{place:layer([feature(1,{"@name":"Good Cafe",basic_category:"cafe",confidence:.95},[[50,50]]),feature(1,{"@name":"Gone Cafe",basic_category:"cafe",confidence:.95,operating_status:"permanently_closed"},[[60,60]]),
            feature(1,{"@name":"Doubtful Cafe",basic_category:"cafe",confidence:.3},[[70,70]])])}};
    let out;
    try{
        vectorMaps.decode=b=>tiles[new TextDecoder().decode(b)];
        out=await mapTiles.overture(Z,X,Y,async theme=>new TextEncoder().encode(theme));
    }finally{vectorMaps.decode=decode;}
    const layers=read(out),roads=[...Array(layers.transportation.length).keys()].map(i=>layers.transportation.feature(i).properties);
    assert.deepEqual(roads.map(r=>r.class),["motorway","path","rail"]);
    assert.equal(roads[0].oneway,1);
    const name=layers.transportation_name.feature(0).properties;
    assert.deepEqual([name.name,name.ref,name.network],["Coast Freeway","15","us-interstate"]);
    assert.equal(layers.poi.length,1);
    assert.deepEqual([layers.poi.feature(0).properties.name,layers.poi.feature(0).properties.class,layers.poi.feature(0).properties.rank],["Good Cafe","cafe",1]);
    assert.ok(layers.water && layers.park);
});
test("The tile order: the device, then the network when allowed, then the downloaded tiles; an empty answer is marked missing",async()=>{
    const stored=streetStream.stored,save=streetStream.save,kept=new Map(),asked=[];
    let online=true;
    localStorage.setItem("map.tiles.version",JSON.stringify({path:"planet/test",at:Date.now()}));
    const network=mapTiles.encode({water:[{type:3,rings:[[[0,0],[90,0],[90,90]]],properties:{class:"lake"}}]});
    try{
        streetStream.stored=async key=>kept.has(key)?{bytes:kept.get(key)}:undefined;
        streetStream.save=async(key,bytes)=>{kept.set(key,bytes);};
        const tiles=mapTiles.create({read:async url=>{asked.push(url);return {status:200,bytes:network};},online:()=>online,pack:()=>null,degrees:()=>p=>p});
        const first=read(await tiles.load(Z,X,Y));
        assert.ok(first.water && first.earth,"the ground is under the network tile");
        assert.deepEqual(asked,["https://tiles.openfreemap.org/planet/test/14/9122/8236.pbf"]);
        await tiles.load(Z,X,Y);
        assert.equal(asked.length,1,"the second read comes from the device");
        online=false;
        assert.equal((await tiles.load(Z,X+1,Y)).byteLength,0);
        assert.equal(asked.length,1,"no read with Stream map off");
        assert.ok(tiles.missing.has(Z+"/"+(X+1)+"/"+Y));
    }finally{streetStream.stored=stored;streetStream.save=save;localStorage.removeItem("map.tiles.version");}
});
test("Shapes are cut at the tile edge and lines come back in parts",()=>{
    assert.deepEqual(mapTiles.clipLine([[-1000,10],[2000,10],[9000,10]])[0].map(p=>p[0]),[-128,2000,4224]);
    assert.equal(mapTiles.clipLine([[-1000,-1000],[-900,-900]]).length,0);
    // "Not downloaded here" is about the tiles on the screen, not about each tile that was ever missing.
    const z14=(la,lo)=>"14/"+Math.floor((lo+180)/360*16384)+"/"+Math.floor((1-Math.asinh(Math.tan(la*Math.PI/180))/Math.PI)*8192),gone=new Set([z14(40.7912,-111.8885)]);
    assert.ok(mapTiles.holeAt(gone,16.4,[[40.7,-111.9],[40.7912,-111.8885]]));
    assert.ok(!mapTiles.holeAt(gone,16.4,[[40.7,-111.9]]),"a missing tile beside the screen");
    assert.ok(!mapTiles.holeAt(gone,12.4,[[40.7912,-111.8885]]),"a missing tile of another zoom");
    assert.ok(mapTiles.clipRing([[-500,-500],[9000,-500],[9000,9000],[-500,9000]]).every(([x,y])=>x>=-128 && x<=4224 && y>=-128 && y<=4224));
});
test("Every look has roads, names and the route above the ground; satellite and terrain add their own layer",()=>{
    for(const look of [{},{dark:true},{type:"satellite"},{type:"terrain"},{details:{traffic:true,cycling:true,"3d":true}}]){
        const style=mapGl.style(look),ids=style.layers.map(l=>l.id);
        assert.equal(new Set(ids).size,ids.length,"layer ids");
        for(const l of style.layers)if(l.source)assert.ok(style.sources[l.source],l.id+" has no source");
        assert.ok(ids.indexOf("route")>ids.indexOf("motorway") && ids.indexOf("name-main")>ids.indexOf("route"),ids.join());
        assert.equal(ids.includes("photo"),look.type==="satellite");assert.equal(ids.includes("hills"),look.type==="terrain");
        assert.equal(ids.includes("traffic"),!!look.details?.traffic);
    }
    assert.notEqual(mapGl.style({}).layers[0].paint["background-color"],mapGl.style({dark:true}).layers[0].paint["background-color"]);
    const icon=mapGl.image("shield|us-interstate|215");
    assert.ok(icon.width>=44 && icon.data.some(v=>v));
});
test("A town outline: the ring of the named town, without the edges of the tile cut",async()=>{
    const decode=vectorMaps.decode,PMTiles=vectorMaps.PMTiles,asked=[];
    const town=(points,name="Lakeside",id="t1")=>feature(3,{"@name":name,subtype:"locality",division_id:id,is_land:true},points);
    // The town leaves the first tile on its right side; its other half is in the next tile.
    const shapes=[[town([[3000,1000],[4100,1000],[4100,2000],[3000,2000],[3000,1000]]),town([[0,0],[90,0],[90,90],[0,0]],"Other","t2")],[town([[-4,1000],[500,1000],[500,2000],[-4,2000],[-4,1000]])]];
    let lines;
    try{
        vectorMaps.PMTiles=class{async getZxy(z,x,y){asked.push([z,x,y]);return asked.length<3?{data:new Uint8Array([asked.length-1]).buffer}:undefined;}};
        vectorMaps.decode=b=>({division_area:layer(shapes[new Uint8Array(b)[0]])});
        lines=await streetStream.create(async()=>({}),()=>{}).outline("lakeside",-1,20.4);
    }finally{vectorMaps.decode=decode;vectorMaps.PMTiles=PMTiles;}
    assert.equal(asked[1][1],asked[0][1]+1,"the tile to the right is read too");
    assert.ok(asked.length<=2,"no tile the town does not reach");
    const lon=lines.flat().map(p=>p[1]),step=360/1024,left=asked[0][1]*step-180;
    assert.ok(Math.min(...lon)<left+step && Math.max(...lon)>left+step,"both halves");
    const edge=left+step;
    assert.ok(!lines.some(l=>l.some((p,i)=>i && Math.abs(p[1]-edge)<step/500 && Math.abs(l[i-1][1]-edge)<step/500)),"no line along the cut");
});
test("Kinds of place get their icon",()=>{
    assert.deepEqual(["Coffee shop","Gas station","Italian restaurant","Thing"].map(k=>mapGl.kindIcon(k).symbol),["local_cafe","local_gas_station","restaurant","location_on"]);
});
test("The quick road reader gives what the general tile reader gives, also with a layer after the roads",()=>{
    const bytes=mapTiles.encode({connector:[{type:1,rings:[[[5,5]]],properties:{id:"c"}}],
        segment:[{type:2,rings:[[[0,0],[100,50],[4096,60]]],properties:{class:"motorway",subtype:"road",id:"a","@name":"Côte 東",level:-3,width:2.5,open:true}},
            {type:2,rings:[[[9,9],[1,2]],[[7,7],[8,8]]],properties:{class:"footway",subtype:"road",id:"b"}},{type:2,rings:[[[0,1],[9,9]]],properties:{class:"rail",subtype:"rail"}}],
        zebra:[{type:2,rings:[[[0,0],[1,1]]],properties:{class:"motorway"}}]});
    const plain=read(bytes).segment,quick=streetStream.roadLayer(bytes,null),show=f=>JSON.stringify([f.type,f.extent,f.properties,f.loadGeometry().map(l=>l.map(p=>[p.x,p.y]))]);
    assert.equal(quick.length,2,"roads only");
    for(const i of [0,1])assert.equal(show(quick.feature(i)),show(plain.feature(i)));
    assert.equal(streetStream.roadLayer(bytes,p=>p.class==="motorway").length,1);
});
test("Map reads wait their turn: 14 for routes and searches, 6 more for the map on the screen, the same bytes once, a dropped read never",async()=>{
    const before=window.moquiDesktop,open=[],seen=[];let most=0,running=0;
    try{
        window.moquiDesktop={packages:{overture:(url)=>new Promise(done=>{running++;most=Math.max(most,running);seen.push(url);open.push([url,()=>{running--;done({status:200,bytes:new Uint8Array(1)});}]);})}};
        const read=mapReader(),stop=new AbortController();
        assert.ok(read===mapReader(),"one queue for the app");
        const jobs=[...Array(30).keys()].map(i=>read("u"+i)),twice=read("u3");
        await Promise.resolve();
        assert.equal(open.length,14);
        const tiles=[...Array(6).keys()].map(i=>read("tile"+i,undefined,undefined,new AbortController().signal));
        await Promise.resolve();
        assert.equal(open.length,20,"the map does not wait for a route");
        const dropped=read("late",undefined,undefined,stop.signal).catch(e=>e.name);
        stop.abort();
        while(open.length){open.shift()[1]();await new Promise(r=>setTimeout(r));}
        await Promise.all([...jobs,twice,...tiles]);
        assert.equal(most,20);
        assert.ok(!seen.includes("late"));
        assert.equal(await dropped,"AbortError");
    }finally{window.moquiDesktop=before;}
});
test("A long drive reads the small tiles first and then only the detailed tiles along the way they show",async()=>{
    const n4=16384,n2=4096,lonOf=(x,n)=>x/n*360-180,latOf=(y,n)=>Math.atan(Math.sinh(Math.PI*(1-2*y/n)))*180/Math.PI;
    // One freeway due east along the middle of tile row 8230 (zoom 14), 25 km.
    const row=8230,from=[latOf(row+.5,n4),lonOf(9100.5,n4)],to=[latOf(row+.5,n4),lonOf(9111.5,n4)],asked=[],notes=[];
    const {project,degrees}=localMap.projection({bounds:[19.5,-1.5,21,.5],scale:111320});
    const guide=async(z,x,y)=>{
        assert.equal(z,12);
        const at=(row+.5)/4-y;
        if(at<0 || at>=1)return mapTiles.encode({water:[{type:1,rings:[[[0,0]]],properties:{class:"lake"}}]});
        return mapTiles.encode({transportation:[{type:2,rings:[[[-60,Math.round(at*4096)],[4156,Math.round(at*4096)]]],properties:{class:"motorway"}}]});
    };
    const source=async tiles=>new Map(tiles.map(t=>{
        asked.push(t.y);
        const line=t.y===row?[{props:{id:"f",class:"motorway",subtype:"road"},keys:["e:f:x"+t.x+":0","e:f:x"+(t.x+1)+":0"],coords:[[lonOf(t.x,n4),from[0]],[lonOf(t.x+1,n4),from[0]]]}]:[];
        return [t.key,{tile:t,pieces:line}];
    }));
    const built=await streetStream.trip([from,to],{project,degrees,read:async()=>({}),online:true,source,guide,car:true,log:x=>notes.push(JSON.stringify(x))});
    const r=modeRouter.route(built.graph,"drive",project(...from),project(...to));
    assert.ok(r && Math.abs(r.metres-26900)<900,"metres "+r?.metres);
    assert.equal(built.rounds,0,"no search round by round "+notes.join(" "));
    assert.ok(built.tiles<70,"tiles "+built.tiles);
});
