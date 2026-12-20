import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,mkdir,copyFile,rm,cp} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createPartnerApi} from '../server/partner-api.mjs';

test('geocoding: search, autocomplete, reverse, auth, validation and limits',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'cavi-geo-'));await mkdir(path.join(root,'public','atlas-data'),{recursive:true});
 for(const name of ['places.json','streets.json','road-routes.json','route-worker.js','route-rules.js'])if(existsSync('public/'+name))await copyFile('public/'+name,path.join(root,'public',name));
 await copyFile('public/atlas-data/index.json',path.join(root,'public','atlas-data','index.json'));
 const api=createPartnerApi({root,authenticated:req=>req.headers.cookie==='admin=yes',body:async req=>{let raw='';for await(const c of req)raw+=c;return JSON.parse(raw)},send:(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}});
 const server=http.createServer(async(req,res)=>{if(!await api(req,res)){res.writeHead(404);res.end()}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 const call=async(url,method='GET',input,headers={})=>{const res=await fetch(base+url,{method,headers:{...(input?{'Content-Type':'application/json'}:{}),...headers},...(input?{body:JSON.stringify(input)}:{})});return {status:res.status,headers:res.headers,data:res.status===204?null:await res.json()}};
 try{
  const created=await call('/api/partner/keys','POST',{name:'Taxi',origins:['https://taxi.example'],rpm:2},{cookie:'admin=yes'});const auth={Authorization:`Bearer ${created.data.secret}`};
  assert.equal((await call('/api/v1/geocode?q=Душанбе')).status,401);
  assert.equal((await call('/api/v1/geocode?q=Душанбе','GET',null,{...auth,Origin:'https://evil.example'})).status,403);
  assert.equal((await call('/api/v1/geocode','OPTIONS',null,{Origin:'https://taxi.example'})).status,204);
  const found=await call('/api/v1/geocode?q=khujand&limit=3','GET',null,{...auth,Origin:'https://taxi.example'});
  assert.equal(found.status,200);assert.equal(found.headers.get('access-control-allow-origin'),'https://taxi.example');
  assert.equal(found.data.results[0].name,'Худжанд');assert.equal(found.data.results[0].type,'settlement');assert(Math.abs(found.data.results[0].lat-40.28)<0.1);assert(found.data.results.length<=3);
  const near=await call('/api/v1/autocomplete?q=аптека&lat=38.575&lon=68.79&limit=4','GET',null,auth);
  assert.equal(near.status,200);assert(near.data.results.length>0);assert(near.data.results.every(r=>r.distanceMeters<15000),'nearest first');assert.equal(near.data.results[0].kind,'Аптека');
  const back=await call('/api/v1/reverse?lat=38.5736&lon=68.7864','GET',null,auth);
  assert.equal(back.status,200);assert.equal(back.data.result.city,'Душанбе');assert(back.data.result.street&&back.data.result.address.includes('Душанбе'));
  assert.equal((await call('/api/v1/reverse?lat=0&lon=0','GET',null,auth)).status,400);
  assert.equal((await call('/api/v1/geocode?q=','GET',null,auth)).status,400);
  assert.equal((await call('/api/v1/geocode?q=a&lat=38','GET',null,auth)).status,400);
  assert.equal((await call('/api/v1/geocode?q=a&types=bogus','GET',null,auth)).status,400);
  assert.equal((await call('/api/v1/geocode?q=Душанбе','POST',{},auth)).status,405);
  // rpm 2 → 10 geocoding calls a minute; it is its own bucket, so routes are untouched.
  let status=200;for(let i=0;i<12&&status===200;i++)status=(await call('/api/v1/geocode?q=дом'+i,'GET',null,auth)).status;
  assert.equal(status,429);
 }finally{api.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true})}
});
