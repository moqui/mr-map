test("A GPS fix at Orem Public Library opens the Orem map, with its full address offline",async()=>{
    const field=document.getElementById("field"),get=s=>field.querySelector(s);
    if(!get("canvas"))await new Promise(resolve=>{
        const observer=new MutationObserver(()=>{if(get("canvas")){observer.disconnect();resolve();}});
        observer.observe(field,{childList:true,subtree:true});
    });
    await window.startupFix.success({coords:{latitude:40.298644,longitude:-111.694553,accuracy:5}});
    assert.equal(localStorage.getItem("map.active"),"orem");
    const find=q=>{get("input").value=q;get("input").dispatchEvent(new Event("input"));};
    find("Orem");
    assert.ok(get(".area").textContent.includes("Orem, Utah"));
    assert.ok(!get(".area").textContent.includes("Provo"));
    find("Orem Public Library");
    assert.ok(get('[data-act="pick0"]').textContent.includes("Orem Public Library"));
    find("58 N. State St., Orem, UT 84057");
    assert.ok(get('[data-act="pick0"]').textContent.includes("North State Street 58"));
    get('[data-act="pick0"]').click();
    // The source city is in capitals; the card shows it in title case.
    assert.ok(get(".content").textContent.includes("Orem UT 84057"));
    assert.ok(window.requests.every(path=>path.startsWith("/shell/start/")));
});
test("Street direction, house number, postal city, state, ZIP and unit must agree",async()=>{
    const pack=await (await fetch("/shell/start/orem-walk.json")).json();
    const api=localMap.index(pack,true);
    const find=q=>api.search(q,[1500,1500]).filter(p=>p.kind==="Address" && !p.note);
    const library=api.search("Orem Public Library",[1500,1500])[0];
    for(const q of ["58 North State Street","58 N State St Orem UT 84057","North State St 58","58 N State St 84057","58 N State St Orem Utah 84057"]){
        assert.equal(find(q)[0].name,"North State Street 58");
        assert.equal(Math.round(localMap.distance(library.point,find(q)[0].point)),22);
    }
    for(const q of ["58 N State St Provo","58 N State St Orem MO","58 N State St 84604","58 N State St Apt 777","999999 N State St"])
        assert.equal(find(q).length,0,q);
    assert.ok(!find("58 S State St").some(p=>p.name==="North State Street 58"));
    assert.equal(find("44 N Garden Park Dr #6 Orem UT 84057")[0].name,"North Garden Park Drive 44 6");
    assert.ok(!find("6 North Garden Park Drive").some(p=>p.name==="North Garden Park Drive 44 6"));
    for(const [area,q] of [["utah","3199 N Cottonwood Ln Provo UT 84604"],["missouri","715 W Stewart Rd Columbia MO 65203"]]){
        const map=await (await fetch("/shell/start/"+area+"-walk.json")).json();
        assert.equal(localMap.index(map,true).search(q,[0,0])[0].kind,"Address");
    }
});
test("Grid and short address forms, with the nearest house number as a labelled fallback",()=>{
    // A synthetic grid street near 0°, 0°: "North 1300 West" with numbers 400 to 480.
    const region={name:"Grid town",bounds:[0,0,0.01,0.01],scale:111320*Math.cos(0.005*Math.PI/180),credits:"Test"};
    const fields=n=>["North 1300 West",String(n),"","GRIDTOWN","UT","84000","US"];
    const pack={release:"test",region,land:[],roads:[],edges:[[0,1,3,"North 1300 West",[[100,100],[100,900]]]],
        places:[400,420,440,460,480].map((n,i)=>["North 1300 West "+n,"Address",100,100+i*100,fields(n)])};
    const api=localMap.index(pack,true);
    for(const q of ["440 N 1300 W","440n 1300w","440 north 1300 west","n440 w1300","440 N 1300 W Gridtown UT"]){
        const hit=api.search(q,[0,0])[0];
        assert.ok(hit && hit.name==="North 1300 West 440" && !hit.note,q+" → "+hit?.name);
    }
    // The last direction is missing: same number, labelled.
    const short=api.search("440n 1300",[0,0])[0];
    assert.equal(short.name,"North 1300 West 440");
    assert.ok(short.note.startsWith("Matching number"),short.note);
    // No such number: the closest number on the street, labelled.
    const near=api.search("452 N 1300 W",[0,0])[0];
    assert.equal(near.name,"North 1300 West 460");
    assert.equal(near.note,"Nearest match on this street");
    // Out-of-range whole numbers with directions are an address, never coordinates "out of range".
    for(const q of ["440n 1300w","454n 400w","452 N 1300 W"])assert.equal(localMap.coordinates(q),null,q);
    assert.ok(localMap.coordinates("40 N 111 W").valid && localMap.coordinates("37.74 N 119.57 W").valid);
    // A wrong city never gives a nearest match.
    assert.equal(api.search("452 N 1300 W Elsewhere",[0,0]).length,0);
});
test("The phone compiler keeps postal fields after serialization, even on a numbered street",()=>{
    const area=areaDownload.create("Neighborhood",40,-111);
    const bbox={xmin:-111.002,xmax:-111,ymin:40,ymax:40};
    area.accept("transportation/segment",{class:"residential",subtype:"road",bbox,
        geometry:{type:"LineString",coordinates:[[-111.002,40],[-111,40]]},connectors:[{connector_id:"a",at:0},{connector_id:"b",at:1}]});
    for(const [number,unit] of [["7","210"],["210","1"],["210",""]]){
        area.accept("addresses/address",{street:"East 400 South",number,unit,bbox,geometry:{coordinates:[-111,40]},
            postal_city:"Orem",address_levels:[{value:"UT"},{value:"OREM"}],postcode:"84057",country:"US"});
    }
    const pack=JSON.parse(JSON.stringify(area.finish()));
    const find=q=>localMap.index(pack,true).search(q,[0,0]).filter(p=>!p.note).map(p=>p.name);
    assert.deepEqual(find("210 E 400 S Orem UT 84057"),["East 400 South 210","East 400 South 210 1"]);
    assert.deepEqual(find("7 E 400 S Apt 210"),["East 400 South 7 210"]);
    assert.deepEqual(find("7 E 400 S Apt 211"),[]);
});
test("Search the city picker without a network",async()=>{
    await locationOverview.load();
    const center=locationOverview.cities("Orem UT")[0];
    assert.ok(center.name.startsWith("Orem, UT"));
    assert.ok(localMap.projection(areaDownload.create(center.name,center.lat,center.lon).pack.region).inside(
        localMap.projection(areaDownload.create(center.name,center.lat,center.lon).pack.region).project(40.298644,-111.694553)));
});
test("Walk from Orem City Park to both library pins on the offline graph",async()=>{
    const map=await (await fetch("/shell/start/orem-walk.json")).json();
    const api=localMap.index(map);
    const find=q=>api.search(q,[1500,1500])[0];
    const park=find("Orem City Park");
    for(const q of ["Orem Public Library","58 N State St Orem UT 84057"]){
        const target=find(q);
        const trip=api.route(park.point,target.point);
        assert.ok(trip,"No route to "+q);
        // The permitted footways take a detour around disconnected park paths.
        assert.ok(trip.metres>=localMap.distance(park.point,target.point)-trip.startGap-trip.endGap);
        assert.ok(trip.metres<1400,String(trip.metres));
        assert.ok(trip.endGap>20 && trip.endGap<30);
        const reverse=api.route(target.point,park.point);
        assert.ok(reverse && Math.abs(reverse.metres-trip.metres)<1);
        assert.ok(trip.steps.length>0);
    }
});
test("Keep disconnected paths separate and never invent an entrance",()=>{
    const api=localMap.index({places:[],edges:[
        [0,1,3,"Main",[[100,100],[500,100]]],
        [2,3,3,"Detached",[[400,130],[450,130]]]
    ]});
    assert.equal(api.route([100,100],[425,130]),null);
    assert.equal(api.route([100,100],[425,140]),null);
    const trip=api.route([100,100],[425,125]);
    assert.equal(trip.endGap,25);
    assert.deepEqual(trip.line.at(-1),[425,100]);
    assert.equal(api.route([425,125],[100,100]).startGap,25);
    // A pin beside a lone parking aisle that joins nothing moves to the street, up to 65 m, and keeps the gap.
    const lot=localMap.index({places:[],edges:[
        [0,1,3,"Main",[[100,100],[500,100]]],
        [2,3,3,"service",[[400,145],[450,145]],["service","",""]]
    ]});
    const parked=lot.route([100,100],[425,150]);
    assert.ok(parked,"no route beside the aisle");
    assert.equal(parked.endGap,50);
    assert.deepEqual(parked.line.at(-1),[425,100]);
});
test("A missing final connection cannot start walking guidance",()=>{
    const graph=localMap.index({places:[],edges:[[0,1,3,"Street",[[10,10],[150,10]]]]});
    const incomplete=graph.route([10,10],[140,56]);
    assert.ok(incomplete.incomplete);
    assert.equal(incomplete.endGap,46);
    assert.deepEqual(incomplete.line.at(-1),[140,10]);
});
