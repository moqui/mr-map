// A device position source the test drives: watchPosition keeps the callback, fix() calls it.
window.positions={watch:null,cleared:0};
Object.defineProperty(navigator,"geolocation",{configurable:true,value:{
    watchPosition(ok){positions.watch=ok;return 1;},
    clearWatch(){positions.watch=null;positions.cleared++;},
    getCurrentPosition(){}
}});
localStorage.clear();
