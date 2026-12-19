// Shared page support for the story journeys and the logic contracts. Load it before the app scripts.
// - A fixed clock: Date.now() and new Date() always give the same instant, so times and ages are deterministic.
// - until(check): waits for a DOM change that makes check() true. No timer and no polling; the spec's timeout ends a
//   wait that never comes.
// - expectFailure(id, reason, fn): a test for a known bug in the release. It runs and passes only while the bug is
//   there; when the bug is fixed it fails, so the mark is removed.
(()=>{
    const FIXED=Date.UTC(2026,5,15,16,0,0);
    const RealDate=Date;
    class FixedDate extends RealDate{
        constructor(...args){super(...(args.length?args:[FIXED]));}
        static now(){return FIXED;}
    }
    window.Date=FixedDate;
    window.journeyClock={FIXED};
    window.until=(check,root=document.body)=>{
        const value=check();
        if(value)return Promise.resolve(value);
        return new Promise(resolve=>{
            const watch=new MutationObserver(()=>{const v=check();if(v){watch.disconnect();resolve(v);}});
            watch.observe(root,{childList:true,subtree:true,characterData:true,attributes:true});
        });
    };
    window.expectFailure=async(id,reason,fn)=>{
        let failed=false;
        try{await fn();}catch(error){
            // Only a failed assertion is the known bug. A setup error still fails the test.
            if(error?.name!=="ConditionNotSatisfied")throw error;
            failed=true;console.info("Expected failure "+id+" ("+reason+"): "+String(error?.message||error).slice(0,300));}
        if(!failed)throw Error(id+" now passes: the known bug is fixed. Remove expectFailure for this step. ("+reason+")");
    };
})();
