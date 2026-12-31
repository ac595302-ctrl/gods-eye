/** More article concepts for the one topic registry (owner, 23 Dec 2026: many cards had fewer than three hashtags). The first
 * registry held about 200 concepts: 60 of the world's countries, no US state, four companies, no medicine and no entertainment.
 * Each entry counts only where the article names it, in its title or summary, or at least twice in its text; nothing is added
 * to fill a card. A name that is also an ordinary word is written here only in a form that means the concept.
 *
 * One line for each concept: id | label | parents | the words that name it. Without words, the label itself is the word.
 * The id is also the hashtag and never changes; new lines may be added, and an entry of the first registry is not repeated. */
export type ExtensionFacet = 'subject' | 'place' | 'person' | 'organization' | 'company';
type Line = { id: string; label: string; facet: ExtensionFacet; parents: string[]; aliases: string[]; specificity: number };

const PLACES = `
turkey|Türkiye|middle-east|türkiye;turkiye;turkey;turkey's;ankara
istanbul|Istanbul|turkey
jordan|Jordan|middle-east|kingdom of jordan;amman;jordan's king abdullah;king abdullah of jordan
uae|United Arab Emirates|middle-east|united arab emirates;u.a.e.;uae
dubai|Dubai|uae
abu-dhabi|Abu Dhabi|uae
kuwait|Kuwait|middle-east
bahrain|Bahrain|middle-east
oman|Oman|middle-east|oman;muscat
strait-of-hormuz|Strait of Hormuz|middle-east|strait of hormuz;hormuz strait;hormuz
persian-gulf|Persian Gulf|middle-east
golan-heights|Golan Heights|middle-east
jerusalem|Jerusalem|israel
rafah|Rafah|gaza
khan-younis|Khan Younis|gaza|khan younis;khan yunis
libya|Libya|north-africa|libya;tripoli, libya;benghazi
tunisia|Tunisia|north-africa
algeria|Algeria|north-africa|algeria;algiers
morocco|Morocco|north-africa|morocco;rabat
western-sahara|Western Sahara|north-africa
cairo|Cairo|egypt
suez-canal|Suez Canal|egypt
khartoum|Khartoum|sudan
darfur|Darfur|sudan|darfur;el-fasher;el fasher;al-fashir
dr-congo|DR Congo|africa|democratic republic of the congo;democratic republic of congo;dr congo;drc;kinshasa;eastern congo;goma
republic-of-congo|Republic of the Congo|africa|republic of the congo;brazzaville
rwanda|Rwanda|africa|rwanda;kigali
uganda|Uganda|africa|uganda;kampala
tanzania|Tanzania|africa
burundi|Burundi|africa
mozambique|Mozambique|africa
zimbabwe|Zimbabwe|africa|zimbabwe;harare
zambia|Zambia|africa
malawi|Malawi|africa
angola|Angola|africa
namibia|Namibia|africa
botswana|Botswana|africa
madagascar|Madagascar|africa
ghana|Ghana|africa
ivory-coast|Ivory Coast|africa|ivory coast;côte d'ivoire;cote d'ivoire;abidjan
senegal|Senegal|africa|senegal;dakar
mali|Mali|africa|mali;bamako
burkina-faso|Burkina Faso|africa|burkina faso;ouagadougou
chad|Chad|africa|republic of chad;n'djamena;ndjamena
cameroon|Cameroon|africa
gabon|Gabon|africa
benin|Benin|africa
togo|Togo|africa|togo;togo's
liberia|Liberia|africa
sierra-leone|Sierra Leone|africa
guinea|Guinea|africa|conakry;republic of guinea
guinea-bissau|Guinea-Bissau|africa|guinea-bissau;guinea bissau
equatorial-guinea|Equatorial Guinea|africa
gambia|Gambia|africa|gambia;the gambia
mauritania|Mauritania|africa
eritrea|Eritrea|africa
djibouti|Djibouti|africa
somaliland|Somaliland|africa
tigray|Tigray|ethiopia
central-african-republic|Central African Republic|africa
mauritius|Mauritius|africa
seychelles|Seychelles|africa
sahel|Sahel|africa|sahel
nairobi|Nairobi|kenya
lagos|Lagos|nigeria|lagos, nigeria;lagos state;lagos
johannesburg|Johannesburg|south-africa
cape-town|Cape Town|south-africa
ireland|Ireland|europe|ireland;republic of ireland;dublin
northern-ireland|Northern Ireland|united-kingdom|northern ireland;belfast
scotland|Scotland|united-kingdom|scotland;edinburgh;glasgow
wales|Wales|united-kingdom|wales;cardiff
england|England|united-kingdom
netherlands|Netherlands|europe|netherlands;the netherlands;amsterdam;rotterdam
belgium|Belgium|europe
brussels|Brussels|belgium
luxembourg|Luxembourg|europe
switzerland|Switzerland|europe|switzerland;zurich;zürich
geneva|Geneva|switzerland
austria|Austria|europe|austria;vienna
portugal|Portugal|europe|portugal;lisbon
greece|Greece|europe|greece;athens, greece;crete
cyprus|Cyprus|europe
malta|Malta|europe
norway|Norway|europe|norway;oslo
sweden|Sweden|europe|sweden;stockholm
finland|Finland|europe|finland;helsinki
denmark|Denmark|europe|denmark;copenhagen
iceland|Iceland|europe|iceland;reykjavik
estonia|Estonia|europe|estonia;tallinn
latvia|Latvia|europe|latvia;riga
lithuania|Lithuania|europe|lithuania;vilnius
belarus|Belarus|europe|belarus;minsk
moldova|Moldova|europe|moldova;chisinau;transnistria
romania|Romania|europe|romania;bucharest
bulgaria|Bulgaria|europe
hungary|Hungary|europe|hungary;budapest
czech-republic|Czech Republic|europe|czech republic;czechia;prague
slovakia|Slovakia|europe|slovakia;bratislava
slovenia|Slovenia|europe
croatia|Croatia|europe
serbia|Serbia|europe|serbia;belgrade
kosovo|Kosovo|europe
bosnia|Bosnia and Herzegovina|europe|bosnia;bosnia and herzegovina;sarajevo
montenegro|Montenegro|europe
albania|Albania|europe
north-macedonia|North Macedonia|europe
georgia-country|Georgia (country)|europe|tbilisi;abkhazia;south ossetia;georgian dream
armenia|Armenia|europe|armenia;yerevan
azerbaijan|Azerbaijan|europe|azerbaijan;baku
nagorno-karabakh|Nagorno-Karabakh|europe|nagorno-karabakh;karabakh
vatican|Vatican|europe|vatican;holy see;vatican city
crimea|Crimea|ukraine
donbas|Donbas|ukraine|donbas;donetsk;luhansk;pokrovsk
kharkiv|Kharkiv|ukraine
odesa|Odesa|ukraine|odesa;odessa, ukraine
zaporizhzhia|Zaporizhzhia|ukraine
kursk|Kursk|russia
st-petersburg-russia|St. Petersburg (Russia)|russia|saint petersburg, russia;st petersburg, russia
siberia|Siberia|russia
black-sea|Black Sea||black sea
baltic-sea|Baltic Sea|europe|baltic sea;the baltics;baltic states
berlin|Berlin|germany
munich|Munich|germany
frankfurt|Frankfurt|germany
rome|Rome|italy
milan|Milan|italy|milan, italy;in milan;milan's
madrid|Madrid|spain
barcelona|Barcelona|spain|barcelona, spain;in barcelona
catalonia|Catalonia|spain
warsaw|Warsaw|poland
marseille|Marseille|france
kazakhstan|Kazakhstan|asia-pacific
uzbekistan|Uzbekistan|asia-pacific
kyrgyzstan|Kyrgyzstan|asia-pacific
tajikistan|Tajikistan|asia-pacific
turkmenistan|Turkmenistan|asia-pacific
mongolia|Mongolia|asia-pacific
kabul|Kabul|afghanistan
bangladesh|Bangladesh|asia-pacific|bangladesh;dhaka
sri-lanka|Sri Lanka|asia-pacific|sri lanka;colombo
nepal|Nepal|asia-pacific|nepal;kathmandu
bhutan|Bhutan|asia-pacific
maldives|Maldives|asia-pacific
myanmar|Myanmar|asia-pacific|myanmar;burma;yangon
thailand|Thailand|asia-pacific|thailand;bangkok
cambodia|Cambodia|asia-pacific|cambodia;phnom penh
laos|Laos|asia-pacific
vietnam|Vietnam|asia-pacific|vietnam;hanoi;ho chi minh city
malaysia|Malaysia|asia-pacific|malaysia;kuala lumpur
singapore|Singapore|asia-pacific
indonesia|Indonesia|asia-pacific|indonesia;jakarta
bali|Bali|indonesia
philippines|Philippines|asia-pacific|philippines;the philippines;manila
brunei|Brunei|asia-pacific
timor-leste|Timor-Leste|asia-pacific|timor-leste;east timor
papua-new-guinea|Papua New Guinea|asia-pacific
new-zealand|New Zealand|asia-pacific|new zealand;auckland;wellington, new zealand
fiji|Fiji|asia-pacific
solomon-islands|Solomon Islands|asia-pacific
hong-kong|Hong Kong|china
macau|Macau|china|macau;macao
shanghai|Shanghai|china
shenzhen|Shenzhen|china
xinjiang|Xinjiang|china
tibet|Tibet|china
taipei|Taipei|taiwan
taiwan-strait|Taiwan Strait|taiwan
south-china-sea|South China Sea|asia-pacific
tokyo|Tokyo|japan
okinawa|Okinawa|japan
seoul|Seoul|south-korea
pyongyang|Pyongyang|north-korea
new-delhi|New Delhi|india|new delhi;delhi
mumbai|Mumbai|india
kolkata|Kolkata|india
bengaluru|Bengaluru|india|bengaluru;bangalore
kashmir|Kashmir|asia-pacific
karachi|Karachi|pakistan
islamabad|Islamabad|pakistan
balochistan|Balochistan|pakistan
sydney|Sydney|australia|sydney, australia;in sydney;sydney's;bondi beach;bondi
melbourne|Melbourne|australia|melbourne, australia;in melbourne;melbourne's
queensland|Queensland|australia|queensland;brisbane
argentina|Argentina|latin-america|argentina;buenos aires
chile|Chile|latin-america|chile;santiago, chile
peru|Peru|latin-america|peru;lima, peru
bolivia|Bolivia|latin-america
ecuador|Ecuador|latin-america|ecuador;quito;guayaquil
uruguay|Uruguay|latin-america
paraguay|Paraguay|latin-america
guyana|Guyana|latin-america
suriname|Suriname|latin-america
caracas|Caracas|venezuela
bogota|Bogotá|colombia|bogota;bogotá
rio-de-janeiro|Rio de Janeiro|brazil
sao-paulo|São Paulo|brazil|sao paulo;são paulo
amazon-rainforest|Amazon rainforest|latin-america|amazon rainforest;amazon basin;amazon river
mexico-city|Mexico City|mexico
sinaloa|Sinaloa|mexico
guatemala|Guatemala|latin-america
honduras|Honduras|latin-america
el-salvador|El Salvador|latin-america
nicaragua|Nicaragua|latin-america
costa-rica|Costa Rica|latin-america
panama|Panama|latin-america
panama-canal|Panama Canal|panama
haiti|Haiti|latin-america|haiti;port-au-prince
dominican-republic|Dominican Republic|latin-america
jamaica|Jamaica|latin-america
puerto-rico|Puerto Rico|united-states
bahamas|Bahamas|latin-america|bahamas;the bahamas
trinidad-and-tobago|Trinidad and Tobago|latin-america|trinidad and tobago;trinidad
barbados|Barbados|latin-america
caribbean|Caribbean|latin-america|caribbean;the caribbean
arctic|Arctic||arctic
antarctica|Antarctica||antarctica;antarctic
toronto|Toronto|canada
vancouver|Vancouver|canada
montreal|Montreal|canada|montreal;montréal
ottawa|Ottawa|canada
alberta|Alberta|canada|alberta;calgary;edmonton
quebec|Quebec|canada|quebec;québec
ontario|Ontario|canada
british-columbia|British Columbia|canada
nova-scotia|Nova Scotia|canada`;

const US_PLACES = `
alabama|Alabama||alabama
alaska|Alaska||alaska;anchorage
arizona|Arizona||arizona;phoenix, arizona;tucson
arkansas|Arkansas||arkansas
california|California||california;sacramento
colorado|Colorado||colorado;denver
connecticut|Connecticut||connecticut
delaware|Delaware||delaware
florida|Florida||florida;tallahassee;orlando, florida
georgia-us|Georgia (US)||atlanta, georgia;georgia governor;georgia's governor;georgia state;savannah, georgia;fulton county
hawaii|Hawaii||hawaii;honolulu;maui
idaho|Idaho||idaho;boise
illinois|Illinois||illinois
indiana|Indiana||indiana;indianapolis
iowa|Iowa||iowa;des moines
kansas|Kansas||kansas;wichita
kentucky|Kentucky||kentucky;louisville
louisiana|Louisiana||louisiana;baton rouge
maine|Maine||maine;portland, maine
maryland|Maryland||maryland;baltimore
massachusetts|Massachusetts||massachusetts
michigan|Michigan||michigan
minnesota|Minnesota||minnesota
mississippi|Mississippi||mississippi
missouri|Missouri||missouri;st. louis;kansas city
montana|Montana||montana
nebraska|Nebraska||nebraska;omaha
nevada|Nevada||nevada
new-hampshire|New Hampshire||new hampshire
new-jersey|New Jersey||new jersey
new-mexico|New Mexico||new mexico;albuquerque;santa fe
new-york|New York||new york
north-carolina|North Carolina||north carolina;charlotte, north carolina;raleigh
north-dakota|North Dakota||north dakota
ohio|Ohio||ohio
oklahoma|Oklahoma||oklahoma;tulsa
oregon|Oregon||oregon;portland, oregon
pennsylvania|Pennsylvania||pennsylvania;harrisburg
rhode-island|Rhode Island||rhode island;providence, rhode island
south-carolina|South Carolina||south carolina
south-dakota|South Dakota||south dakota
tennessee|Tennessee||tennessee;memphis
texas|Texas||texas
utah|Utah||utah;salt lake city
vermont|Vermont||vermont
virginia|Virginia||virginia
washington-state|Washington State||washington state
west-virginia|West Virginia||west virginia
wisconsin|Wisconsin||wisconsin
wyoming|Wyoming||wyoming
washington-dc|Washington, D.C.||washington, d.c.;washington d.c.;washington dc;capitol hill;u.s. capitol
white-house|White House||white house
los-angeles|Los Angeles|california|los angeles;hollywood hills
san-francisco|San Francisco|california|san francisco;bay area
san-diego|San Diego|california
silicon-valley|Silicon Valley|california
chicago|Chicago|illinois
houston|Houston|texas|houston;houston's
dallas|Dallas|texas
austin|Austin|texas|austin, texas;austin, tx;in austin
miami|Miami|florida
atlanta|Atlanta|georgia-us
boston|Boston|massachusetts
philadelphia|Philadelphia|pennsylvania
pittsburgh|Pittsburgh|pennsylvania
detroit|Detroit|michigan
minneapolis|Minneapolis|minnesota
milwaukee|Milwaukee|wisconsin
seattle|Seattle|washington-state
portland|Portland|
nashville|Nashville|tennessee
new-orleans|New Orleans|louisiana
las-vegas|Las Vegas|nevada
cleveland|Cleveland|ohio
columbus-ohio|Columbus|ohio|columbus, ohio
manhattan|Manhattan|new-york
brooklyn|Brooklyn|new-york|brooklyn
wall-street|Wall Street|new-york`;

const SUBJECTS = `
courts|Courts|law-justice|appeals court;federal court;high court;circuit court;federal judge;grand jury;court ruling;court order
trials|Trials|law-justice|murder trial;criminal trial;jury trial;on trial;goes on trial;convicted;found guilty;pleaded guilty;pleads guilty;pleaded not guilty;sentenced to;life sentence;testified;testimony
lawsuits|Lawsuits|law-justice|lawsuit;lawsuits;sues;class action;class-action;settlement agreement;legal battle
crime|Crime||crime;crimes;criminal charges;robbery;burglary;theft;stolen;kidnapping;kidnapped;homicide;stabbing;stabbed;manslaughter;smuggling
murder|Murder|crime|murder;murders;murdered;serial killer
shootings|Shootings|crime|mass shooting;school shooting;shooting;shootings;gunman;gunmen;shooter;opened fire;shot dead;fatally shot
gun-policy|Gun Policy||gun control;gun laws;gun violence;second amendment;firearms;assault weapons
police|Police||police;police officer;police officers;sheriff;sheriff's office;law enforcement
prisons|Prisons|law-justice|prison;prisons;prisoner;prisoners;inmate;inmates;jail;death row;death penalty
fraud|Fraud|crime|fraud;scam;scams;scammers;embezzlement;money laundering;ponzi scheme
drugs|Drugs|crime|drug trafficking;fentanyl;cocaine;opioid;opioids;overdose;overdoses;drug smuggling;methamphetamine;heroin
sexual-abuse|Sexual Abuse|crime|sexual abuse;sexual assault;sexual misconduct;rape;sexual harassment;child abuse
human-trafficking|Human Trafficking|crime|human trafficking;sex trafficking
domestic-violence|Domestic Violence|crime
extremism|Extremism||extremism;extremist;extremists;antisemitism;antisemitic;islamophobia;neo-nazi;white supremacist;hate crime;hate crimes
protests|Protests||protest;protests;protesters;demonstrators;demonstrations;rally against;riot;riots;unrest
abortion|Abortion||abortion;abortions;roe v. wade;abortion pill;mifepristone
lgbtq|LGBTQ||lgbtq;lgbt;transgender;same-sex marriage;gay rights;gender identity
racism|Racism||racism;racist;racial discrimination;racial justice
gender-equality|Gender Equality||gender equality;women's rights;gender pay gap;feminism
congress|US Congress|government|house republicans;house democrats;senate republicans;senate democrats;u.s. senate;us senate;senate;house of representatives;congressional;lawmakers;house speaker;filibuster
government-shutdown|Government Shutdown|government|government shutdown;shutdown deal
federal-budget|Budget|government|federal budget;budget deficit;national debt;debt ceiling;spending bill;budget cuts;austerity
taxes|Taxes|economy|tax;taxes;tax cuts;tax bill;income tax;taxpayers;irs
regulation|Regulation|government|regulators;regulator;regulations;antitrust;watchdog;deregulation
sanctions|Sanctions|diplomacy|sanctions;sanctioned;embargo
peace-talks|Peace Talks|diplomacy|peace talks;peace deal;peace plan;ceasefire talks;truce;peace agreement;negotiators
nuclear-weapons|Nuclear Weapons|defense|nuclear weapons;nuclear weapon;nuclear arsenal;nuclear warhead;nuclear program;nuclear programme;uranium enrichment;nuclear test
missiles|Missiles|defense|missile;missiles;ballistic missile;air defense;air defence;hypersonic
drones|Drones|defense|drone;drones;drone strike;drone strikes;unmanned aerial
airstrikes|Airstrikes|conflict|airstrike;airstrikes;air strike;air strikes;bombardment;shelling
hostages|Hostages|conflict|hostage;hostages
war-crimes|War Crimes|human-rights|war crimes;war crime;genocide;crimes against humanity
humanitarian-aid|Humanitarian Aid||humanitarian aid;humanitarian crisis;famine;aid convoy;aid workers;food aid;displaced people;malnutrition
navy|Navy|defense|navy;warship;warships;aircraft carrier;destroyer;submarine;submarines
air-force|Air Force|defense|air force;fighter jet;fighter jets;f-35;f-16;bomber
veterans|Veterans|defense|veterans;military veterans;veterans affairs
espionage|Espionage||espionage;spy;spies;spying;intelligence agency;intelligence agencies;mossad;mi6
coup|Coup|politics|coup;military junta;junta;coup attempt
disinformation|Disinformation||disinformation;misinformation;fake news;deepfake;deepfakes;conspiracy theory;conspiracy theories;propaganda
border-security|Border Security|migration|border security;border patrol;southern border;border wall;border crossing;border crossings
deportation|Deportation|migration|deportation;deportations;deported;immigration raid;immigration raids
citizenship|Citizenship|migration|citizenship;visas;h-1b;green card;asylum
oil|Oil|energy|oil prices;crude oil;crude;oil field;oil fields;oil production;brent;barrels;oil tanker;oil tankers;gasoline;gas prices;petrol
natural-gas|Natural Gas|energy|natural gas;lng;gas pipeline;gas supply
nuclear-energy|Nuclear Energy|energy|nuclear power;nuclear plant;nuclear energy;nuclear reactor;nuclear reactors;fusion energy;nuclear fusion
renewable-energy|Renewable Energy|energy|renewable energy;solar power;solar panels;wind power;wind farm;wind farms;offshore wind;clean energy
electricity|Electricity|energy|electricity;power grid;power outage;power outages;blackout;blackouts;electric grid;utility bills
coal|Coal|energy|coal;coal mine;coal-fired
mining|Mining||mining;miners;copper mine;gold mine;lithium;rare earths;rare earth;critical minerals
data-centers|Data Centers|technology|data center;data centers;data centre;data centres
semiconductors|Semiconductors|technology|semiconductor;semiconductors;chipmaker;chipmakers;chipmaking;microchips;ai chips;ai chip;gpu;gpus
robotics|Robotics|technology|robot;robots;robotics;humanoid robot;humanoid robots
quantum-computing|Quantum Computing|technology|quantum computing;quantum computer;quantum computers
smartphones|Smartphones|consumer-technology|smartphone;smartphones;iphone;iphones;android phone;pixel phone;galaxy phone;foldable phone
wearables|Wearables|consumer-technology|smartwatch;smartwatches;smart glasses;apple watch;fitness tracker;wearables;earbuds;headphones
virtual-reality|Virtual Reality|technology|virtual reality;augmented reality;mixed reality;vr headset
software|Software|technology|software;app store;mobile app;operating system;open source;open-source;software update;software developers;app developers;software engineers;github
chatbots|Chatbots|ai|chatbot;chatbots;chatgpt;claude ai;gemini ai;large language model;large language models;generative ai;ai agents
social-media|Social Media|technology|social media;instagram;facebook;snapchat;youtube;influencer;influencers
telecom|Telecom|technology|telecom;telecoms;broadband;5g;satellite internet;wireless carrier
video-games|Video Games||video game;video games;gaming;playstation;xbox;nintendo switch;esports;steam deck;gamers;game developer
cars|Cars||car;cars;automaker;automakers;carmaker;carmakers;auto industry;suv;pickup truck;vehicle recall
electric-vehicles|Electric Vehicles|cars|electric vehicle;electric vehicles;electric car;electric cars;ev;evs;ev charging
self-driving|Self-Driving Cars|cars|self-driving;self driving;robotaxi;robotaxis;autonomous vehicle;autonomous vehicles;driverless
batteries|Batteries|technology|battery technology;lithium-ion;solid-state battery;battery plant;battery storage
airlines|Airlines|transportation|airline;airlines;airport;airports;flight cancellations;flights;air travel;plane crash;passenger jet;air traffic control
rail|Rail|transportation|train derailment;high-speed rail;amtrak;subway;metro line;railroad;passenger train;commuter trains;train crash;bullet train
shipping|Shipping|transportation|cargo ship;container ship;shipping industry;shipping company;tanker;freight;supply chain;supply chains;seaport;seaports;container port
road-safety|Road Safety|transportation|car crash;highway crash;traffic deaths;traffic accident;bus crash;pedestrian killed;hit-and-run
cryptocurrency|Cryptocurrency|finance|cryptocurrency;cryptocurrencies;crypto;bitcoin;ethereum;stablecoin;stablecoins;blockchain;solana;xrp;dogecoin;crypto exchange;digital assets
earnings|Earnings|business|earnings;quarterly results;quarterly profit;quarterly earnings;revenue growth;profit warning
mergers|Mergers and Acquisitions|business|merger;mergers;acquisition;acquisitions;takeover;takeover bid;buyout
ipo|IPO|markets|ipo;initial public offering;goes public
bonds|Bonds|markets|treasury yields;bond yields;bond market;treasuries;government bonds
stocks|Stocks|markets|s&p 500;nasdaq;dow jones;shares fell;shares rose;shares jumped;stock price;stock futures;shareholders;stock rally;share price;shares of
gold|Gold|markets|gold price;gold prices;price of gold;bullion;silver prices
startups|Startups|business|startup;startups;venture capital;series a;series b;unicorn startup
private-equity|Private Equity|finance|private equity;hedge fund;hedge funds;private credit
bankruptcy|Bankruptcy|business|bankruptcy;chapter 11;insolvency;files for bankruptcy
retail|Retail|business|retailer;retailers;retail sales;holiday shopping;black friday;shoppers;supermarket;supermarkets;grocery;groceries;e-commerce
product-recalls|Product Recalls||recalled;product recall;recall of;recall over;recall notice;food recall;recall affects;issues recall;safety recall
personal-finance|Personal Finance|finance|retirement;401(k);savings account;social security;pension;pensions;student loans;student loan;credit card;credit cards;credit score
wealth|Wealth||billionaire;billionaires;net worth;wealth tax;inequality;income inequality
recession|Recession|economy|recession;economic slowdown;gdp;economic growth
agriculture|Agriculture||agriculture;farmers;farming;crops;harvest;livestock;soybeans;fertilizer
food|Food||recipe;recipes;chef;chefs;cuisine;restaurant;restaurants;cooking;michelin
alcohol|Alcohol||alcohol;wine;beer;whiskey;whisky;brewery
tobacco|Tobacco|health|tobacco;vaping;vapes;cigarettes;nicotine;smoking
cannabis|Cannabis||cannabis;marijuana
medicine|Medicine|health|clinical trial;clinical trials;patients;treatment for;drugmaker;new drug;surgery;surgeons;gene therapy
hospitals|Hospitals|health|hospital;hospitals;emergency room;nurses;doctors
health-insurance|Health Insurance|health|health insurance;medicare;medicaid;obamacare;affordable care act;health care costs
vaccines|Vaccines|health|vaccine;vaccines;vaccination;vaccinations;immunization
infectious-disease|Infectious Disease|health|outbreak;measles;bird flu;h5n1;covid;covid-19;coronavirus;flu season;influenza;ebola;cholera;mpox;malaria;tuberculosis;polio;hiv;dengue;norovirus;virus
cancer|Cancer|health|cancer;cancers;chemotherapy;tumor;tumors;leukemia;oncology
heart-health|Heart Health|health|heart disease;heart attack;heart failure;cardiovascular;blood pressure;cholesterol;stroke risk
diabetes|Diabetes|health|diabetes;insulin;blood sugar
weight-loss|Weight Loss|health|weight loss;weight-loss;obesity;ozempic;wegovy;glp-1;zepbound;mounjaro
mental-health|Mental Health|health|mental health;depression;anxiety;suicide;psychologist;burnout;loneliness;psychotherapy;therapists;mental illness
brain|Brain|health|alzheimer's;alzheimer’s;dementia;parkinson's;parkinson’s;neuroscience;brain health;brain cells;autism;adhd
nutrition|Nutrition|health|nutrition;diet;diets;dietitian;high-protein;protein intake;ultra-processed;ultraprocessed;supplements;vitamin;vitamins;calories
sleep|Sleep|health|sleep;insomnia;sleep apnea
aging|Aging|health|aging;ageing;longevity;older adults;life expectancy
pregnancy|Pregnancy|health|pregnancy;pregnant;childbirth;fertility;ivf;birth rate;maternal
parenting|Parenting||parenting;toddler;toddlers;newborn;child care;childcare
running|Running|fitness|marathon;half marathon;runners;ultramarathon
genetics|Genetics|science|genetics;genetic;dna;genome;crispr;gene editing
biology|Biology|science|biology;biologists;species;evolution;microbiome
physics|Physics|science|physics;physicists;particle physics;dark matter;gravitational waves
archaeology|Archaeology|science|archaeology;archaeologists;archaeological;ancient tomb;excavation;fossil;fossils;dinosaur;dinosaurs;paleontologists
oceans|Oceans|environment|ocean;oceans;coral reef;coral reefs;marine life;sea level;whales;sharks;shark attack
wildlife|Wildlife|environment|wildlife;endangered species;bears;wolves;elephants;poaching;biodiversity
pets|Pets||pets;puppy;puppies;kitten;kittens;dog owners;cat owners;veterinarian
pollution|Pollution|environment|pollution;air quality;microplastics;pfas;forever chemicals;toxic waste;smog;plastic waste
emissions|Emissions|climate|emissions;carbon dioxide;greenhouse gas;greenhouse gases;methane;net zero;global warming;paris agreement
water|Water|environment|drinking water;water supply;drought;droughts;reservoir;water shortage;groundwater
weather|Weather||severe weather;weather forecast;weather service;cold weather;hot weather;weather alert;snowstorm;blizzard;winter storm;thunderstorms;heavy rain;freezing temperatures;arctic blast;snowfall
hurricanes|Hurricanes|extreme-weather|hurricane;tropical storm;typhoon;cyclone
wildfires|Wildfires|extreme-weather|wildfire;wildfires;bushfire;bushfires
floods|Floods|extreme-weather|flood;floods;flooding;flash flood;flash floods
earthquakes|Earthquakes|natural-disasters|earthquake;earthquakes;aftershock;aftershocks;tsunami
volcanoes|Volcanoes|natural-disasters|volcano;volcanoes;volcanic eruption;lava
fires|Fires|public-safety|house fire;apartment fire;firefighters;massive fire;deadly fire;warehouse fire;fire engulfs;fire kills;building fire
search-and-rescue|Search and Rescue|public-safety|search and rescue;rescuers;rescue operation;rescue crews;missing person;went missing
universities|Universities|education|university;universities;college students;tuition;yale;stanford;princeton;college campus;college campuses
schools|Schools|education|school;schools;teachers;students;classroom;school board;school district
film|Film|culture|film;films;movie;movies;box office;filmmaker;screenplay;biopic;film festival;oscars;academy awards;sundance;blockbuster;documentary;sequel;prequel;trailer;sci-fi film;moviegoers
television|Television|culture|tv show;tv series;television;sitcom;season finale;reality tv;miniseries;showrunner;emmys;emmy;new season;tv series finale;season 2;season 3;showrunners
streaming|Streaming|culture|streaming service;streaming services;hulu;prime video;hbo max;peacock
music|Music|culture|music;album;albums;singer;songwriter;concert;concerts;rapper;k-pop;grammys;grammy;billboard;world tour;pop star;rock band;punk band;singer-songwriter;debut album;spotify wrapped
books|Books|culture|novel;novelist;memoir;bestseller;book review;bookstore;publishing house;new book;authors;author of
art|Art|culture|art exhibition;artist;artists;museum;museums;gallery;painting;paintings;sculpture;photography
theater|Theater|culture|broadway;theater;theatre;musical;playwright;opera;ballet
fashion|Fashion|culture|fashion;fashion week;designer;runway;couture;red carpet;outfit;outfits;streetwear
beauty|Beauty||skincare;skin care;makeup;cosmetics;hair care;sunscreen
celebrities|Celebrities|culture|celebrity;celebrities;paparazzi;actor;actress;hollywood
royal-family|British Royal Family|culture|king charles;prince william;prince harry;meghan markle;kate middleton;princess of wales;buckingham palace;british royal family;british royals;meghan and harry
comedy|Comedy|culture|comedian;comedians;stand-up;late-night;saturday night live;comedy
podcasts|Podcasts|culture|podcast;podcasts;podcaster
journalism|Journalism||journalism;journalist;journalists;newsroom;newspaper;reporter
travel|Travel||travel;tourism;tourists;tourist;hotel;hotels;cruise ship;cruise;vacation;resort;passport
gardening|Gardening||gardening;garden;gardeners;houseplants
home|Home||home decor;interior design;home improvement;renovation;furniture;home decorating;air purifier;robot vacuum;robot vacuums;kitchen appliances
architecture|Architecture|culture|architecture;architect;architects;skyscraper
history|History||historian;historians;world war ii;world war i;civil war;holocaust;cold war
christmas|Christmas||christmas;santa claus;santa
new-year|New Year||new year's eve;new year’s eve;new year's day;new year's resolutions
thanksgiving|Thanksgiving|
halloween|Halloween|
hanukkah|Hanukkah|religion
ramadan|Ramadan|religion|ramadan;eid al-fitr;eid al-adha
catholic-church|Catholic Church|religion|catholic church;pope;cardinals;bishops;archbishop
islam|Islam|religion|islam;muslim;muslims
christianity|Christianity|religion|christians;christianity;evangelical;evangelicals;christian faith;christian nationalism;christian nationalist
judaism|Judaism|religion|jewish;judaism;jews;rabbi
lottery|Lottery||lottery;powerball;mega millions;jackpot
astrology|Astrology||horoscope;horoscopes;zodiac
puzzles|Puzzles||wordle;crossword;nyt connections;nyt strands;sudoku
prediction-markets|Prediction Markets|finance|prediction market;prediction markets;polymarket;kalshi
infrastructure|Infrastructure||infrastructure;bridge collapse;construction project;hydropower dam;dam collapse;dams
urban-planning|Cities||mayor;city council;city officials
ukraine-war|Ukraine War|conflict|ukraine war;war in ukraine;russia-ukraine war;russian invasion;russia's invasion of ukraine
gaza-war|Gaza War|conflict|gaza war;war in gaza;israel-hamas war;gaza ceasefire
state-of-emergency|State of Emergency|public-safety|state of emergency;evacuation;evacuations;evacuated
constitution|Constitution|law-justice|constitution;constitutional;constitutional amendment;impeachment;executive order;executive orders
redistricting|Redistricting|elections|redistricting;gerrymandering;congressional map
polls|Polls|elections|poll finds;opinion poll;opinion polls;approval rating;approval ratings;new poll
campaigns|Campaigns|elections|campaign trail;midterms;midterm elections;primary election;presidential campaign;presidential race;governor's race;senate race;congressional candidate;presidential candidate;senate candidate;gubernatorial
marine-corps|Marine Corps|defense|marine corps;u.s. marines
army|Army|defense|army;soldiers;troops;national guard
volleyball|Volleyball|sports
swimming|Swimming|sports|swimming;swimmer;diving championships
cycling|Cycling|sports|cycling;tour de france;cyclist;cyclists
track-and-field|Track and Field|sports|track and field;sprinter;world athletics
skiing|Skiing|sports|skiing;alpine ski;ski resort;snowboarding;skier
figure-skating|Figure Skating|sports|figure skating;figure skater
gymnastics|Gymnastics|sports|gymnastics;gymnast
wrestling|Wrestling|combat-sports|wrestling;wrestlemania
horse-racing|Horse Racing|sports|horse racing;kentucky derby;breeders' cup
college-basketball|College Basketball|basketball|college basketball;march madness;ncaa tournament
college-sports|College Sports|sports|ncaa;transfer portal;big ten;acc;big 12
nfl-draft|NFL Draft|american-football
transfers|Transfers|soccer|transfer window;transfer fee;transfer news
world-cup|World Cup|soccer|world cup
serie-a|Serie A|soccer
bundesliga|Bundesliga|soccer
mls|MLS|soccer|major league soccer
coaching|Coaching|sports|head coach;coaching search;fired coach
chess|Chess|sports|chess;grandmaster
shopping-deals|Shopping Deals||best deals;holiday sale;winter sale;holiday deals;lowest price;discount;discounts;gift guide;gift ideas;last-minute gifts;stocking stuffers;coupon;prime day;cyber monday
exports|Exports and Imports|international-trade|exports;export-control;export control;trade deal;trade deals;trade talks;trade deficit
vulnerabilities|Software Flaws|cybersecurity|vulnerability;vulnerabilities;zero-day;zero day;zero-days;patch tuesday;remote code execution;privilege escalation;cve
malware|Malware|cybersecurity|malware;spyware;botnet;infostealer;trojan;backdoor;ransomware gang
data-breaches|Data Breaches|cybersecurity|data breach;data breaches;data leak;leaked data;stolen data;data theft
phishing|Phishing|cybersecurity|phishing;spoofed;credential theft;social engineering
android|Android|technology|android
linux|Linux|software|linux;ubuntu;debian
windows|Windows|software|microsoft windows;windows 11;windows 10;windows server
online-safety|Child Online Safety|technology|child safety;teen safety;age verification;kids online;kids' privacy;teen accounts
cameras|Cameras|consumer-technology|action camera;mirrorless;camera lens;dash cam;security camera;security cameras;360 camera
home-electronics|TVs and Audio|consumer-technology|oled tv;oled tvs;qd-oled;soundbar;home theater;4k tv;smart tv;smart tvs
hall-of-fame|Hall of Fame|sports|hall of fame
sports-schedules|Sports Schedules|sports|tv channel;tv channels;kickoff time;kickoff times;tip-off time
sports-rankings|Power Rankings|sports|power rankings
bowl-games|Bowl Games|college-football|bowl game;bowl games;cotton bowl;sugar bowl;rose bowl;orange bowl;peach bowl;fiesta bowl;bowl season
free-agents|Free Agents|sports|free agent;free agents;free-agent
wnba|WNBA|basketball|wnba
coffee|Coffee||coffee;espresso
toys|Toys||toys;toy maker;lego
hunger|Hunger|humanitarian-aid|hunger;food insecurity;starvation
children|Children||children's rights;child poverty;child labor;violence against children
menopause|Women's Health|health|menopause;women's health;endometriosis;breast cancer
exercise|Exercise|fitness|strength training;cardio;physical activity;diet and exercise;exercise routine;exercises for;aerobic exercise
ancient-history|Ancient History|science|000-year-old;million-year-old;million years ago;ancient humans;ancient egypt;ancient dna;ancient rome;neanderthal;neanderthals;bronze age;prehistoric
math|Mathematics|science|mathematics;mathematician;mathematicians;math problem
chemistry|Chemistry|science|chemistry;chemists
ozone|Ozone Layer|environment|ozone hole;ozone layer
el-nino|El Niño|climate|el nino;el niño;la nina;la niña
space-missions|Space Missions|space|mars rover;asteroid;asteroids;comet;james webb;starship;artemis;lunar lander;satellite launch
soccer-awards|Ballon d'Or|soccer|ballon d'or;ballon d’or
rent|Rent|housing|renters;rents;landlord;landlords;rental market;rent control
home-sales|Home Sales|housing|home sales;homebuyers;homebuyer;house prices;first-time buyers
consumer-spending|Consumer Spending|economy|consumer confidence;consumer spending;consumer sentiment
jobs|Jobs|employment|job cuts;jobless claims;hiring;job seekers;job market`;

/** An organization has no parent here: Memory keeps the subject beside it (NFL and American Football). */
const ORGANIZATIONS = `
who|World Health Organization||world health organization
unicef|UNICEF||unicef
imf|IMF||international monetary fund;imf
world-bank|World Bank||world bank
wto|WTO||world trade organization;wto
opec|OPEC||opec;opec+
brics|BRICS||brics
g7|G7||g7;group of seven
g20|G20||g20;group of 20
african-union|African Union||african union
asean|ASEAN||asean
european-commission|European Commission||european commission
european-parliament|European Parliament|
iaea|IAEA||iaea;international atomic energy agency
unesco|UNESCO||unesco
red-cross|Red Cross||red cross;red crescent
icc|International Criminal Court||international criminal court
interpol|Interpol||interpol
federal-reserve|Federal Reserve||federal reserve;the fed;fed chair
ecb|European Central Bank||european central bank;ecb
bank-of-england|Bank of England|
bank-of-japan|Bank of Japan|
fbi|FBI||fbi;federal bureau of investigation
cia|CIA||cia;central intelligence agency
nsa|NSA||national security agency
pentagon|Pentagon||pentagon;department of war;defense department;department of defense
state-department|State Department||state department
justice-department|Justice Department||justice department;department of justice;doj
homeland-security|Homeland Security||homeland security;dhs
ice|ICE||immigration and customs enforcement;ice agents;ice detention
supreme-court|Supreme Court||supreme court;scotus
epa|EPA||environmental protection agency;epa
fda|FDA||fda;food and drug administration
cdc|CDC||cdc;centers for disease control
nih|NIH||national institutes of health;nih
faa|FAA||faa;federal aviation administration
ftc|FTC||ftc;federal trade commission
sec-agency|SEC (regulator)||securities and exchange commission
fcc|FCC||fcc;federal communications commission
fema|FEMA||fema
nhtsa|NHTSA||nhtsa
nasa|NASA||nasa
esa|European Space Agency||european space agency
hamas|Hamas||hamas
hezbollah|Hezbollah||hezbollah;hizbollah
islamic-state|Islamic State||islamic state;isis
al-qaeda|Al-Qaeda||al-qaeda;al qaeda
taliban|Taliban||taliban
boko-haram|Boko Haram||boko haram
irgc|Revolutionary Guard||irgc;revolutionary guard;revolutionary guards
idf|Israel Defense Forces||israel defense forces;israeli military;israeli army
republican-party|Republican Party||republican party;gop
democratic-party|Democratic Party||democratic party
labour-party|Labour Party||labour party;labour government
conservative-party|Conservative Party||conservative party;tories
reform-uk|Reform UK||reform uk
afd|AfD||alternative for germany;afd
bjp|BJP||bjp;bharatiya janata party
harvard|Harvard University||harvard
bbc|BBC||bbc
nfl|NFL||nfl
nba|NBA||nba
mlb|MLB||mlb
nhl|NHL||nhl
fifa|FIFA||fifa
uefa|UEFA||uefa
ufc|UFC||ufc
wwe|WWE||wwe`;

const COMPANIES = `
apple|Apple||apple inc;apple's;apple’s;apple ceo;apple tv+;apple intelligence;iphone maker;iphone;ipad;macbook;apple
microsoft|Microsoft||microsoft;windows 11
google|Google||google;alphabet inc;google's
amazon|Amazon||amazon;amazon's;aws;amazon web services
meta|Meta||meta platforms;meta's;whatsapp
nvidia|Nvidia||nvidia
tesla|Tesla||tesla;tesla's
spacex|SpaceX||spacex;starship rocket;starlink
openai|OpenAI||openai
xai|xAI||xai;grok
deepseek|DeepSeek||deepseek
mistral|Mistral AI||mistral ai
netflix|Netflix||netflix
disney|Disney||disney;walt disney;disney+
warner-bros|Warner Bros. Discovery||warner bros;warner bros.;warner bros. discovery
paramount|Paramount||paramount skydance;paramount+;paramount global
sony|Sony||sony
nintendo|Nintendo||nintendo
samsung|Samsung||samsung
huawei|Huawei||huawei
xiaomi|Xiaomi||xiaomi
tsmc|TSMC||tsmc;taiwan semiconductor
intel|Intel||intel corp;intel ceo;intel stock;intel shares;intel foundry;intel chips;intel core
amd|AMD||amd;advanced micro devices
qualcomm|Qualcomm||qualcomm
broadcom|Broadcom||broadcom
micron|Micron||micron;micron technology
asml|ASML||asml
arm-holdings|Arm||arm holdings
ibm|IBM||ibm
oracle|Oracle||oracle corp;oracle stock;oracle shares;oracle cloud;larry ellison
salesforce|Salesforce||salesforce
adobe|Adobe||adobe
cisco|Cisco||cisco
dell|Dell||dell technologies;dell xps
hp|HP||hp inc;hewlett packard;hewlett-packard
uber|Uber||uber
lyft|Lyft||lyft
airbnb|Airbnb||airbnb
spotify|Spotify||spotify
tiktok|TikTok||tiktok;bytedance
x-company|X (Twitter)||twitter;formerly twitter
reddit|Reddit||reddit
discord|Discord||discord app;discord's
roblox|Roblox||roblox
coinbase|Coinbase||coinbase
binance|Binance||binance
robinhood|Robinhood||robinhood markets;robinhood shares
paypal|PayPal||paypal;venmo
visa-inc|Visa Inc.||visa inc
mastercard|Mastercard||mastercard
jpmorgan|JPMorgan Chase||jpmorgan;jp morgan;jpmorgan chase
goldman-sachs|Goldman Sachs||goldman sachs
morgan-stanley|Morgan Stanley||morgan stanley
bank-of-america|Bank of America||bank of america
citigroup|Citigroup||citigroup;citibank
wells-fargo|Wells Fargo||wells fargo
blackrock|BlackRock||blackrock
berkshire-hathaway|Berkshire Hathaway||berkshire hathaway
hsbc|HSBC||hsbc
boeing|Boeing||boeing
airbus|Airbus||airbus
delta-air-lines|Delta Air Lines||delta air lines;delta airlines
united-airlines|United Airlines||united airlines
american-airlines|American Airlines||american airlines
southwest-airlines|Southwest Airlines||southwest airlines
fedex|FedEx||fedex
ups|UPS||united parcel service
walmart|Walmart||walmart
costco|Costco||costco
target-corp|Target||target corp;target stores;target ceo
home-depot|Home Depot||home depot
ikea|IKEA||ikea
nike|Nike||nike
adidas|Adidas||adidas
lululemon|Lululemon||lululemon
starbucks|Starbucks||starbucks
mcdonalds|McDonald's||mcdonald's;mcdonald’s;mcdonalds
coca-cola|Coca-Cola||coca-cola;coca cola
pepsico|PepsiCo||pepsico;pepsi
nestle|Nestlé||nestle;nestlé
ford|Ford||ford motor;ford recall;ford recalls;ford f-150;ford mustang;ford ceo
general-motors|General Motors||general motors;gm;chevrolet;cadillac
stellantis|Stellantis||stellantis;jeep;chrysler
toyota|Toyota||toyota;lexus
honda|Honda||honda
nissan|Nissan||nissan
hyundai|Hyundai||hyundai;kia
volkswagen|Volkswagen||volkswagen;audi;porsche
bmw|BMW||bmw
mercedes-benz|Mercedes-Benz||mercedes-benz
ferrari|Ferrari||ferrari
byd|BYD||byd
rivian|Rivian||rivian
waymo|Waymo||waymo
pfizer|Pfizer||pfizer
moderna|Moderna||moderna
merck|Merck||merck
johnson-and-johnson|Johnson & Johnson||johnson & johnson
eli-lilly|Eli Lilly||eli lilly
novo-nordisk|Novo Nordisk||novo nordisk
astrazeneca|AstraZeneca||astrazeneca
unitedhealth|UnitedHealth||unitedhealth;unitedhealthcare
cvs|CVS||cvs health;cvs pharmacy
exxonmobil|ExxonMobil||exxonmobil;exxon mobil;exxon
chevron|Chevron||chevron corp;chevron's;chevron
shell|Shell||shell plc;royal dutch shell
bp|BP||bp
totalenergies|TotalEnergies||totalenergies
aramco|Saudi Aramco||aramco;saudi aramco
alibaba|Alibaba||alibaba
tencent|Tencent||tencent
baidu|Baidu||baidu
softbank|SoftBank||softbank
foxconn|Foxconn||foxconn
blue-origin|Blue Origin||blue origin
lockheed-martin|Lockheed Martin||lockheed martin
northrop-grumman|Northrop Grumman||northrop grumman
raytheon|RTX||raytheon
rheinmetall|Rheinmetall||rheinmetall
bae-systems|BAE Systems||bae systems
verizon|Verizon||verizon
att|AT&T||at&t
t-mobile|T-Mobile||t-mobile
comcast|Comcast||comcast;nbcuniversal
fox-news|Fox News||fox news
cnn|CNN||cnn
new-york-times|New York Times||new york times
washington-post|Washington Post||washington post`;

/** Teams: the full name, and the short name where it means nothing else. */
const TEAMS = `
49ers|San Francisco 49ers||49ers
bears|Chicago Bears||chicago bears
bengals|Cincinnati Bengals||bengals
bills|Buffalo Bills||buffalo bills
broncos|Denver Broncos||broncos
browns|Cleveland Browns||cleveland browns
buccaneers|Tampa Bay Buccaneers||buccaneers
nfl-cardinals|Arizona Cardinals||arizona cardinals
chargers|Los Angeles Chargers||chargers
chiefs|Kansas City Chiefs||kansas city chiefs
colts|Indianapolis Colts||colts
commanders|Washington Commanders||washington commanders
cowboys|Dallas Cowboys||dallas cowboys
miami-dolphins|Miami Dolphins||miami dolphins
philadelphia-eagles|Philadelphia Eagles||philadelphia eagles
atlanta-falcons|Atlanta Falcons||atlanta falcons
ny-giants|New York Giants||new york giants
jaguars|Jacksonville Jaguars||jacksonville jaguars
ny-jets|New York Jets||new york jets
detroit-lions|Detroit Lions||detroit lions
packers|Green Bay Packers||packers
carolina-panthers|Carolina Panthers||carolina panthers
patriots|New England Patriots||new england patriots
raiders|Las Vegas Raiders||las vegas raiders
rams|Los Angeles Rams||los angeles rams
baltimore-ravens|Baltimore Ravens||baltimore ravens
saints|New Orleans Saints||new orleans saints
seahawks|Seattle Seahawks||seahawks
steelers|Pittsburgh Steelers||steelers
texans|Houston Texans||houston texans
tennessee-titans|Tennessee Titans||tennessee titans
vikings|Minnesota Vikings||minnesota vikings
76ers|Philadelphia 76ers||76ers;sixers
bucks|Milwaukee Bucks||milwaukee bucks
bulls|Chicago Bulls||chicago bulls
cavaliers|Cleveland Cavaliers||cavaliers
celtics|Boston Celtics||celtics
clippers|LA Clippers||clippers
grizzlies|Memphis Grizzlies||grizzlies
atlanta-hawks|Atlanta Hawks||atlanta hawks
miami-heat|Miami Heat||miami heat
hornets|Charlotte Hornets||charlotte hornets
utah-jazz|Utah Jazz||utah jazz
sacramento-kings|Sacramento Kings||sacramento kings
knicks|New York Knicks||knicks
lakers|Los Angeles Lakers||lakers
orlando-magic|Orlando Magic||orlando magic
mavericks|Dallas Mavericks||dallas mavericks
brooklyn-nets|Brooklyn Nets||brooklyn nets
denver-nuggets|Denver Nuggets||denver nuggets;nuggets
pacers|Indiana Pacers||pacers
pelicans|New Orleans Pelicans||new orleans pelicans
detroit-pistons|Detroit Pistons||pistons
raptors|Toronto Raptors||toronto raptors
houston-rockets|Houston Rockets||houston rockets
san-antonio-spurs|San Antonio Spurs||san antonio spurs
phoenix-suns|Phoenix Suns||phoenix suns
okc-thunder|Oklahoma City Thunder||oklahoma city thunder;okc thunder
timberwolves|Minnesota Timberwolves||timberwolves
trail-blazers|Portland Trail Blazers||trail blazers
golden-state-warriors|Golden State Warriors||golden state warriors
wizards|Washington Wizards||washington wizards
indiana-fever|Indiana Fever||indiana fever
las-vegas-aces|Las Vegas Aces||las vegas aces
astros|Houston Astros||astros
atlanta-braves|Atlanta Braves||atlanta braves
brewers|Milwaukee Brewers||milwaukee brewers
stl-cardinals|St. Louis Cardinals||st. louis cardinals
cubs|Chicago Cubs||cubs
diamondbacks|Arizona Diamondbacks||diamondbacks
dodgers|Los Angeles Dodgers||dodgers
sf-giants|San Francisco Giants||san francisco giants
guardians|Cleveland Guardians||cleveland guardians
mariners|Seattle Mariners||seattle mariners
mets|New York Mets||mets
nationals|Washington Nationals||washington nationals
orioles|Baltimore Orioles||orioles
padres|San Diego Padres||padres
phillies|Philadelphia Phillies||phillies
pittsburgh-pirates|Pittsburgh Pirates||pittsburgh pirates
texas-rangers|Texas Rangers||texas rangers
red-sox|Boston Red Sox||red sox
detroit-tigers|Detroit Tigers||detroit tigers
minnesota-twins|Minnesota Twins||minnesota twins
white-sox|Chicago White Sox||white sox
yankees|New York Yankees||yankees
blue-jays|Toronto Blue Jays||blue jays
avalanche|Colorado Avalanche||colorado avalanche
bruins|Boston Bruins||boston bruins
canadiens|Montreal Canadiens||canadiens
canucks|Vancouver Canucks||canucks
golden-knights|Vegas Golden Knights||golden knights
islanders|New York Islanders||new york islanders
maple-leafs|Toronto Maple Leafs||maple leafs
oilers|Edmonton Oilers||oilers
florida-panthers|Florida Panthers||florida panthers
penguins|Pittsburgh Penguins||pittsburgh penguins
ny-rangers|New York Rangers||new york rangers
red-wings|Detroit Red Wings||red wings
tampa-bay-lightning|Tampa Bay Lightning||tampa bay lightning
arsenal|Arsenal||arsenal fc;arsenal's mikel arteta;mikel arteta;gunners
aston-villa|Aston Villa||aston villa
chelsea-fc|Chelsea||chelsea fc;stamford bridge
everton|Everton||everton
liverpool-fc|Liverpool FC||liverpool fc;anfield
manchester-city|Manchester City||manchester city;man city
manchester-united|Manchester United||manchester united;man united;man utd
newcastle-united|Newcastle United||newcastle united
tottenham|Tottenham||tottenham;tottenham hotspur
west-ham|West Ham||west ham
real-madrid|Real Madrid||real madrid
fc-barcelona|FC Barcelona||fc barcelona;barça;barca
atletico-madrid|Atlético Madrid||atletico madrid;atlético madrid
bayern-munich|Bayern Munich||bayern munich;bayern münchen
borussia-dortmund|Borussia Dortmund||borussia dortmund
juventus|Juventus||juventus
inter-milan|Inter Milan||inter milan
ac-milan|AC Milan||ac milan
napoli|Napoli||napoli
psg|Paris Saint-Germain||paris saint-germain;psg
celtic-fc|Celtic||celtic fc;celtic park
crowdstrike|CrowdStrike||crowdstrike
fortinet|Fortinet||fortinet
palo-alto-networks|Palo Alto Networks||palo alto networks
cloudflare|Cloudflare||cloudflare
servicenow|ServiceNow||servicenow
ivanti|Ivanti||ivanti
citrix|Citrix||citrix
vmware|VMware||vmware
github|GitHub||github`;

const PEOPLE = `
jd-vance|JD Vance||jd vance;j.d. vance;vance
joe-biden|Joe Biden||joe biden;biden
kamala-harris|Kamala Harris||kamala harris
barack-obama|Barack Obama||barack obama;obama
marco-rubio|Marco Rubio||marco rubio;rubio
pete-hegseth|Pete Hegseth||pete hegseth;hegseth
robert-f-kennedy-jr|Robert F. Kennedy Jr.||robert f. kennedy jr;rfk jr
kash-patel|Kash Patel||kash patel
pam-bondi|Pam Bondi||pam bondi;bondi's
kristi-noem|Kristi Noem||kristi noem;noem
scott-bessent|Scott Bessent||scott bessent;bessent
jerome-powell|Jerome Powell||jerome powell;powell's fed
mike-johnson|Mike Johnson||speaker mike johnson;house speaker mike johnson;speaker johnson
chuck-schumer|Chuck Schumer||chuck schumer;schumer
hakeem-jeffries|Hakeem Jeffries||hakeem jeffries
bernie-sanders|Bernie Sanders||bernie sanders
alexandria-ocasio-cortez|Alexandria Ocasio-Cortez||alexandria ocasio-cortez;ocasio-cortez
zohran-mamdani|Zohran Mamdani||zohran mamdani;mamdani
ron-desantis|Ron DeSantis||ron desantis;desantis
greg-abbott|Greg Abbott||greg abbott
vladimir-putin|Vladimir Putin||vladimir putin;putin
volodymyr-zelenskyy|Volodymyr Zelenskyy||volodymyr zelenskyy;volodymyr zelensky;zelenskyy;zelensky;zelenskiy
xi-jinping|Xi Jinping||xi jinping
narendra-modi|Narendra Modi||narendra modi;modi
benjamin-netanyahu|Benjamin Netanyahu||benjamin netanyahu;netanyahu
ali-khamenei|Ali Khamenei||ali khamenei;khamenei
recep-tayyip-erdogan|Recep Tayyip Erdoğan||recep tayyip erdogan;recep tayyip erdoğan;erdogan;erdoğan
emmanuel-macron|Emmanuel Macron||emmanuel macron;macron
keir-starmer|Keir Starmer||keir starmer;starmer
nigel-farage|Nigel Farage||nigel farage;farage
friedrich-merz|Friedrich Merz||friedrich merz;chancellor merz
giorgia-meloni|Giorgia Meloni||giorgia meloni;meloni
viktor-orban|Viktor Orbán||viktor orban;viktor orbán;orban;orbán
ursula-von-der-leyen|Ursula von der Leyen||ursula von der leyen;von der leyen
mark-carney|Mark Carney||mark carney;carney
claudia-sheinbaum|Claudia Sheinbaum||claudia sheinbaum;sheinbaum
javier-milei|Javier Milei||javier milei;milei
lula|Luiz Inácio Lula da Silva||luiz inacio lula da silva;luiz inácio lula da silva;lula da silva
nicolas-maduro|Nicolás Maduro||nicolas maduro;nicolás maduro;maduro
kim-jong-un|Kim Jong Un||kim jong un;kim jong-un
sanae-takaichi|Sanae Takaichi||sanae takaichi;takaichi
anthony-albanese|Anthony Albanese||anthony albanese;albanese
mohammed-bin-salman|Mohammed bin Salman||mohammed bin salman
ahmed-al-sharaa|Ahmed al-Sharaa||ahmed al-sharaa;al-sharaa
antonio-guterres|António Guterres||antonio guterres;antónio guterres;guterres
pope-leo|Pope Leo XIV||pope leo;pope leo xiv
elon-musk|Elon Musk||elon musk;musk
jeff-bezos|Jeff Bezos||jeff bezos;bezos
bill-gates|Bill Gates||bill gates
mark-zuckerberg|Mark Zuckerberg||mark zuckerberg;zuckerberg
sam-altman|Sam Altman||sam altman;altman
jensen-huang|Jensen Huang||jensen huang
tim-cook|Tim Cook||tim cook
warren-buffett|Warren Buffett||warren buffett;buffett
taylor-swift|Taylor Swift||taylor swift
beyonce|Beyoncé||beyonce;beyoncé
lebron-james|LeBron James||lebron james;lebron
stephen-curry|Stephen Curry||stephen curry;steph curry
patrick-mahomes|Patrick Mahomes||patrick mahomes;mahomes
shohei-ohtani|Shohei Ohtani||shohei ohtani;ohtani
lionel-messi|Lionel Messi||lionel messi;messi
cristiano-ronaldo|Cristiano Ronaldo||cristiano ronaldo;ronaldo
kylian-mbappe|Kylian Mbappé||kylian mbappe;kylian mbappé;mbappe;mbappé
caitlin-clark|Caitlin Clark||caitlin clark
king-charles|King Charles III||king charles;king charles iii
jeffrey-epstein|Jeffrey Epstein||jeffrey epstein;epstein`;

const read = (text: string, facet: ExtensionFacet, specificity: number, parent?: string): Line[] => text.trim().split('\n').map((line) => {
  const [id, label, parents = '', words = ''] = line.split('|');
  return { id, label, facet, specificity, parents: parents ? parents.split(';') : parent ? [parent] : [], aliases: words ? words.split(';') : [label] };
});
export const ARTICLE_CONCEPT_EXTENSION: readonly Line[] = [
  ...read(PLACES, 'place', 86), ...read(US_PLACES, 'place', 86, 'united-states'), ...read(SUBJECTS, 'subject', 62),
  ...read(ORGANIZATIONS, 'organization', 84), ...read(COMPANIES, 'company', 86), ...read(TEAMS, 'organization', 84), ...read(PEOPLE, 'person', 90),
];

/** Phrases in which the word does not mean the concept. */
export const EXTENSION_EXCLUSIONS: Readonly<Record<string, readonly string[]>> = {
  mining: ['bitcoin mining', 'crypto mining', 'data mining', 'cryptocurrency mining'], celebrities: ['threat actor', 'state actor', 'bad actor', 'non-state actor', 'cyber actor'], migration: ['quantum migration', 'cloud migration', 'data migration', 'bird migration', 'migration plans'],
  'shopping-deals': ['discount rate'], malware: ['trojan horse', 'usc trojans'], coffee: ['coffee table', 'coffee tables'], jobs: ['steve jobs'],
  turkey: ['thanksgiving turkey', 'roast turkey', 'ground turkey', 'wild turkey', 'turkey breast', 'turkey recipe', 'turkey recipes', 'turkey trot', 'turkey dinner', 'turkey sandwich', 'leftover turkey', 'turkey leftovers', 'smoked turkey', 'turkey leg', 'turkey day', 'whole turkey', 'fried turkey'],
  ireland: ['northern ireland', 'kyrie ireland'], chile: ['chile pepper', 'chile peppers', 'green chile', 'red chile', 'chile verde'],
  panama: ['panama city, florida', 'panama city beach', 'panama hat'], england: ['new england', 'bank of england'], wales: ['prince of wales', 'princess of wales', 'new south wales', 'jimmy wales'],
  'new-york': ['new york times', 'new york post', 'new york stock exchange', 'new york giants', 'new york jets', 'new york knicks', 'new york yankees', 'new york mets', 'new york rangers', 'new york magazine'], virginia: ['west virginia'], kansas: ['arkansas'], brooklyn: ['brooklyn beckham', 'brooklyn nets'], mississippi: ['mississippi river'],
  'republic-of-congo': ['democratic republic of the congo'], 'wall-street': ['wall street journal'],
  apple: ['apple pie', 'apple cider', 'apple orchard', 'big apple', 'fiona apple', 'apple sauce', 'apple crumble', 'apple juice'], amazon: ['amazon rainforest', 'amazon basin', 'amazon river', 'amazon jungle', 'amazon delta'],
  tesla: ['nikola tesla', 'tesla coil'], chevron: ['chevron pattern'],
  oil: ['olive oil', 'essential oil', 'coconut oil'], gold: ['gold medal', 'gold medals', 'gold glove', 'gold coast'], food: ['food aid'], cars: ['car crash', 'car bomb'], crime: ['crime drama', 'true crime'],
  murder: ['murder mystery', 'only murders in the building'], shootings: ['shooting guard', 'shooting star', 'shooting stars', 'free throw shooting', '3-point shooting', 'three-point shooting', 'photo shooting', 'shooting percentage'],
  police: ['fashion police'], prisons: ['prison break'], navy: ['navy blue', 'old navy', 'navy federal', 'navy midshipmen', 'army-navy game', 'army navy game'], army: ['salvation army', 'army-navy game', 'army navy game', 'army black knights'],
  coup: ['coup de grace', 'coup de grâce'], 'product-recalls': ['recall election', 'recall vote', 'recall effort', 'recall petition', 'total recall', 'recalls how', 'recalls the', 'recalls being', 'recalls his', 'recalls her', 'recalled that', 'recalled how', 'recalled the', 'recalled his', 'recalled her', 'recalled being'], stocks: ['angel investors'], schools: ['old school', 'old-school', 'high school football', 'high school basketball', 'school of thought', 'law school', 'medical school', 'business school'], music: ['face the music', 'band of', 'rubber band', 'resistance band', 'resistance bands', 'wedding band', 'band together'],
  film: ['film study'], television: ['new season of flu'], art: ['state of the art', 'art of the deal', 'scam artist', 'con artist', 'makeup artist'], fashion: ['old-fashioned', 'in similar fashion', 'in dramatic fashion', 'in dominant fashion'], travel: ['travel ban'], gardening: ['madison square garden', 'td garden', 'rose garden', 'beer garden', 'olive garden'], home: ['hell’s kitchen', "hell's kitchen", 'kitchen cabinet'], history: ['in franchise history'], christmas: ['christmas island'],
  weather: ['weather the storm', 'under the weather'], floods: ['flood of', 'floods of'], hurricanes: ['carolina hurricanes', 'miami hurricanes'], earthquakes: ['political earthquake', 'san jose earthquakes'], fires: ['explosion of', 'explosion in popularity', 'explosion in demand'],
  water: ['drought in goals', 'title drought', 'championship drought', 'playoff drought', 'scoring drought'], brain: ['brain drain'], 'infectious-disease': ['computer virus'], medicine: ['silent treatment for'],
  'mental-health': ['great depression', 'retail therapy', 'physical therapy', 'gene therapy', 'tropical depression'], nutrition: ['protein folding', 'protein structure'], pets: ['pet peeve'], wildlife: ['chicago bears', 'bears beat', 'da bears', 'minnesota timberwolves', 'care bears'],
  oceans: ['ocean city', 'frank ocean', "ocean's", 'san jose sharks', 'billy ocean'], cancer: ['cancer season', 'cancer horoscope', 'tropic of cancer'], software: ['property developers', 'real estate developers', 'game developers', 'housing developers'], congress: ['congressional medal', 'state senate'], espionage: ['spy kids', 'spy thriller', 'spy movie', 'spy x family'], 'urban-planning': ['john mayor'], citizenship: ['visa and mastercard'], shipping: ['free shipping', 'think tanker', 'in ports of'], christianity: ['christian dior', 'christian bale', 'christian mccaffrey', 'christian pulisic', 'christian louboutin', 'christian horner', 'christian yelich', 'christian eriksen', 'christian wood'],
  islam: ['makhachev', 'islam makhachev'], chess: ['chess club'], 'jd-vance': ['cyrus vance'], 'elon-musk': ['musk ox', 'musk oxen'], 'mark-carney': ['art carney', 'jay carney', 'reeve carney'], 'cristiano-ronaldo': ['ronaldo nazario', 'ronaldo nazário'], sydney: ['sydney sweeney'], houston: ['whitney houston', 'houston texans', 'houston astros', 'houston rockets'], dallas: ['dallas cowboys', 'dallas mavericks', 'dallas stars'],
  'joe-biden': ['hunter biden', 'jill biden', 'dr. jill biden'], 'barack-obama': ['michelle obama'], alcohol: ['alcohol wipes', 'rubbing alcohol'],
};

/** Words that mean the concept only in this spelling. */
export const EXTENSION_CASE_RULES: ReadonlyArray<readonly [string, 'all-caps' | 'capitalized']> = [
  ...['uae', 'drc', 'gop', 'who', 'imf', 'wto', 'ice', 'cia', 'fbi', 'ecb', 'epa', 'fda', 'cdc', 'nih', 'faa', 'ftc', 'fcc', 'fema', 'isis', 'afd', 'bjp', 'bp', 'gm', 'amd', 'ibm', 'aws', 'irs', 'hiv', 'lng', 'ev', 'ipo', 'gdp', 'ivf', 'dna', 'acc', 'doj', 'dhs', 'idf', 'byd', 'suv'].map((word) => [word, 'all-caps'] as const),
  ...['turkey', 'mali', 'oman', 'togo', 'chile', 'peru', 'malta', 'guinea', 'crete', 'bali', 'apple', 'amazon', 'meta', 'oracle', 'uber', 'shell', 'chevron', 'nike', 'adobe', 'cisco', 'reddit', 'twitter', 'jeep', 'visa', 'paramount', 'micron', 'discord', 'arm',
    'maine', 'riga', 'mobile', 'dallas', 'portland', 'manhattan', 'vance', 'musk', 'altman', 'carney', 'maduro', 'modi', 'grok', 'pentagon', 'taliban', 'pope', 'christian', 'christians', 'messi', 'lebron', 'santa', 'hollywood', 'broadway', 'senate', 'brent', 'steam', 'emmy', 'grammy', 'billboard', 'peacock', 'noem', 'orban', 'farage', 'milei', 'macau', 'jackpot'].map((word) => [word, 'capitalized'] as const),
];

/** Places that are team names inside a sports story, and people's roles that are ordinary words there. */
export const EXTENSION_SPORTS_HOMOGRAPHS: ReadonlySet<string> = new Set([
  ...read(US_PLACES, 'place', 86).map((line) => line.id), 'toronto', 'vancouver', 'montreal', 'ottawa', 'alberta', 'milan', 'barcelona', 'madrid', 'munich',
  'schools', 'universities', 'missiles', 'navy', 'army', 'air-force', 'wildlife', 'oceans', 'gold', 'crime', 'mining', 'weather', 'music', 'film', 'history', 'home', 'drones', 'trials', 'earnings', 'shootings', 'agriculture', 'food', 'brain', 'general-motors', 'jobs', 'malware', 'windows', 'ancient-history', 'mergers', 'stocks', 'exports', 'fires',
]);
