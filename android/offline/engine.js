// Project to local metres. Coordinates in the pack follow the same axis order.
(() => {
    function projection(region) {
        const [west,south,east,north] = region?.bounds || [11.245,43.765,11.265,43.78];
        const scale = region?.scale || 80480;
        const size = [(east-west)*scale, (north-south)*111110];
        const project = (lat,lon) => [(lon-west)*scale,(north-lat)*111110];
        const degrees = ([x,y]) => [north-y/111110,west+x/scale];
        const inside = p => p.every((v,i) => v >= 0 && v <= size[i]+0.05);
        return {project,degrees,inside,size};
    }
    const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const length = line => line.slice(1).reduce((sum, point, i) => sum + distance(point, line[i]), 0);
    const fold = text => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    // A single deletion, insertion, substitution or adjacent transposition.
    function nearWord(a,b){
        if(a===b)return true;
        if(a.length<4 || b.length<4 || Math.abs(a.length-b.length)>1 || /\d/.test(a+b))return false;
        let i=0;
        while(i<a.length && a[i]===b[i])i++;
        if(a.length!==b.length)return a.slice(i+Number(a.length>b.length))===b.slice(i+Number(b.length>a.length));
        return a.slice(i+1)===b.slice(i+1) ||
            (a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2));
    }
    const synonyms=new Map(Object.entries({
        gym:"fitness",gymnasium:"fitness",cafe:"coffee",caffe:"coffee",cafes:"coffee",
        trails:"trail",restaurants:"restaurant",springs:"spring",thermal:"hot",geothermal:"hot",
        "1st":"first","2nd":"second","3rd":"third","4th":"fourth","5th":"fifth","6th":"sixth",
        "7th":"seventh","8th":"eighth","9th":"ninth","10th":"tenth"
    }));
    const terms=s=>s.split(" ").filter(w=>w && !["the","of","in","at"].includes(w)).map(w=>synonyms.get(w)||w);
    function placeMatcher(query){
        const words=terms(fold(query));
        return (key,kind="")=>{
            if(!words.length)return Infinity;
            if(key===query)return 0;
            const tokens=terms(key+" "+kind);
            let score=1;
            for(const word of words){
                if(tokens.includes(word))continue;
                if(word.length>=2 && !/\d/.test(word) && tokens.some(t=>t.startsWith(word))){score++;continue;}
                if(!tokens.some(t=>nearWord(word,t) || (word.endsWith("s") && nearWord(word.slice(0,-1),t))))return Infinity;
                score+=3;
            }
            return score;
        };
    }
    function springMatcher(text){
        const q=fold(text),match=placeMatcher(q),words=terms(q);
        return ([,,name,area,country,aliases=[]])=>{
            const state=fold(area||"");
            const where=[state,country==="US"?states[state]:"",country].filter(Boolean).join(" ");
            if(!words.some(w=>w==="spring" || !terms(fold(where)).includes(w)))return Infinity;
            return Math.min(...[name,...aliases].map(label=>match(fold(label),fold(where)+" hot spring")));
        };
    }
    const categories=[
        {title:"Hot springs",query:/^(?:(?:natural )?(?:hot|thermal|geothermal|mineral hot) springs?|onsens?)$/,
            kind:/^(?:(?:natural )?(?:hot|thermal|geothermal|mineral hot) springs?|onsens?)$/,
            named:/\b(?:(?:hot|thermal|geothermal) springs?|onsen)\b/},
        // Driving: fuel, groceries, parking, EV charging and rest stops (Overture basic categories, with spaces).
        {title:"Gas",query:/^(gas( stations?)?|fuel|petrol( stations?)?|filling stations?|service stations?)$/,kind:/^(gas station|fuel station|petrol station|filling station|truck stop|gas)$/,drive:true},
        {title:"Grocery",query:/^(grocery( stores?)?|groceries|supermarkets?|food stores?)$/,kind:/^(grocery store|supermarket|grocery|food market|hypermarket)$/,drive:true},
        {title:"Parking",query:/^(parking( lots?| garages?| areas?)?|car parks?)$/,kind:/^(parking|parking lot|parking garage|car park|parking area|parking space)$/,drive:true},
        {title:"EV charging",query:/^(ev( charging| chargers?)?|chargers?|charging( stations?)?|ev charging stations?|electric (vehicle|car) charging)$/,
            kind:/^(ev charging station|electric vehicle charging station|charging station|car charging station)$/,drive:true},
        {title:"Rest stops",query:/^(rest (stops?|areas?)|service areas?)$/,kind:/^(rest area|rest stop|service area|highway rest area)$/,drive:true},
        {title:"Coffee",query:/^(coffee( shops?| houses?)?|cafes?|caffe|espresso)$/,kind:/^(cafe|coffee shop|coffee house|espresso bar|coffee roaster|coffee and tea)$/},
        {title:"Restaurants",query:/^(restaurants?|food|places to eat|dining)$/,kind:/(^| )restaurant$|^(diner|pizzeria|food truck|food court|fast food|pizza)$/},
        {title:"Trails",query:/^(?:(?:hiking|walking|bike|biking|running|nature) )?(?:trails?|paths?)$|^hikes?$/,
            kind:/^(?:path|trail|hiking trail|recreational trail or path|trail ?head)$/},
        {title:"Trailheads",query:/^trail ?heads?$/,kind:/^trail ?head$/},
        // Water. Phrases allow one typing error per word: "watr", "sprng", "drinkng water".
        {title:"Drinking water",phrases:["drinking water","potable water","water fountain","water tap","water point"],
            kind:/^(?:drinking water|drinking fountain|water fountain)$/},
        {title:"Springs",phrases:["spring","springs","water spring"],kind:/^(?:seasonal )?spring$|^hot spring$/},
        {title:"Streams",phrases:["stream","streams","creek","creeks","brook","river","rivers"],kind:/^(?:seasonal )?(?:stream|river)$|^canal$/},
        {title:"Lakes",phrases:["lake","lakes","pond","ponds","reservoir"],kind:/^(?:seasonal )?(?:lake|pond)$|^reservoir$/},
        {title:"Water",phrases:["water","water source","water sources","waterfall"],
            kind:/^(?:seasonal )?(?:spring|stream|river|lake|pond)$|^(?:hot spring|reservoir|canal|ditch|waterfall|drinking water|water)$/}
    ];
    for(const c of categories)c.water=!!c.phrases;
    function category(text){
        const q=fold(text).replace(/ near me$/,"").replace(/^(?:nearest|closest|find) /,"");
        const exact=categories.find(c=>c.query?.test(q) || c.phrases?.includes(q));
        if(exact)return exact;
        const words=q.split(" ");
        return categories.find(c=>c.phrases?.some(phrase=>{
            const parts=phrase.split(" ");
            return parts.length===words.length && parts.every((p,i)=>p===words[i] || nearWord(words[i],p));
        }));
    }
    // Keep number, street and unit separate. A unit or ZIP can never supply a house number.
    const expansions=new Map(Object.entries({
        n:"north",s:"south",e:"east",w:"west",ne:"northeast",nw:"northwest",se:"southeast",sw:"southwest",
        st:"street",ave:"avenue",rd:"road",ln:"lane",blvd:"boulevard",dr:"drive",pkwy:"parkway",
        ct:"court",pl:"place",cir:"circle",hwy:"highway",ter:"terrace",trl:"trail"
    }));
    const canonical=s=>fold(s).split(" ").map(w=>expansions.get(w)||w).join(" ");
    // Short address forms: "454n 1325w" and "n454 w1325" become "454 n 1325 w". US grid streets then read
    // "454 north 1325 west", as the street "North 1325 West" with house number 454.
    const spaced=s=>String(s).replace(/(\d)(north|south|east|west|n|s|e|w)\b/gi,"$1 $2").replace(/\b(n|s|e|w)(\d)/gi,"$1 $2")
        .replace(/^\s*(north|south|east|west|n|s|e|w) (\d+) (north|south|east|west|n|s|e|w) (\d+)\b/i,"$2 $1 $4 $3");
    const directions=new Set(["north","south","east","west"]);
    // When no address matches, the closest house number on the same street. A grid street can lack its last direction.
    function nearestOnStreet(points,q){
        const parts=/^(\d+)\s+(.+)$/.exec(q);
        if(!parts)return [];
        // Only the street itself: a city, ZIP or unit that did not match never widens the search.
        const number=+parts[1],road=parts[2],found=new Map();
        {
            for(const p of points){
                const r=p.postal?.road,n=parseInt(p.postal?.number,10);
                if(!r || !Number.isFinite(n))continue;
                const extra=r===road?"":r.startsWith(road+" ")?r.slice(road.length+1):null;
                if(extra===null || (extra && !directions.has(extra)))continue;
                const gap=Math.abs(n-number),best=found.get(r);
                if(!best || gap<best.gap)found.set(r,{...p,gap,note:n===number?"Matching number on "+p.postal.road:"Nearest match on this street"});
            }
        }
        return [...found.values()].sort((a,b)=>a.gap-b.gap).slice(0,3).map(({gap,...p})=>p);
    }
    const states=Object.fromEntries("al Alabama|ak Alaska|az Arizona|ar Arkansas|ca California|co Colorado|ct Connecticut|de Delaware|dc District of Columbia|fl Florida|ga Georgia|hi Hawaii|id Idaho|il Illinois|in Indiana|ia Iowa|ks Kansas|ky Kentucky|la Louisiana|me Maine|md Maryland|ma Massachusetts|mi Michigan|mn Minnesota|ms Mississippi|mo Missouri|mt Montana|ne Nebraska|nv Nevada|nh New Hampshire|nj New Jersey|nm New Mexico|ny New York|nc North Carolina|nd North Dakota|oh Ohio|ok Oklahoma|or Oregon|pa Pennsylvania|ri Rhode Island|sc South Carolina|sd South Dakota|tn Tennessee|tx Texas|ut Utah|vt Vermont|va Virginia|wa Washington|wv West Virginia|wi Wisconsin|wy Wyoming|pr Puerto Rico".split("|").map(v=>[v.slice(0,2),fold(v.slice(3))]));
    function postalRecord(fields){
        const [street,house,unit,city,state,zip,country]=fields;
        const road=canonical(street),number=fold(house);
        const locality=[city,state,zip,country].filter(Boolean).join(" ");
        return {road,number,unit:fold(unit),city:fold(city),state:fold(state),zip:fold(zip),country:fold(country),locality};
    }
    function matchesAddress(record,q){
        const {road,number,unit,city,state,zip,country}=record;
        if(!road || !number)return false;
        const first=number+" "+road,last=road+" "+number;
        const base=[first,last].find(s=>q===s || q.startsWith(s+" "));
        if(!base)return false;
        let tail=q.slice(base.length).trim();
        const consume=value=>{
            if(!value || !(tail===value || tail.startsWith(value+" ")))return false;
            tail=tail.slice(value.length).trim();
            return true;
        };
        const explicit=/^(?:apt|unit|apartment|suite|ste)(?: |$)/.test(tail);
        if(explicit)tail=tail.replace(/^\S+\s*/,"");
        if(explicit && !consume(unit))return false;
        if(!explicit && unit && !/^\d{5}$/.test(tail))consume(unit);
        consume(canonical(city));
        if(!consume(canonical(state)) && country==="us")consume(states[state]);
        consume(zip);
        consume(canonical(country));
        return !tail;
    }
    function legacyAddress(key,q){
        // Older maps store one street-first label. Require the complete number in position.
        const label=canonical(key);
        if(label===q)return true;
        const parts=q.match(/^(\d+\w*) (.+?)(?: (?:unit|apt|suite|apartment|ste) (.+))?$/);
        return !!parts && label===[parts[2],parts[1],parts[3]].filter(Boolean).join(" ");
    }
    function index(data, searchOnly=false) {
        const {project,inside} = projection(data.region);
        const details=window.placeSearch?.rowDetails;
        const tidy=window.placeSearch?.tidy;
        const points = data.places.map(row => {
            const [name, kind, x, y, fields] = row, meta = details?.(row);
            const p={name,kind,point:[x,y],key:fold(name),category:fold(kind)};
            if(Array.isArray(fields))p.postal=postalRecord(fields);
            // Address text in capitals from the source reads in title case ("PENNSYLVANIA Avenue" = "Pennsylvania Avenue").
            if(kind==="Address" && tidy){
                const cut=name.indexOf(" · ");
                p.name=cut<0?tidy(name):name.slice(0,cut+3)+tidy(name.slice(cut+3));
                // The city only: state and country codes stay as they are.
                if(p.postal)p.postal.locality=[tidy(fields[3]),fields[4],fields[5],fields[6]].filter(Boolean).join(" ");
            }
            // Business details (brand, category words, address, phone, website, hours) from the map data.
            if(meta)p.meta=data.region?.timeZone && !meta.z?{...meta,z:data.region.timeZone}:meta;
            const address=tidy?tidy(meta?.a||(typeof row[7]==="string"?row[7]:"")):meta?.a||(typeof row[7]==="string"?row[7]:"");
            if(address)p.address=[address,meta?.l||row[5]].filter(Boolean).join(", ");
            return p;
        });
        // OpenStreetMap opening hours in the pack, joined to the places by distance and name.
        if(data.hours)window.placeSearch?.joinHours(points,data.hours);
        // A path may have no point label. Index its geometry by name, independently
        // of the permitted routing graph. A point on the line is never a trailhead.
        const paths=new Map(),isPath=p=>/^(path|trail|hiking trail|recreational trail or path)$/.test(fold(p.kind||""));
        for(const [kind,name,line] of data.roads||[]){
            if(!name || !["path","footway","cycleway","steps","track","bridleway"].includes(kind) || line.length<2)continue;
            const key=fold(name);
            if(!paths.has(key))paths.set(key,{name,lines:[]});
            paths.get(key).lines.push(line);
        }
        function pathHits(origin,box,match,include){
            for(const [key,{name,lines}] of paths){
                if(match && !Number.isFinite(match(key,"trail path")))continue;
                for(const line of lines)for(let i=1;i<line.length;i++){
                    const a=line[i-1],b=line[i],dx=b[0]-a[0],dy=b[1]-a[1];
                    const squared=dx*dx+dy*dy;
                    if(!squared)continue;
                    // Clip the segment to the viewport before choosing the nearest point.
                    let lo=0,hi=1;
                    if(box)for(let axis=0;axis<2;axis++){
                        const d=b[axis]-a[axis];
                        if(!d){if(a[axis]<box[axis]||a[axis]>box[axis+2])hi=-1;continue;}
                        const u=(box[axis]-a[axis])/d,v=(box[axis+2]-a[axis])/d;
                        lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));
                    }
                    if(hi<lo)continue;
                    const t=Math.min(hi,Math.max(lo,((origin[0]-a[0])*dx+(origin[1]-a[1])*dy)/squared));
                    const point=[a[0]+t*dx,a[1]+t*dy];
                    if(inside(point))include({name,key,point,kind:"Path",category:"path"});
                }
            }
        }
        if(searchOnly)return {search};
        const places=points.filter(p=>!["address","road","street"].includes(p.category));
        const heads=places.filter(p=>/^trail ?head$/.test(p.category));
        function trailLines(p){
            return isPath(p)?paths.get(fold(p.name))?.lines||[]:[];
        }
        function trailheads(p){
            if(!isPath(p))return [];
            const stem=key=>key.replace(/(?:^| )trail ?head$/,"").replace(/(?:^| )(?:trail|path)$/,"").trim();
            const name=stem(fold(p.name));
            if(!name)return [];
            return heads.filter(h=>stem(h.key)===name).sort((a,b)=>distance(p.point,a.point)-distance(p.point,b.point));
        }
        function nearby(text,origin,radius,box=null){
            const visible=p=>!box || (p[0]>=box[0] && p[1]>=box[1] && p[0]<=box[2] && p[1]<=box[3]);
            const group=category(text),approx=placeMatcher(fold(text).replace(/ near me$/,""));
            const words=fold(text).replace(/ near me$/,"").split(" ").filter(Boolean);
            if(!words.length || !Number.isFinite(radius) || radius<=0)return [];
            const hits=new Map(),trails=group?.title==="Trails";
            function include(p){
                const gap=distance(origin,p.point);
                if(gap>radius || !visible(p.point))return;
                // Keep one nearest point per named path. Separate entrances remain distinct.
                const id=isPath(p)?p.key:p.key+"|"+p.point.join(",");
                if(!hits.has(id)||gap<hits.get(id).gap)hits.set(id,{...p,gap});
            }
            for(const p of places){
                if(group?!group.kind.test(p.category) && !(group.named?.test(p.key) && /^(place|spring|natural feature|spa|nature preserve|park|attraction|tourist attraction)$/.test(p.category)):!words.every(w=>p.key.includes(w)||p.category.includes(w)||
                    (w==="gym" && /fitness|health club|gymnasium/.test(p.key+" "+p.category))))continue;
                include(p);
            }
            // The nearest point of each stream, river or canal, named or not.
            if(group?.water)for(const [kind,name,line] of data.waterways||[]){
                if(!group.kind.test(kind))continue;
                let best=null;
                for(let i=1;i<line.length;i++){
                    const a=line[i-1],b=line[i],dx=b[0]-a[0],dy=b[1]-a[1],len=dx*dx+dy*dy;
                    const t=len?Math.min(1,Math.max(0,((origin[0]-a[0])*dx+(origin[1]-a[1])*dy)/len)):0;
                    const point=[a[0]+t*dx,a[1]+t*dy],gap=distance(origin,point);
                    if(!best || gap<best.gap)best={point,gap};
                }
                const label=kind[0].toUpperCase()+kind.slice(1);
                if(best)include({name:name||label,kind:label,point:best.point,key:fold(name||kind),category:kind});
            }
            if(!group && !hits.size)for(const p of places){
                if(visible(p.point) && Number.isFinite(approx(p.key,p.category)))include(p);
            }
            if(trails || (!group && words.join("").length>=3))
                pathHits(origin,box,trails?null:approx,include);
            const sorted=[...hits.values()].sort((a,b)=>a.gap-b.gap||a.name.localeCompare(b.name));
            return group?.title==="Hot springs"?sorted:sorted.slice(0,24);
        }
        const nodes = [], links = [];
        // Older files have no class: treat them as residential streets.
        const factor = edge => 5/(window.areaDownload?.walkSpeeds?.[edge[5]?.[0]] || 4.5);
        function add(a, b, name, shape, scale) {
            nodes[a] = shape[0];
            nodes[b] = shape[shape.length-1];
            const cost = length(shape);
            (links[a] ||= []).push({b, name, shape, cost, weight: cost*scale});
        }
        for (const edge of data.edges) {
            const [a, b, direction, name, shape] = edge, scale = factor(edge);
            if (direction & 1) add(a, b, name, shape, scale);
            if (direction & 2) add(b, a, name, shape.slice().reverse(), scale);
        }
        function search(query, center, spoken=false, box=null) {
            const pair = /^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/.exec(query.trim());
            if (pair) {
                const point = project(+pair[1], +pair[2]);
                return inside(point) ? [{name:query,kind:"Coordinates",point}] : [];
            }
            const q = data.region ? fold(query) : fold(query).replace(/\s+(firenze|florence)$/, "");
            if (!q) return [];
            const numbered=/\d/.test(q);
            const postalQuery=numbered?canonical(spaced(query).replace(/#/g," unit ").replace(/\s+Firenze$|\s+Florence$/i,s=>data.region?s:"")):"";
            const words = q.split(" ").filter(w => !["apt","unit","apartment"].includes(w));
            if (!words.length) return [];
            const aliases = new Map([["st","street"],["ave","avenue"],["rd","road"],["ln","lane"],["blvd","boulevard"],["dr","drive"],["pkwy","parkway"],["caffe","cafe"]]);
            function match(p){
                if(p.kind==="Address" && numbered)
                    return p.postal ? matchesAddress(p.postal,postalQuery) : legacyAddress(p.key,postalQuery);
                if(!numbered && words.length>1 && p.postal?.city && p.name.includes(" · ")){
                    const {city,state}=p.postal;
                    const suffix=[city,state && city+" "+state,state && states[state] && city+" "+states[state]].find(s=>s && q.endsWith(" "+s));
                    if(suffix){
                        const business=q.slice(0,-suffix.length-1).replace(/ in$/,"");
                        const name=fold(p.name.split(" · ")[0]);
                        return !!business && business.split(" ").every(w=>name.includes(w));
                    }
                }
                return words.every(w => /^\d+$/.test(w) ? p.key.split(" ").includes(w) :
                    p.key.includes(w) || p.category.includes(w) ||
                    (aliases.has(w) && (p.key.includes(aliases.get(w)) || p.category.includes(aliases.get(w)))));
            }
            function score(p){
                if(p.kind==="Address" && numbered)return distance(center,p.point)+(p.postal?.unit?0:-40000);
                const rank=p.key===q?0:p.key.startsWith(q)?1:p.key.includes(q)?2:3;
                return rank*40000+distance(center,p.point);
            }
            let hits=points.filter(p=>(!box || (p.point[0]>=box[0] && p.point[1]>=box[1] && p.point[0]<=box[2] && p.point[1]<=box[3])) && match(p));
            if(q.length>=3 && paths.size && !/^\d+ /.test(q)){
                const nearest=new Map();
                pathHits(center,box,placeMatcher(q),p=>{
                    const prev=nearest.get(p.key);
                    if(!prev || distance(center,p.point)<distance(center,prev.point))nearest.set(p.key,p);
                });
                hits=hits.filter(p=>!nearest.has(p.key) || (!isPath(p) && !["road","street"].includes(p.category)));
                hits.push(...nearest.values());
            }
            // Typed and spoken place names share a fallback. Never relax an address.
            if(!hits.length && !numbered && q.length>=3){
                const approximate=placeMatcher(q);
                hits=points.filter(p=>p.kind!=="Address" && (!box || (p.point[0]>=box[0] && p.point[1]>=box[1] &&
                    p.point[0]<=box[2] && p.point[1]<=box[3])) && Number.isFinite(approximate(p.key,p.category)));
                return hits.sort((a,b)=>approximate(a.key,a.category)-approximate(b.key,b.category)||score(a)-score(b)).slice(0,24);
            }
            if(!hits.length && numbered && !spoken)
                hits=nearestOnStreet(points.filter(p=>p.kind==="Address" && (!box || (p.point[0]>=box[0] && p.point[1]>=box[1] &&
                    p.point[0]<=box[2] && p.point[1]<=box[3]))),postalQuery);
            return hits.sort((a,b)=>score(a)-score(b)).slice(0,24);
        }
        // Project onto permitted edges, keeping the distance from each pin separate.
        // Split selected edges in this route only. The original graph remains reusable.
        // Components identify isolated paths. Direction and access still come from the route graph.
        const parent=Int32Array.from({length:nodes.length},(_,i)=>i);
        function component(i){
            while(parent[i]!==i){
                parent[i]=parent[parent[i]];
                i=parent[i];
            }
            return i;
        }
        for(const [a,b] of data.edges)parent[component(a)]=component(b);
        const groupSize=new Map();
        for(const [a] of data.edges){const g=component(a);groupSize.set(g,(groupSize.get(g)||0)+1);}
        function closest(pin,required,limit=65) {
            let best=null;
            for(const edge of data.edges){
                if(required!==undefined && component(edge[0])!==required)continue;
                const line=edge[4];
                for(let i=1;i<line.length;i++){
                    const a=line[i-1],b=line[i],dx=b[0]-a[0],dy=b[1]-a[1];
                    const squared=dx*dx+dy*dy;
                    if(!squared)continue;
                    const t=Math.min(1,Math.max(0,((pin[0]-a[0])*dx+(pin[1]-a[1])*dy)/squared));
                    const point=[a[0]+t*dx,a[1]+t*dy],gap=distance(pin,point);
                    if(gap>=limit || best && gap>=best.gap)continue;
                    best={edge,pos:i-1+t,point,gap};
                }
            }
            return best;
        }
        function route(from,to){
            if(!inside(from)||!inside(to))return null;
            let origin=closest(from),dest=closest(to);
            if(!origin||!dest)return null;
            const startGroup=component(origin.edge[0]),endGroup=component(dest.edge[0]);
            if(startGroup!==endGroup){
                // Keep pins on their exact paths. Move only one endpoint, at most 35 m from its pin.
                const a=origin.gap>1?closest(from,endGroup):null;
                const b=dest.gap>1?closest(to,startGroup):null;
                if(a && a.gap<=35 && (!b || b.gap>35 || a.gap+dest.gap<origin.gap+b.gap))origin=a;
                else if(b && b.gap<=35)dest=b;
                else{
                    // An end beside a lone service way that joins nothing (a parking aisle, a driveway) moves to the
                    // larger network, within the usual 65 m. The gap stays in the result and shows as a straight line.
                    // An end on or beside a detached path stays: a trail never gets an invented entrance.
                    const big=(groupSize.get(startGroup)||0)>=(groupSize.get(endGroup)||0)?startGroup:endGroup;
                    const service=end=>end.gap>1 && end.edge[5]?.[0]==="service";
                    const a2=startGroup===big?origin:service(origin)?closest(from,big):null;
                    const b2=endGroup===big?dest:service(dest)?closest(to,big):null;
                    if(!a2 || !b2)return null;
                    origin=a2;dest=b2;
                }
            }
            const graph=links.slice();
            let count=nodes.length;
            function link(a,b,name,shape,scale){
                const cost=length(shape);
                if(cost>0)graph[a]=[...(graph[a]||[]),{b,name,shape,cost,weight:cost*scale}];
            }
            for(const edge of new Set([origin.edge,dest.edge])){
                const [a,b,mask,name,shape]=edge,scale=factor(edge);
                const cuts=[{id:a,pos:0,point:shape[0]}];
                for(const cut of [origin,dest].filter(p=>p.edge===edge).sort((x,y)=>x.pos-y.pos)){
                    if(cut.pos===shape.length-1)cut.id=b;
                    else if(cut.pos===cuts.at(-1).pos)cut.id=cuts.at(-1).id;
                    else{cut.id=count++;cuts.push(cut);}
                }
                cuts.push({id:b,pos:shape.length-1,point:shape.at(-1)});
                for(let i=1;i<cuts.length;i++){
                    const x=cuts[i-1],y=cuts[i];
                    const part=[x.point,...shape.slice(Math.floor(x.pos)+1,Math.ceil(y.pos)),y.point];
                    if(mask&1)link(x.id,y.id,name,part,scale);
                    if(mask&2)link(y.id,x.id,name,part.slice().reverse(),scale);
                }
            }
            // Dijkstra with a binary heap. Never join geometry across disconnected edges.
            const best=new Float64Array(count).fill(Infinity),previous=[],queue=[];
            function push(node,cost){
                let i=queue.length;
                while(i){
                    const parent=(i-1)>>1;
                    if(queue[parent].cost<=cost)break;
                    queue[i]=queue[parent];i=parent;
                }
                queue[i]={node,cost};
            }
            function pop(){
                const first=queue[0],last=queue.pop();
                if(queue.length){
                    let i=0;
                    while(2*i+1<queue.length){
                        let child=2*i+1;
                        if(child+1<queue.length && queue[child+1].cost<queue[child].cost)child++;
                        if(queue[child].cost>=last.cost)break;
                        queue[i]=queue[child];i=child;
                    }
                    queue[i]=last;
                }
                return first;
            }
            best[origin.id]=0;push(origin.id,0);
            while(queue.length){
                const {node:a,cost}=pop();
                if(best[a]!==cost)continue;
                if(a===dest.id)break;
                for(const edge of graph[a]||[]){
                    const next=best[a]+edge.weight;
                    if(next>=best[edge.b])continue;
                    previous[edge.b]={a,edge};best[edge.b]=next;push(edge.b,next);
                }
            }
            let start=dest.id;
            const path = [];
            while (previous[start]) {
                const {a, edge} = previous[start];
                path.push(edge);
                start = a;
            }
            if (!path.length) return null;
            path.reverse();
            const steps = window.walkGuide.maneuvers(path);
            return {line:path.flatMap(e=>e.shape), steps, metres:path.reduce((s,e)=>s+e.cost,0),
                startGap:origin.gap, endGap:dest.gap, incomplete:origin.gap>15 || dest.gap>15};
        }
        // Offer a separate mapped endpoint. Never extend the route to an unconnected pin.
        function pathApproach(from,to){
            if(!inside(from)||!inside(to))return null;
            const end=closest(to,undefined,175);
            if(!end || end.gap<=15)return null;
            const trip=route(from,end.point);
            if(!trip || trip.incomplete)return null;
            return {...trip,approach:end.gap};
        }
        // Only traverse named walking edges present in the selected trail geometry.
        // Stop at ambiguous branches. Never close a gap using a nearby road.
        function trailRoutes(place,origin){
            const lines=trailLines(place);
            if(!lines.length)return [];
            const segments=new Set();
            for(const line of lines)for(let i=1;i<line.length;i++){
                segments.add(line[i-1]+"|"+line[i]);
                segments.add(line[i]+"|"+line[i-1]);
            }
            const joins=new Map(),key=fold(place.name);
            let seed,nearest=16;
            for(const edge of data.edges){
                const [a,b,,name,line]=edge;
                if(fold(name)!==key || !line.slice(1).every((p,i)=>segments.has(line[i]+"|"+p)))continue;
                for(const id of [a,b]){
                    if(!joins.has(id))joins.set(id,[]);
                    joins.get(id).push(edge);
                }
                const gap=walkGuide.progress({line},place.point).gap;
                if(gap<nearest){nearest=gap;seed=edge;}
            }
            if(!seed)return [];
            const vertices=new Set(),queue=[seed[0]],ends=[];
            let first=seed[0];
            while(queue.length){
                const id=queue.pop();
                if(vertices.has(id))continue;
                vertices.add(id);
                const edges=joins.get(id);
                if(edges.length>2)return [];
                if(edges.length===1)ends.push(id);
                if(distance(nodes[id],origin)<distance(nodes[first],origin))first=id;
                for(const [a,b] of edges)queue.push(id===a?b:a);
            }
            const loop=!ends.length;
            function traverse(start,edge,reverse){
                let id=start;
                const path=[],used=new Set();
                while(edge && !used.has(edge)){
                    const [a,b,mask,name,line]=edge;
                    const forward=a===b?!reverse:id===a;
                    if(!(mask & (forward?1:2)))return null;
                    const shape=forward?line:line.slice().reverse();
                    const cost=length(shape);
                    if(!cost)return null;
                    path.push({shape,cost,name});used.add(edge);
                    id=forward?b:a;
                    edge=joins.get(id).find(e=>!used.has(e));
                }
                const metres=path.reduce((sum,e)=>sum+e.cost,0);
                if(metres<20 || (loop && id!==start))return null;
                // Rotate a loop to the nearest point along its edges, even on a single long edge.
                if(loop){
                    let best=Infinity,cut;
                    for(const [index,e] of path.entries()){
                        for(let i=1;i<e.shape.length;i++){
                            const a=e.shape[i-1],b=e.shape[i],dx=b[0]-a[0],dy=b[1]-a[1];
                            if(!dx && !dy)continue;
                            const t=Math.min(1,Math.max(0,((origin[0]-a[0])*dx+(origin[1]-a[1])*dy)/(dx*dx+dy*dy)));
                            const point=[a[0]+t*dx,a[1]+t*dy],gap=distance(origin,point);
                            if(gap<best){best=gap;cut={index,i,point};}
                        }
                    }
                    const {index,i,point}=cut;
                    const {name,shape}=path[index];
                    const split=part=>({name,shape:part,cost:length(part)});
                    const ordered=[split([point,...shape.slice(i)]),...path.slice(index+1),...path.slice(0,index),
                        split([...shape.slice(0,i),point])].filter(e=>e.cost>0);
                    return {trail:true,loop,line:ordered.flatMap(e=>e.shape),steps:walkGuide.maneuvers(ordered),metres,startGap:0,endGap:0};
                }
                return {trail:true,loop,line:path.flatMap(e=>e.shape),steps:walkGuide.maneuvers(path),metres,startGap:0,endGap:0};
            }
            const choices=loop?joins.get(first).map((e,i)=>traverse(first,e,i===1)):
                ends.sort((a,b)=>distance(nodes[a],origin)-distance(nodes[b],origin)).map(id=>traverse(id,joins.get(id)[0]));
            return choices.filter(Boolean);
        }
        return {search, nearby, route, points, pathApproach, trailLines, trailheads, trailRoutes};
    }
    // Resolve chain names before searching individual branches. No search text leaves the device.
    function retailMatches(directory,text,[latitude,longitude],bounds){
        const q=fold(text).replace(/ near me$/,"").replace(/\b(stores?|shops?)\b/g," ").replace(/ +/g," ").trim();
        if(q.length<3 || /^\d+ /.test(q))return [];
        const hits=[],rad=Math.PI/180;
        for(const [brand,kind,branches] of directory){
            const key=fold(brand).replace(/ (store|shop)$/,"");
            if(!key)continue;
            const words=q.split(" ").filter(w=>w!=="in" && w!=="at");
            let rank=0;
            for(const part of key.split(" ")){
                let i=words.indexOf(part);
                if(i<0){
                    i=words.findIndex(w=>nearWord(w,part));
                    if(i<0){rank=Infinity;break;}
                    rank++;
                }
                words.splice(i,1);
            }
            if(!Number.isFinite(rank))continue;
            const locality=words.length?placeMatcher(words.join(" ")):null;
            for(const [lat,lon,town,state,country,street,branch] of branches){
                if(bounds && (lon<bounds[0] || lon>bounds[2] || lat<bounds[1] || lat>bounds[3]))continue;
                const extra=locality?locality(fold([town,state,country,branch].join(" "))):0;
                if(!Number.isFinite(extra))continue;
                const h=Math.sin((lat-latitude)*rad/2)**2+Math.cos(latitude*rad)*Math.cos(lat*rad)*Math.sin((lon-longitude)*rad/2)**2;
                const gap=12742000*Math.asin(Math.sqrt(Math.min(1,h)));
                if(!bounds && !locality && gap>250000)continue;
                const name=branch && !fold(branch).startsWith(key)?brand+" · "+branch:brand;
                const detail=[street,town,state,country].filter(Boolean).join(", ");
                hits.push({name,kind:detail||kind,lat,lon,gap,rank:rank+extra});
            }
        }
        return hits.sort((a,b)=>a.rank-b.rank||a.gap-b.gap);
    }
    // Latitude and longitude typed as "37.74, -119.57", "37.74 -119.57" or "37.74 N 119.57 W".
    function coordinates(text) {
        const t = String(text||"").trim().replace(/[°º]/g," ").replace(/\s+/g," ");
        const m = /^([NS])? ?([+-]?\d{1,3}(?:\.\d+)?) ?([NS])? ?([,;]|\s) ?([EW])? ?([+-]?\d{1,3}(?:\.\d+)?) ?([EW])?$/i.exec(t);
        if (!m) return null;
        const [, ns1, a, ns2, sep, ew1, b, ew2] = m;
        const marked = ns1 || ns2 || ew1 || ew2;
        if ((ns1 && ns2) || (ew1 && ew2)) return null;
        if (sep === " " && !marked && !(a.includes(".") && b.includes("."))) return null;
        let lat = +a, lon = +b;
        const ns = (ns1 || ns2 || "").toUpperCase(), ew = (ew1 || ew2 || "").toUpperCase();
        if (ns && (a.startsWith("-") || a.startsWith("+"))) return null;
        if (ew && (b.startsWith("-") || b.startsWith("+"))) return null;
        if (ns === "S") lat = -lat;
        if (ew === "W") lon = -lon;
        const valid = Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
        // Whole numbers out of range, such as the grid address "454n 400w", are an address search.
        if (!valid && !a.includes(".") && !b.includes(".")) return null;
        return {lat, lon, valid};
    }
    // A house number and a street, in any case and with short forms: "12 s main rd", "454n 1325w", "12B Oak Ave #4".
    // `query` is the form the address index matches (South Main Road); `word` is the street word to look for in rows.
    const streetTypes=new Set([...expansions.values()]);
    function addressKey(text){
        const query=canonical(spaced(String(text||"")).replace(/#/g," unit "));
        const parts=/^(\d+[a-z]?) (.+)$/.exec(query);
        if(!parts || coordinates(text))return null;
        const road=parts[2].split(" ");
        // "7 eleven" is a name. A street word, a direction or a longer number says address; a miss falls back to places.
        if(!road.some(w=>streetTypes.has(w) || directions.has(w)) && !(parts[1].length>=2 && road.length>=2))return null;
        const words=road.filter(w=>!directions.has(w) && !streetTypes.has(w) && !["unit","apt","suite"].includes(w));
        const word=words.sort((a,b)=>b.length-a.length)[0]||road[0];
        // `plain`: the word as the map data writes it, when no short form can stand for it ("South" can be "S").
        return {query,number:parts[1],road:parts[2],word,plain:words.length && /^[a-z0-9]{3,}$/.test(word)?word:""};
    }
    const isAddress=text=>!!addressKey(text);
    // A postal record as North American mail writes it: "451 S State St #2", "Salt Lake City, UT 84111".
    const shorts=new Map([...expansions].map(([k,v])=>[v,k]));
    const capital=w=>/^\d+(st|nd|rd|th)$/.test(w)?w:w.length<3 && directions.has(expansions.get(w))?w.toUpperCase():w.charAt(0).toUpperCase()+w.slice(1);
    function addressLabel({road,number,unit}){
        const words=road.split(" ");
        const short=words.map((w,i)=>{
            const s=shorts.get(w);
            if(!s || words.length<2)return capital(w);
            // a direction is short at the ends; a street word only at the end ("Park Avenue Place" → "Park Avenue Pl")
            if(directions.has(w) || /^(north|south)(east|west)$/.test(w))return i===0 || i===words.length-1?s.toUpperCase():capital(w);
            const last=words.length-1-(directions.has(words.at(-1)) || /^(north|south)(east|west)$/.test(words.at(-1))?1:0);
            return i===last && i>0?capital(s):capital(w);
        }).join(" ");
        return number.toUpperCase()+" "+short+(unit?" #"+unit.toUpperCase():"");
    }
    const localityLabel=({city,state,zip})=>[city.split(" ").map(capital).join(" "),[state.toUpperCase(),zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    window.localMap = {coordinates,retailMatches,projection,distance,index,fold,category,states,placeMatcher,springMatcher,addressKey,isAddress,canonical,addressLabel,localityLabel};
})();
