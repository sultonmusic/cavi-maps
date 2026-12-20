import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,mkdir,copyFile,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createPartnerApi} from '../server/partner-api.mjs';

// A 6×6 street grid (about 330 m blocks) in Dushanbe: routes between corners need turns.
const N=6,at=(i,j)=>[38.57+i*0.003,68.78+j*0.003],id=(i,j)=>i*N+j;
test('routing: steps, alternatives, waypoints, matrix, nearest, validation and weighted limits',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'cavi-route-'));await mkdir(path.join(root,'public'));
 for(const name of ['route-worker.js','route-rules.js'])await copyFile('public/'+name,path.join(root,'public',name));
 const nodes=[],edges=[];for(let i=0;i<N;i++)for(let j=0;j<N;j++){nodes.push(at(i,j));if(j+1<N)edges.push([id(i,j),id(i,j+1),0]);if(i+1<N)edges.push([id(i,j),id(i+1,j),0])}
 await writeFile(path.join(root,'public','road-graph.json'),JSON.stringify({nodes,edges,modes:1}));
 const api=createPartnerApi({root,authenticated:req=>req.headers.cookie==='admin=yes',body:async req=>{let raw='';for await(const c of req)raw+=c;return JSON.parse(raw)},send:(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}});
 const server=http.createServer(async(req,res)=>{if(!await api(req,res)){res.writeHead(404);res.end()}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 const post=async(url,input,headers)=>{const res=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(input)});return {status:res.status,data:await res.json()}};
 try{
  const key=async rpm=>({Authorization:`Bearer ${(await (await fetch(base+'/api/partner/keys',{method:'POST',headers:{'Content-Type':'application/json',cookie:'admin=yes'},body:JSON.stringify({name:'t',origins:[],rpm})})).json()).secret}`});
  const auth=await key(100),A=at(0,0),B=at(3,3),C=at(5,0);
  // steps
  const withSteps=await post('/api/v1/routes',{start:A,end:B,steps:true},auth);
  assert.equal(withSteps.status,200);const r=withSteps.data.routes[0];assert(r.steps.length>=2,'start and arrival at least');
  assert.equal(r.steps.at(-1).maneuver,'arrive');assert(r.steps.some(s=>['left','right'].includes(s.maneuver)),'a grid corner is a turn');
  assert(Math.abs(r.steps.reduce((s,x)=>s+x.distanceMeters,0)-r.distanceMeters)<5,'step lengths add up to the route');
  assert(r.steps.every(s=>Array.isArray(s.location)&&s.location.length===2&&typeof s.instruction==='string'));
  assert.equal((await post('/api/v1/routes',{start:A,end:B},auth)).data.routes[0].steps,undefined,'no steps unless asked');
  // alternatives and via points
  const alts=await post('/api/v1/routes',{start:A,end:B,alternatives:3},auth);assert.equal(alts.status,200);assert(alts.data.routes.length>=1&&alts.data.routes.length<=3);
  const via=await post('/api/v1/routes',{start:A,end:B,waypoints:[C],steps:true},auth);assert.equal(via.status,200);assert.equal(via.data.routes.length,1);assert.equal(via.data.routes[0].legs.length,2);
  assert(via.data.routes[0].distanceMeters>r.distanceMeters*1.5,'the detour through C is longer');
  assert(Math.abs(via.data.routes[0].legs.reduce((s,l)=>s+l.distanceMeters,0)-via.data.routes[0].distanceMeters)<2);
  // matrix
  const exact=await post('/api/v1/matrix',{sources:[A,B],destinations:[B,C]},auth);assert.equal(exact.status,200);
  assert.equal(exact.data.estimated,false);assert.equal(exact.data.distances.length,2);assert.equal(exact.data.distances[0].length,2);assert.equal(exact.data.distances[1][0],0,'same point');assert(exact.data.durations[0][0]>0);
  const est=await post('/api/v1/matrix',{sources:[A,B,C],destinations:[A,B,C],method:'estimate'},auth);assert.equal(est.data.estimated,true);assert.equal(est.data.distances[0][0],0);
  assert.equal((await post('/api/v1/matrix',{sources:Array(6).fill(A),destinations:Array(6).fill(B)},auth)).status,400,'over 25 exact pairs');
  // nearest
  const near=await post('/api/v1/nearest',{target:B,top:2,candidates:[{id:'far',point:C},{id:'close',point:at(3,2)},{id:'mid',point:at(1,3)}]},auth);
  assert.equal(near.status,200);assert.equal(near.data.results.length,2);assert.equal(near.data.results[0].id,'close');assert(near.data.results[0].durationSeconds<=near.data.results[1].durationSeconds);
  assert.equal((await post('/api/v1/nearest',{target:B,candidates:[]},auth)).status,400);
  // validation
  for(const bad of [{start:A,end:B,alternatives:4},{start:A,end:B,waypoints:[C,C,C,C]},{start:A,end:B,waypoints:[[0,0]]},{start:A,end:B,heading:400},{start:A,end:B,speedKmh:1000},{start:A,end:B,mode:'plane'}])
   assert.equal((await post('/api/v1/routes',bad,auth)).status,400,JSON.stringify(bad));
  // weighted limits: rpm 10, a 9-pair matrix leaves room for one route only
  const small=await key(10);assert.equal((await post('/api/v1/matrix',{sources:[A,B,C],destinations:[A,B,C]},small)).status,200);
  assert.equal((await post('/api/v1/routes',{start:A,end:B},small)).status,200);assert.equal((await post('/api/v1/routes',{start:A,end:B},small)).status,429);
  assert.equal((await post('/api/v1/matrix',{sources:Array(5).fill(A),destinations:Array(5).fill(B)},await key(10))).status,429,'25 pairs exceed a 10/min key');
 }finally{api.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true})}
});
