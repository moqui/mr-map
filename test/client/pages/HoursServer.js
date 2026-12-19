// A synthetic MR Moqui server for opening hours (the Map screen's placeHours transition). The places are made up, in
// the bundled Florence map's bounds. A tile with places is pending on its first request and ready after, as the
// server's fill job does. With hoursOnline false every request fails, as in airplane mode.
window.hoursFixture=[
    // [name, kind, lat, lon, opening_hours or null]. "PH 09:00-10:00" is never open without a holiday list.
    ["Zephyr Roast Cafe","cafe",43.7712,11.2504,"24/7"],
    ["Zephyr Night Coffee","coffee shop",43.7716,11.2512,"PH 09:00-10:00"],
    ["Zephyr Bean","cafe",43.7708,11.2496,null]
];
window.hoursOnline=true;
window.hoursRequests=[];
window.mapHoursRetry=30;
const starterFetch=window.fetch;
const tileOf=(lat,lon)=>{
    const n=4096,r=lat*Math.PI/180;
    return Math.floor((lon+180)/360*n)+"/"+Math.floor((1-Math.asinh(Math.tan(r))/Math.PI)/2*n);
};
const asked=new Set();
window.fetch=(path,options)=>{
    if(typeof path!=="string" || !path.startsWith("/apps/Map/placeHours"))return starterFetch(path,options);
    window.hoursRequests.push(path);
    if(!window.hoursOnline)return Promise.reject(new TypeError("Failed to fetch"));
    const list=new URLSearchParams(path.split("?")[1]).get("tiles").split(",");
    const tiles={},pending=[];
    for(const tile of list){
        const rows=window.hoursFixture.filter(([, ,lat,lon,hours])=>hours && tileOf(lat,lon)===tile)
            .map(([name, ,lat,lon,hours])=>[name,lon,lat,hours,""]);
        if(rows.length && !asked.has(tile)){asked.add(tile);pending.push(tile);continue;}
        tiles[tile]=rows;
    }
    const body={zoom:12,tiles,pending,failed:[],attribution:"Opening hours © OpenStreetMap contributors, ODbL 1.0",retrySeconds:pending.length?60:null};
    return Promise.resolve(new Response(JSON.stringify(body),{status:200,headers:{"Content-Type":"application/json"}}));
};
