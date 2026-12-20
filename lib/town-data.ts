// Figures and a short description of each town, fetched ahead of time by scripts/build-town-data.mjs from the
// Russian Wikipedia (CC BY-SA 4.0) and Wikidata (CC0), so the card has them without a network.
import data from './town-data.json';
import {cityByName} from './cities.mjs';

// Postal codes of the town (or its district centre) from the official list of «Почта Таджикистана»,
// https://tajikpost.tj/ru/перечень-почтовых-индексов-таджикис/ (read 20.12.2026). They win over Wikidata, which
// has several wrong or repeated codes. A town that the list does not name keeps what Wikidata says, if it is unique.
const POST_ZIP:Record<string,string>={Душанбе:'734000',Хорог:'736000',Мургаб:'736600',Вахдат:'735400',Гиссар:'735020',Дангара:'735320',Нурек:'735300',Рогун:'735417',Гарм:'735450',Турсунзаде:'735000',Яван:'735310',Вахш:'735160',Худжанд:'735700',Бустон:'735730',Гулистон:'735750',Гафуров:'735690',Исфара:'735920',Истаравшан:'735610',Канибадам:'735900',Пенджикент:'735500',Бохтар:'735140'};
// Wikidata gave these towns the code of another town (Бохтар's 735140): not theirs, so none is shown.
const NO_ZIP=new Set(['Куляб','Кабадиян','Фархор']);

export type TownData={title:string;url:string;about:string;population?:number;populationYear?:number;area?:number;height?:number;founded?:number;zip?:string;phone?:string};

/** The town's record, only when the place shown is that town and not a village of the same name. */
export function townData(name:string,lat:number,lon:number):(TownData&{region:string})|undefined{
 const found=(data as Record<string,TownData>)[name],city=cityByName(name);
 if(!found||!city||Math.abs(city.lat-lat)>0.15||Math.abs(city.lon-lon)>0.15)return undefined;
 // A very large area in Wikidata is the district's, not the town's. A postcode or a phone code that
 // two towns share is wrong for at least one of them, so neither shows it.
 const own=(key:'zip'|'phone')=>found[key]&&Object.values(data as Record<string,TownData>).filter(other=>other[key]===found[key]).length===1?found[key]:undefined;
 return {...found,region:city.region,area:found.area&&found.area<200?found.area:undefined,zip:POST_ZIP[name]??(NO_ZIP.has(name)?undefined:own('zip')),phone:own('phone')};
}
