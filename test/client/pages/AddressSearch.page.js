// Synthetic streets and numbers only.
const m=window.localMap;
const row=(street,number,x,y,city="Testville",state="UT")=>[street+" "+number,"Address",x,y,[street,number,"",city,state,"84000","US"]];

test("Any case and short forms read as an address: number, direction, street and type",()=>{
    for(const [text,query] of [
        ["123 s main rd","123 south main road"],["123 S Main Rd","123 south main road"],["123 SOUTH MAIN ROAD","123 south main road"],
        ["45 n oak ave","45 north oak avenue"],["7 e elm st","7 east elm street"],["88 w pine dr","88 west pine drive"],
        ["9 lark ln","9 lark lane"],["300 sunset blvd","300 sunset boulevard"],["454n 1325w","454 north 1325 west"],["12B Oak Ave #4","12b oak avenue unit 4"]
    ]){
        const key=m.addressKey(text);
        assert.ok(key,text);
        assert.equal(key.query,query,text);
    }
    assert.equal(m.addressKey("123 s main rd").word,"main");
    assert.equal(m.addressKey("454n 1325w").word,"1325");
});

test("Names and coordinates are not addresses",()=>{
    for(const text of ["7 eleven","Starbucks","coffee","40.27, -111.67","1 Hotel"])assert.equal(m.addressKey(text),null,text);
    assert.ok(m.isAddress("24 hour fitness"));   // a longer number and two words: tried as an address, then as a place
});

test("The exact house number on the normalized street wins over other streets and numbers",()=>{
    const index=m.index({edges:[],places:[row("South Main Road","123",5000,0),row("North Main Road","123",10,0),
        row("South Main Road","125",20,0),row("South Main Street","123",30,0)]},true);
    const hits=index.search("123 s main rd",[0,0]);
    assert.equal(hits[0].name,"South Main Road 123");
    assert.ok(!hits.some(h=>h.name==="North Main Road 123" || h.name==="South Main Street 123"));
});

test("Without the exact number, the nearest number on that street",()=>{
    const index=m.index({edges:[],places:[row("South Main Road","101",0,0),row("South Main Road","131",0,40),row("Oak Avenue","123",0,5)]},true);
    const [hit]=index.search("123 s main rd",[0,0]);
    assert.equal(hit.name,"South Main Road 131");
    assert.match(hit.note,/^Nearest match/);
});
