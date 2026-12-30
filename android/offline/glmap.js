// The drawn map: MapLibre GL JS (BSD-3-Clause) under the page's own canvas. It draws the ground, roads, names, places,
// satellite and hills from mapTiles (tileset.js), and the route under the names. main.js keeps the gestures, the pins
// and the sheets, and gives the camera. Without WebGL2 or the library, main.js draws its own simple map as before.
window.mapGl = (() => {
    "use strict";
    const CIRCLE = 40075016.686;
    // Our own colors. Light and dark have the same keys.
    const LIGHT = {land: "#f5f4ef", sea: "#a4d8ea", residential: "#efede7", commercial: "#f6efe0", industrial: "#edeae6", school: "#f2ebdd", hospital: "#f8e8e6",
        park: "#cdeac8", wood: "#bfe2bb", grass: "#d8eed0", farmland: "#edf0da", sand: "#f3e8c6", ice: "#fafdff", wetland: "#cfe7dc", pitch: "#b9dfb5", water: "#a4d8ea", stream: "#7fc3dc",
        building: "#e6e3db", buildingLine: "#d5d1c7", minor: "#ffffff", minorCase: "#d3d0c8", main: "#ffffff", mainCase: "#c3bfb4", primary: "#fff1c4", primaryCase: "#d9bd74",
        motorway: "#f9cd78", motorwayCase: "#cf9a3c", path: "#b98a63", rail: "#b9b6b0", border: "#a99fb5", text: "#4b5558", road: "#5c6567", town: "#26343a", halo: "#ffffff", waterText: "#3b7e98", parkText: "#3b7a47", house: "#8c8a82",
        route: "#1a66e8", routeCase: "#0f3f99", other: "#a9c3ee", otherCase: "#6f8fc4"};
    const DARK = {land: "#1e272b", sea: "#10313f", residential: "#232d31", commercial: "#2a2f30", industrial: "#262c30", school: "#2b3030", hospital: "#342b2e",
        park: "#1d3a2b", wood: "#1b3527", grass: "#213a2c", farmland: "#262f29", sand: "#37352a", ice: "#3b464b", wetland: "#1f3833", pitch: "#25452f", water: "#10313f", stream: "#1f5569",
        building: "#2b363b", buildingLine: "#364349", minor: "#3a464c", minorCase: "#1a2226", main: "#48555b", mainCase: "#1a2226", primary: "#5b5a48", primaryCase: "#1a2226",
        motorway: "#8a7340", motorwayCase: "#1a2226", path: "#7d674f", rail: "#4b565b", border: "#6d6480", text: "#aebabd", road: "#a9b4b7", town: "#e4ebec", halo: "#161d20", waterText: "#6fb2cb", parkText: "#7fbf8f", house: "#77848a",
        route: "#5b9bff", routeCase: "#12336e", other: "#4a6590", otherCase: "#2c3f5e"};
    const FONT = ["Roboto", "Noto Sans", "sans-serif"], BOLD = ["Roboto Medium", "Roboto", "Noto Sans", "sans-serif"];
    const NAME = ["coalesce", ["get", "name:latin"], ["get", "name"]];
    // Width in pixels at zooms, on a doubling scale (a road keeps its size on the ground when close).
    const width = (...stops) => ["interpolate", ["exponential", 1.6], ["zoom"], ...stops];
    const cls = (...names) => ["match", ["get", "class"], names, true, false];

    function style({dark = false, type = "default", details = {}, feet = false, drive = false} = {}) {
        const c = dark ? DARK : LIGHT, photo = type === "satellite", L = [];
        const add = (id, layer, from = "map", source) => L.push({id, ...(source === null ? {} : {source: from}), ...(from === "map" ? {"source-layer": source} : {}), ...layer});
        add("sea", {type: "background", paint: {"background-color": ["step", ["zoom"], c.sea, 6, c.land]}}, "none", null);
        add("world", {type: "fill", paint: {"fill-color": c.land}}, "world", null); L.at(-1).source = "world";
        add("earth", {type: "fill", paint: {"fill-color": c.land}}, "map", "earth");
        const fill = (id, layer, filter, color, more = {}) => add(id, {type: "fill", filter, paint: {"fill-color": color, "fill-antialias": false}, ...more}, "map", layer);
        fill("residential", "landuse", cls("residential", "suburb", "neighbourhood"), c.residential, {maxzoom: 16});
        fill("landuse", "landuse", ["!", cls("residential", "suburb", "neighbourhood", "pitch")], ["match", ["get", "class"], ["commercial", "retail"], c.commercial, ["industrial", "railway", "quarry"], c.industrial,
            ["school", "university", "college", "kindergarten", "library"], c.school, "hospital", c.hospital, ["cemetery", "zoo", "theme_park"], c.grass, c.land]);
        fill("landcover", "landcover", true, ["match", ["get", "class"], "wood", c.wood, "grass", c.grass, "farmland", c.farmland, "sand", c.sand, "ice", c.ice, "wetland", c.wetland, c.land]);
        L.at(-1).paint["fill-opacity"] = ["interpolate", ["linear"], ["zoom"], 6, .5, 12, .9];
        fill("park", "park", true, c.park);
        L.at(-1).paint["fill-opacity"] = ["interpolate", ["linear"], ["zoom"], 5, .35, 12, .8];
        fill("parkland", "landcover", ["match", ["get", "subclass"], ["park", "garden", "golf_course", "recreation_ground"], true, false], c.park);
        fill("pitch", "landuse", cls("pitch"), c.pitch, {minzoom: 14});
        if (type === "terrain") L.push({id: "hills", type: "hillshade", source: "relief", paint: {"hillshade-exaggeration": .8, "hillshade-shadow-color": dark ? "#000" : "#5a6350", "hillshade-highlight-color": dark ? "#5d6b6d" : "#ffffff", "hillshade-accent-color": dark ? "#10181b" : "#7d8a6d"}});
        add("stream", {type: "line", filter: ["!", cls("river", "canal")], minzoom: 11, paint: {"line-color": c.stream, "line-width": width(11, .6, 15, 1.6, 18, 4)}}, "map", "waterway");
        add("river", {type: "line", filter: cls("river", "canal"), paint: {"line-color": c.stream, "line-width": width(6, .5, 12, 1.6, 18, 8)}}, "map", "waterway");
        fill("water", "water", ["!=", ["get", "brunnel"], "tunnel"], c.water);
        if (photo) L.push({id: "photo", type: "raster", source: "photo", paint: {"raster-fade-duration": 150}});
        const fade = photo ? .55 : 1;
        add("runway", {type: "line", minzoom: 10, filter: cls("runway", "taxiway"), paint: {"line-color": c.minorCase, "line-width": width(10, 1, 14, ["match", ["get", "class"], "runway", 14, 4], 18, ["match", ["get", "class"], "runway", 120, 30]), "line-opacity": fade}}, "map", "aeroway");
        if (!photo) add("building", {type: "fill", minzoom: 14, paint: {"fill-color": c.building, "fill-outline-color": c.buildingLine, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0, 15, 1]}}, "map", "building");
        // Roads: a case under a line, small roads first; ramps thinner.
        const road = (id, filter, min, line, edge, ...stops) => {
            const wide = stops.map((v, i) => i % 2 ? ["case", ["==", ["get", "ramp"], 1], v * .6, v] : v);
            const cased = stops.map((v, i) => i % 2 ? ["case", ["==", ["get", "ramp"], 1], v * .6 + 1.6, v + (v > 8 ? 2.6 : 1.8)] : v);
            const layout = {"line-cap": "round", "line-join": "round"};
            L.push({id: id + "-case", type: "line", source: "map", "source-layer": "transportation", minzoom: min, filter, layout, paint: {"line-color": edge, "line-width": width(...cased), "line-opacity": photo ? .35 : 1}});
            return {id, type: "line", source: "map", "source-layer": "transportation", minzoom: min, filter, layout, paint: {"line-color": line, "line-width": width(...wide), "line-opacity": fade}};
        };
        const PATH = ["all", cls("path", "track")], cycle = ["any", ["==", ["get", "subclass"], "cycleway"], ["==", ["get", "bicycle"], "designated"]];
        add("path", {type: "line", minzoom: 14, filter: ["all", PATH, ["!=", ["get", "subclass"], "platform"], ["any", [">=", ["zoom"], 17], ["!", ["match", ["get", "subclass"], ["footway", "steps", "corridor"], true, false]]]], layout: {"line-cap": "round"}, paint: {"line-color": photo ? "#ffe9c9" : c.path, "line-width": width(14, .8, 16, 1.4, 19, 4), "line-dasharray": [2, 1.6]}}, "map", "transportation");
        const lines = [road("service", cls("service"), 14, c.minor, c.minorCase, 14, 1, 16, 4, 20, 20),
            road("minor", cls("minor", "busway", "raceway"), 12, c.minor, c.minorCase, 12, .8, 14, 2.6, 16, 9, 20, 52),
            road("tertiary", cls("tertiary"), 9, c.main, c.mainCase, 9, .5, 12, 1.8, 14, 4.2, 16, 12, 20, 66),
            road("secondary", cls("secondary"), 8, c.main, c.mainCase, 8, .6, 12, 2.6, 14, 5.4, 16, 14, 20, 76),
            road("primary", cls("primary"), 7, c.primary, c.primaryCase, 7, .8, 12, 3.4, 14, 6.4, 16, 16, 20, 84),
            road("trunk", cls("trunk"), 5, c.motorway, c.motorwayCase, 5, .8, 10, 2.4, 14, 7, 16, 18, 20, 90),
            road("motorway", cls("motorway"), 4, c.motorway, c.motorwayCase, 4, .8, 10, 3.2, 14, 8, 16, 20, 20, 96)];
        L.push(...lines);
        add("rail", {type: "line", minzoom: 11, filter: cls("rail", "transit"), paint: {"line-color": c.rail, "line-width": width(11, .8, 16, 2.2, 19, 5)}}, "map", "transportation");
        add("rail-ties", {type: "line", minzoom: 15, filter: cls("rail"), paint: {"line-color": c.rail, "line-width": width(15, 4, 19, 12), "line-dasharray": [.15, 2]}}, "map", "transportation");
        if (details.cycling) add("cycling", {type: "line", minzoom: 9, filter: cycle, layout: {"line-cap": "round"}, paint: {"line-color": dark ? "#55c27a" : "#1f8a46", "line-width": width(9, 1, 14, 2.6, 18, 6)}}, "map", "transportation");
        add("oneway", {type: "symbol", minzoom: 16, filter: ["==", ["get", "oneway"], 1], layout: {"symbol-placement": "line", "symbol-spacing": 160, "icon-image": "oneway", "icon-size": .8}, paint: {"icon-opacity": .55}}, "map", "transportation");
        if (details.traffic) L.push({id: "traffic", type: "line", source: "traffic", layout: {"line-cap": "round", "line-join": "round"}, paint: {"line-color": ["get", "color"], "line-width": width(8, 1.6, 12, 2.6, 16, 6), "line-opacity": .9}});
        add("border", {type: "line", filter: ["<=", ["get", "admin_level"], 4], paint: {"line-color": c.border, "line-width": ["match", ["get", "admin_level"], 2, 1.4, .8], "line-dasharray": [4, 2]}}, "map", "boundary");
        if (details["3d"] && !photo) add("building-3d", {type: "fill-extrusion", minzoom: 14.5, filter: ["!=", ["get", "hide_3d"], true], paint: {"fill-extrusion-color": c.building, "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 14.5, 0, 15.5, ["coalesce", ["get", "render_height"], 5]],
            "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0], "fill-extrusion-opacity": .85}}, "map", "building");
        // The route: other routes under the chosen one, dots for a walk, traffic colors on top. Names stay readable above it.
        const go = (id, kind, paint, layout = {}) => L.push({id, type: "line", source: "route", filter: ["==", ["get", "kind"], kind], layout: {"line-cap": "round", "line-join": "round", ...layout}, paint});
        go("other-case", "other", {"line-color": c.otherCase, "line-width": 8}); go("other", "other", {"line-color": c.other, "line-width": 5});
        go("route-case", "route", {"line-color": c.routeCase, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 7, 16, 11, 19, 20]});
        go("route", "route", {"line-color": ["coalesce", ["get", "color"], c.route], "line-width": ["interpolate", ["linear"], ["zoom"], 8, 5, 16, 8, 19, 16]});
        go("route-slow", "slow", {"line-color": ["get", "color"], "line-width": ["interpolate", ["linear"], ["zoom"], 8, 5, 16, 8, 19, 16]}, {"line-cap": "butt"});
        go("route-walk-case", "walk", {"line-color": c.halo, "line-width": 11, "line-dasharray": [0, 1.35]}); go("route-walk", "walk", {"line-color": c.route, "line-width": 7.5, "line-dasharray": [0, 1.98]});
        go("route-gap", "gap", {"line-color": dark ? "#9fb0b5" : "#6b777b", "line-width": 4, "line-dasharray": [0, 2]});
        // Names. Roads follow their line; shields carry the road number.
        const text = (color, w = 1.4) => ({"text-color": photo ? "#ffffff" : color, "text-halo-color": photo ? "#1d2629" : c.halo, "text-halo-width": w});
        add("water-name", {type: "symbol", minzoom: 9, layout: {"text-field": NAME, "text-font": FONT, "text-size": 12, "text-max-width": 7}, paint: text(c.waterText)}, "map", "water_name");
        add("river-name", {type: "symbol", minzoom: 13, layout: {"symbol-placement": "line", "text-field": NAME, "text-font": FONT, "text-size": 11.5, "symbol-spacing": 350}, paint: text(c.waterText)}, "map", "waterway");
        const roadName = (id, filter, min, size) => add(id, {type: "symbol", minzoom: min, filter: ["all", filter, ["!=", ["get", "subclass"], "junction"]], layout: {"symbol-placement": "line", "text-field": NAME, "text-font": FONT, "text-size": size, "symbol-spacing": 300, "text-max-angle": 35, "text-padding": 6, "text-letter-spacing": .02}, paint: text(c.road, 1.6)}, "map", "transportation_name");
        roadName("name-path", cls("path", "track", "service"), 15.5, 11);
        roadName("name-minor", cls("minor"), 14, ["interpolate", ["linear"], ["zoom"], 14, 10.5, 18, 14]);
        roadName("name-main", cls("motorway", "trunk", "primary", "secondary", "tertiary"), 11.5, ["interpolate", ["linear"], ["zoom"], 12, 11, 18, 15]);
        add("house", {type: "symbol", minzoom: 17, layout: {"text-field": ["get", "housenumber"], "text-font": FONT, "text-size": 10.5}, paint: text(c.house, 1)}, "map", "housenumber");
        // Places with their icon: the best of each block first, more when closer.
        const important = ["match", ["get", "class"], ["bollard", "gate", "bicycle_parking", "waste_basket", "recycling", "shelter", "bench", "toilets", "drinking_water", "cycle_barrier", "stile", "lift_gate", "atm", "motorcycle_parking", "entrance", "swimming_pool", "swimming"], false, true];
        add("poi", {type: "symbol", minzoom: 14, filter: ["all", important, ["has", "name"], ["<=", ["coalesce", ["get", "rank"], 1], drive ? ["step", ["zoom"], 1, 15, 3, 16, 6, 17, 14] : ["step", ["zoom"], 2, 15, 6, 16, 18, 17, 60, 18, 9999]],
            // On a drive: fewer places, and no bus stops or offices.
            drive ? ["!", cls("parking", "garden", "office", "art_gallery", "bus", "school", "place_of_worship", "hairdresser", "clothing_store", "car", "information")] : ["any", [">=", ["zoom"], 15.5], ["!", cls("parking", "garden", "office", "art_gallery", "bus")]]],
        layout: {"symbol-sort-key": ["coalesce", ["get", "rank"], 99], "icon-image": ["concat", "poi|", ["get", "class"], "|", ["coalesce", ["get", "subclass"], ""]], "icon-size": .5, "text-field": NAME, "text-font": BOLD, "text-size": 12, "text-anchor": "top", "text-offset": [0, 1.05],
            "text-max-width": 8, "text-optional": true, "icon-padding": 3, "text-padding": 4},
        paint: {...text(c.text, 1.5), "text-color": photo ? "#ffffff" : ["match", group, "food", dark ? "#f0a36b" : "#b8560f", "shop", dark ? "#86b4f2" : "#2a62b3", "health", dark ? "#f09a93" : "#b3362c", "park", dark ? "#7fcf96" : "#23713c", "sleep", dark ? "#ec94bd" : "#a53570", "culture", dark ? "#c0a3ee" : "#66409f", "move", dark ? "#8fb1d6" : "#3b5f91", c.text]}}, "map", "poi");
        add("peak", {type: "symbol", minzoom: 10, layout: {"icon-image": "peak", "icon-size": .5, "text-field": ["concat", NAME, "\n", ["coalesce", ["to-string", ["round", ["*", ["get", "ele"], feet ? 3.28084 : 1]]], ""], feet ? " ft" : " m"], "text-font": FONT, "text-size": 11, "text-anchor": "top", "text-offset": [0, .7], "text-max-width": 8}, paint: text(c.parkText)}, "map", "mountain_peak");
        add("park-name", {type: "symbol", minzoom: 9, filter: ["has", "rank"], layout: {"text-field": NAME, "text-font": FONT, "text-size": 11.5, "text-max-width": 8}, paint: text(c.parkText)}, "map", "park");
        add("shield", {type: "symbol", minzoom: 6, filter: ["all", ["has", "ref"], ["!=", ["get", "subclass"], "junction"], ["<=", ["coalesce", ["get", "ref_length"], 9], 6], cls("motorway", "trunk", "primary", "secondary")],
            layout: {"symbol-placement": ["step", ["zoom"], "point", 9, "line"], "symbol-spacing": 420, "icon-rotation-alignment": "viewport", "text-rotation-alignment": "viewport", "icon-image": ["concat", "shield|", ["coalesce", ["get", "network"], "road"], "|", ["get", "ref"]], "icon-size": .5, "icon-padding": 12}}, "map", "transportation_name");
        const place = (id, names, min, max, size, font = BOLD, extra = {}) => add(id, {type: "symbol", minzoom: min, ...(max ? {maxzoom: max} : {}), filter: cls(...names), layout: {"symbol-sort-key": ["coalesce", ["get", "rank"], 99], "text-field": NAME, "text-font": font, "text-size": size, "text-max-width": 8, ...extra}, paint: text(id === "hood" ? c.road : c.town, 1.8)}, "map", "place");
        place("hood", ["neighbourhood", "suburb", "quarter", "hamlet", "isolated_dwelling"], 12.5, 16.5, 11.5, FONT, {"text-transform": "uppercase", "text-letter-spacing": .08});
        place("village", ["village"], 9.5, 16, ["interpolate", ["linear"], ["zoom"], 10, 11, 14, 15], FONT);
        place("town", ["town"], 7.5, 15.5, ["interpolate", ["linear"], ["zoom"], 8, 11.5, 13, 17], FONT);
        place("city", ["city"], 3, 15, ["interpolate", ["linear"], ["zoom"], 4, 12, 7, 15, 12, 23]);
        place("state", ["state", "province"], 3.5, 8, 12, FONT, {"text-transform": "uppercase", "text-letter-spacing": .12});
        place("country", ["country"], 1, 7, ["interpolate", ["linear"], ["zoom"], 2, 11, 6, 18]);
        return {version: 8, sources: {
            world: {type: "geojson", data: worldData || {type: "FeatureCollection", features: []}},
            map: {type: "vector", tiles: ["mrmap://tile/{z}/{x}/{y}"], minzoom: 0, maxzoom: 14},
            route: {type: "geojson", data: routeData, tolerance: .2}, traffic: {type: "geojson", data: trafficData},
            ...(photo ? {photo: {type: "raster", tiles: ["mrmap://photo/{z}/{x}/{y}"], tileSize: 256, minzoom: 0, maxzoom: 19}} : {}),
            ...(type === "terrain" ? {relief: {type: "raster-dem", tiles: ["mrmap://relief/{z}/{x}/{y}"], tileSize: 256, encoding: "terrarium", minzoom: 0, maxzoom: 13}} : {})
        }, layers: L};
    }
    const EMPTY = {type: "FeatureCollection", features: []};
    let worldData = null, routeData = EMPTY, trafficData = EMPTY;

    // ---- Places: a symbol of the app's icon font on a colored disc, by group ----
    const groups = {food: ["restaurant", "fast_food", "cafe", "bar", "beer", "ice_cream", "bakery", "alcohol_shop"], shop: ["shop", "grocery", "clothing_store", "bank", "laundry", "car", "hairdresser", "furniture"],
        health: ["hospital", "pharmacy", "doctors", "dentist", "veterinary"], park: ["park", "garden", "campsite", "golf", "playground", "picnic_site", "dog_park", "attraction", "zoo"], sleep: ["lodging"],
        culture: ["museum", "theatre", "cinema", "art_gallery", "music", "library", "monument", "castle", "place_of_worship", "stadium"], move: ["railway", "bus", "aerialway", "airport", "ferry_terminal", "fuel", "charging_station", "parking", "bicycle", "bicycle_rental", "car_rental"]};
    const group = ["match", ["get", "class"], ...Object.entries(groups).flatMap(([k, v]) => [v, k]), "civic"];
    const colors = {food: "#dd7320", shop: "#3f7fd6", health: "#d2473d", park: "#2f9150", sleep: "#c84c8b", culture: "#7f57bd", move: "#4d79ad", civic: "#6d7c82"};
    const groupOf = name => Object.keys(groups).find(k => groups[k].includes(name)) || "civic";
    const symbols = {restaurant: "restaurant", fast_food: "lunch_dining", cafe: "local_cafe", bar: "local_bar", beer: "sports_bar", ice_cream: "icecream", bakery: "bakery_dining", grocery: "local_grocery_store", shop: "shopping_bag", clothing_store: "checkroom",
        bank: "account_balance", lodging: "hotel", hospital: "local_hospital", pharmacy: "local_pharmacy", doctors: "stethoscope", dentist: "dentistry", veterinary: "pets", park: "park", garden: "local_florist", campsite: "camping", golf: "golf_course", playground: "toys",
        picnic_site: "deck", dog_park: "pets", attraction: "attractions", zoo: "pets", museum: "museum", theatre: "theater_comedy", cinema: "movie", art_gallery: "palette", music: "music_note", library: "local_library", monument: "account_balance", castle: "castle",
        place_of_worship: "church", stadium: "stadium", railway: "train", bus: "directions_bus", airport: "flight", ferry_terminal: "directions_boat", fuel: "local_gas_station", charging_station: "ev_station", parking: "local_parking", bicycle: "directions_bike", bicycle_rental: "pedal_bike", car_rental: "car_rental",
        car: "directions_car", school: "school", college: "school", kindergarten: "child_care", post: "local_post_office", police: "local_police", fire_station: "fire_truck", town_hall: "account_balance", laundry: "local_laundry_service", hairdresser: "content_cut", alcohol_shop: "liquor", aerialway: "gondola_lift"};
    // The icon and color of a kind of place in words ("Coffee shop", "Gas station").
    const kinds = [[/coffee|cafe|café|tea /, "cafe"], [/fast food|burger/, "fast_food"], [/bakery/, "bakery"], [/ice cream|dessert/, "ice_cream"], [/restaurant|eatery|diner|pizz|food|bistro/, "restaurant"], [/\bbar\b|pub|brewery|nightlife/, "bar"],
        [/charging/, "charging_station"], [/gas station|fuel/, "fuel"], [/parking/, "parking"], [/hotel|motel|lodging|hostel|resort|inn\b/, "lodging"], [/grocery|supermarket/, "grocery"], [/pharmacy|drug/, "pharmacy"], [/hospital|clinic|medical/, "hospital"],
        [/dentist/, "dentist"], [/museum/, "museum"], [/bank|atm/, "bank"], [/school|college|university/, "school"], [/library/, "library"], [/cinema|movie/, "cinema"], [/church|temple|mosque|worship/, "place_of_worship"], [/park|garden/, "park"], [/station|transit/, "railway"], [/store|shop|retail/, "shop"]];
    function kindIcon(kind) {
        const name = kinds.find(([re]) => re.test(String(kind || "").toLowerCase()))?.[1] || "";
        return {symbol: symbols[name] || "location_on", color: colors[groupOf(name)]};
    }
    const canvas = (w, h) => { const el = document.createElement("canvas"); el.width = w; el.height = h; return el; };
    function image(id) {
        const [kind, a = "", ...rest] = id.split("|"), b = rest.join("|");
        if (kind === "poi") {
            const el = canvas(46, 46), x = el.getContext("2d");
            x.beginPath(); x.arc(23, 23, 20.5, 0, 7); x.fillStyle = colors[groupOf(a)]; x.fill(); x.lineWidth = 3; x.strokeStyle = "#fff"; x.stroke();
            x.fillStyle = "#fff"; x.font = '27px "Material Symbols Outlined"'; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(symbols[a] || "location_on", 23, 24.5);
            return x.getImageData(0, 0, 46, 46);
        }
        if (kind === "shield") {
            // A US interstate, a US highway and any other road number: simple shapes of our own.
            const m = canvas(1, 1).getContext("2d"); m.font = "700 22px Roboto, system-ui, sans-serif";
            const w = Math.max(44, Math.ceil(m.measureText(b).width) + 20), h = 44, el = canvas(w, h), x = el.getContext("2d"), inter = a === "us-interstate", us = a === "us-highway";
            x.beginPath();
            if (inter || us) { x.moveTo(w * .12, 4); x.quadraticCurveTo(w * .3, 9, w / 2, 3); x.quadraticCurveTo(w * .7, 9, w * .88, 4); x.quadraticCurveTo(w + 3, h * .5, w * .78, h * .78); x.quadraticCurveTo(w * .62, h * .9, w / 2, h - 2); x.quadraticCurveTo(w * .38, h * .9, w * .22, h * .78); x.quadraticCurveTo(-3, h * .5, w * .12, 4); }
            else x.roundRect(2, 6, w - 4, h - 12, a === "us-state" ? 16 : 7);
            x.closePath(); x.fillStyle = inter ? "#2f5fa8" : "#ffffff"; x.fill(); x.lineWidth = 2.5; x.strokeStyle = inter ? "#ffffff" : "#5b6569"; x.stroke();
            x.fillStyle = inter ? "#ffffff" : "#2b3438"; x.font = "700 22px Roboto, system-ui, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(b, w / 2, h / 2 + 1);
            return x.getImageData(0, 0, w, h);
        }
        const el = canvas(32, 32), x = el.getContext("2d");
        if (id === "oneway") { x.strokeStyle = "#7d878a"; x.lineWidth = 3; x.lineCap = "round"; x.beginPath(); x.moveTo(5, 16); x.lineTo(26, 16); x.moveTo(19, 9); x.lineTo(26, 16); x.lineTo(19, 23); x.stroke(); }
        if (id === "peak") { x.beginPath(); x.moveTo(16, 5); x.lineTo(28, 27); x.lineTo(4, 27); x.closePath(); x.fillStyle = "#7a6a52"; x.fill(); }
        return x.getImageData(0, 0, 32, 32);
    }

    // ports: {read, online(), pack(), degrees()} for the tiles, picture(kind, z, x, y) for photo and relief tiles.
    function create(ports, options = {}) {
        if (!window.maplibregl || !window.mapTiles) return null;
        const test = document.createElement("canvas");
        try { if (!test.getContext("webgl2")) return null; } catch (_) { return null; }
        const root = document.createElement("div");
        root.className = "gl-map"; root.setAttribute("aria-hidden", "true");
        maplibregl.setWorkerUrl(options.worker || "/shell/start/maplibre-worker.js");
        maplibregl.setWorkerCount?.(2);
        // A tile that did not come (a slow network) is asked for again by itself, a little later each time.
        let again = new Map(), againTimer = 0, tries = 0, last = 0;
        const tiles = mapTiles.create({...ports, onMissing(t, dropped) {
            if (dropped || !ports.online()) return;
            again.set(t.z + "/" + t.x + "/" + t.y, t);
            if (Date.now() - last > 60000) tries = 0;
            last = Date.now();
            if (againTimer || tries > 6) return;
            againTimer = setTimeout(() => {
                const list = [...again.values()]; again = new Map(); againTimer = 0; tries++;
                map.refreshTiles?.("map", list);
            }, 2500 * 2 ** tries);
        }});
        maplibregl.addProtocol("mrmap", async (request, abort) => {
            const [, kind, z, x, y] = /^mrmap:\/\/(\w+)\/(\d+)\/(\d+)\/(\d+)/.exec(request.url);
            if (kind === "tile") return {data: await tiles.load(+z, +x, +y, abort.signal)};
            const bytes = await ports.picture?.(kind, +z, +x, +y, abort.signal);
            if (!bytes) throw Error("No picture here");
            return {data: bytes};
        });
        let look = {dark: false, type: "default", details: {}, ...options.look}, lost = false, sized = "";
        const map = new maplibregl.Map({container: root, style: style(look), interactive: false, attributionControl: false, fadeDuration: 180, maxPitch: 70, minZoom: 0, maxZoom: 21, zoom: 2, center: [0, 20],
            pixelRatio: Math.min(3, window.devicePixelRatio || 1), validateStyle: false, maxTileCacheZoomLevels: 3, canvasContextAttributes: {antialias: false}, localIdeographFontFamily: "sans-serif"});
        map.on("styleimagemissing", e => { if (!map.hasImage(e.id)) map.addImage(e.id, image(e.id)); });
        // The icon font may load after the first places were drawn: draw their icons again.
        document.fonts?.load?.('27px "Material Symbols Outlined"', "local_cafe").then(() => { for (const id of map.listImages?.() || []) if (id.startsWith("poi|")) map.updateImage(id, image(id)); }).catch(() => {});
        map.on("idle", () => options.onIdle?.());
        map.on("error", e => { if (window.mapGlLog) console.warn("GL", e.error?.message || e); });
        map.getCanvas().addEventListener("webglcontextlost", () => { lost = true; options.onLost?.(); });
        fetch("/shell/start/overview.json").then(r => r.json()).then(atlas => {
            worldData = {type: "FeatureCollection", features: atlas.land.map(p => ({type: "Feature", properties: {}, geometry: {type: "Polygon", coordinates: p.map(ring => ring[4])}}))};
            map.getSource("world")?.setData(worldData);
        }).catch(() => {});
        window.addEventListener("online", () => { if (tiles.missing.size) { tiles.missing.clear(); map.refreshTiles?.("map"); } });
        const set = next => { look = {...look, ...next, details: {...look.details, ...next.details}}; map.setStyle(style(look), {diff: true, validate: false}); };
        // The camera of main.js: a point, pixels per metre, the bearing (radians), the tilt and where the point sits
        // on the screen (0 top, 1 bottom).
        const zoomOf = (scale, la) => Math.log2(scale * Math.cos(la * Math.PI / 180) * CIRCLE / 512);
        function camera({latitude, longitude, scale, bearing = 0, pitch = 0, anchor = .5, width, height}) {
            if (lost) return;
            const size = width + "x" + height;
            if (size !== sized && root.isConnected) { sized = size; map.resize(); }
            map.jumpTo({center: [longitude, latitude], zoom: Math.max(0, Math.min(21, zoomOf(scale, latitude))), bearing: bearing * 180 / Math.PI, pitch,
                padding: {left: 0, right: 0, top: Math.max(0, (2 * anchor - 1) * height), bottom: Math.max(0, (1 - 2 * anchor) * height)}});
            if (map.isStyleLoaded?.() !== undefined) map.redraw();
        }
        // A small picture of the map as it is now (the drawing buffer is read right after it is drawn).
        function snapshot(done) {
            if (lost) return;
            map.once("render", () => {
                try {
                    const from = map.getCanvas(), k = Math.min(1, 540 / from.width), to = document.createElement("canvas");
                    to.width = Math.round(from.width * k); to.height = Math.round(from.height * k);
                    to.getContext("2d").drawImage(from, 0, 0, to.width, to.height);
                    done(to.toDataURL("image/jpeg", .72));
                } catch (_) { done(null); }
            });
            map.triggerRepaint();
        }
        return {root, map, set, camera, tiles, snapshot,
            get look() { return look; }, get lost() { return lost; },
            project(la, lo) { const p = map.project([lo, la]); return [p.x, p.y]; },
            unproject(x, y) { const p = map.unproject([x, y]); return [p.lat, p.lng]; },
            // The place under a tap: its name, class and position. The nearest one within `reach` pixels.
            poi(x, y, reach = 22) {
                let best = null;
                for (const f of map.queryRenderedFeatures([[x - reach, y - reach], [x + reach, y + reach]], {layers: ["poi", "peak"].filter(id => map.getLayer(id))})) {
                    const [lo, la] = f.geometry.coordinates, p = map.project([lo, la]), d = Math.hypot(p.x - x, p.y + 6 - y);
                    if (!best || d < best.d) best = {d, name: f.properties["name:latin"] || f.properties.name, cls: f.properties.class, sub: f.properties.subclass, lat: la, lon: lo};
                }
                return best;
            },
            // The town or the neighborhood names in view, for a title.
            towns() { try { return map.querySourceFeatures("map", {sourceLayer: "place", filter: cls("city", "town", "village")}).map(f => ({name: f.properties["name:latin"] || f.properties.name, rank: f.properties.rank || 99, cls: f.properties.class, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1]})); } catch (_) { return []; } },
            // features: [{kind: route | other | walk | gap | slow, color, line: [[lat, lon], ...]}]
            route(features) {
                routeData = {type: "FeatureCollection", features: features.map(f => ({type: "Feature", properties: {kind: f.kind, ...(f.color ? {color: f.color} : {})}, geometry: {type: "LineString", coordinates: f.line.map(([la, lo]) => [lo, la])}}))};
                map.getSource("route")?.setData(routeData);
            },
            traffic(features) {
                trafficData = {type: "FeatureCollection", features: features.map(f => ({type: "Feature", properties: {color: f.color}, geometry: {type: "LineString", coordinates: f.line.map(([la, lo]) => [lo, la])}}))};
                map.getSource("traffic")?.setData(trafficData);
            },
            // Is a part of the map on the screen empty? A tile that was missing earlier, or beside the screen, does not count.
            hole() { return tiles.missing.size > 0 && mapTiles.holeAt(tiles.missing, map.getZoom(), [[.5, .3], [.5, .6], [.15, .15], [.85, .15], [.15, .6], [.85, .6]].map(([x, y]) => { const r = map.getContainer(), p = map.unproject([r.clientWidth * x, r.clientHeight * y]); return [p.lat, p.lng]; })); },
            // The open walking map or a finished download changed: read the tiles that had nothing again.
            refresh() { if (tiles.missing.size) { tiles.missing.clear(); map.refreshTiles?.("map"); } },
            redraw() { if (!lost) map.redraw(); }
        };
    }
    return {create, style, image, groupOf, symbols, colors, kindIcon};
})();
