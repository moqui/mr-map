// Simulate the Android service independently of the current map panel.
window.mapTransfer={
    commands:[],
    postMessage(message){this.commands.push(message);},
    report(state,label){this.onmessage({data:JSON.stringify({state,label})});}
};
