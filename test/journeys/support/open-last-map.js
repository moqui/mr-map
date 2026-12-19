// Start-up as after an earlier session: the Orem map was the one used last. Records every loading text the app
// shows before the test file runs.
localStorage.setItem("map.active","orem");
window.loadingTexts=[];
new MutationObserver(()=>{
    const text=document.querySelector("#field .loading")?.textContent;
    if(text && !loadingTexts.includes(text))loadingTexts.push(text);
}).observe(document.documentElement,{childList:true,subtree:true,characterData:true});
