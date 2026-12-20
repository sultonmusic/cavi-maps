// Нагрузочный тест партнёрского API маршрутов (server/partner-api.mjs).
// Запуск: node scripts/load-test-partner-api.mjs
// Поднимает API локально на реальном графе дорог и меряет задержку и пропускную способность.
import http from 'node:http';
import {rm} from 'node:fs/promises';
import path from 'node:path';
import {createPartnerApi} from '../server/partner-api.mjs';
import {CITIES} from '../lib/cities.mjs';

const root=process.cwd(),keyFile=path.join(root,'data','api-keys.json');
const api=createPartnerApi({root,authenticated:req=>req.headers.cookie==='admin=yes',
 body:async req=>{let raw='';for await(const c of req)raw+=c;return JSON.parse(raw)},
 send:(res,status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}});
const server=http.createServer(async(req,res)=>{if(!await api(req,res)){res.writeHead(404);res.end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${server.address().port}`;
const post=(url,body,headers={})=>fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});

// Много ключей по 600/мин, чтобы лимит ключа не мешал измерять сервер.
let secrets=[];
async function freshKeys(n){if(secrets.length)return;for(let i=0;i<n;i++){const r=await post('/api/partner/keys',{name:'load'+i,origins:[],rpm:600},{cookie:'admin=yes'});secrets.push((await r.json()).secret)}}
await freshKeys(30);

const rnd=(a,b)=>a+Math.random()*(b-a);
const near=(lat,lon,d)=>[lat+rnd(-d,d),lon+rnd(-d,d)];
const dushanbe=[38.575,68.79];
const WORDS=['Рудаки','аптека','Худжанд','Исмоили Сомони','кафе','больница','Vahdat','R-303','Шайдон рынок','школа','Бохтар','Kulob','заправка','Фирдавси','отель','банк','Гиссар','Сино','Хорог','такси'];
const geoQuery=()=>({geo:true,url:'/api/v1/'+(Math.random()<.5?'geocode':'autocomplete')+'?q='+encodeURIComponent(WORDS[Math.random()*WORDS.length|0]+(Math.random()<.5?' '+(Math.random()*999|0):''))+'&lat='+(38.5+Math.random()*.1).toFixed(4)+'&lon='+(68.7+Math.random()*.2).toFixed(4)+'&limit=8'});
const revQuery=()=>({geo:true,url:'/api/v1/reverse?lat='+(38.5+Math.random()*.15).toFixed(5)+'&lon='+(68.7+Math.random()*.2).toFixed(5)});
const stepsPair=()=>({path:'/api/v1/routes',body:{...shortPair(),steps:true,alternatives:2}});
const drivers=n=>Array.from({length:n},(_,i)=>({id:'d'+i,point:near(...dushanbe,0.05)}));
const nearestReq=()=>({path:'/api/v1/nearest',body:{target:near(...dushanbe,0.03),candidates:drivers(40),top:3}});
const matrixReq=()=>({path:'/api/v1/matrix',body:{sources:Array.from({length:5},()=>near(...dushanbe,0.04)),destinations:Array.from({length:5},()=>near(...dushanbe,0.04))}});
const estimateReq=()=>({path:'/api/v1/matrix',body:{method:'estimate',sources:Array.from({length:50},()=>near(...dushanbe,0.1)),destinations:Array.from({length:50},()=>near(...dushanbe,0.1))}});
const shortPair=()=>({start:near(...dushanbe,0.04),end:near(...dushanbe,0.04),mode:'car'});          // по городу (~5 км)
const midPair=()=>({start:near(...dushanbe,0.03),end:near(40.28,69.62,0.03),mode:'car'});           // Душанбе–Худжанд-ish (~200 км)
const cities=CITIES.map(c=>[c.lat??c[2],c.lon??c[3]]).filter(p=>Number.isFinite(p[0]));
const longPair=()=>{const a=cities[Math.random()*cities.length|0],b=cities[Math.random()*cities.length|0];return {start:near(...a,0.01),end:near(...b,0.01),mode:'car'}};

let keyIdx=0;
async function one(make){const t=performance.now(),body=make(),auth={Authorization:'Bearer '+secrets[keyIdx++%secrets.length]},res=body.geo?await fetch(base+body.url,{headers:auth}):await post(body.path||'/api/v1/routes',body.path?body.body:body,auth);const json=await res.json().catch(()=>({}));return {status:res.status,ms:performance.now()-t,bytes:JSON.stringify(json).length}}
const pct=(arr,p)=>arr.length?arr.slice().sort((a,b)=>a-b)[Math.min(arr.length-1,Math.floor(arr.length*p))]:NaN;
const fmt=n=>Number.isFinite(n)?n.toFixed(0):'-';

async function sequential(name,make,n){const rs=[];for(let i=0;i<n;i++)rs.push(await one(make));const ok=rs.filter(r=>r.status===200).map(r=>r.ms);
 console.log(`${name}: ${n} запросов подряд | успешно ${ok.length} | p50 ${fmt(pct(ok,.5))} мс | p95 ${fmt(pct(ok,.95))} мс | макс ${fmt(Math.max(...ok))} мс | ответ ~${fmt(rs.reduce((s,r)=>s+r.bytes,0)/rs.length/1024)} КБ`);return ok}

async function burst(name,make,clients,seconds){
 await freshKeys(30);
 const end=performance.now()+seconds*1000,rs=[];const t0=performance.now();
 await Promise.all(Array.from({length:clients},async()=>{while(performance.now()<end){const r=await one(make);rs.push(r);if(r.status!==200)await new Promise(z=>setTimeout(z,200))}}));
 const dur=(performance.now()-t0)/1000,by={};for(const r of rs)by[r.status]=(by[r.status]||0)+1;const ok=rs.filter(r=>r.status===200).map(r=>r.ms);
 console.log(`${name}: ${clients} клиентов × ${seconds} с | выполнено 200: ${ok.length} (${(ok.length/dur).toFixed(1)}/с ≈ ${fmt(ok.length/dur*60)}/мин) | коды ${JSON.stringify(by)} | p50 ${fmt(pct(ok,.5))} мс | p95 ${fmt(pct(ok,.95))} мс`)}

try{
 console.log('Прогрев (загрузка графа)…');const w=await one(shortPair);console.log(`первый запрос: ${fmt(w.ms)} мс, код ${w.status}`);
 await sequential('Короткие (по городу)',shortPair,20);
 await sequential('Средние (Душанбе–север)',midPair,10);
 await sequential('Длинные (город–город)',longPair,10);
 await burst('Нагрузка, короткие',shortPair,10,10);
 await burst('Нагрузка, короткие',shortPair,50,10);
 await burst('Нагрузка, длинные',longPair,10,10);
 await burst('Нагрузка, длинные',longPair,50,10);
 await sequential('Geocoding: поиск/автодополнение',geoQuery,40);
 await sequential('Geocoding: reverse',revQuery,40);
 await burst('Нагрузка, geocoding',geoQuery,20,10);
 await burst('Нагрузка, geocoding',geoQuery,100,10);
 await burst('Нагрузка, reverse',revQuery,50,10);
 await sequential('Routing: steps + 2 варианта (по городу)',stepsPair,20);
 await sequential('Nearest: 40 водителей, top 3',nearestReq,10);
 await sequential('Matrix 5×5 exact (25 маршрутов)',matrixReq,5);
 await sequential('Matrix 50×50 estimate',estimateReq,20);
 await burst('Нагрузка, nearest',nearestReq,10,10);
}finally{api.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(keyFile,{force:true})}
