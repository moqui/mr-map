const loadAsset = window.fetch.bind(window);
window.requests = [];
window.fetch = path => {
    window.requests.push(path);
    if (!["/shell/start/retail.json","/shell/start/venues.json","/shell/start/springs.json","/shell/start/catalog.json","/shell/start/overview.json","/shell/start/florence.json","/shell/start/utah-walk.json","/shell/start/orem-walk.json","/shell/start/missouri-walk.json"].includes(path)) throw Error("External request on startup");
    return loadAsset("/files/component/mr-map/android/offline/"+path.split("/").pop());
};
// Hold the initial request until the page test supplies a device fix.
Object.defineProperty(navigator,"geolocation",{configurable:true,value:{
    getCurrentPosition(success,error,options){window.startupFix={success,error,options};}
}});
