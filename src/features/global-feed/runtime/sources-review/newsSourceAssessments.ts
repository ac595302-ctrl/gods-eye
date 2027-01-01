import type {NewsBiasRating,NewsFactualityRating} from './newsSourceCatalog';
/** Attributed publisher assessments: what named assessors published about a publisher's political orientation and
 * factual reporting, never the app's own verdict. Only reviewed publisher identities are mapped; no name matching.
 *
 * 17 Dec 2026 (owner: "a lot of news sources are unassessed ... be as honest as possible about the ratings"): each
 * publisher keeps every assessor's own label, link, review date and how the rating was seen (the assessor's page, or
 * only its search listing). When assessors disagree, both are kept and shown; the first is the one counted. Assessor
 * scales are US-centred; a publisher with no published assessment stays unassessed. */
export type AssessorName='AllSides'|'Media Bias/Fact Check';
export type AssessorRating={assessor:AssessorName;label:string;bias:NewsBiasRating;factuality?:NewsFactualityRating;factualLabel?:string;url:string;confidence:string;
  /** page: the assessor's own page was read; listing: only its search listing showed the rating; earlier: recorded on 19 Oct 2026. */
  evidence:'page'|'listing'|'earlier';reviewed?:string;note?:string};
export type PublisherAssessment={bias:NewsBiasRating;factuality?:NewsFactualityRating;assessor:string;url:string;checkedAt:string;confidence:string;scope:string;note?:string;
  outlet?:string;country?:string;ratings:AssessorRating[];disagree:boolean};
const scope='Assessors rate a publisher overall, on US-centred scales. Political orientation does not measure factual accuracy.';
export const ASSESSOR_EVIDENCE:Record<AssessorRating['evidence'],string>={page:"read on the assessor's page",listing:"seen in the assessor's search listing; its page was not opened",earlier:'recorded 19 Oct 2026'};
type Seen=AssessorRating['evidence'];
const ALLSIDES_BIAS:Record<string,NewsBiasRating>={Left:'left','Lean Left':'lean-left',Center:'center','Lean Right':'lean-right',Right:'right'};
const MBFC_BIAS:Record<string,NewsBiasRating>={Left:'left','Left-Center':'lean-left','Least Biased':'center','Right-Center':'lean-right',Right:'right','Pro-Science':'unknown','No political rating':'unknown'};
const FACTUAL:Record<string,NewsFactualityRating>={'Very High':'very-high',High:'high','Mostly Factual':'mostly-factual',Mixed:'mixed',Low:'low'};
/** One AllSides rating (18 Dec 2026: rows are written through these two helpers so the Global Feed's first load stays small;
 * each helper rebuilds exactly the rating it replaced). `path` follows https://www.allsides.com/news-source/. */
const A=(label:string,path:string,confidence:string,evidence:Seen,reviewed?:string,note?:string):AssessorRating=>({assessor:'AllSides',label,bias:ALLSIDES_BIAS[label]??'unknown',
  url:'https://www.allsides.com/news-source/'+path,confidence,evidence,...(reviewed?{reviewed}:{}),...(note?{note}:{})});
/** One Media Bias/Fact Check rating; `factualLabel` is '' when the assessor gives none; `path` follows https://mediabiasfactcheck.com/. */
const M=(label:string,factualLabel:string,path:string,evidence:Seen,reviewed?:string,note?:string,confidence='Not stated'):AssessorRating=>({assessor:'Media Bias/Fact Check',label,
  bias:MBFC_BIAS[label]??'unknown',...(factualLabel?{factuality:FACTUAL[factualLabel],factualLabel}:{}),url:'https://mediabiasfactcheck.com/'+path,confidence,evidence,
  ...(reviewed?{reviewed}:{}),...(note?{note}:{})});
const allSides=(bias:NewsBiasRating,label:string,path:string,confidence:string,note?:string):AssessorRating=>({assessor:'AllSides',label,bias,url:'https://www.allsides.com/'+path,confidence,evidence:'earlier',note});
/** Recorded 19 Oct 2026 (AllSides). */
const earlier:Array<[string[],string,string,AssessorRating[]]>=[
  [['hawaii-public-radio','hawaiipublicradio','hpr'],'Hawaii Public Radio','USA',[allSides('center','Center','news-source/hawaii-public-radio-media-bias','Low or initial')]],
  [['semafor'],'Semafor','USA',[allSides('lean-left','Lean Left','news-source/semafor-media-bias','Medium')]],
  [['straight-arrow-news','san'],'Straight Arrow News','USA',[allSides('center','Center','news-source/straight-arrow-news-media-bias','High','The cited audit was requested and paid for by the publisher.')]],
  [['npr','npr-world','npr-politics','npr-online-news'],'NPR','USA',[allSides('lean-left','Lean Left','news-source/npr-media-bias','Medium','Applies to online news, not every NPR show or affiliate.')]],
  [['los-angeles-times','latimes-world','regional-us-ca-la-times'],'Los Angeles Times','USA',[allSides('lean-left','Lean Left','news-source/los-angeles-times-media-bias','Low or initial')]],
  [['1440','1440-news'],'1440','USA',[allSides('center','Center','blog/announcing-allsides-media-bias-chart-version-11','Not specified in the announcement')]],
  [['tangle','tangle-news'],'Tangle','USA',[allSides('center','Center','blog/announcing-allsides-media-bias-chart-version-11','Not specified in the announcement')]],
  [['morning-brew'],'Morning Brew','USA',[allSides('center','Center','blog/announcing-allsides-media-bias-chart-version-11','Not specified in the announcement')]],
  [['free-press','the-free-press'],'The Free Press','USA',[allSides('lean-right','Lean Right','blog/announcing-allsides-media-bias-chart-version-11','Not specified in the announcement')]],
];
/** Checked 17 Dec 2026. */
const checked:Array<[string[],string,string,AssessorRating[]]>=[
  [["abc"],"ABC News","USA",[M("Left-Center","High","abc-news/","page","2026-04-09")]],
  [["abc-news","abc-top"],"ABC News (online)","",[A("Lean Left","abc-news-media-bias","High","listing"),M("Left-Center","High","abc-news/","page","2026-04-09")]],
  [["abc-news-australia"],"ABC News (Australia)","Australia",[M("Left-Center","High","abc-news-australia","listing","2024-12")]],
  [["al-jazeera","aljazeera"],"Al Jazeera","",[A("Lean Left","al-jazeera-media-bias","Low or initial","listing","2022-06"),M("Left-Center","Mixed","al-jazeera/","page","2026-04-09")]],
  [["alabama-reflector"],"Alabama Reflector","US",[M("Left","High","alabama-reflector-bias/","listing","2024-06-17")]],
  [["alaska-beacon"],"Alaska Beacon","US",[A("Center","alaska-beacon-media-bias","Low or initial","listing","2026-07"),M("Left","High","alaska-beacon-bias/","listing")]],
  [["allafrica"],"AllAfrica","South Africa (per MBFC)",[M("Least Biased","High","allafrica/","page","2026-07-31")]],
  [["apnews-com"],"Associated Press (AP News)","USA",[A("Lean Left","associated-press","Medium","listing","2026-05"),M("Left-Center","High","associated-press/","page","2026-04-09")]],
  [["ars-technica"],"Ars Technica","",[A("Center","ars-technica-media-bias","Low or initial","listing","2026-12"),M("Least Biased","High","ars-technica/","page","2026-08-28")]],
  [["bangor-daily"],"Bangor Daily News","USA",[M("Left-Center","High","bangor-daily-news/","page","2026-09-02")]],
  [["bbc","bbc-news","bbc-world"],"BBC News","",[A("Center","bbc-news-media-bias","Medium","listing","2026-10"),M("Least Biased","Mostly Factual","bbc/","page","2026-04-09")]],
  [["bloomberg"],"Bloomberg","",[M("Left-Center","Mostly Factual","bloomberg/","page","2026-04-09")]],
  [["bridge-michigan"],"Bridge Michigan","US",[A("Center","bridgemicom-media-bias","Not stated","listing"),M("Left-Center","High","bridge-magazine","listing")]],
  [["calmatters"],"CalMatters","USA",[A("Center","calmatters-media-bias","Low or initial","listing"),M("Left-Center","High","calmatters-bias/","page","2026-06-25")]],
  [["cbs"],"CBS News","USA",[A("Lean Left","cbs-news-media-bias","High","listing","2026-01"),M("Right-Center","Mostly Factual","cbs-news/","page","2026-04-28")]],
  [["cbs-news","cbs-latest"],"CBS News (online)","",[A("Lean Left","cbs-news-online-media-bias","Not stated","listing","2026-12"),M("Right-Center","Mostly Factual","cbs-news/","page","2026-04-28")]],
  [["chicago-tribune"],"Chicago Tribune","United States",[A("Center","chicago-tribune-media-bias","Low or initial","listing","2026-06"),M("Right-Center","High","chicago-tribune","listing","2025-01-03")]],
  [["clar-n"],"Clarín","Argentina",[M("Right-Center","High","clarin-bias/","page","2026-05-04")]],
  [["cna"],"Channel NewsAsia (CNA)","Singapore",[M("Least Biased","High","channel-news-asia-cna/","page","2025-01-02")]],
  [["cnbc"],"CNBC (online)","",[A("Lean Left","cnbc-media-bias","Medium","listing","2025"),M("Least Biased","High","cnbc/","page","2026-10-30")]],
  [["cnet"],"CNET","",[A("Center","cnet-media-bias","Not stated","listing"),M("Least Biased","High","cnet/","page","2025-01-10")]],
  [["commonwealth-beacon"],"CommonWealth Beacon","USA",[M("Left-Center","High","commonwealth-beacon/","listing","2026-04-23")]],
  [["cp24"],"CP24","Canada",[M("Least Biased","High","cp24","listing","2024-04")]],
  [["daily-maverick"],"Daily Maverick","South Africa",[M("Least Biased","Mostly Factual","daily-maverick/","listing")]],
  [["dc-news-now"],"DC News Now (WDVM / WDCW)","USA",[M("Least Biased","High","wdvm-dcw-50/","page","2025-07-24")]],
  [["deadline"],"Deadline Hollywood","USA",[M("Left-Center","High","deadline/","page","2026-11-27")]],
  [["delfi-lithuania"],"Delfi (Lithuania)","Lithuania",[M("Right-Center","Mostly Factual","delfi-bias/","listing","2023-11")]],
  [["der-standard"],"Der Standard","Austria",[M("Left-Center","High","der-standard-bias","listing","2024-03")]],
  [["die-presse"],"Die Presse","Austria",[M("Right-Center","High","die-presse","listing")]],
  [["digital-trends"],"Digital Trends","USA",[M("Least Biased","High","digital-trends-bias-and-credibility/","page","2025-04-08")]],
  [["dw","dw-all","deutsche-welle"],"Deutsche Welle","",[A("Center","deutsche-welle-media-bias","Low or initial","listing","2026-12")]],
  [["efecto-cocuyo"],"Efecto Cocuyo","Venezuela",[M("Left-Center","High","efecto-cocuyo-bias-and-credibility/","listing","2025-12-03")]],
  [["engadget"],"Engadget","",[M("Left-Center","High","engadget/","page","2024-06-14")]],
  [["espn"],"ESPN","USA",[M("Left-Center","High","espn/","page","2025-01-08")]],
  [["financial-times"],"Financial Times","",[A("Center","financial-times-media-bias","Low or initial","listing"),M("Least Biased","High","financial-times/","page","2024-12-15")]],
  [["fort-worth-report"],"Fort Worth Report","United States",[A("Center","fort-worth-report-media-bias","Low or initial","listing"),M("Left-Center","High","fort-worth-report-bias-and-credibility/","listing")]],
  [["fox"],"Fox News","USA",[A("Right","fox-news-media-bias","Not stated","listing","2021-05 (held since; Oct 2026 blind survey said Lean Right, rating not changed)"),M("Right","Low","fox-news/","page","2026-10-27")]],
  [["fox-news","fox-latest"],"Fox News (Digital)","",[A("Right","fox-news-media-bias","Medium","listing","2026-08"),M("Right","Low","fox-news/","page","2026-10-27")]],
  [["gizmodo"],"Gizmodo","USA",[M("Left","High","gizmodo/","page","2023-05-24")]],
  [["guardian","the-guardian","guardian-world","the-guardian-uk","the-guardian-australia"],"The Guardian","",[A("Left","guardian-media-bias","Low or initial","listing","2024-11"),M("Left-Center","High","the-guardian/","page","2025-09-26")]],
  [["hartford-courant"],"Hartford Courant","United States",[A("Center","hartford-courant-media-bias","Low or initial","listing","2026-07"),M("Left-Center","High","the-hartford-courant","listing","2022-12-09")]],
  [["helsingin-sanomat"],"Helsingin Sanomat","Finland",[M("Left-Center","High","helsingin-sanomat","listing")]],
  [["hong-kong-free-press"],"Hong Kong Free Press","Hong Kong",[M("Left-Center","High","hong-kong-free-press/","listing","2025-11-14")]],
  [["honolulu-civil-beat"],"Honolulu Civil Beat","United States",[A("Center","honolulu-civil-beat-media-bias","Low or initial","listing"),M("Left-Center","High","honolulu-civil-beat","listing")]],
  [["honolulu-star-advertiser"],"Honolulu Star-Advertiser","USA",[M("Left-Center","High","honolulu-star-advertiser/","page","2024-12-04")]],
  [["hotnews"],"HotNews.ro","Romania",[M("Left-Center","High","hotnews-romania-bias","listing")]],
  [["idaho-capital-sun"],"Idaho Capital Sun","USA",[M("Left","High","idaho-capital-sun-bias/","listing")]],
  [["indiana-capital-chronicle"],"Indiana Capital Chronicle","USA",[M("Left","High","indiana-capital-chronicle-bias","listing")]],
  [["inside-climate","inside-climate-news","insideclimate-news"],"InsideClimate News","USA",[M("Left-Center","High","insideclimate-news/","listing")]],
  [["iol"],"IOL (Independent Online)","South Africa",[M("Least Biased","Mixed","independent-online-iol-bias/","listing")]],
  [["iowa-capital-dispatch"],"Iowa Capital Dispatch","US",[A("Center","iowa-capital-dispatch-media-bias","Low or initial","listing","2026-07"),M("Left","Mostly Factual","iowa-capital-dispatch/","listing")]],
  [["kentucky-lantern"],"Kentucky Lantern","USA",[M("Left","High","kentucky-lantern-bias/","page","2024-06-27")]],
  [["kera"],"KERA News (North Texas public media)","USA",[M("Left-Center","High","kera-news-bias-and-credibility/","page","2024-02-14")]],
  [["khaama-press"],"Khaama Press","Afghanistan",[M("Left-Center","High","khaama-press-bias-and-credibility/","listing","2026-11-22")]],
  [["kqed"],"KQED","United States",[A("Center","kqed-media-bias","Low or initial","listing"),M("Left-Center","High","kqed","listing","2025-03-28")]],
  [["kxan"],"KXAN","USA",[M("Least Biased","High","kxan/","page","2025-04-04")]],
  [["la-repubblica"],"la Repubblica","Italy",[M("Left-Center","High","la-repubblica/","listing","2024-02-13")]],
  [["las-vegas-review-journal"],"Las Vegas Review-Journal","USA",[M("Right-Center","High","las-vegas-review-journal/","page","2025-12-14")]],
  [["le-figaro"],"Le Figaro","France",[M("Right-Center","High","le-figaro/","listing","2025-03-12")]],
  [["le-monde"],"Le Monde","France",[M("Left-Center","High","le-monde/","page","2024-11-27")]],
  [["los-angeles-times","latimes-world"],"Los Angeles Times","",[A("Lean Left","los-angeles-times-media-bias","Low or initial","listing","2026-12")]],
  [["louisville-public"],"Louisville Public Media (LPM)","United States",[M("Left-Center","High","louisville-public-media-npr-bias/","listing")]],
  [["malay-mail"],"Malay Mail","Malaysia",[M("Right-Center","Mostly Factual","malay-mail-bias/","listing","2025-03-15")]],
  [["marketwatch"],"MarketWatch","",[A("Center","marketwatch-media-bias","Medium","listing","2020-10"),M("Right-Center","High","marketwatch/","page","2025-01-05")]],
  [["maryland-matters"],"Maryland Matters","USA",[M("Left-Center","High","maryland-matters-bias/","page","2025-07-15")]],
  [["mashable"],"Mashable","USA",[A("Left","mashable-media-bias","Not stated","listing"),M("Left","Mostly Factual","mashable/","page","2025-12-24")]],
  [["meduza"],"Meduza","Latvia (Russian-language exile outlet)",[M("Left","High","meduza/","listing","2023-06-05")]],
  [["minnpost"],"MinnPost","United States",[A("Center","minnpost-media-bias","Low or initial","listing"),M("Left-Center","High","minnpost/","listing","2025-12-31")]],
  [["mississippi-today"],"Mississippi Today","United States",[A("Center","mississippi-today-media-bias","Low or initial","listing"),M("Left-Center","High","mississippi-today-bias/","listing")]],
  [["missouri-independent"],"Missouri Independent","USA",[A("Lean Left","missouri-independent-media-bias","Not stated","listing"),M("Left","High","missouri-independent-bias/","listing")]],
  [["montana-free-press"],"Montana Free Press","USA",[A("Center","montana-free-press-media-bias","Low or initial","listing"),M("Left-Center","High","montana-free-press-mtfp-bias-and-credibility/","listing","2024-08")]],
  [["mother-jones"],"Mother Jones","",[A("Left","mother-jones-media-bias","Low or initial","listing","2024-02"),M("Left-Center","High","mother-jones/","page","2024-12-14")]],
  [["mpr"],"Minnesota Public Radio (MPR News)","USA",[M("Left-Center","High","minnesota-public-radio-mpr/","page","2026-06-27")]],
  [["nasa"],"NASA","United States",[M("No political rating","Very High","nasa","listing","2023-04-16")]],
  [["national-review"],"National Review","",[A("Lean Right","national-review-news-media-bias","High","listing","2026-12","Rating of the news pages; opinion pages are rated apart."),M("Right","Mostly Factual","national-review/","page","2025-01-08")]],
  [["nbc"],"NBC News","USA",[M("Left-Center","High","nbc-news/","page","2024-12-06")]],
  [["nbc-news"],"NBC News (online)","",[A("Lean Left","nbc-news-media-bias","Medium","listing","2026-10"),M("Left-Center","High","nbc-news/","page","2024-12-06")]],
  [["nc-newsline"],"NC Newsline","United States",[M("Left-Center","Mostly Factual","nc-policy-watch/","listing","2026-01-04")]],
  [["ndtv"],"NDTV","India",[M("Right-Center","Mixed","ndtv","page","2024-12-30")]],
  [["new-hampshire-bulletin"],"New Hampshire Bulletin","US",[A("Center","new-hampshire-bulletin-media-bias","Low or initial","listing"),M("Left","High","new-hampshire-bulletin-bias/","listing")]],
  [["new-jersey-monitor"],"New Jersey Monitor","US",[A("Lean Left","new-jersey-monitor-media-bias","Low or initial","listing","2026-06"),M("Left","High","new-jersey-monitor-bias/","listing","2025-04-15")]],
  [["new-york-post","nypost-news"],"New York Post","",[A("Right","new-york-post-news-media-bias","Not stated","listing","2026-06"),M("Right-Center","Mixed","new-york-post/","page","2025-09-26")]],
  [["nj-spotlight"],"NJ Spotlight News","US",[A("Lean Left","nj-spotlight-news-media-bias","Low or initial","listing"),M("Left-Center","High","nj-spotlight-bias-and-credibility/","listing")]],
  [["novinky"],"Novinky.cz","Czech Republic",[M("Left-Center","Mostly Factual","novinky-cz-pravo","listing","2022-04")]],
  [["npr","npr-world","npr-politics"],"NPR","",[A("Lean Left","npr-media-bias","Medium","listing","2025-05"),M("Left-Center","High","npr/","page","2024-12-06")]],
  [["npr-org"],"NPR","US",[A("Lean Left","npr","Not stated","listing","2025-05"),M("Left-Center","High","npr/","listing")]],
  [["ohio-capital-journal"],"Ohio Capital Journal","United States",[A("Lean Left","ohio-capital-journal-media-bias","Low or initial","listing","2026-07"),M("Left","Mostly Factual","ohio-capital-journal-bias/","listing")]],
  [["oklahoma-voice"],"Oklahoma Voice","US",[M("Left","High","oklahoma-voice-bias/","listing")]],
  [["opensecrets","open-secrets-watch","open-secrets-finance-watch"],"OpenSecrets","",[A("Center","opensecretsorg-media-bias","Low or initial","listing","2026-12")]],
  [["opensecrets-watch"],"OpenSecrets","USA",[A("Center","opensecretsorg","Low or initial","listing"),M("Least Biased","Very High","center-for-responsive-politics-open-secrets/","listing","2025-01-08")]],
  [["oregon-capital-chronicle"],"Oregon Capital Chronicle","US",[A("Center","oregon-capital-chronicle-media-bias","Low or initial","listing"),M("Left","High","oregon-capital-chronicle-bias/","listing")]],
  [["pbs-newshour","pbs-headlines","pbs"],"PBS NewsHour","",[A("Lean Left","pbs-newshour-media-bias","Medium","listing","2025-07"),M("Left-Center","High","pbs-news-hour/","page","2025-01-20")]],
  [["pennsylvania-capital-star"],"Pennsylvania Capital-Star","USA",[A("Lean Right","pennsylvania-capital-star-media-bias","Low or initial","listing","2026-06"),M("Left","Mostly Factual","pennsylvania-capital-star/","listing")]],
  [["phys-org"],"Phys.org","United Kingdom",[M("Pro-Science","High","phys-org/","page","2023-07-21")]],
  [["politiken"],"Politiken","Denmark",[M("Left-Center","Mostly Factual","politiken-bias-and-credibility/","listing","2024-08-02")]],
  [["portland-press-herald"],"Portland Press Herald","USA",[M("Left-Center","High","portland-press-herald/","page","2025-04-16")]],
  [["premium-times"],"Premium Times (Nigeria)","Nigeria",[M("Left-Center","Mostly Factual","premium-times-bias-and-credibility","listing")]],
  [["propublica"],"ProPublica","",[A("Lean Left","propublica-media-bias","High","listing","2026-12"),M("Left-Center","High","propublica/","page","2026-06-27")]],
  [["punch"],"The Punch (Nigeria)","Nigeria",[M("Left-Center","Mixed","the-punch-nigeria","listing")]],
  [["reason"],"Reason","",[A("Center","reason-media-bias","Medium","listing","2026-05"),M("Right-Center","High","reason/","page","2026-07-02")]],
  [["reuters-com"],"Reuters","UK/Canada (global)",[A("Center","reuters","Not stated","listing"),M("Least Biased","Very High","reuters/","listing","2026-04-10")]],
  [["rhode-island-current"],"Rhode Island Current","USA",[M("Left","High","rhode-island-current-bias","listing","2024-05")]],
  [["rnz"],"RNZ (Radio New Zealand)","New Zealand",[M("Least Biased","High","rnz-radio-new-zealand-bias/","listing","2026-03")]],
  [["rolling-stone"],"Rolling Stone","USA",[M("Left","High","rolling-stone/","page","2024-12-27")]],
  [["san-antonio-report"],"San Antonio Report","United States",[M("Left-Center","High","the-san-antonio-report-bias","listing")]],
  [["seven-days"],"Seven Days","US",[A("Center","seven-days-news-media-bias","Low or initial","listing","2026-07")]],
  [["source-new-mexico"],"Source NM (Source New Mexico)","USA",[M("Left","High","source-new-mexico-bias/","listing","2023-06")]],
  [["south-china-morning-post","scmp-world"],"South China Morning Post","",[A("Center","south-china-morning-post-media-bias","Low or initial","listing"),M("Left-Center","Mixed","south-china-morning-post/","page","2024-11-22")]],
  [["south-dakota-searchlight"],"South Dakota Searchlight","US",[M("Left","High","south-dakota-searchlight-bias","listing")]],
  [["srf"],"SRF (Schweizer Radio und Fernsehen)","Switzerland",[M("Left-Center","High","srf-schweizer-radio-und-fernsehen/","listing")]],
  [["stat"],"STAT News","USA",[M("Left-Center","High","stat-news/","page","2026-04-05")]],
  [["stuff"],"Stuff (stuff.co.nz)","New Zealand",[M("Left-Center","High","stuff/","listing","2026-05-13")]],
  [["taipei-times"],"Taipei Times","Taiwan",[A("Center","taipei-times-media-bias","Low or initial","listing"),M("Left-Center","Mostly Factual","taipei-times","listing")]],
  [["techcrunch"],"TechCrunch","",[A("Center","techcrunch-media-bias","Low or initial","listing","2026-11"),M("Left-Center","High","techcrunch/","page","2025-03-24")]],
  [["telegrafi"],"Telegrafi","Kosovo",[M("Left-Center","High","telegrafi-bias-and-credibility/","listing","2025-06-28")]],
  [["tennessee-lookout"],"Tennessee Lookout","US",[A("Lean Left","tennessee-lookout-media-bias","Low or initial","listing"),M("Left","High","tennessee-lookout-bias/","listing")]],
  [["texas-standard"],"Texas Standard","USA",[M("Least Biased","High","texas-standard/","page","2023-06-30")]],
  [["the-associated-press"],"The Associated Press","US",[A("Lean Left","associated-press","Not stated","listing"),M("Left-Center","High","associated-press/","listing")]],
  [["the-baltimore-sun"],"The Baltimore Sun","United States",[A("Center","baltimore-sun-media-bias","Low or initial","listing","2024-04"),M("Left-Center","High","baltimore-sun/","listing")]],
  [["the-colorado-sun"],"The Colorado Sun","United States",[A("Lean Left","colorado-sun-media-bias","Low or initial","listing"),M("Left-Center","High","the-colorado-sun","listing")]],
  [["the-connecticut-mirror"],"The Connecticut Mirror (CT Mirror)","USA",[A("Center","ct-mirror-media-bias","Low or initial","listing","2026-11"),M("Left-Center","High","ct-mirror/","page","2026-11-18")]],
  [["the-denver-post"],"The Denver Post","United States",[A("Center","denver-post-media-bias","Low or initial","listing"),M("Left-Center","High","denver-post/","listing")]],
  [["the-economist"],"The Economist","",[A("Lean Left","economist-media-bias","Medium","listing","2026-12")]],
  [["the-hacker"],"The Hacker News","India",[M("Least Biased","High","the-hacker-news/","page","2026-12-02")]],
  [["the-hill"],"The Hill","",[A("Center","hill-media-bias","High","listing","2026-04"),M("Least Biased","Mostly Factual","the-hill/","page","2025-12-05")]],
  [["the-hindu"],"The Hindu","India",[M("Left-Center","Mostly Factual","the-hindu/","page","2023-07-01")]],
  [["the-independent","independent","independent-world"],"The Independent (UK)","",[A("Lean Left","independent-media-bias","Not stated","listing"),M("Left-Center","Mixed","the-independent/","page","2026-07-02")]],
  [["the-indian-express"],"The Indian Express","India",[M("Left-Center","Mixed","the-indian-express/","listing")]],
  [["the-kyiv-independent"],"The Kyiv Independent","Ukraine",[A("Center","kyiv-independent-media-bias","Low or initial","listing"),M("Left-Center","High","kyiv-independent/","listing")]],
  [["the-nevada-independent"],"The Nevada Independent","United States",[A("Center","nevada-independent-media-bias","Low or initial","listing"),M("Least Biased","High","the-nevada-independent/","listing")]],
  [["the-new-york-times","new-york-times","nyt","nyt-world"],"The New York Times","",[A("Lean Left","new-york-times-news-media-bias","High","listing","2026-12"),M("Left-Center","High","new-york-times/","page","2024-12-02")]],
  [["the-next-web"],"The Next Web (TNW)","Netherlands (MBFC detail lists USA; history says Amsterdam)",[M("Left-Center","Mostly Factual","the-next-web/","page","2025-06-06")]],
  [["the-salt-lake-tribune"],"The Salt Lake Tribune","United States",[A("Lean Left","salt-lake-tribune-media-bias","Low or initial","listing"),M("Left-Center","High","salt-lake-tribune/","listing")]],
  [["the-seattle-times"],"The Seattle Times","United States",[A("Center","seattle-times-media-bias","Low or initial","listing","2024-05"),M("Left-Center","High","seattle-times","listing")]],
  [["the-straits-times"],"The Straits Times","Singapore",[M("Right-Center","Mostly Factual","the-straits-times","listing")]],
  [["the-times-of-israel"],"The Times of Israel","Israel",[M("Left-Center","High","times-of-israel/","page","2024-12-13")]],
  [["the-verge"],"The Verge","",[A("Lean Left","verge","Low or initial","listing"),M("Left-Center","High","the-verge/","page","2025-06-17")]],
  [["the-virginian-pilot"],"The Virginian-Pilot","USA",[A("Center","virginian-pilot-media-bias","Low or initial","listing","2024-04"),M("Left-Center","High","the-virginian-pilot","listing","2023-07-01")]],
  [["ukrainska-pravda"],"Ukrainska Pravda","Ukraine",[M("Left-Center","Mostly Factual","ukrayinska-pravda-the-ukrainian-truth/","listing")]],
  [["utah-news-dispatch"],"Utah News Dispatch","US",[M("Left","High","utah-news-dispatch-bias","listing","2024-04-07")]],
  [["vanguard"],"Vanguard (Nigeria)","Nigeria",[M("Left-Center","Mixed","vanguard-news-nigeria-bias/","listing")]],
  [["variety"],"Variety","USA",[M("Left-Center","High","variety/","page","2023-11-29")]],
  [["virginia-mercury"],"Virginia Mercury","US",[A("Center","virginia-mercury-media-bias","Low or initial","listing"),M("Left-Center","High","virginia-mercury/","listing")]],
  [["vox"],"Vox","",[A("Left","vox-media-bias","Medium","listing","2026-05"),M("Left","High","vox/","page","2026-09-07")]],
  [["vrt-nws"],"VRT NWS","Belgium",[M("Least Biased","Mostly Factual","vrt-bias-and-credibility","page","2024-02-25")]],
  [["vtdigger"],"VTDigger","United States",[M("Left-Center","High","vtdigger-bias","listing")]],
  [["wall-street-journal","wsj"],"Wall Street Journal","",[A("Center","wall-street-journal-media-bias","High","listing","2025-02","Rating of the news pages; opinion pages are rated apart."),M("Right-Center","Mostly Factual","wall-street-journal/","page","2025-07-14")]],
  [["washington-examiner","wash-examiner"],"Washington Examiner","",[A("Lean Right","washington-examiner-media-bias","High","listing","2026-12"),M("Right-Center","Mostly Factual","washington-examiner/","page","2025-07-14")]],
  [["washington-post"],"The Washington Post (news)","",[A("Lean Left","washington-post-media-bias","High","listing","2026-08"),M("Left-Center","Mostly Factual","washington-post/","page","2024-12-06")]],
  [["washington-state-standard"],"Washington State Standard","USA",[M("Left","High","washington-state-standard-bias/","page","2024-05-19")]],
  [["west-virginia-watch"],"West Virginia Watch","US",[M("Left","High","west-virginia-watch-bias-and-credibility","listing","2024-07-05")]],
  [["wikipedia-org"],"Wikipedia","United States",[M("Least Biased","Mixed","wikipedia/","listing","2024-12-20")]],
  [["winnipeg-free-press"],"Winnipeg Free Press","Canada",[M("Least Biased","High","winnipeg-free-press/","page","2025-08-17")]],
  [["wired"],"WIRED","",[A("Left","wired-media-bias","Medium","listing","2025-02")]],
  [["wisconsin-examiner"],"Wisconsin Examiner","US",[A("Lean Left","wisconsin-examiner-media-bias","Low or initial","listing","2026-07"),M("Left","","wisconsin-examiner-bias/","listing")]],
  [["wisconsin-public-radio"],"Wisconsin Public Radio","USA",[A("Center","wisconsin-public-radio-media-bias","Low or initial","listing","2026-07"),M("Left-Center","High","wisconsin-public-radio-bias-and-credibility/","listing","2026-07-15")]],
  [["yahoo"],"Yahoo News","US",[A("Lean Left","yahoo-news-media-bias","Not stated","listing","2025-06"),M("Left-Center","High","yahoo-news","listing")]],
  [["yonhap"],"Yonhap News Agency","South Korea",[M("Right-Center","Mostly Factual","yonhap-news-agency-bias","listing","2025-09")]],
  [["zdnet"],"ZDNet","",[M("Least Biased","High","zdnet/","page","2024-06-21")]],
];
// A second pass (18 Dec 2026) over 20 publishers the first pass could not check (the assessors' sites refused it). Eight
// stay unrated: no published assessment was found for CBS Sports (and its NFL and college football feeds), Sky Sports,
// Monaco-Matin, Seneweb, NetNewsLedger or WTAW. La Nacion and El Mundo are keyed to their own feeds only, because other
// papers share the name (a Costa Rican La Nacion is also in the feed list).
const checkedSecond:Array<[string[],string,string,AssessorRating[]]>=[
  [["global-latin-america-argentina-la-nacion"],"La Nacion (Argentina)","Argentina",[M("Right-Center","High","la-nacion-argentina/","page","2026-05-04")]],
  [["global-europe-spain-el-mundo"],"El Mundo (Spain)","Spain",[M("Right-Center","Mostly Factual","el-mundo/","page","2025-01-28")]],
  [["africanews"],"Africanews","France",[M("Left-Center","Mostly Factual","africa-news/","page","2026-04-10")]],
  [["the-japan-times"],"The Japan Times","Japan",[A("Center","japan-times-media-bias","Low or initial","listing"),M("Least Biased","High","japan-times/","page","2025-03-03")]],
  [["sciencedaily"],"ScienceDaily","US",[A("Center","science-daily-media-bias","Low or initial","listing"),M("Pro-Science","High","science-daily/","page","2025-01-08")]],
  [["medical-xpress"],"Medical Xpress","Netherlands",[M("Pro-Science","High","medicalxpress/","page","2025-12-25")]],
  [["kvia-abc-7"],"KVIA ABC-7 (El Paso)","US",[A("Center","abc-7-kvia-media-bias","Low or initial","listing"),M("Least Biased","High","kvia-el-paso-news-bias/","page","2025-04-03")]],
  [["kiii-3news"],"KIII 3News (Corpus Christi)","US",[M("Least Biased","High","kiii-corpus-christi-news-bias/","page","2025-03-21")]],
  [["inforum"],"Inforum (The Forum of Fargo-Moorhead)","US",[A("Center","forum-fargo-moorhead-media-bias","Low or initial","listing"),M("Right-Center","High","inforum-the-forum-fargo-moorhead-bias-rating/","page","2025-11-21")]],
  [["michigan-public"],"Michigan Public (formerly Michigan Radio)","US",[A("Center","michigan-public-media-bias","Low or initial","listing"),M("Left-Center","High","michigan-public-radio-bias/","page","2024-10-24")]],
  [["wdel"],"WDEL (Delaware's News Radio)","US",[A("Center","wdel-media-bias","Low or initial","listing"),M("Least Biased","High","wdel-delawares-news-radio-bias-and-credibility/","page","2025-12-05")]],
  [["houston-public"],"Houston Public Media","US",[A("Center","houston-public-media-media-bias","Low or initial","listing"),M("Left-Center","High","houston-public-media-bias-and-credibility/","page","2026-04-27")]],
];
// A third pass (18 Dec 2026) over 32 frequent publishers in the feed with no rating yet. Nine stay unrated: no published
// AllSides or Media Bias/Fact Check rating was found for TechRepublic, Windows Report, Android Authority, Tech Times,
// Mada Masr, The Independent (Uganda), Zacks or TalkAndroid, and Us Weekly has only an Ad Fontes score, which this
// catalogue does not use. AllSides pages refused the check, so its ratings here were seen in its search listing.
const checkedThird:Array<[string[],string,string,AssessorRating[]]>=[
  [["usa-today"],"USA Today","US",[A("Lean Left","usa-today-media-bias","High","listing","2021-07"),M("Left-Center","High","usa-today/","page","2026-11-10")]],
  [["upi"],"UPI (United Press International)","US",[A("Center","united-press-international-media-bias","Low or initial","listing","2026-10"),M("Least Biased","High","united-press-international/","page","2025-06-30")]],
  [["business-insider"],"Business Insider","US",[A("Lean Left","business-insider-media-bias","Medium","listing","2025-03"),M("Left-Center","Mostly Factual","business-insider/","page","2026-04-09")]],
  [["times-of-india", "the-times-of-india"],"The Times of India","India",[M("Right-Center","Mixed","times-of-india/","page","2024-12-13")]],
  [["economic-times", "the-economic-times"],"The Economic Times","India",[M("Right-Center","Mixed","the-economic-times/","page","2024-12-06","MBFC also lists it as a Questionable Source, citing failed fact checks.")]],
  [["ynetnews"],"Ynetnews","Israel",[M("Left-Center","High","ynetnews/","page","2024-12-28")]],
  [["register", "the-register", "theregister"],"The Register","UK",[M("Least Biased","High","the-register/","page","2026-05-22")]],
  [["news-international", "the-news-international"],"The News International","Pakistan",[M("Right-Center","Mixed","the-news-international/","page","2026-05-08")]],
  [["express-tribune", "the-express-tribune", "tribune-com-pk"],"The Express Tribune","Pakistan",[M("Least Biased","Mostly Factual","the-express-tribune/","page","2025-01-03")]],
  [["hindu-businessline", "the-hindu-businessline"],"The Hindu BusinessLine","India",[M("Right-Center","Mixed","the-hindu-business-line/","page","2025-02-21")]],
  [["minnesota-star-tribune", "the-minnesota-star-tribune", "star-tribune"],"The Minnesota Star Tribune","US",[A("Lean Left","star-tribune-media-bias","Low or initial","listing"),M("Left-Center","High","star-tribune/","page","2023-06-30")]],
  [["us-sun", "the-us-sun"],"The U.S. Sun","US",[A("Lean Right","us-sun-media-bias","Low or initial","listing"),M("Right","Mixed","the-us-sun-bias/","page","2024-12-28")]],
  [["press-democrat", "the-press-democrat"],"The Press Democrat","US",[M("Left-Center","High","the-press-democrat","page","2025-06-15")]],
  [["el-nuevo-dia", "el-nuevo-d-a"],"El Nuevo Dia","Puerto Rico (USA)",[A("Center","el-nuevo-dia-media-bias-0","Low or initial","listing"),M("Least Biased","High","el-nuevo-dia","page","2023-10-23")]],
  [["capitol-news-illinois"],"Capitol News Illinois","US",[M("Left-Center","High","capitol-news-illinois-bias/","page","2025-06-16")]],
  [["flatwater-free-press"],"Flatwater Free Press","US",[M("Left-Center","High","flatwater-free-press-bias/","page","2024-09-13")]],
  [["sc-daily-gazette"],"South Carolina Daily Gazette","US",[M("Left","High","south-carolina-daily-gazette-bias/","page","2025-05-21")]],
  [["kstp"],"KSTP 5 Eyewitness News (KSTP-TV)","US",[A("Center","kstp-media-bias","Low or initial","listing"),M("Least Biased","High","kstp-tv","page","2025-03-29")]],
  [["fox-9-minneapolis-st-paul"],"FOX 9 Minneapolis-St. Paul (KMSP-TV)","US",[A("Center","fox9-media-bias","Low or initial","listing"),M("Least Biased","High","kmsp-fox-9-minneapolis-bias/","page","2025-03-23")]],
  [["wbay"],"WBAY-TV (Action 2 News) Green Bay","US",[A("Center","wbay-2-media-bias","Low or initial","listing"),M("Least Biased","High","wbay-action-2-news/","page","2025-07-21")]],
  [["wpln"],"WPLN Nashville Public Radio","US",[M("Left-Center","High","wpln-npr-nashville-bias-and-crediblity/","page","2026-03-10")]],
  [["huntsville-item", "the-huntsville-item"],"The Huntsville Item","US",[A("Center","huntsville-item-media-bias","Low or initial","listing"),M("Left-Center","High","huntsville-item-bias/","page","2025-11-14")]],
  [["big-bend-sentinel", "the-big-bend-sentinel"],"The Big Bend Sentinel","US",[M("Left-Center","High","big-bend-sentinel-bias-and-credibility/","page","2026-01-12")]],
];
const assessmentOf=(outlet:string,country:string,ratings:AssessorRating[],checkedAt:string):PublisherAssessment|undefined=>{
  const political=ratings.filter(rating=>rating.bias!=='unknown');
  const first=political.find(rating=>rating.assessor==='AllSides')||political[0]||ratings[0];
  if(!first)return undefined;
  const factual=ratings.find(rating=>rating.factuality);
  const disagree=new Set(political.map(rating=>rating.bias)).size>1;
  const others=ratings.filter(rating=>rating!==first).map(rating=>`${rating.assessor}: ${rating.label}${rating.factualLabel?`, factual reporting ${rating.factualLabel}`:''}`);
  return {bias:first.bias,...(factual?.factuality?{factuality:factual.factuality}:{}),assessor:first.assessor,url:first.url,checkedAt,confidence:first.confidence,scope,
    note:[first.note,disagree?'Assessors disagree; each rating is shown.':'',others.length?`Also: ${others.join('; ')}.`:''].filter(Boolean).join(' ')||undefined,
    outlet,...(country?{country}:{}),ratings,disagree};
};
// Exact outlet names and verified editions only. Directory feeds can contain unrelated publishers.
const january: typeof checked = [
  [['independent-journal-review','ijr-com'],'Independent Journal Review','USA',[M('Right','Mostly Factual','independent-journal-review/','listing')]],
  [['national-catholic-register','ncregister-com'],'National Catholic Register','USA',[M('Right','Mixed','national-catholic-register/','listing')]],
  [['religion-news-service','religion-news-service-rns','religionnews-com'],'Religion News Service','USA',[M('Left-Center','High','religion-news-service-rns/','listing')]],
  [['ewtn-news','ewtnnews-com'],'EWTN News','USA',[A('Right','ewtn-news-media-bias','Low or initial','page',undefined,'Online news only. This rating does not cover television broadcasts.')]],
  [['moscow-times','the-moscow-times'],'The Moscow Times','Russia',[M('Left-Center','High','moscow-times/','page')]],
  [['rio-times'],'The Rio Times','Brazil',[M('Right-Center','Mostly Factual','the-rio-times-bias-and-credibility/','page')]],
  [['colombia-reports'],'Colombia Reports','Colombia',[M('Left-Center','Mixed','columbia-reports/','page')]],
  [['euronews','euronews-en'],'Euronews','',[M('Left-Center','Mostly Factual','euronews/','listing')]],
  [['windsor-star'],'Windsor Star','Canada',[M('Right-Center','High','windsor-star/','listing')]],
  [['hamilton-spectator'],'Hamilton Spectator','Canada',[M('Left-Center','High','hamilton-spectator-bias/','listing')]],
  [['toronto-star'],'Toronto Star','Canada',[M('Left-Center','High','toronto-star/','listing')]],
  [['london-free-press'],'London Free Press','Canada',[M('Right-Center','Mostly Factual','london-free-press/','listing')]],
  [['cbc-news','cbc-windsor','cbc-hamilton','cbc-toronto','cbc-kitchener-waterloo','cbc-ottawa'],'CBC News','Canada',[M('Left-Center','High','cbc-news-canadian-broadcasting/','listing',undefined,'Network assessment, not a separate rating of the regional desk.')]],
  [['ctv-news','ctv-windsor','ctv-toronto','ctv-kitchener','ctv-london','ctv-ottawa'],'CTV News','Canada',[M('Least Biased','High','ctv-news/','listing',undefined,'Network assessment, not a separate rating of the regional desk.')]],
  [['rnz-pacific','radio-new-zealand','rnz'],'Radio New Zealand','New Zealand',[M('Least Biased','High','rnz-radio-new-zealand-bias/','listing',undefined,'Network assessment, including its Pacific desk.')]],
];
const byKey=new Map<string,PublisherAssessment>();
for(const [rows,checkedAt] of [[january,'2027-01-01'],[checked,'2026-12-17'],[checkedSecond,'2026-12-18'],[checkedThird,'2026-12-18'],[earlier,'2026-10-19']] as const)for(const [keys,outlet,country,ratings] of rows){
  const assessment=assessmentOf(outlet,country,ratings,checkedAt);
  if(assessment)for(const key of keys)if(!byKey.has(key))byKey.set(key,assessment);
}
export function publisherBiasAssessment(keys:readonly unknown[]):PublisherAssessment|undefined{
  // The name as written first: several outlets are kept as "the-hill", which a name without its article never matched.
  for(const candidate of keys){const name=String(candidate||'').toLowerCase().replace(/&/g,'and').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''),value=byKey.get(name)||byKey.get(name.replace(/^the-/,''));if(value)return value;}
}
