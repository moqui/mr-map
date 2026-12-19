// The trip check before Start (plans/plan.md 2.5 "Not downloaded here"): which parts of a route have no downloaded map,
// and, for a hike, no elevation. A part is a cell of discovery.tripSections, so a missing part downloads as it is.
// Only a complete downloaded section or a map bundled in the app counts. The browsing cache can drop tiles at any
// time, and a route built from streamed tiles keeps only its streets, so neither counts as downloaded.
window.tripCheck=(()=>{
    const STEP=.04,EVERY=100;
    const box=([w,s,e,n],lat,lon)=>lon>=w && lon<=e && lat>=s && lat<=n;
    const length=([a,b],[c,d])=>Math.hypot((c-a)*111320,(d-b)*111320*Math.cos((a+c)/2*Math.PI/180));
    // The points of `line` ([lat, lon]) at most EVERY metres apart, each with the metres it stands for.
    function samples(line){
        const out=[];
        for(let i=0;i<line.length;i++){
            const a=line[i],b=line[i+1];
            if(!b){out.push({at:a,metres:0});break;}
            const d=length(a,b),n=Math.max(1,Math.ceil(d/EVERY));
            for(let k=0;k<n;k++)out.push({at:[a[0]+(b[0]-a[0])*k/n,a[1]+(b[1]-a[1])*k/n],metres:d/n});
        }
        return out;
    }
    // The cell "x,y" of a part id, "trip-hill-12-34" or "trip-road--3-7".
    const cellOf=part=>{const m=/^trip-\w+-(-?\d+)-(-?\d+)$/.exec(part.id||"");return m?m[1]+","+m[2]:"";};
    /**
     * line: the route in degrees [lat, lon]. parts: discovery.tripSections(line, mode). sections: the downloaded
     * sections, each {bounds, elevation, complete}. areas: bounds [w, s, e, n] of maps bundled in the app. elevation:
     * true when this trip needs heights (a hike). height(lat, lon): a height on the device here, or null.
     * Returns the parts with no map, the parts with no elevation, the parts to download (both), and the metres of the
     * route outside the downloaded maps.
     */
    function check({line,parts,sections=[],areas=[],elevation=false,height=()=>null}){
        const done=sections.filter(s=>s.complete && Array.isArray(s.bounds));
        const mapAt=(lat,lon)=>areas.some(b=>box(b,lat,lon)) || done.some(s=>box(s.bounds,lat,lon));
        const heightAt=(lat,lon)=>done.some(s=>s.elevation!==false && box(s.bounds,lat,lon)) || height(lat,lon)!=null;
        const points=samples(line);
        const noMap=new Set(),noHeight=new Set();
        let outside=0;const metres=points.reduce((n,p)=>n+p.metres,0);
        // each point in the one part whose cell holds it, by the same rule as discovery.tripSections
        const byCell=new Map(parts.map(p=>[cellOf(p),p]));
        for(const {at:[lat,lon],metres} of points){
            const part=byCell.get(Math.min(4499,Math.floor(lon/STEP))+","+Math.floor(lat/STEP));
            if(!part)continue;
            if(!mapAt(lat,lon)){noMap.add(part);outside+=metres;}
            if(elevation && !heightAt(lat,lon))noHeight.add(part);
        }
        const map=parts.filter(p=>noMap.has(p)),heights=parts.filter(p=>noHeight.has(p));
        return {map,elevation:heights,download:parts.filter(p=>noMap.has(p)||noHeight.has(p)),outside:Math.round(outside),metres:Math.round(metres),
            total:parts.length,ok:!noMap.size && !noHeight.size};
    }
    // The warning's words: what is missing and what that means with no signal.
    function words(result,km=m=>m<1000?Math.round(m)+" m":(m/1000).toFixed(1)+" km"){
        const lines=[];
        const of=n=>n+" of "+result.total+" part"+(result.total===1?" is":"s are")+" missing.";
        // all of it (a part the route only grazes inside a download still has most of it outside)
        if(result.map.length)lines.push(result.outside>=.95*result.metres?"This route has no downloaded map: "+of(result.map.length):
            km(result.outside)+" of this route leaves your downloaded maps: "+of(result.map.length));
        if(result.elevation.length)lines.push("Elevation and climb are missing for "+result.elevation.length+" part"+(result.elevation.length===1?"":"s")+".");
        if(result.map.length)lines.push("With no signal the map can be blank there, and a new route after a wrong turn can fail.");
        return lines;
    }
    return {check,words,samples};
})();
