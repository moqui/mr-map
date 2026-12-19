// Place search on the phone: query understanding, ranking, business details and opening hours.
// Every input comes from downloaded map data. No query or position leaves the device here.
window.placeSearch=(()=>{
    const ascii=/^[\x00-\x7f]*$/;
    const fold=s=>{
        s=String(s||"");
        if(ascii.test(s))return s.toLowerCase().replace(/['`]/g,"").replace(/[^a-z0-9]+/g," ").trim();
        return s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
            .replace(/['\u2019`]/g,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
    };
    // One typing error in a word of 4 or more letters.
    function nearWord(a,b){
        if(a===b)return true;
        if(a.length<4 || b.length<4 || Math.abs(a.length-b.length)>1 || /\d/.test(a+b))return false;
        let i=0;
        while(i<a.length && a[i]===b[i])i++;
        if(a.length!==b.length)return a.slice(i+Number(a.length>b.length))===b.slice(i+Number(b.length>a.length));
        return a.slice(i+1)===b.slice(i+1) || (a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2));
    }
    // Category queries. `query` is the whole folded query; `kind` tests the place category words
    // (Overture basic category and taxonomy, with spaces).
    const categories=[
        ["Coffee",/^(coffee( shops?| houses?)?|cafes?|caffe|espresso)$/,/\b(cafe|coffee|espresso)\b/],
        ["Restaurants",/^(restaurants?|food|places to eat|dining|lunch|dinner)$/,/restaurant|eatery|diner|food court|fast food|pizzeria|bistro|steakhouse/],
        ["Pharmacies",/^(pharmac(y|ies)|drug ?stores?|chemists?)$/,/pharmacy|drugstore|chemist/],
        ["Gas",/^(gas( stations?)?|fuel|petrol( stations?)?|filling stations?)$/,/gas station|fuel|petrol|filling station/],
        ["Grocery",/^(grocery( stores?)?|groceries|supermarkets?)$/,/grocery|supermarket|hypermarket|food market/],
        ["Banks",/^(banks?|atms?|cash machines?)$/,/\bbanks?\b|credit union|\batms?\b/],
        ["Hotels",/^(hotels?|motels?|lodging|places to stay|hostels?)$/,/hotel|motel|\binn\b|lodging|hostel|resort|bed and breakfast/],
        ["Bars",/^(bars?|pubs?|brewer(y|ies)|nightlife)$/,/\bbars?\b|\bpubs?\b|brewery|tavern|lounge|nightlife/],
        ["Pizza",/^(pizza|pizzas|pizzeria|pizza places?)$/,/pizza/],
        ["Fast food",/^(fast food|burgers?)$/,/fast food|burger/],
        ["Bakeries",/^(baker(y|ies))$/,/baker/],
        ["Hospitals",/^(hospitals?|emergency rooms?)$/,/hospital|emergency room/],
        ["Doctors",/^(doctors?|clinics?|urgent care)$/,/clinic|doctor|urgent care|medical center|physician/],
        ["Dentists",/^(dentists?|dental)$/,/dentist|dental/],
        ["Gyms",/^(gyms?|fitness( centers?)?)$/,/\bgyms?\b|fitness/],
        ["Parking",/^(parking( lots?| garages?)?|car parks?)$/,/parking|car park/],
        ["EV charging",/^(ev( charging| chargers?)?|charging stations?)$/,/charging station|ev charging/],
        ["Hardware",/^(hardware( stores?)?)$/,/hardware/],
        ["Electronics",/^(electronics( stores?)?)$/,/electronics/],
        ["Clothing",/^(cloth(es|ing)( stores?)?)$/,/clothing|apparel|fashion/],
        ["Bookstores",/^(books?|book ?stores?|book ?shops?)$/,/\bbooks?\b|bookstore/],
        ["Post offices",/^(post offices?)$/,/post office|postal/],
        ["Libraries",/^(librar(y|ies))$/,/librar/],
        ["Laundry",/^(laundr(y|omats?|ies)|dry clean(ers|ing))$/,/laundr|dry clean/],
        ["Car repair",/^((car|auto) repair|mechanics?)$/,/auto repair|car repair|automotive repair|mechanic/],
        ["Ice cream",/^(ice cream|gelato|frozen yogurt)$/,/ice cream|gelato|frozen yogurt/],
        ["Parks",/^(parks?)$/,/\bparks?\b/],
        ["Museums",/^(museums?)$/,/museum/],
        ["Movies",/^(cinemas?|movies|movie theat(er|re)s?)$/,/cinema|movie theat/]
    ].map(([title,query,kind])=>({title,query,kind}));
    // A trailing word that names the kind of place after a brand: "Apple Store", "Starbucks coffee".
    const hints={store:/store|shop|retail|boutique|outlet|market|dealer/,stores:"store",shop:"store",shops:"store",
        coffee:/coffee|cafe|espresso/,cafe:"coffee",restaurant:/restaurant|eatery|diner|food/,restaurants:"restaurant",
        pharmacy:/pharmacy|drugstore|chemist/,bank:/bank|credit union|atm/,atm:"bank",gas:/gas|fuel|petrol/,station:"gas",
        hotel:/hotel|motel|inn|lodging|resort/,supermarket:/grocery|supermarket|market/,market:"supermarket",grocery:"supermarket",
        bar:/bar|pub|brewery|lounge/,pub:"bar",gym:/gym|fitness/,pizza:/pizza/,bakery:/baker/};
    const hint=w=>typeof hints[w]==="string"?hints[hints[w]]:hints[w];
    function understand(text){
        const q=fold(text).replace(/^(?:nearest|closest|find|find me|a|an|the)\s+/,"")
            .replace(/\s+(?:near me|nearby|near here|around here|close by|close to me)$/,"").trim();
        const words=q.split(" ").filter(Boolean);
        const category=categories.find(c=>c.query.test(q));
        if(category)return {q,words,core:q,hints:[],category};
        const core=words.slice(),found=[];
        while(core.length>1 && hint(core.at(-1)))found.unshift(core.pop());
        return {q,words,core:core.join(" "),hints:found,category:null};
    }
    // Address text in capitals from the source ("PENNSYLVANIA Avenue Northwest", "1600 MAIN ST") in title case.
    // Directions and route codes (NW, US, SR), Roman numerals (II, XIV) and ordinals ("1ST" = "1st") stay readable;
    // "ST" and "RD" become "St" and "Rd". Only for addresses: a business name in capitals (a brand) is its own spelling.
    const roman=/^(?=[IVX])X{0,3}(?:IX|IV|V?I{0,3})$/,codes=new Set("N S E W NE NW SE SW US UK SR CR FM RR DC".split(" "));
    function tidy(text){
        const s=String(text||"");
        if(!/\p{Lu}{2}/u.test(s))return s;
        return s.replace(/[\p{L}\p{N}]+(?:['\u2019][\p{L}]+)?/gu,w=>{
            if(w!==w.toUpperCase() || w===w.toLowerCase())return w;
            if(/^\d+(?:ST|ND|RD|TH)$/.test(w))return w.toLowerCase();
            const letters=w.replace(/[^\p{L}]/gu,"");
            if(letters.length<2 || codes.has(w) || roman.test(w))return w;
            // "O'BRIEN" = "O'Brien", "MARY'S" = "Mary's".
            return w.split(/(['’])/).map((part,i)=>i%2 || (i && part.length<2)?part.toLowerCase():
                part.charAt(0)+part.slice(1).toLowerCase()).join("");
        });
    }
    // Business details from an Overture place: a tile feature (JSON strings) or a GeoParquet row (objects).
    const parsed=v=>{if(typeof v!=="string")return v;try{return JSON.parse(v);}catch(_){return null;}};
    const clip=(v,n=200)=>typeof v==="string" && v.trim()?v.trim().slice(0,n):"";
    function details(p){
        const out={},brand=parsed(p.brand),taxonomy=parsed(p.taxonomy),address=(parsed(p.addresses)||[])[0]||{};
        const first=v=>(parsed(v)||[]).map(x=>clip(x)).find(Boolean)||"";
        if(clip(brand?.names?.primary))out.b=clip(brand.names.primary,80);
        if(clip(brand?.wikidata))out.w=clip(brand.wikidata,20);
        const tree=[...(taxonomy?.hierarchy||[]),taxonomy?.primary,p.basic_category,...(parsed(p.categories)?.alternate||[])];
        const words=[...new Set(tree.filter(x=>typeof x==="string").map(x=>x.replaceAll("_"," ")))].join(" ");
        if(words)out.c=words.slice(0,200);
        if(clip(address.freeform))out.a=tidy(clip(address.freeform,120));
        if(clip(address.locality))out.l=tidy(clip(address.locality,60));
        if(clip(address.region))out.r=clip(address.region,10);
        if(clip(address.country))out.n=clip(address.country,4);
        if(clip(address.postcode))out.o=clip(address.postcode,12);
        const phone=first(p.phones),web=first(p.websites);
        if(/^\+?[0-9 ()./-]{5,24}$/.test(phone))out.p=phone;
        if(/^https?:\/\/[^\s]+$/i.test(web))out.u=web;
        const social=(parsed(p.socials)||[]).filter(s=>/^https:\/\/[^\s]+$/i.test(s||"")).slice(0,3);
        if(social.length)out.s=social;
        if(Number.isFinite(p.confidence))out.f=Math.round(p.confidence*100)/100;
        return out;
    }
    const isDetails=v=>!!v && typeof v==="object" && !Array.isArray(v);
    // A pack place row: [name, kind, x, y, (address fields)?, ..., details?]. Details are the last object.
    const rowDetails=row=>{const last=row[row.length-1];return row.length>4 && isDetails(last)?last:null;};
    function validDetails(d){
        if(!isDetails(d))return false;
        for(const [k,v] of Object.entries(d)){
            if(!"bwcalronpusfhz".includes(k) || k.length!==1)return false;
            if(k==="f"){if(!Number.isFinite(v))return false;continue;}
            if(k==="s"){if(!Array.isArray(v) || v.length>3 || !v.every(x=>typeof x==="string" && x.length<=200))return false;continue;}
            if(typeof v!=="string" || v.length>300)return false;
        }
        return true;
    }

    // ---- Opening hours (OpenStreetMap opening_hours, the common subset) ----
    const days=["mo","tu","we","th","fr","sa","su"];
    const minutes=t=>{const m=/^(\d{1,2}):(\d{2})$/.exec(t);return m && +m[2]<60 && +m[1]<=48?+m[1]*60+ +m[2]:NaN;};
    // Unknown syntax (months, weeks, sunrise, open ends) gives null: the card then shows no hours rather than wrong ones.
    function parseHours(text){
        const source=String(text||"").trim();
        if(!source || source.length>400)return null;
        if(/^24\/7$/i.test(source))return {always:true,rules:[],holidays:false,source};
        const rules=[];
        for(const part of source.split(/\s*(?:;|\|\|)\s*/).filter(Boolean)){
            // A comma after a time or "off" and before a day or holiday selector starts an additional rule:
            // "Mo-Fr 08:00-12:00, We 14:00-18:00". "Mo,We 08:00-12:00" is one rule.
            const pieces=[],comma=/,\s*(?=(?:mo|tu|we|th|fr|sa|su|ph)\b)/gi;
            let start=0,m;
            while((m=comma.exec(part))){
                if(/\d|off|closed/i.test(part.slice(start,m.index))){pieces.push(part.slice(start,m.index));start=m.index+m[0].length;}
            }
            pieces.push(part.slice(start));
            for(const [n,piece] of pieces.entries()){
                const rule=parseRule(piece.trim());
                if(!rule)return null;
                rule.additive=n>0;
                rules.push(rule);
            }
        }
        if(!rules.length)return null;
        if(rules.length===1 && !rules[0].dayList && !rules[0].holiday && !rules[0].off &&
            rules[0].times.length===1 && rules[0].times[0][0]===0 && rules[0].times[0][1]>=1440)return {always:true,rules,holidays:false,source};
        return {always:false,rules,holidays:rules.some(r=>r.holiday),source};
    }
    function parseRule(text){
        let rest=text.toLowerCase().replace(/\s+/g," ").trim(),dayList=null,holiday=false,off=false;
        const selector=/^((?:(?:mo|tu|we|th|fr|sa|su)(?:\s*-\s*(?:mo|tu|we|th|fr|sa|su))?|ph)(?:\s*,\s*(?:(?:mo|tu|we|th|fr|sa|su)(?:\s*-\s*(?:mo|tu|we|th|fr|sa|su))?|ph))*)(?=\s|$)/.exec(rest);
        if(selector){
            rest=rest.slice(selector[0].length).trim();
            const set=new Set();
            for(const item of selector[1].split(/\s*,\s*/)){
                if(item==="ph"){holiday=true;continue;}
                const [a,b]=item.split(/\s*-\s*/).map(d=>days.indexOf(d));
                if(b===undefined){set.add(a);continue;}
                for(let d=a;;d=(d+1)%7){set.add(d);if(d===b)break;}
            }
            dayList=set.size?set:null;
            // "PH" alone selects holidays only. "Sa,PH" selects both.
            if(holiday && !dayList)dayList=new Set();
        }
        if(/^(?:off|closed)$/.test(rest))return {dayList,holiday,off:true,times:[]};
        if(rest==="24/7" || rest==="")return rest==="" && !selector?null:{dayList,holiday,off,times:[[0,1440]]};
        const times=[];
        for(const span of rest.split(/\s*,\s*/)){
            const m=/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(span);
            if(!m)return null;
            let a=minutes(m[1]),b=minutes(m[2]);
            if(!Number.isFinite(a) || !Number.isFinite(b) || a>=1440)return null;
            if(b<=a)b+=1440;           // 22:00-02:00 runs past midnight
            times.push([a,b]);
        }
        return times.length?{dayList,holiday,off,times}:null;
    }
    // Intervals of one local day, before the spill from the day before: OSM rule order, later rules replace.
    function dayIntervals(hours,day,holiday){
        let spans=[];
        const holidayRules=holiday && hours.rules.some(r=>r.holiday);
        for(const r of hours.rules){
            const applies=holidayRules?r.holiday:(r.dayList?r.dayList.has(day):!r.holiday);
            if(!applies)continue;
            if(r.off){spans=[];continue;}
            spans=r.additive?spans.concat(r.times):r.times.slice();
        }
        return spans;
    }
    // Weekday (0 = Monday), minutes after midnight and a day key in the place's time zone.
    const formats=new Map();
    function localTime(date,zone){
        const key=zone||"";
        if(!formats.has(key)){
            let f;
            try{f=new Intl.DateTimeFormat("en-US",{timeZone:zone||undefined,weekday:"short",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});}
            catch(_){f=new Intl.DateTimeFormat("en-US",{weekday:"short",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});}
            formats.set(key,f);
        }
        const parts=Object.fromEntries(formats.get(key).formatToParts(date).map(p=>[p.type,p.value]));
        return {day:["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].indexOf(parts.weekday),minute:(+parts.hour%24)*60+ +parts.minute,
            date:parts.year+"-"+parts.month+"-"+parts.day};
    }
    function addDays(key,n){
        const d=new Date(key+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);
    }
    function clock(m,hour12=true){
        m=((m%1440)+1440)%1440;
        const h=Math.floor(m/60),min=m%60;
        if(!hour12)return String(h).padStart(2,"0")+":"+String(min).padStart(2,"0");
        return (h%12||12)+(min?":"+String(min).padStart(2,"0"):"")+(h<12?" AM":" PM");
    }
    const dayNames=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
    // {open, label} now, or null when the hours are unknown. `holidays` is a set of "YYYY-MM-DD" public holidays;
    // without it, PH rules never apply and the label notes that holiday hours can differ.
    function status(text,{now=new Date(),zone,holidays,hour12=true}={}){
        const hours=typeof text==="string"?parseHours(text):text;
        if(!hours)return null;
        if(hours.always)return {open:true,label:"Open 24 hours",always:true};
        const here=localTime(now,zone),isHoliday=key=>!!holidays?.has?.(key);
        // Absolute minutes from local midnight today, for yesterday through the next 7 days.
        const spans=[];
        for(let n=-1;n<=7;n++){
            const key=addDays(here.date,n),day=(here.day+n+7)%7;
            for(const [a,b] of dayIntervals(hours,day,isHoliday(key)))spans.push([n*1440+a,n*1440+b]);
        }
        spans.sort((x,y)=>x[0]-y[0]);
        const merged=[];
        for(const s of spans){
            const last=merged.at(-1);
            if(last && s[0]<=last[1])last[1]=Math.max(last[1],s[1]);else merged.push(s.slice());
        }
        const t=here.minute,note=hours.holidays && !holidays?" · Holiday hours may differ":"";
        const current=merged.find(([a,b])=>a<=t && t<b);
        if(current){
            if(current[1]-t>=7*1440)return {open:true,label:"Open 24 hours",always:true};
            const end=current[1],soon=end-t<=60;
            const when=end>=2880?dayNames[(here.day+Math.floor(end/1440))%7]+" ":"";
            return {open:true,closes:end,label:(soon?"Closes soon · ":"Open · closes ")+when+clock(end,hour12)+note};
        }
        const next=merged.find(([a])=>a>t);
        if(!next)return {open:false,label:"Closed"+note};
        const dayOffset=Math.floor(next[0]/1440);
        const when=dayOffset===0?"":dayOffset===1?"tomorrow ":dayNames[(here.day+dayOffset)%7]+" ";
        return {open:false,opens:next[0],label:(next[0]-t<=60?"Opens soon · ":"Closed · opens ")+when+clock(next[0],hour12)+note};
    }
    // The week as lines for the place card: "Mon 07:00–21:00".
    function week(text,{hour12=true}={}){
        const hours=typeof text==="string"?parseHours(text):text;
        if(!hours)return [];
        if(hours.always)return ["Open 24 hours, every day"];
        const lines=dayNames.map((name,d)=>{
            const spans=dayIntervals(hours,d,false);
            return name+" "+(spans.length?spans.map(([a,b])=>clock(a,hour12)+"–"+clock(b,hour12)).join(", "):"Closed");
        });
        if(hours.holidays)lines.push("Holidays "+(()=>{
            const spans=dayIntervals(hours,0,true);
            return spans.length?spans.map(([a,b])=>clock(a,hour12)+"–"+clock(b,hour12)).join(", "):"Closed";
        })());
        return lines;
    }

    // ---- Time zone of a place: from the country and region of its address ----
    const usZones={"America/New_York":"CT DE DC FL GA ME MD MA MI NH NJ NY NC OH PA RI SC VT VA WV IN KY",
        "America/Chicago":"AL AR IL IA KS LA MN MS MO NE ND OK SD TN TX WI","America/Denver":"CO MT NM UT WY ID",
        "America/Phoenix":"AZ","America/Los_Angeles":"CA NV OR WA","America/Anchorage":"AK","Pacific/Honolulu":"HI",
        "America/Puerto_Rico":"PR"};
    const caZones={"America/Toronto":"ON QC","America/Winnipeg":"MB","America/Regina":"SK","America/Edmonton":"AB NT",
        "America/Vancouver":"BC","America/Halifax":"NS PE NB","America/St_Johns":"NL","America/Whitehorse":"YT","America/Iqaluit":"NU"};
    const auZones={"Australia/Sydney":"NSW ACT","Australia/Melbourne":"VIC","Australia/Brisbane":"QLD","Australia/Adelaide":"SA",
        "Australia/Darwin":"NT","Australia/Perth":"WA","Australia/Hobart":"TAS"};
    const regionZones={};
    for(const [country,table] of [["US",usZones],["CA",caZones],["AU",auZones]])
        for(const [zone,codes] of Object.entries(table))for(const c of codes.split(" "))regionZones[country+"-"+c]=zone;
    const countryZones=Object.fromEntries(("GB Europe/London|IE Europe/Dublin|FR Europe/Paris|DE Europe/Berlin|IT Europe/Rome|ES Europe/Madrid|"+
        "PT Europe/Lisbon|NL Europe/Amsterdam|BE Europe/Brussels|LU Europe/Luxembourg|CH Europe/Zurich|AT Europe/Vienna|PL Europe/Warsaw|"+
        "CZ Europe/Prague|SK Europe/Bratislava|HU Europe/Budapest|SI Europe/Ljubljana|HR Europe/Zagreb|RS Europe/Belgrade|RO Europe/Bucharest|"+
        "BG Europe/Sofia|GR Europe/Athens|SE Europe/Stockholm|NO Europe/Oslo|DK Europe/Copenhagen|FI Europe/Helsinki|EE Europe/Tallinn|"+
        "LV Europe/Riga|LT Europe/Vilnius|IS Atlantic/Reykjavik|UA Europe/Kyiv|TR Europe/Istanbul|AD Europe/Andorra|MT Europe/Malta|"+
        "JP Asia/Tokyo|KR Asia/Seoul|CN Asia/Shanghai|TW Asia/Taipei|HK Asia/Hong_Kong|SG Asia/Singapore|MY Asia/Kuala_Lumpur|"+
        "TH Asia/Bangkok|VN Asia/Ho_Chi_Minh|PH Asia/Manila|IN Asia/Kolkata|PK Asia/Karachi|BD Asia/Dhaka|LK Asia/Colombo|NP Asia/Kathmandu|"+
        "IL Asia/Jerusalem|AE Asia/Dubai|SA Asia/Riyadh|QA Asia/Qatar|JO Asia/Amman|EG Africa/Cairo|MA Africa/Casablanca|ZA Africa/Johannesburg|"+
        "KE Africa/Nairobi|NG Africa/Lagos|GH Africa/Accra|NZ Pacific/Auckland|AR America/Argentina/Buenos_Aires|CL America/Santiago|"+
        "CO America/Bogota|PE America/Lima|UY America/Montevideo|CR America/Costa_Rica|PA America/Panama|GT America/Guatemala|"+
        "DO America/Santo_Domingo|JM America/Jamaica").split("|").map(v=>v.split(" ")));
    function zoneOf(country,region){
        const c=String(country||"").toUpperCase(),r=String(region||"").toUpperCase().replace(/^[A-Z]{2}-/,"");
        return regionZones[c+"-"+r]||countryZones[c]||null;
    }

    // ---- Opening hours from OpenStreetMap, joined to Overture places by distance and name ----
    // `hours` rows: [name, x, y, opening_hours, brand?] in the pack's metres. A place takes the hours of the
    // closest OSM feature within 80 m whose name or brand matches its own.
    function sameName(a,b){
        if(!a || !b)return false;
        if(a===b)return true;
        const [s,l]=a.length<b.length?[a,b]:[b,a];
        return s.length>=4 && (" "+l+" ").includes(" "+s+" ");
    }
    function joinHours(points,hours,limit=80){
        if(!Array.isArray(hours) || !hours.length)return 0;
        const cell=limit,grid=new Map(),key=(x,y)=>Math.floor(x/cell)+"|"+Math.floor(y/cell);
        for(const h of hours){
            if(!Array.isArray(h) || typeof h[3]!=="string" || !Number.isFinite(h[1]) || !Number.isFinite(h[2]))continue;
            const k=key(h[1],h[2]);
            if(!grid.has(k))grid.set(k,[]);
            grid.get(k).push({x:h[1],y:h[2],name:fold(h[0]),brand:fold(h[4]),text:h[3]});
        }
        let joined=0;
        for(const p of points){
            if(p.meta?.h || p.kind==="Address")continue;
            const [x,y]=p.point,cx=Math.floor(x/cell),cy=Math.floor(y/cell),name=fold(p.name),brand=fold(p.meta?.b);
            let best=null,gap=Infinity;
            for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(const h of grid.get((cx+i)+"|"+(cy+j))||[]){
                const d=Math.hypot(h.x-x,h.y-y);
                if(d>limit || d>=gap)continue;
                if(!(sameName(name,h.name) || (brand && (brand===h.brand || sameName(brand,h.name)))))continue;
                best=h;gap=d;
            }
            // In place: a result row and its ranked copies share the details object.
            if(best && parseHours(best.text)){if(p.meta)p.meta.h=best.text;else p.meta={h:best.text};joined++;}
        }
        return joined;
    }

    // ---- Ranking ----
    // Text tiers: brand or full name 1, name starts with the query .9, the phrase inside the name .75,
    // every word .55, every word by prefix or one typing error .4, a category match .5. Anything weaker is left out
    // when a stronger match exists: "Apple Store" never lists every place with "apple" in its name.
    const folded=new WeakMap();
    function fields(p){
        let f=folded.get(p);
        if(!f){f={name:fold(p.name),brand:p.meta?.b?fold(p.meta.b):"",cats:fold((p.kind||"")+" "+(p.meta?.c||""))};folded.set(p,f);}
        return f;
    }
    function textScore(p,intent){
        const {name,brand,cats}=fields(p);
        const {q,core,hints:extra,category,words}=intent;
        if(category){
            if(category.kind.test(cats))return .5;
            return (" "+name+" ").includes(" "+q+" ")?.2:0;
        }
        let score=0;
        if(brand && (brand===q || brand===core))score=1;
        else if(name===q || name===core)score=1;
        else if(name.startsWith(q+" ") || (extra.length && name.startsWith(core+" ") && extra.every(h=>hint(h).test(cats))))score=.9;
        else if((" "+name+" ").includes(" "+q+" "))score=.75;
        else{
            const all=" "+name+" "+brand+" "+cats+" ";
            let exact=true,loose=true,tokens=null;
            for(const w of words){
                if(all.includes(" "+w+" "))continue;
                exact=false;
                if(w.length>=3 && all.includes(" "+w))continue;      // the start of a word
                if(w.length<4){loose=false;break;}
                tokens??=all.trim().split(" ");
                if(!tokens.some(t=>nearWord(w,t))){loose=false;break;}
            }
            score=exact?.55:loose?.4:0;
            // Only some of the words, or a word inside another word ("pineapple"): the weakest match.
            if(!score && name.includes(core))score=.1;
        }
        if(score && extra.length){
            const kindOk=extra.every(h=>hint(h).test(cats));
            score*=kindOk?1.3:.6;
        }
        return score;
    }
    // A cheap first look before scoring: the start of some query word (or its letters 2 to 4, for a typing error)
    // must appear. Folded words hold only letters and digits, so they need no escaping.
    function probe(intent){
        if(intent.category){
            const {kind}=intent.category,word=new RegExp("(?:^|[^a-z0-9])"+intent.q+"(?:$|[^a-z0-9])","i");
            return p=>{
                const cats=(p.kind||"")+" "+(p.meta?.c||"");
                return kind.test(ascii.test(cats)?cats.toLowerCase():fold(cats)) || word.test(p.name);
            };
        }
        // After a brand, a kind word ("store", "coffee") matches too much: look for the brand words only.
        const words=intent.hints.length?intent.core.split(" "):intent.words;
        const re=new RegExp(words.flatMap(w=>w.length>=4?["(?:^|[^a-z0-9])"+w.slice(0,3),w.slice(1,4)]:
            ["(?:^|[^a-z0-9])"+w.slice(0,3)]).join("|"),"i");
        return p=>{
            const m=p.meta,hay=p.name+" "+(m?(m.b||"")+" "+(m.c||""):"")+" "+(p.kind||"");
            return re.test(hay) || !ascii.test(hay);
        };
    }
    // match × boost × distance decay × confidence. Distance halves the score at 3 km.
    function rank(candidates,intent,origin,{limit=60}={}){
        const scored=[],worth=probe(intent);
        for(const p of candidates){
            if(!worth(p))continue;
            const text=textScore(p,intent);
            if(!text)continue;
            const gap=Number.isFinite(p.gap)?p.gap:Math.hypot(p.point[0]-origin[0],p.point[1]-origin[1]);
            const brand=p.meta?.b && fold(p.meta.b)===intent.core?1.1:1;
            const confidence=.85+.15*(Number.isFinite(p.meta?.f)?p.meta.f:.6);
            scored.push({...p,gap,text,score:text*brand*confidence/(1+gap/3000)});
        }
        const best=Math.max(0,...scored.map(p=>p.text));
        return scored.filter(p=>p.text>=best*.5).sort((a,b)=>b.score-a.score||a.gap-b.gap).slice(0,limit);
    }
    // Stop widening at 8 strong matches, at 3 once the square reaches 10 km, or at 1 at 25 km.
    function enough(ranked,radius=0){
        const strong=ranked.filter(p=>p.text>=.5).length;
        return strong>=8 || (strong>=3 && radius>=10000) || (strong>=1 && radius>=25000);
    }
    const radii=[1500,4000,10000,25000,60000];
    // Sort chips. Open now keeps only places whose hours say open; unknown hours are left out.
    function sort(list,mode,{now=new Date(),holidays,zone,hour12}={}){
        const withStatus=list.map(p=>({...p,hours:p.meta?.h?status(p.meta.h,{now,holidays,zone:p.meta.z||zoneOf(p.meta.n,p.meta.r)||zone,hour12}):null}));
        if(mode==="open")return withStatus.filter(p=>p.hours?.open);
        if(mode==="distance")return withStatus.sort((a,b)=>a.gap-b.gap);
        return withStatus;
    }
    return {fold,tidy,understand,details,rowDetails,validDetails,isDetails,parseHours,status,week,clock,zoneOf,joinHours,
        textScore,probe,rank,enough,radii,sort,categories};
})();
