// Store the original file. Rebuild the in-memory search and walking indexes on open.
window.regionFiles = (() => {
    const text = s => typeof s === "string" && s.length <= 1024;
    const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
    const line = l => Array.isArray(l) && l.length >= 2 && l.length < 32000 && l.every(point);
    const node = n => Number.isInteger(n) && n >= 0 && n < 500000;
    function validate(pack) {
        const r = pack?.region;
        const bad = () => { throw Error("Invalid map file. Keep the last installed map."); };
        if (!r || !text(r.name) || !r.name.trim() || r.name.length > 80 || !text(pack.release) ||
            typeof r.credits !== "string" || !r.credits.trim() || !Array.isArray(r.bounds) ||
            r.bounds.length !== 4 || !r.bounds.every(Number.isFinite)) bad();
        const [w,s,e,n] = r.bounds;
        if (!(w >= -180 && w < e && e <= 180 && s > -90 && s < n && n < 90 &&
            Number.isFinite(r.scale) && r.scale > 0 &&
            Math.abs(r.scale - 111320 * Math.cos((n+s)*Math.PI/360)) < 0.01 &&
            (e-w)*r.scale <= 25000 && (n-s)*111110 <= 25000)) bad();
        if (![pack.land,pack.roads,pack.places,pack.edges].every(Array.isArray) ||
            !pack.edges.length || !pack.places.length ||
            !pack.land.every(a => Array.isArray(a) && a.length>1 && text(a[0]) && a.slice(1).every(line)) ||
            !pack.roads.every(a => Array.isArray(a) && text(a[0]) && text(a[1]) && line(a[2])) ||
            !pack.places.every(a => Array.isArray(a) && text(a[0]) && text(a[1]) && point(a.slice(2,4)) &&
                (a.length===4 || (a.length===5 && a[1]==="Address" && Array.isArray(a[4]) && a[4].length===7 && a[4].every(text)) ||
                 (a.length===5 && a[1]!=="Address" && window.placeSearch?.validDetails(a[4])))) ||
            !pack.edges.every(a => Array.isArray(a) && node(a[0]) && node(a[1]) &&
                [1,2,3].includes(a[2]) && text(a[3]) && line(a[4]) &&
                (a.length===5 || (a.length===6 && Array.isArray(a[5]) && a[5].length===3 && a[5].every(text))))) bad();
        // A walking edge may cross the boundary by up to 3 km, so that a neighbouring file can join it.
        const {size}=localMap.projection(r), margin=3000;
        const near=([x,y])=>x>=-margin && y>=-margin && x<=size[0]+margin && y<=size[1]+margin;
        const dem=pack.dem;
        if(dem!==undefined && !(dem && Array.isArray(dem.bounds) && dem.bounds.length===4 && dem.bounds.every(Number.isFinite) &&
            Number.isInteger(dem.width) && Number.isInteger(dem.height) && dem.width>1 && dem.height>1 && dem.width*dem.height<=1500000 &&
            typeof dem.data==="string" && dem.data.length===Math.ceil(dem.width*dem.height*2/3)*4)) bad();
        // OpenStreetMap opening hours: [name, x, y, opening_hours, brand]. The place time zone is an IANA name.
        if(pack.hours!==undefined && !(Array.isArray(pack.hours) && pack.hours.length<=200000 &&
            pack.hours.every(h => Array.isArray(h) && h.length===5 && text(h[0]) && point(h.slice(1,3)) && text(h[3]) && h[3].length<=400 && text(h[4])))) bad();
        if(r.timeZone!==undefined){
            try{ if(!text(r.timeZone)) bad(); new Intl.DateTimeFormat("en-US",{timeZone:r.timeZone}); }catch(_){ bad(); }
        }
        if(pack.waterways!==undefined && !(Array.isArray(pack.waterways) &&
            pack.waterways.every(a => Array.isArray(a) && a.length===3 && text(a[0]) && text(a[1]) && line(a[2])))) bad();
        if(pack.connectors!==undefined && !(Array.isArray(pack.connectors) &&
            pack.connectors.every(c=>Array.isArray(c) && c.length===2 && node(c[0]) && text(c[1]) && c[1].length<=64))) bad();
        const nodes=new Map();
        for(const [a,b,,,shape] of pack.edges){
            if(!shape.every(near))bad();
            for(const [id,p] of [[a,shape[0]],[b,shape.at(-1)]]){
                if(nodes.has(id) && localMap.distance(nodes.get(id),p)>0.01)bad();
                nodes.set(id,p);
            }
        }
        return JSON.stringify(r.bounds);
    }
    // Join walking files that touch or overlap into one map in memory, as Organic Maps joins adjacent files by
    // their cross-border connectors. A node keeps its Overture connector ID, or it meets a node of the other file
    // at the same point. Each file's own bounds stay in `coverage`, so a gap between files is still known.
    function join(main, others, limit = 9) {
        const touches = (a,b) => a[0] <= b[2]+.003 && b[0] <= a[2]+.003 && a[1] <= b[3]+.003 && b[1] <= a[3]+.003;
        const parts = [main], rest = others.filter(p => p !== main);
        for (let grew = true; grew && parts.length < limit;) {
            grew = false;
            for (const pack of rest.slice()) {
                if (parts.length >= limit || !parts.some(p => touches(p.region.bounds, pack.region.bounds))) continue;
                parts.push(pack); rest.splice(rest.indexOf(pack), 1); grew = true;
            }
        }
        if (parts.length === 1) return main;
        const bounds = [Math.min(...parts.map(p => p.region.bounds[0])), Math.min(...parts.map(p => p.region.bounds[1])),
            Math.max(...parts.map(p => p.region.bounds[2])), Math.max(...parts.map(p => p.region.bounds[3]))];
        const scale = 111320 * Math.cos((bounds[3]+bounds[1]) * Math.PI/360);
        const credits = [...new Set(parts.flatMap(p => p.region.credits.split("\n")))].join("\n");
        const out = {release: main.release, region: {name: main.region.name, bounds, scale, credits, ...(main.region.timeZone ? {timeZone: main.region.timeZone} : {})}, hours: [],
            coverage: parts.map(p => p.region.bounds), joined: parts.map(p => p.region.name),
            land: [], roads: [], edges: [], places: [], waterways: [],
            dems: parts.flatMap(p => p.dems || (p.dem ? [p.dem] : []))};
        const byId = new Map(), spots = new Map(), edgeKeys = new Set(), roadKeys = new Set(), placeKeys = new Set();
        const round = v => Math.round(v*10)/10;
        let count = 0;
        function spot(p, create) {
            const gx = Math.round(p[0]), gy = Math.round(p[1]);
            for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
                for (const [id, q] of spots.get((gx+i)+","+(gy+j)) || [])
                    if (Math.hypot(p[0]-q[0], p[1]-q[1]) <= .6) return id;
            }
            if (create === undefined) return undefined;
            const key = gx+","+gy;
            spots.set(key, [...(spots.get(key) || []), [create, p]]);
            return create;
        }
        for (const pack of parts) {
            const r = pack.region, ox = (r.bounds[0]-bounds[0]), oy = (bounds[3]-r.bounds[3]) * 111110;
            const move = ([x,y]) => [round((x/r.scale + ox) * scale), round(y + oy)];
            const named = new Map(pack.connectors || []), local = new Map();
            function nodeFor(id, p) {
                if (local.has(id)) return local.get(id);
                const connector = named.get(id);
                let merged = connector !== undefined ? byId.get(connector) : undefined;
                merged ??= spot(p);
                if (merged === undefined) merged = spot(p, count++);
                if (connector !== undefined && !byId.has(connector)) byId.set(connector, merged);
                local.set(id, merged);
                return merged;
            }
            for (const [a, b, mask, name, shape, kind] of pack.edges) {
                const line = shape.map(move), x = nodeFor(a, line[0]), y = nodeFor(b, line.at(-1));
                const metres = Math.round(line.slice(1).reduce((s, p, i) => s + Math.hypot(p[0]-line[i][0], p[1]-line[i][1]), 0));
                const key = x+"|"+y+"|"+metres;
                if (edgeKeys.has(key) || edgeKeys.has(y+"|"+x+"|"+metres)) continue;
                edgeKeys.add(key);
                out.edges.push(kind ? [x, y, mask, name, line, kind] : [x, y, mask, name, line]);
            }
            for (const [kind, name, shape] of pack.roads) {
                const line = shape.map(move), key = kind+"|"+name+"|"+line[0].map(Math.round)+"|"+line.at(-1).map(Math.round);
                if (roadKeys.has(key)) continue;
                roadKeys.add(key); out.roads.push([kind, name, line]);
            }
            for (const [kind, ...rings] of pack.land) out.land.push([kind, ...rings.map(ring => ring.map(move))]);
            for (const [kind, name, shape] of pack.waterways || []) out.waterways.push([kind, name, shape.map(move)]);
            for (const [name, x, y, opening, brand] of pack.hours || []) out.hours.push([name, ...move([x, y]), opening, brand]);
            for (const place of pack.places) {
                const [x, y] = move(place.slice(2, 4)), key = place[0]+"|"+Math.round(x/5)+"|"+Math.round(y/5);
                if (placeKeys.has(key)) continue;
                placeKeys.add(key); out.places.push([place[0], place[1], x, y, ...place.slice(4)]);
            }
        }
        return out;
    }
    // The bounds of each installed file that `point` (local metres of `pack`) lies in.
    function covers(pack, point) {
        const {degrees, inside} = localMap.projection(pack.region);
        if (!pack.coverage) return inside(point);
        const [lat, lon] = degrees(point);
        return pack.coverage.some(([w,s,e,n]) => lon >= w && lon <= e && lat >= s && lat <= n);
    }
    function transaction(mode,run) {
        return new Promise((resolve,reject) => {
            const open = indexedDB.open("map.regions",1);
            open.onupgradeneeded = () => open.result.createObjectStore("regions");
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
                const db = open.result;
                const tx = db.transaction("regions", mode);
                const request = run(tx.objectStore("regions"));
                tx.oncomplete = () => resolve(request.result);
                tx.onabort = () => reject(tx.error);
                db.close();
            };
        });
    }
    async function install(file) {
        if (!file || file.size > 32*1024*1024) throw Error("Choose a map file up to 32 MB.");
        const raw = await file.text();
        const pack = JSON.parse(raw);
        const id = validate(pack);
        await transaction("readwrite", store => store.put({name:pack.region.name,raw}, id));
        return id;
    }
    return {install,validate,join,covers,
        list: () => transaction("readonly", store => store.getAllKeys()),
        read: id => transaction("readonly", store => store.get(id)),
        remove: id => transaction("readwrite", store => store.delete(id))};
})();
