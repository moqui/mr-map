// Synthetic places and clocks only. Times are UTC instants checked in the place's own time zone.
const s=window.placeSearch;
const denver="America/Denver";
const at=(iso,text,extra={})=>s.status(text,{now:new Date(iso),zone:denver,...extra});
const names=(list)=>list.map(p=>p.name+"@"+p.gap);

test("A brand query lists that brand only, the nearest branch first",()=>{
    const places=[
        {name:"Starbucks",kind:"coffee shop",point:[900,0],meta:{}},
        {name:"Starbucks",kind:"coffee shop",point:[300,0],meta:{}},
        {name:"Starbucks Coffee Company",kind:"coffee shop",point:[2000,0],meta:{b:"Starbucks"}},
        {name:"Corner Cafe",kind:"cafe",point:[40,0],meta:{}},
        {name:"Star Market",kind:"grocery store",point:[20,0],meta:{}}
    ];
    const ranked=s.rank(places,s.understand("Starbucks"),[0,0]);
    assert.deepEqual(names(ranked),["Starbucks@300","Starbucks@900","Starbucks Coffee Company@2000"]);
    assert.deepEqual(names(s.rank(places,s.understand("starbuks near me"),[0,0])).slice(0,1),["Starbucks@300"]);
});

test("Apple Store finds the Apple retail store, not every place with apple in its name",()=>{
    const places=[
        {name:"Apple Spice Kitchen",kind:"restaurant",point:[10,0],meta:{}},
        {name:"Pineapple Express",kind:"restaurant",point:[5,0],meta:{}},
        {name:"Applebee's Grill",kind:"restaurant",point:[15,0],meta:{}},
        {name:"Apple Valley Dental",kind:"dental clinic",point:[30,0],meta:{}},
        {name:"Apple Riverside Mall",kind:"electronics store",point:[1800,0],meta:{b:"Apple",c:"shopping retail electronics store"}},
        {name:"Apple Regional Office",kind:"corporate office",point:[400,0],meta:{b:"Apple",c:"business corporate office"}}
    ];
    const ranked=s.rank(places,s.understand("Apple Store"),[0,0]);
    assert.equal(ranked[0].name,"Apple Riverside Mall");
    assert.ok(!ranked.some(p=>/Spice|Pineapple|Applebee|Dental/.test(p.name)),names(ranked).join());
});

test("A full name beats a word match, and a word match beats a substring",()=>{
    const places=[
        {name:"Harbor Lights",kind:"bar",point:[50,0]},
        {name:"Harbor Lights Bookshop",kind:"bookstore",point:[900,0]},
        {name:"Lights of the Harbor",kind:"gift shop",point:[100,0]},
        {name:"Harborview Lights",kind:"lighting store",point:[20,0]}
    ];
    const ranked=s.rank(places,s.understand("Harbor Lights Bookshop"),[0,0]);
    assert.deepEqual(ranked.map(p=>p.name),["Harbor Lights Bookshop"]);
    const word=s.rank(places,s.understand("harbor lights"),[0,0]).map(p=>p.name);
    assert.equal(word[0],"Harbor Lights");
    assert.ok(word.indexOf("Lights of the Harbor")<word.indexOf("Harborview Lights") || !word.includes("Harborview Lights"));
});

test("Category words find the category by its Overture taxonomy",()=>{
    const intent=s.understand("pharmacy near me");
    assert.equal(intent.category.title,"Pharmacies");
    const places=[
        {name:"Main Street Drug",kind:"pharmacy",point:[600,0]},
        {name:"Pharmacy Lane Bakery",kind:"bakery",point:[10,0]},
        {name:"Corner Health",kind:"health and medical",point:[100,0],meta:{c:"health and medical pharmacy"}}
    ];
    assert.deepEqual(s.rank(places,intent,[0,0]).map(p=>p.name),["Corner Health","Main Street Drug"]);
});

test("Business details come from Overture tile properties and keep only safe links",()=>{
    const d=s.details({brand:JSON.stringify({wikidata:"Q0000001",names:{primary:"Sample Coffee"}}),
        taxonomy:JSON.stringify({primary:"coffee_shop",hierarchy:["food_and_drink","cafe","coffee_shop"]}),
        addresses:JSON.stringify([{freeform:"12 Example Ave",locality:"Sample City",region:"US-UT",country:"US"}]),
        phones:JSON.stringify(["+1 555 0100"]),websites:JSON.stringify(["javascript:alert(1)"]),
        socials:JSON.stringify(["https://www.example.com/sample","http://insecure.example"]),confidence:0.91});
    assert.deepEqual(d,{b:"Sample Coffee",w:"Q0000001",c:"food and drink cafe coffee shop",a:"12 Example Ave",l:"Sample City",
        r:"US-UT",n:"US",p:"+1 555 0100",s:["https://www.example.com/sample"],f:0.91});
    assert.ok(s.validDetails(d));
    assert.ok(!s.validDetails({x:"1"}));
    assert.equal(s.zoneOf("US","US-UT"),"America/Denver");
    assert.equal(s.zoneOf("IT",""),"Europe/Rome");
    assert.equal(s.zoneOf("ZZ",""),null);
});

test("Hours across midnight: open at 01:30, closed at 02:30, in the place's time zone",()=>{
    // 2026-12-18 08:30 UTC is Friday 01:30 in Denver.
    assert.deepEqual(at("2026-12-18T08:30:00Z","Mo-Su 06:00-02:00"),{open:true,closes:120,label:"Closes soon · 2 AM"});
    assert.equal(at("2026-12-18T09:30:00Z","Mo-Su 06:00-02:00").label,"Closed · opens 6 AM");
    assert.equal(at("2026-12-18T04:00:00Z","Fr 18:00-03:00").open,false);   // Thursday 21:00
    assert.equal(at("2026-12-19T04:00:00Z","Fr 18:00-03:00").label,"Open · closes 3 AM");
    assert.equal(at("2026-12-19T09:30:00Z","Fr 18:00-03:00").open,true);     // Saturday 02:30, the Friday spill
    // The same instant in another zone is another local time.
    assert.equal(s.status("Mo-Su 06:00-02:00",{now:new Date("2026-12-18T08:30:00Z"),zone:"Asia/Tokyo"}).open,true);
    assert.equal(s.status("Mo-Su 09:00-17:00",{now:new Date("2026-12-18T05:00:00Z"),zone:"Asia/Tokyo"}).label,"Open · closes 5 PM");
    assert.equal(s.status("Mo-Su 09:00-17:00",{now:new Date("2026-12-18T05:00:00Z"),zone:denver}).open,false);
});

test("24/7 and all-day rules say Open 24 hours",()=>{
    for(const text of ["24/7","Mo-Su 00:00-24:00","00:00-24:00"])
        assert.deepEqual(at("2026-12-18T08:30:00Z",text),{open:true,label:"Open 24 hours",always:true},text);
});

test("Holidays off: open on a normal Friday, closed on a listed holiday, and a note without a holiday list",()=>{
    const rule="Mo-Fr 09:00-17:00; Sa 10:00-14:00; PH off";
    assert.equal(at("2026-12-18T17:00:00Z",rule).label,"Open · closes 5 PM · Holiday hours may differ");
    const holiday=at("2026-12-25T17:00:00Z",rule,{holidays:new Set(["2026-12-25"])});
    assert.equal(holiday.open,false);
    assert.equal(holiday.label,"Closed · opens tomorrow 10 AM");
    assert.equal(at("2026-12-20T17:00:00Z",rule,{holidays:new Set()}).label,"Closed · opens tomorrow 9 AM");
    assert.deepEqual(s.week(rule).slice(-3),["Sat 10 AM–2 PM","Sun Closed","Holidays Closed"]);
});

test("Split hours, additional rules, day lists and the 24-hour clock",()=>{
    assert.equal(at("2026-12-18T19:30:00Z","Mo-Fr 07:00-12:00,13:00-17:00").label,"Opens soon · 1 PM");
    assert.equal(at("2026-12-16T22:00:00Z","Mo-Fr 08:00-12:00, We 14:00-18:00").label,"Open · closes 6 PM");
    assert.equal(at("2026-12-17T22:00:00Z","Mo-Fr 08:00-12:00, We 14:00-18:00").open,false);
    assert.equal(at("2026-12-16T16:00:00Z","Mo,We 08:00-12:00").open,true);
    assert.equal(at("2026-12-16T16:00:00Z","Mo-Fr 08:00-12:00; We off").label,"Closed · opens tomorrow 8 AM");
    assert.equal(at("2026-12-18T17:00:00Z","Mo-Fr 09:00-17:30",{hour12:false}).label,"Open · closes 17:30");
    assert.equal(at("2026-12-19T17:00:00Z","Mo-Fr 09:00-17:00").label,"Closed · opens Mon 9 AM");
});

test("Unknown syntax gives no hours rather than wrong hours",()=>{
    for(const text of ["Jan-Mar Mo-Fr 08:00-12:00","Mo-Fr sunrise-sunset","Mo-Fr 08:00+","week 1-10 Mo 09:00-12:00","by appointment",""])
        assert.equal(s.status(text,{now:new Date("2026-12-18T17:00:00Z"),zone:denver}),null,text);
});

test("OpenStreetMap hours join the matching place within 80 m, by name or brand",()=>{
    const points=[
        {name:"Sample Coffee",kind:"coffee shop",point:[100,100],meta:{b:"Sample Coffee"}},
        {name:"Sample Coffee",kind:"coffee shop",point:[1000,1000]},
        {name:"Other Books",kind:"bookstore",point:[105,100]},
        {name:"12 Example Ave",kind:"Address",point:[100,100]}
    ];
    const joined=s.joinHours(points,[
        ["Sample Coffee Riverside",130,110,"Mo-Su 06:00-20:00","Sample Coffee"],
        ["Sample Coffee",1200,1000,"24/7",""],
        ["Unrelated Name",104,100,"Mo-Fr 09:00-17:00",""]
    ]);
    assert.equal(joined,1);
    assert.equal(points[0].meta.h,"Mo-Su 06:00-20:00");
    assert.equal(points[1].meta?.h,undefined);
    assert.equal(points[2].meta?.h,undefined);
});

test("Open now keeps open places only; Distance sorts by distance",()=>{
    const now=new Date("2026-12-18T17:00:00Z");
    const list=[
        {name:"B",gap:500,score:2,meta:{h:"Mo-Su 06:00-20:00",z:denver}},
        {name:"A",gap:100,score:1,meta:{h:"Mo-Su 06:00-08:00",z:denver}},
        {name:"C",gap:50,score:.5,meta:{}}
    ];
    assert.deepEqual(s.sort(list,"open",{now}).map(p=>p.name),["B"]);
    assert.deepEqual(s.sort(list,"distance",{now}).map(p=>p.name),["C","A","B"]);
    assert.deepEqual(s.sort(list,"relevance",{now}).map(p=>p.name),["B","A","C"]);
    assert.equal(s.sort(list,"relevance",{now})[1].hours.label,"Closed · opens tomorrow 6 AM");
});

test("Ranking a full region stays under 300 ms",()=>{
    const kinds=["coffee shop","restaurant","pharmacy","bank","electronics store","clothing store"];
    const words=["North","River","Sample","Harbor","Valley","Central","Grand","Oak"];
    const places=Array.from({length:180000},(_,i)=>({name:words[i%8]+" "+words[(i>>3)%8]+" "+kinds[i%6],kind:kinds[i%6],
        point:[(i*37)%25000,(i*91)%25000],meta:i%997===0?{b:"Starbucks"}:undefined}));
    places.push({name:"Starbucks",kind:"coffee shop",point:[100,100]});
    const started=performance.now();
    const ranked=s.rank(places,s.understand("Starbucks"),[0,0]);
    const elapsed=performance.now()-started;
    assert.ok(ranked.length>=3);
    assert.ok(ranked.every(p=>p.name==="Starbucks" || p.meta?.b==="Starbucks"));
    assert.ok(ranked.some(p=>p.name==="Starbucks"));
    assert.ok(elapsed<300,elapsed+" ms");
});
