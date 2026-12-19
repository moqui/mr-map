// Story OpenMap on the released main.js: open offline on the map used last, then the first device fix.
const field=document.getElementById("field"),get=s=>field.querySelector(s);

test("co1ld opening with no network shows Opening offline map…",async()=>{
    await until(()=>get("canvas"));
    assert.ok(loadingTexts.includes("Opening offline map…"),loadingTexts.join(" | "));
});
test("co1ld the map used last opens",()=>{
    assert.equal(get("canvas").getAttribute("aria-label"),"Street map of Orem, Utah");
});
test("co2fx the first fix is asked with high accuracy and no cached position",async()=>{
    await until(()=>window.startupFix);
    const {enableHighAccuracy,maximumAge}=window.startupFix.options||{};
    assert.ok(enableHighAccuracy===true && maximumAge===0,JSON.stringify(window.startupFix.options));
});
test("co2fx a 5 m fix in Florence shows My location",async()=>{
    await window.startupFix.success({coords:{latitude:43.7712,longitude:11.2536,accuracy:5}});
    await until(()=>get("h2")?.textContent==="My location");
    assert.ok(get(".content small").textContent.includes("43.77120, 11.25360"),get(".content small").textContent);
});
