const test=require('node:test'),assert=require('node:assert/strict')
global.window={}
require('../android/offline/discovery.js')
const d=window.discovery
test('street abbreviations match without confusing a house number with a route number',()=>{
 const rows=d.index([['Park','trail',41,-111,'A','UT','42 Northeast Ridge Parkway'],['Park','trail',40,-111,'A','UT','21 NE 42 Ridge Pkwy']])
 assert.deepEqual(d.lookup(rows,'42 NE Ridge Pkwy',[40,-111]).map(x=>x.row[6]),['42 Northeast Ridge Parkway'])
})
test('traffic coverage does not advertise a snapshot for a different route',()=>{
 const e={seg:'a',rules:{drive:{mask:1}},speeds:{drive:48}}
 d.applyTraffic({edges:[e]},{at:100,speeds:{a:22}},101)
 assert.match(d.trafficStatus({segments:[e]},{trafficAt:100}),/^Traffic snapshot/)
 assert.match(d.trafficStatus({segments:[{}]},{trafficAt:100}),/^Estimated without live traffic/)
 assert.match(d.trafficStatus({segments:[]},{trafficNote:'Traffic service unavailable'}),/unavailable/)
})
