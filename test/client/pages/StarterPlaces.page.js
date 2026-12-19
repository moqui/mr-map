// Place search in the app: brand, name and category queries, sort chips and the place card. Synthetic places only,
// placed around a synthetic position in the bundled Florence map. No request leaves the page.
const field=document.getElementById("field"),get=s=>field.querySelector(s);
const tick=()=>new Promise(requestAnimationFrame);
function waitFor(check){
    if(check())return Promise.resolve();
    return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{watcher.disconnect();reject(Error("Still waiting: "+get(".content")?.textContent));},4000);
        const watcher=new MutationObserver(()=>{if(check()){clearTimeout(timer);watcher.disconnect();resolve();}});
        watcher.observe(field,{childList:true,subtree:true,characterData:true});
    });
}
const status=()=>get(".content small")?.textContent||"";
const rows=()=>[...field.querySelectorAll('.content [data-act^="pick"]')];
const names=()=>rows().map(r=>r.querySelector("span").firstChild.textContent);
function submit(text){get("input").value=text;get("form").requestSubmit();}
const done=()=>waitFor(()=>/Straight line|Nothing found|coverage|Sample/.test(status()));
// [name, kind, east m, south m, details]. "PH 09:00-10:00" is never open without a holiday list.
const open="24/7",closed="PH 09:00-10:00";
const synthetic=[
    ["Starbucks","coffee shop",300,0,{b:"Starbucks",c:"eat and drink cafe coffee shop",p:"+1 555 0100",u:"https://example.com/store/1",a:"1 Example Way",h:open}],
    ["Starbucks","coffee shop",-900,0,{b:"Starbucks",c:"eat and drink cafe coffee shop",a:"2 Example Way",h:closed}],
    ["Starbucks","coffee shop",0,2500,{b:"Starbucks",c:"eat and drink cafe coffee shop",h:open}],
    ["Starbucks Coffee Company","coffee shop",6000,0,{c:"eat and drink cafe coffee shop"}],
    ["Corner Cafe","cafe",50,0,{c:"eat and drink cafe",h:open}],
    ["Star Market","grocery store",80,0,{c:"shopping grocery store"}],
    ["Apple Spice Kitchen","restaurant",20,0,{c:"eat and drink restaurant"}],
    ["Pineapple Juice Bar","juice bar",30,0,{c:"eat and drink juice bar"}],
    ["Apple Riverside","electronics store",1200,0,{b:"Apple",c:"shopping retail electronics store",u:"https://example.com/apple"}],
    ["Northgate Pharmacy","pharmacy",700,300,{c:"health and medical pharmacy",h:closed}],
    ["Elm Street Pharmacy","pharmacy",400,-200,{c:"health and medical pharmacy",h:open}]
];
let spans=[],reads=[];
// Synthetic addresses east of the position: the exact one 6 km away, the same number on another street nearer.
const addresses=[["South Main Road","123",6000,0],["North Main Road","123",1000,0],["South Main Road","121",6100,40]];
function fixture(bounds,theme,project,box,online,current,accept,given){
    if(theme==="addresses" && current()){
        reads.push({half:(box[2]-box[0])/2,online,tiles:given?.length});
        const x=(box[0]+box[2])/2,y=(box[1]+box[3])/2;
        accept(addresses.filter(([, ,dx])=>Math.abs(dx)<=(box[2]-box[0])/2)
            .map(([street,number,dx,dy])=>[street+" "+number,"Address",x+dx,y+dy,[street,number,"","Testville","XX","00000","US"]]));
        return Promise.resolve("");
    }
    if(theme!=="places" || !current())return Promise.resolve("");
    spans.push(box[2]-box[0]);
    const x=(box[0]+box[2])/2,y=(box[1]+box[3])/2;
    accept(synthetic.filter(([, ,dx,dy])=>x+dx>=box[0] && x+dx<=box[2] && y+dy>=box[1] && y+dy<=box[3])
        .map(([name,kind,dx,dy,details])=>[name,kind,x+dx,y+dy,null,"Sample City","XX",details.a||"",details]));
    return Promise.resolve("");
}

test("Open the map at a synthetic position",async()=>{
    await waitFor(()=>get("canvas"));
    field.style.width="390px";field.style.height="844px";
    await window.startupFix.success({coords:{latitude:43.77,longitude:11.25,accuracy:5}});
    window.dispatchEvent(new Event("resize"));
    await tick();
    window.searchFixture=fixture;
});

test("Starbucks lists Starbucks branches only, the nearest first, and stops widening",async()=>{
    const before=window.requests.length;
    spans=[];
    submit("Starbucks");
    await done();
    assert.equal(get("h2").textContent,"Starbucks");
    assert.ok(status().startsWith("My location"),status());
    const found=names();
    assert.ok(found.length>=3,found.join());
    assert.ok(found.every(n=>n.startsWith("Starbucks")),found.join());
    assert.equal(rows()[0].querySelector("strong").textContent,"300 m");
    // 10 km square: three strong matches. The 60 km square is never read.
    assert.ok(Math.max(...spans)<=20000,spans.join());
    assert.ok(window.requests.slice(before).every(p=>!/starbucks/i.test(p)));
});

test("Each row has the category, the open or closed line and the address",()=>{
    const first=rows()[0].textContent;
    assert.ok(first.includes("Coffee shop"),first);
    assert.ok(first.includes("Open 24 hours"),first);
    assert.ok(first.includes("1 Example Way"),first);
    assert.ok(rows()[1].querySelector("small.closed"),rows()[1].textContent);
});

test("The chips sort by distance and keep only open places",async()=>{
    const all=rows().length;
    get('[data-act="sort-open"]').click();
    assert.equal(get('[data-act="sort-open"]').getAttribute("aria-pressed"),"true");
    assert.ok(rows().length<all);
    assert.ok(rows().every(r=>r.querySelector("small.open")));
    get('[data-act="sort-distance"]').click();
    const gaps=rows().map(r=>parseFloat(r.querySelector("strong").textContent)*(/km/.test(r.querySelector("strong").textContent)?1000:1));
    assert.deepEqual(gaps,gaps.slice().sort((a,b)=>a-b));
    assert.equal(rows().length,all);
    get('[data-act="sort-relevance"]').click();
});

test("The place card has the details, Directions, Call, Website, Share and Save",async()=>{
    rows()[0].click();
    assert.equal(get("h2").textContent,"Starbucks");
    assert.ok(get('[data-act="directions"]') && get('[data-act="share"]') && get('[data-act="save"]'));
    assert.equal(get('a[data-link="call"]').getAttribute("href"),"tel:+15550100");
    assert.equal(get('a[data-link="website"]').getAttribute("href"),"https://example.com/store/1");
    const facts=get(".place-facts").textContent;
    assert.ok(facts.includes("Open 24 hours"),facts);
    assert.ok(facts.includes("1 Example Way"),facts);
    assert.ok(facts.includes("+1 555 0100"),facts);
    assert.ok(!/rating|review|stars/i.test(facts));
    let shared="";
    const share=navigator.share;
    try{
        navigator.share=async data=>{shared=data.text;};
        get('[data-act="share"]').click();
        await tick();
        assert.ok(shared.startsWith("Starbucks\n1 Example Way"),shared);
    }finally{navigator.share=share;}
});

test("Apple Store finds the Apple store first, not every place with apple in its name",async()=>{
    submit("Apple Store");
    await done();
    const found=names();
    // The Florence map has a real Apple store too. Only Apple stores come first.
    assert.ok(found.includes("Apple Riverside"),found.join());
    assert.ok(found.slice(0,2).every(n=>n.startsWith("Apple ")),found.join());
    assert.ok(!found.some(n=>/Spice|Pineapple/.test(n)),found.join());
});

test("A category name widens around the person and Open now hides closed pharmacies",async()=>{
    submit("pharmacy");
    await done();
    assert.equal(get("h2").textContent,"Pharmacies");
    // The Florence map has many pharmacies of its own.
    assert.ok(names().includes("Elm Street Pharmacy"),names().join());
    assert.ok(!names().some(n=>/Starbucks|Cafe/.test(n)));
    get('[data-act="sort-open"]').click();
    assert.ok(names().includes("Elm Street Pharmacy") && !names().includes("Northgate Pharmacy"),names().join());
    assert.ok(rows().every(r=>r.querySelector("small.open")));
});

test("Coffee keeps the viewport search and its sort chips",async()=>{
    submit("coffee");
    assert.equal(get("h2").textContent,"Coffee");
    await waitFor(()=>rows().length || /Nothing found/.test(status()));
    if(rows().length){
        assert.ok(get('[data-act="sort-open"]'));
        get('[data-act="sort-open"]').click();
        assert.ok(rows().every(r=>r.querySelector("small.open")) || /open now/.test(get(".content").textContent));
    }
});

test("A street address from a zoomed-out view: found around the person, the map flies to it",async()=>{
    get('[data-act="close"]')?.click();
    for(let i=0;i<9;i++)get('[data-act="minus"]').click();
    reads=[];
    submit("123 s main rd");
    await waitFor(()=>get("h2")?.textContent==="South Main Road 123");
    assert.ok(get('[data-act="directions"]'));
    assert.ok(!/smaller area|Move or zoom/.test(field.textContent));
    // 1.5 and 4 km squares hold only the other street; the 10 km square has the exact address.
    assert.deepEqual(reads.map(r=>r.half),[1500,4000,10000]);
    assert.ok(reads.every(r=>r.tiles>0));
});

test("Without the exact number, the nearest number on that street",async()=>{
    get('[data-act="close"]')?.click();
    submit("125 S Main Road");
    await waitFor(()=>get("h2")?.textContent==="South Main Road 123" && status().startsWith("Nearest match on this street"));
    assert.ok(!/smaller area|Move or zoom/.test(field.textContent));
});

test("An unknown name still ends with a reason",async()=>{
    submit("qqzzxv wwkkj");
    await waitFor(()=>status() && !/…$/.test(status()) && get("h2").textContent==="Search results");
    assert.ok(status().includes("Nothing found"),status());
    delete window.searchFixture;
});
