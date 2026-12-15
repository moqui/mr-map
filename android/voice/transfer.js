// Service-only document. Its storage origin is the same as the installed map.
(async()=>{
    const port=window.transferPort;
    try{
        function script(file){
            return new Promise((resolve,reject)=>{
                const tag=document.createElement("script");
                tag.src="/"+file+".js";tag.onload=resolve;tag.onerror=reject;
                document.head.append(tag);
            });
        }
        const job=await new Promise(resolve=>{
            port.onmessage=e=>resolve(JSON.parse(e.data));
            port.postMessage("ready");
        });
        const read=async(url,start,end)=>{
            const query=new URLSearchParams({url});
            if(start!==undefined){query.set("start",start);query.set("end",end);}
            const r=await fetch("/range?"+query,{cache:"no-store",credentials:"omit"});
            if(!r.ok)return {status:r.status,bytes:new Uint8Array(0)};
            return {status:start===undefined?200:206,bytes:new Uint8Array(await r.arrayBuffer())};
        };
        const signal=new AbortController().signal;
        const report=(label,percent=-1)=>port.postMessage(JSON.stringify({state:"running",label,percent}));
        report("Connecting…");
        await script("download");
        if(job.area){
            for(const file of ["engine","regions","reader","dem"])await script(file);
            const pack=await areaDownload.download({...job.area,signal,read,progress:(stage,count)=>
                report(stage+" · "+(count/1048576).toFixed(1)+" MB")});
            await regionFiles.install(new File([JSON.stringify(pack)],"area.json"));
        }else{
            await script("tiles");await script("dem");await script("stream");
            for(const part of job.parts){
                await streetStream.install(part,read,s=>{
                    const {label,percent}=streetStream.describe(s);
                    report(part.name+" · "+label,Math.floor(percent));
                },signal);
            }
        }
        port.postMessage("done");
    }catch(error){
        console.error("Offline transfer failed: "+String(error?.message||error).slice(0,200));
        port?.postMessage("failed");
    }
})();
