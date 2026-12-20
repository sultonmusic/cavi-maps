// What is known about a town, for its card. Only statements that have a published source;
// check them again now and then (heads of administrations change) and move `checked` forward.
export type TownFacts={lat:number;lon:number;district:string;zip:string;founded:number;status:string;questions:[string,string][];checked:string;sources:[string,string][]};

const FACTS:Record<string,TownFacts>={
 'Шайдон':{lat:40.66,lon:70.36,district:'Аштский район',zip:'735790',founded:1924,status:'посёлок городского типа с 1967 года',
  questions:[
   ['Кто руководит городом?','Шайдон — центр Аштского района. Председатель хукумата района — Шухрат Мухаммадзода.'],
   ['Где находится хукумат?','Хукумат Аштского района находится в Шайдоне. Точный адрес здания пока не подтверждён.'],
   ['Сколько жителей в Шайдоне?','Около 16 900 человек (по данным на 2022 год).'],
  ],
  checked:'14.12.2026',
  sources:[['Википедия: Шайдон','https://ru.wikipedia.org/wiki/Шайдон'],['Википедия: джамоат Шайдон','https://ru.wikipedia.org/wiki/Шайдон_(джамоат)']]},
};

/** Villages share names, so the place must also lie where the town does. */
export function townFacts(name:string,lat:number,lon:number):TownFacts|undefined{
 const facts=FACTS[name];return facts&&Math.abs(facts.lat-lat)<0.1&&Math.abs(facts.lon-lon)<0.1?facts:undefined;
}
