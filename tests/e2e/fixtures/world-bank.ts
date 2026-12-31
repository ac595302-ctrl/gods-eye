/** Made-up World Bank shaped answers for tests. These countries and figures aren't real. */
const country=(id:string,name:string,latitude:string,longitude:string,region='Test region')=>({id,name,latitude,longitude,region:{value:region},incomeLevel:{value:'Test income'}});
export const countryPlaces=JSON.stringify([{page:1,pages:1},[
 country('ALP','Alpha','48.2','16.3'),
 country('BET','Beta, Republic of','-1.3','36.8'),
 country('GAM','Gamma','35.7','139.7'),
 country('DEL','Delta','',''),
 country('ZZZ','All of Test','','','Aggregates'),
]]);
const value=(code:string,amount:number|null,date:string)=>({countryiso3code:code,value:amount,date});
export const countryValues=(revision:string,pages=1)=>JSON.stringify([{page:1,pages,lastupdated:revision},[
 value('ALP',81.5,'2024'),value('BET',70,'2022'),value('GAM',null,'2024'),value('DEL',64.25,'2023'),value('ZZZ',75,'2024'),
]]);
