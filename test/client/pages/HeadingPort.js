// Simulate MapCompass.kt's "mapHeading" port: the page's start and stop, and the phone's headings.
window.mapHeading={
    sent:[],onmessage:null,
    postMessage(text){this.sent.push(JSON.parse(text));},
    say(message){this.onmessage({data:JSON.stringify(message)});}
};
