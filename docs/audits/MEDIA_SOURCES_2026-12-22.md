# News sources, video channels and radio stations, read on 2026-12-22

Each one was read through the app’s own functions, under the app’s own name, at most six at a time and one at a time per site. A site that answered 401, 402, 403 or 429 was not asked again in that run. `scripts/checkMediaSources.ts` repeats the check and `scripts/writeMediaSourceReport.ts` writes this file.

| | Checked | Answers | Does not |
| --- | ---: | ---: | --- |
| News sources | 636 | 541 | 38 refuses the app, 26 offers no public feed, 12 no answer in time, 5 site not found, 5 asks to wait, 4 wrong certificate, 2 address gone, 1 fault at the publisher, 1 connection refused, 1 cannot be read |
| Newest article of each | 541 | 468 with text | 33 refuses the app, 16 text only for subscribers or in a browser, 16 asks other programs to pay, 4 no answer, 2 asks to wait, 2 page gone |
| Video channels | 34 | 29 | 5 fault at the publisher |
| Radio stations | 67 | 65 | 1 refuses the app, 1 wrong certificate |

A source marked “asleep” offered nothing when it was last looked at by hand. No page asks it; the background collector looks once in 30 days. A source that fails for another reason is asked again with growing waits.

## Video channels

“May play here” is what the video site answers about playing the newest video inside another app. The check did not play it.

| Channel | Public feed | Newest | May play here |
| --- | --- | --- | --- |
| ABC News | answers at try 2, 15 videos | 2026-12-22 | yes |
| Al Jazeera English | answers, 15 videos | 2026-12-22 | yes |
| Associated Press | answers at try 3, 15 videos | 2026-12-22 | yes |
| BBC News | answers, 15 videos | 2026-12-22 | yes |
| Black Hat | answers, 15 videos | 2026-12-21 | yes |
| Bloomberg Tech | answers, 15 videos | 2026-12-21 | yes |
| Bloomberg Television | answers, 15 videos | 2026-12-22 | yes |
| C-SPAN | answers, 15 videos | 2026-12-22 | yes |
| CBS News | answers at try 3, 15 videos | 2026-12-21 | yes |
| CNBC | answers, 15 videos | 2026-12-21 | yes |
| CNBC Television | answers at try 3, 15 videos | 2026-12-22 | yes |
| DEF CON | fault at the publisher (HTTP 503); the last kept videos stay |  | not known |
| DW News | answers, 15 videos | 2026-12-22 | yes |
| ESPN | fault at the publisher (HTTP 503); the last kept videos stay |  | not known |
| Financial Times | answers, 15 videos | 2026-12-21 | yes |
| Fox News | answers at try 3, 15 videos | 2026-12-22 | yes |
| FRANCE 24 English | answers at try 2, 15 videos | 2026-12-21 | yes |
| GB News | answers, 15 videos | 2026-12-22 | yes |
| John Hammond | answers at try 2, 15 videos | 2026-12-20 | yes |
| LiveNOW from FOX | fault at the publisher (HTTP 503); the last kept videos stay |  | not known |
| Marques Brownlee | answers, 15 videos | 2026-12-21 | yes |
| NBA | answers, 15 videos | 2026-12-22 | yes |
| NBC News | answers at try 2, 15 videos | 2026-12-22 | yes |
| NetworkChuck | answers at try 4, 15 videos | 2026-12-21 | yes |
| Newsmax | fault at the publisher (HTTP 503); the last kept videos stay |  | not known |
| NewsNation | fault at the publisher (HTTP 503); the last kept videos stay |  | not known |
| NFL | answers, 15 videos | 2026-12-22 | yes |
| PBS NewsHour | answers at try 3, 15 videos | 2026-12-22 | yes |
| Reuters | answers at try 2, 15 videos | 2026-12-22 | yes |
| Sky News | answers at try 4, 15 videos | 2026-12-22 | yes |
| TechCrunch | answers, 15 videos | 2026-12-03 | yes |
| The Verge | answers at try 4, 15 videos | 2026-12-21 | yes |
| The Wall Street Journal | answers, 15 videos | 2026-12-21 | yes |
| Yahoo Finance | answers at try 4, 15 videos | 2026-12-22 | yes |

## Radio stations

The check read the first bytes of each stream. It did not listen to it in the app.

| Station | List | Stream |
| --- | --- | --- |
| ????? ????? (???????) | technology | sends sound (audio/aac) |
| # 70s 80s 90s RdMix Network | talk | sends sound (audio/mpeg) |
| # TOP 100 DJ CHARTS - DJ REMIX & CHARTS RADIO @ TikTok Charts, Electronic Music, EDM, House, Deep House, Dance Music, Techno & Hypertechno, Top40, Latin Charts, Reggaeton, Urban, HipHop, Club & Party Radio - & LIVE DJ SETS | technology | sends sound (audio/mpeg) |
| 93 Radio — Learn: Tech | technology | sends sound (audio/aac) |
| 98.4 베르디 뉴스 - VERTHI News Seoul | science | sends sound (audio/aac) |
| Adom Fm | sports | sends sound (audio/mpeg) |
| Agoo 96.9 FM | business | sends sound (audio/mpeg) |
| Ai Radio TAIWAN 台灣AI電台 | science | sends sound (audio/aac) |
| AIthropology Lab FM | technology | sends sound (audio/mpeg) |
| Al Jazeera - English | sports | sends sound (application/vnd.apple.mpegurl, HLS) |
| All India Radio News 24X7 | talk | sends sound (application/vnd.apple.mpegurl, HLS) |
| BandNews FM | sports | sends sound (audio/aacp) |
| bandnews fm sp | talk | sends sound (application/vnd.apple.mpegurl, HLS) |
| BBC Radio 5 Live (UK) | sports | sends sound (application/x-mpegurl, HLS) |
| BFM.ru | business | sends sound (audio/mpeg) |
| Bloomberg 960 | business | sends sound (audio/aac) |
| Bloomberg 99.1/105.7 HD2 | business | sends sound (audio/aacp) |
| Bloomberg AM 1130 WBBR New York, NY | business | sends sound (audio/aacp) |
| Bloomberg Radio Boston | talk | sends sound (audio/aacp) |
| BNR Nieuwsradio | business | sends sound (audio/mpeg) |
| BR24 | news | sends sound (audio/mpeg) |
| Cadena SER - Radio Zamora | politics | sends sound (audio/mpeg) |
| Caracol Radio (Bogotá) - 100.9 FM / 810 AM - HJGL / HJCY - PRISA Radio - Bogotá, Colombia | talk | sends sound (audio/aacp) |
| CCTV-9纪录伴音 | science | sends sound (application/x-mpegURL, HLS) |
| Citi FM | sports | sends sound (audio/mpeg) |
| Cleveland Browns Radio Network | sports | sends sound (audio/mpeg) |
| Defend Intelligence | science | sends sound (audio/mpeg) |
| Deutschlandfunk / DLF / AAC 192k | news | sends sound (audio/aac) |
| Dublin Digital Radio | politics | sends sound (audio/mpeg) |
| esRadio Asturias | sports | sends sound (audio/mpeg) |
| Fox News Radio | news | sends sound (audio/aacp) |
| France Inter | talk | sends sound (audio/aac) |
| Joy Fm | sports | sends sound (audio/mpeg) |
| KEXP | talk | sends sound (audio/aac) |
| Kyebi Radio | business | sends sound (audio/mpeg) |
| LT+A Radio | science | sends sound (audio/mpeg) |
| MSNBC | news | sends sound (audio/mpeg) |
| Mundo Oculto - PlexusRadio.com | science | refuses the app; the app says that it did not play |
| NHK WORLD RADIO | news | sends sound (application/vnd.apple.mpegurl, HLS) |
| Nhyira 104.5 FM | business | sends sound (audio/mpeg) |
| Observatorio OGDI Guatemala | technology | sends sound (audio/aac) |
| PAS FM Jakarta | business | sends sound (audio/aacp) |
| Peace FM | sports | sends sound (audio/mpeg) |
| RAC1 +1 | sports | sends sound (audio/mpeg) |
| Radio Nacional de España - Radio 5 Todo noticias | talk | sends sound (audio/mpeg) |
| Radio Republika | politics | sends sound (audio/mpeg) |
| RMC Info Talk Sport | sports | sends sound (audio/mpeg) |
| ROKit Radio : Saturn-X Radio Shows | science | sends sound (audio/mpeg) |
| ROKit Radio Science Fiction | science | sends sound (audio/mpeg) |
| Seoul AI Radio | technology | sends sound (audio/mpeg) |
| Signal From Tomorrow: Sci-Fi Radio / Stupid Potato | science | sends sound (audio/mpeg) |
| Sky News Australia Radio | politics | sends sound (audio/aacp) |
| Slow English FM | technology | sends sound (audio/mpeg) |
| Soloviev FM | politics | sends sound (audio/aac) |
| SomaFM SF in SF | science | sends sound (audio/mpeg) |
| talkSPORT | news | sends sound (audio/aac) |
| Talksport 2 | sports | sends sound (audio/aac) |
| The Engineered Network | technology | wrong certificate; the app says that it did not play |
| TW Radio 88.9 FM | business | sends sound (audio/mpeg) |
| WAXS la voix de l'eau | science | sends sound (audio/mpeg) |
| X Minus One (radio) / Stupid Potato | science | sends sound (audio/mpeg) |
| Радіо Гомер (Україна) | technology | sends sound (audio/aac) |
| 김경진 AI RADIO (Kim Kyung-jin AI Radio) | technology | sends sound (audio/mpeg) |
| ソウルAIラジオ (Seoul AI Radio Japanese) | technology | sends sound (audio/mpeg) |
| 九八新聞台 | news | sends sound (audio/aac) |
| 講台Talkonly | technology | sends sound (audio/mpeg) |
| 香港新城电台知讯台 | talk | sends sound (application/vnd.apple.mpegurl, HLS) |

## News sources

| Source | Feed | Newest | Newest article | Photo |
| --- | --- | --- | --- | --- |
| 15min | refuses the app, asleep |  |  |  |
| 24ur | 20 reports | 2026-12-22 | text, 1,531 characters | yes |
| A Nação | 10 reports | 2026-12-22 | text, 3,814 characters | yes |
| ABC News | 25 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | yes |
| ABC News Australia | 25 reports | 2026-12-22 | text, 3,991 characters | yes |
| Abidjan.net | offers no public feed, asleep |  |  |  |
| Abilene Reporter-News | 11 reports | 2026-12-21 | preview and Source: asks other programs to pay | none |
| Actu Cameroun | 20 reports | 2026-12-22 | preview and Source: refuses the app | none |
| Africanews | 50 reports | 2026-12-22 | text, 1,445 characters | yes |
| Aftenposten | 42 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | yes |
| Aftonbladet | 39 reports | 2026-12-22 | text, 983 characters | yes |
| Agence Djiboutienne d'Information | site not found, asleep |  |  |  |
| AhoraEG | 10 reports | 2026-12-22 | preview and Source: refuses the app | none |
| Ahram Online | refuses the app, asleep |  |  |  |
| Aktuality.sk | 15 reports | 2026-12-22 | text, 3,446 characters | yes |
| Al Jazeera | 25 reports | 2026-12-22 | text, 344 characters | yes |
| Al-Watwan | no answer in time |  |  |  |
| AL.com | refuses the app, asleep |  |  |  |
| Alabama Public Radio | 12 reports | 2026-12-20 | text, 6,581 characters | yes |
| Alabama Reflector | 100 reports | 2026-12-21 | text, 6,239 characters | yes |
| Alaska Beacon | 100 reports | 2026-12-22 | preview and Source: refuses the app | does not load |
| Alaska Public Media | 3 reports | 2026-12-21 | text, 15,316 characters | yes |
| Albuquerque Journal | 18 reports | 2026-12-22 | text, 7,826 characters | yes |
| Algérie 360 | 25 reports | 2026-12-21 | text, 5,372 characters | yes |
| AllAfrica | 32 reports | 2026-12-22 | text, 6,438 characters | yes |
| Altaveu | 15 reports | 2026-12-22 | text, 1,093 characters | yes |
| AM800 CKLW | 1 reports | 2026-12-22 | text, 7,974 characters | yes |
| Anchorage Daily News | 25 reports | 2026-12-22 | text, 5,464 characters | yes |
| ANG | 10 reports | 2026-12-21 | text, 3,507 characters | yes |
| ANGOP | fault at the publisher |  |  |  |
| ANSA | 39 reports | 2026-12-22 | text, 2,346 characters | yes |
| Antara News | 50 reports | 2026-12-22 | text, 7,107 characters | yes |
| APS | 10 reports | 2026-12-22 | text, 2,342 characters | yes |
| Argus Leader | 11 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| Ariana News | 20 reports | 2026-12-22 | text, 1,376 characters | yes |
| Arizona Mirror | 100 reports | 2026-12-21 | text, 8,793 characters | yes |
| Arkansas Advocate | 91 reports | 2026-12-21 | text, 13,554 characters | yes |
| Arkansas Democrat-Gazette | offers no public feed, asleep |  |  |  |
| Ars Technica | 20 reports | 2026-12-22 | text, 2,865 characters | yes |
| Artículo 66 | 10 reports | 2026-12-21 | text, 3,956 characters | yes |
| Asia-Plus | 30 reports | 2026-12-22 | text, 4,682 characters | yes |
| Atlanta Journal-Constitution | 53 reports | 2026-12-22 | text, 346 characters | yes |
| Austin American-Statesman | 30 reports | 2026-12-22 | text, 9,278 characters | yes |
| Austin Monitor | 12 reports | 2025-11-05 | text, 2,310 characters | yes |
| Avas | refuses the app, asleep |  |  |  |
| Avesta | 10 reports | 2026-12-21 | text, 966 characters | yes |
| BalkanWeb | 10 reports | 2026-12-22 | text, 3,440 characters | yes |
| Baltic News Network | 30 reports | 2026-12-22 | text, 3,032 characters | yes |
| Bangkok Post | 10 reports | 2026-12-22 | text, 2,226 characters | yes |
| Bangor Daily News | 20 reports | 2026-12-22 | text, 4,078 characters | yes |
| BarrieToday | refuses the app, asleep |  |  |  |
| BayToday | 54 reports | 2026-12-22 | text, 3,741 characters | yes |
| BBC News | 37 reports | 2026-12-22 | text, 6,842 characters | yes |
| BBC News | 49 reports | 2026-12-22 | text, 6,842 characters | yes |
| BBC Sport | 69 reports | 2026-12-22 | text, 4,430 characters | yes |
| BCN Niue | 10 reports | 2026-03-16 | text, 1,469 characters | yes |
| Beaumont Enterprise | 10 reports | 2026-12-21 | text, 788 characters | yes |
| Bhutan Times | 12 reports | 2026-12-21 | text, 8,875 characters | yes |
| Biz X Magazine | 5 reports | 2026-12-20 | text, 1,679 characters | yes |
| BleepingComputer | 15 reports | 2026-12-21 | text, 2,939 characters | yes |
| Boise State Public Radio | 2 reports | 2026-12-22 | text, 764 characters | yes |
| Bridge Michigan | 10 reports | 2026-12-22 | text, 4,567 characters | yes |
| Burkina24 | 6 reports | 2026-12-21 | text, 5,090 characters | yes |
| Burundi Eco | 10 reports | 2026-08-31 | text, 4,184 characters | yes |
| Calgary Herald | 23 reports | 2026-12-22 | text, 1,186 characters | yes |
| CalMatters | 10 reports | 2026-12-21 | text, 8,310 characters | yes |
| Cameroon Tribune | offers no public feed, asleep |  |  |  |
| Capitol News Illinois | 10 reports | 2026-12-21 | text, 4,738 characters | yes |
| Carta de Moçambique | 10 reports | 2026-12-21 | text, 2,661 characters | yes |
| Casper Star-Tribune | 45 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | none |
| CBC Hamilton | no answer in time |  |  |  |
| CBC Kitchener-Waterloo | no answer in time |  |  |  |
| CBC Ottawa | no answer in time |  |  |  |
| CBC Toronto | no answer in time |  |  |  |
| CBC Windsor | no answer in time |  |  |  |
| CBS News | 30 reports | 2026-12-22 | text, 4,590 characters | yes |
| CBS News | 30 reports | 2026-12-22 | text, 4,105 characters | yes |
| CBS Sports | 36 reports | 2026-12-22 | text, 5,680 characters | yes |
| CBS Sports College Football | 36 reports | 2026-12-21 | text, 10,666 characters | yes |
| CBS Sports MLB | 36 reports | 2026-12-21 | text, 3,234 characters | yes |
| CBS Sports NBA | 36 reports | 2026-12-21 | text, 3,212 characters | yes |
| CBS Sports NFL | 36 reports | 2026-12-22 | text, 5,680 characters | yes |
| CBS Sports NHL | 36 reports | 2026-12-21 | text, 7,783 characters | yes |
| CBS Sports Soccer | 36 reports | 2026-12-22 | text, 7,213 characters | yes |
| CBS Sports WNBA | 36 reports | 2026-12-19 | text, 4,897 characters | yes |
| CdM | refuses the app, asleep |  |  |  |
| Centro de Periodismo Investigativo | refuses the app, asleep |  |  |  |
| CGTN | 120 reports | 2026-12-22 | text, 461 characters | yes |
| Charleston Gazette-Mail | 35 reports | 2026-12-22 | text, 741 characters | yes |
| Chicago Tribune | 7 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | yes |
| China Daily | address gone, asleep |  |  |  |
| City & State New York | 25 reports | 2026-12-21 | text, 5,560 characters | yes |
| CityNews Toronto | offers no public feed, asleep |  |  |  |
| Civil.ge | 10 reports | 2026-12-21 | text, 8,315 characters | yes |
| Clarín | 10 reports | 2026-12-22 | text, 4,672 characters | yes |
| Cleveland.com | refuses the app, asleep |  |  |  |
| Click2Houston | 10 reports | 2026-12-22 | text, 3,331 characters | yes |
| Club of Mozambique | 10 reports | 2026-12-22 | text, 1,464 characters | yes |
| CNA | 20 reports | 2026-12-22 | text, 1,159 characters | yes |
| CNBC | 30 reports | 2026-12-22 | text, 7,351 characters | yes |
| CNBC | 30 reports | 2026-12-22 | text, 7,322 characters | yes |
| CNET | 25 reports | 2026-12-22 | text, 5,727 characters | yes |
| CoinDesk | 15 reports | 2026-12-22 | preview and Source: asks to wait | yes |
| Cointelegraph | 30 reports | 2026-12-22 | text, 3,802 characters | yes |
| Colorado Public Radio | refuses the app, asleep |  |  |  |
| CommonWealth Beacon | 10 reports | 2026-12-21 | text, 10,818 characters | yes |
| Comores Infos | 20 reports | 2026-12-21 | text, 1,554 characters | yes |
| Confidencial | 60 reports | 2026-12-21 | text, 3,197 characters | yes |
| Connecticut Public | 5 reports | 2026-12-21 | text, 3,722 characters | yes |
| Cook Islands News | 10 reports | 2026-12-21 | text, 2,198 characters | does not load |
| Corbeau News Centrafrique | 15 reports | 2026-12-22 | text, 2,948 characters | yes |
| Corpus Christi Caller-Times | 6 reports | 2026-12-21 | preview and Source: asks other programs to pay | yes |
| Corriere della Sera | 120 reports | 2026-12-22 | text, 8,744 characters | yes |
| CP24 | 19 reports | 2026-12-22 | text, 1,408 characters | yes |
| Cridem | 20 reports | 2020-12-13 | text, 3,852 characters | yes |
| CSO Online | 20 reports | 2026-12-22 | text, 6,872 characters | yes |
| CTV Kitchener | 5 reports | 2026-12-22 | text, 1,980 characters | yes |
| CTV London | 5 reports | 2026-12-22 | text, 3,228 characters | yes |
| CTV Ottawa | 3 reports | 2026-12-22 | text, 2,318 characters | yes |
| CTV Toronto | 3 reports | 2026-12-22 | text, 666 characters | yes |
| CTV Windsor | 5 reports | 2026-12-22 | text, 1,316 characters | yes |
| Cubadebate | 10 reports | 2026-12-22 | text, 17,992 characters | does not load |
| Cybernews | refuses the app, asleep |  |  |  |
| Cyprus Mail | 20 reports | 2026-12-22 | text, 660 characters | does not load |
| Daily Maverick | 51 reports | 2026-12-22 | text, 7,997 characters | yes |
| Daily Mirror | 12 reports | 2026-12-22 | text, 3,024 characters | yes |
| Daily Monitor | refuses the app, asleep |  |  |  |
| Daily News Tanzania | 10 reports | 2026-12-22 | text, 6,619 characters | yes |
| Daily NK | 10 reports | 2026-12-21 | text, 5,404 characters | yes |
| Dakaractu | 20 reports | 2026-12-22 | text, 1,979 characters | yes |
| Dark Reading | 50 reports | 2026-12-21 | preview and Source: refuses the app | yes |
| Dawn | 27 reports | 2026-12-22 | preview and Source: refuses the app | yes |
| DC News Now | refuses the app, asleep |  |  |  |
| Deadline | 12 reports | 2026-12-22 | text, 768 characters | yes |
| Défi Media | 50 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | yes |
| Delaware News Journal | 35 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| Delaware Public Media | 3 reports | 2026-12-22 | text, 1,850 characters | yes |
| Delfi Lithuania | 120 reports | 2026-12-22 | text, 789 characters | yes |
| Denník N | 10 reports | 2026-12-22 | preview and Source: refuses the app | yes |
| Denton Record-Chronicle | 16 reports | 2026-12-22 | text, 1,259 characters | yes |
| Der Spiegel | 30 reports | 2026-12-22 | text, 1,394 characters | yes |
| Der Standard | 120 reports | 2026-12-22 | text, 1,258 characters | yes |
| Detroit Free Press | 80 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| Deutsche Welle | 120 reports | 2026-12-22 | text, 2,540 characters | yes |
| Deutsche Welle | 20 reports | 2026-12-17 | text, 6,925 characters | yes |
| Diari d'Andorra | 85 reports | 2026-12-22 | text, 5,626 characters | yes |
| Die Presse | 79 reports | 2026-12-22 | text, 2,535 characters | yes |
| Digi24 | 120 reports | 2026-12-22 | text, 2,253 characters | yes |
| Digital Trends | 30 reports | 2026-12-22 | text, 6,040 characters | yes |
| Dili Weekly | 10 reports | 2026-12-07 | text, 3,020 characters | yes |
| Dnevni Avaz | 50 reports | 2026-12-22 | text, 1,223 characters | yes |
| Dnevnik | 30 reports | 2026-12-22 | preview and Source: refuses the app | yes |
| DR Nyheder | 20 reports | 2026-12-22 | text, 11,069 characters | yes |
| DurhamRegion.com | 38 reports | 2022-02-25 | preview and Source: asks to wait | yes |
| DutchNews.nl | 10 reports | 2026-12-22 | text, 2,608 characters | yes |
| Edmonton Journal | 25 reports | 2026-12-21 | text, 1,136 characters | yes |
| Efecto Cocuyo | 10 reports | 2026-12-21 | text, 3,308 characters | yes |
| Egypt Independent | 10 reports | 2026-12-21 | preview and Source: refuses the app | yes |
| El Comercio | 20 reports | 2026-12-22 | text, 7,843 characters | yes |
| El Diario de Hoy | 16 reports | 2026-11-18 | text, 4,645 characters | yes |
| El Mundo | 22 reports | 2026-12-22 | text, 6,366 characters | yes |
| El Nacional | 100 reports | 2026-12-22 | text, 16,601 characters | yes |
| El Nuevo Día | 100 reports | 2026-12-22 | text, 2,026 characters | yes |
| El País | 120 reports | 2026-12-22 | text, 9,567 characters | yes |
| El Paso Times | refuses the app, asleep |  |  |  |
| Engadget | 20 reports | 2026-12-22 | text, 2,848 characters | yes |
| ERR News | 50 reports | 2026-12-22 | text, 1,980 characters | yes |
| ESPN | 138 reports | 2026-12-22 | text, 3,447 characters | yes |
| Ethiopian Monitor | 10 reports | 2026-09-25 | text, 1,324 characters | yes |
| Ethiopian News Agency | site not found, asleep |  |  |  |
| Expresso das Ilhas | 10 reports | 2026-12-21 | text, 909 characters | yes |
| Eye Radio | 10 reports | 2026-12-22 | text, 2,906 characters | yes |
| FBC News | 10 reports | 2026-12-22 | text, 1,680 characters | yes |
| Financial Times | 11 reports | 2026-12-22 | preview and Source: refuses the app | yes |
| Flatwater Free Press | 10 reports | 2026-12-21 | text, 2,330 characters | yes |
| Florida Phoenix | 100 reports | 2026-12-21 | text, 4,868 characters | yes |
| Folha de S.Paulo | 100 reports | 2026-12-22 | text, 432 characters | yes |
| Foroyaa | address gone, asleep |  |  |  |
| Fort Worth Report | 10 reports | 2026-12-22 | text, 562 characters | yes |
| Fort Worth Star-Telegram | no answer in time |  |  |  |
| Fox News | 25 reports | 2026-12-22 | text, 5,474 characters | yes |
| France 24 | 24 reports | 2026-12-22 | text, 4,501 characters | yes |
| France 24 | 24 reports | 2026-12-22 | text, 6,591 characters | yes |
| FSM Government | 10 reports | 2026-12-17 | text, 3,880 characters | yes |
| G1 | 100 reports | 2026-12-22 | text, 4,548 characters | yes |
| Gabon Review | 30 reports | 2026-12-21 | text, 4,404 characters | yes |
| Gazeta Express | refuses the app, asleep |  |  |  |
| Gazeta.uz | 20 reports | 2026-12-22 | text, 2,395 characters | yes |
| GBH News | 5 reports | 2026-12-21 | text, 2,098 characters | yes |
| Georgia Public Broadcasting | offers no public feed, asleep |  |  |  |
| Georgia Recorder | 100 reports | 2026-12-21 | preview and Source: refuses the app | does not load |
| Gizmodo | 20 reports | 2026-12-22 | preview and Source: refuses the app | does not load |
| Gothamist | 40 reports | 2026-12-22 | text, 4,590 characters | yes |
| Greek Reporter | 20 reports | 2026-12-22 | preview and Source: refuses the app | does not load |
| GuelphToday | refuses the app, asleep |  |  |  |
| Guinea Ecuatorial Press | offers no public feed, asleep |  |  |  |
| Guinée News | 31 reports | 2026-12-22 | text, 9,553 characters | yes |
| Guineematin | 10 reports | 2026-12-21 | text, 2,285 characters | yes |
| Hamilton Spectator | 120 reports | 2026-12-22 | text, 968 characters | yes |
| Hartford Courant | 7 reports, slow | 2026-12-21 | text, 2,042 characters | yes |
| Hawaii Public Radio | 10 reports | 2026-12-22 | text, 2,803 characters | yes |
| Help Net Security | 10 reports | 2026-12-22 | text, 4,897 characters | yes |
| Helsingin Sanomat | 99 reports | 2026-12-22 | text, 901 characters | yes |
| Hespress | 12 reports | 2026-12-22 | text, 3,972 characters | yes |
| Hetq | 100 reports | 2026-12-21 | text, 2,901 characters | yes |
| Hiiraan Online | 20 reports | 2026-12-22 | text, 3,212 characters | yes |
| Holy See Press Office | offers no public feed, asleep |  |  |  |
| Hong Kong Free Press | 30 reports | 2026-12-22 | text, 2,973 characters | yes |
| Honolulu Civil Beat | 10 reports | 2026-12-22 | text, 6,019 characters | yes |
| Honolulu Star-Advertiser | 40 reports | 2026-12-21 | text, 2,041 characters | yes |
| HotNews | 20 reports | 2026-12-22 | text, 9,808 characters | yes |
| Houston Chronicle | 51 reports | 2026-12-22 | text, 1,114 characters | yes |
| Houston Public Media | 50 reports | 2026-12-21 | text, 1,599 characters | yes |
| HVG | 60 reports | 2026-12-22 | text, 3,172 characters | yes |
| Iceland Review | 9 reports | 2026-12-22 | text, 1,902 characters | yes |
| Idaho Capital Sun | 100 reports | 2026-12-21 | text, 6,929 characters | yes |
| Idaho Statesman | no answer in time |  |  |  |
| iDNES | 30 reports | 2026-12-22 | text, 5,790 characters | yes |
| In-Cyprus | 10 reports | 2026-12-22 | text, 0 characters | does not load |
| Index.hr | 120 reports | 2026-12-22 | text, 3,295 characters | yes |
| Index.hu | 59 reports | 2026-12-22 | text, 7,590 characters | yes |
| Indiana Capital Chronicle | 100 reports | 2026-12-21 | preview and Source: refuses the app | does not load |
| InForum | 77 reports | 2026-12-22 | text, 2,194 characters | yes |
| Infosecurity Magazine | 120 reports | 2026-12-21 | text, 1,979 characters | yes |
| Inquirer | 40 reports | 2026-12-22 | text, 2,543 characters | yes |
| INsauga | refuses the app, asleep |  |  |  |
| Inside Climate News | 10 reports | 2026-12-22 | preview and Source: refuses the app | none |
| Interfax | 25 reports | 2026-12-22 | text, 842 characters | yes |
| IOL News | 30 reports | 2026-12-22 | text, 0 characters | yes |
| Iowa Capital Dispatch | 100 reports | 2026-12-21 | text, 3,832 characters | yes |
| Iowa Public Radio | 4 reports | 2026-12-21 | text, 7,232 characters | yes |
| Island Sun | 10 reports | 2026-12-22 | text, 1,379 characters | yes |
| Island Times Palau | 20 reports | 2026-12-22 | text, 2,548 characters | yes |
| Iwacu | 10 reports | 2026-12-22 | text, 13,146 characters | yes |
| Jornal de Angola | offers no public feed, asleep |  |  |  |
| Jornal Transparência | site not found, asleep |  |  |  |
| Jutarnji List | 50 reports | 2026-12-22 | text, 941 characters | yes |
| Kaniva Tonga | 4 reports | 2026-12-22 | text, 2,619 characters | yes |
| Kansas Public Radio | 4 reports | 2026-12-21 | text, 2,768 characters | yes |
| Kansas Reflector | refuses the app, asleep |  |  |  |
| kawarthaNOW | 10 reports | 2026-12-21 | text, 42,240 characters | yes |
| KBTX | 12 reports | 2026-12-22 | text, 4,995 characters | yes |
| KCBD | 16 reports | 2026-12-22 | text, 1,996 characters | yes |
| KCUR | 10 reports | 2026-12-21 | text, 2,773 characters | yes |
| Kentucky Lantern | 100 reports | 2026-12-21 | text, 6,065 characters | yes |
| KERA | refuses the app, asleep |  |  |  |
| KGOU | 10 reports | 2026-12-21 | text, 5,369 characters | yes |
| Khaama Press | 20 reports | 2026-12-22 | text, 3,203 characters | yes |
| KIII 3News | 40 reports | 2026-12-22 | text, 4,365 characters | yes |
| Kingston Whig-Standard | 7 reports | 2026-12-21 | text, 994 characters | yes |
| Kingstonist | 14 reports | 2026-12-21 | text, 2,667 characters | yes |
| KJZZ | 12 reports | 2026-12-21 | text, 3,644 characters | yes |
| Klix | 30 reports | 2026-12-22 | text, 1,538 characters | does not load |
| KLTV | 18 reports | 2026-12-22 | text, 854 characters | yes |
| KNKX Public Radio | 4 reports | 2026-12-22 | text, 8,838 characters | yes |
| Koha | 20 reports | 2026-12-22 | preview and Source: refuses the app | yes |
| Korea JoongAng Daily | 10 reports | 2026-12-22 | text, 2,959 characters | yes |
| KQED | 30 reports | 2026-12-22 | text, 3,848 characters | yes |
| Krebs on Security | 10 reports | 2026-12-21 | text, 14,400 characters | yes |
| KRGV | offers no public feed, asleep |  |  |  |
| KT Press | 10 reports | 2026-12-21 | text, 5,636 characters | yes |
| KTEP | connection refused, asleep |  |  |  |
| KUAR | 2 reports | 2026-12-21 | preview and Source: page gone | none |
| KUER | 10 reports | 2026-12-21 | text, 5,055 characters | yes |
| Kun.uz | 15 reports | 2026-12-22 | text, 465 characters | yes |
| KUNM | 3 reports | 2026-12-21 | text, 5,576 characters | yes |
| KUT 90.5 | 5 reports | 2026-12-21 | text, 1,917 characters | yes |
| KVIA ABC-7 | 50 reports | 2026-12-22 | text, 5,682 characters | yes |
| KWTX | 16 reports | 2026-12-22 | text, 1,819 characters | yes |
| KXAN | refuses the app, asleep |  |  |  |
| L'Essor | 1 reports | 2026-12-07 | text, 1,223 characters | none |
| L'Express de Madagascar | 25 reports | 2026-12-22 | text, 4,698 characters | yes |
| L'Osservatore Romano | site not found, asleep |  |  |  |
| La Nación | 90 reports | 2026-12-22 | text, 845 characters | yes |
| La Nación | 100 reports | 2026-12-22 | text, 450 characters | yes |
| La Nation | wrong certificate, asleep |  |  |  |
| La Nouvelle Tribune | 80 reports | 2026-12-21 | text, 2,441 characters | yes |
| La Presse | 120 reports | 2026-12-22 | text, 5,340 characters | yes |
| la Repubblica | 30 reports | 2026-12-22 | text, 931 characters | yes |
| Lao News Agency | offers no public feed, asleep |  |  |  |
| Las Vegas Review-Journal | refuses the app, asleep |  |  |  |
| Le Figaro | 19 reports | 2026-12-22 | text, 1,931 characters | yes |
| Le Mauricien | 10 reports | 2026-12-22 | text, 1,948 characters | yes |
| Le Monde | 16 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | yes |
| Le360 | 100 reports | 2026-12-22 | text, 2,280 characters | yes |
| LeFaso.net | 66 reports | 2026-12-21 | text, 6,142 characters | yes |
| Les Dépêches de Brazzaville | 21 reports | 2026-12-22 | text, 4,130 characters | yes |
| Libertas San Marino | 100 reports | 2026-12-21 | text, 2,540 characters | yes |
| Libya Herald | 50 reports | 2026-12-21 | text, 690 characters | yes |
| Libya Review | 10 reports | 2026-12-21 | text, 2,039 characters | does not load |
| Liechtensteiner Vaterland | offers no public feed, asleep |  |  |  |
| London Free Press | 14 reports | 2026-12-22 | text, 442 characters | yes |
| Los Angeles Times | 94 reports | 2026-12-21 | preview and Source: text only for subscribers or in a browser | yes |
| Los Angeles Times | 90 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | yes |
| Louisiana Illuminator | 100 reports | 2026-12-18 | preview and Source: refuses the app | does not load |
| Louisville Courier Journal | 41 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| Louisville Public Media | 12 reports | 2026-12-21 | text, 5,128 characters | yes |
| LSM | 50 reports | 2026-12-22 | text, 6,106 characters | yes |
| Lubbock Avalanche-Journal | 16 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| Lusaka Times | 10 reports | 2026-12-22 | preview and Source: refuses the app | none |
| Luxembourg Times | refuses the app, asleep |  |  |  |
| Mada Masr | 10 reports | 2026-12-19 | preview and Source: refuses the app | does not load |
| Madagascar Tribune | 10 reports | 2026-12-22 | text, 1,789 characters | yes |
| Maine Public | 8 reports | 2026-12-21 | text, 1,856 characters | none |
| Malawi24 | 10 reports | 2026-12-22 | text, 1,280 characters | yes |
| Malay Mail | 50 reports | 2026-12-22 | text, 3,599 characters | yes |
| MARCA La Liga | 49 reports | 2026-11-07 | text, 2,368 characters | yes |
| MarketWatch | 10 reports | 2026-12-22 | text, 0 characters | yes |
| Marshall Islands Journal | 10 reports | 2026-12-17 | text, 5,008 characters | yes |
| Maryland Matters | 100 reports | 2026-12-22 | text, 3,713 characters | yes |
| Mashable | 78 reports | 2026-12-22 | text, 1,788 characters | yes |
| Matangi Tonga | 8 reports | 2026-12-19 | text, 2,714 characters | yes |
| Médiaguinée | 20 reports, slow | 2026-12-21 | text, 1,751 characters | yes |
| Medical Xpress | 30 reports | 2026-12-22 | text, 10,120 characters | yes |
| Meduza | 30 reports | 2026-12-21 | text, 1,982 characters | yes |
| Michigan Public | 10 reports | 2026-12-21 | text, 1,182 characters | yes |
| Middle East Eye | 20 reports | 2026-12-21 | text, 2,272 characters | yes |
| Midi Madagasikara | 30 reports | 2026-12-22 | preview and Source: no answer | yes |
| Milwaukee Journal Sentinel | 78 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| Minnesota Star Tribune | asks to wait |  |  |  |
| MinnPost | 10 reports | 2026-12-21 | text, 9,477 characters | yes |
| Mississippi Public Broadcasting | offers no public feed, asleep |  |  |  |
| Mississippi Today | 12 reports | 2026-12-21 | preview and Source: refuses the app | yes |
| Missoulian | 50 reports | 2026-03-02 | text, 1,147 characters | yes |
| Missouri Independent | 100 reports | 2026-12-21 | text, 3,141 characters | yes |
| Mmegi | 50 reports | 2026-12-10 | text, 6,908 characters | yes |
| Moldova.org | 20 reports | 2026-12-21 | text, 3,336 characters | yes |
| Monaco Life | 10 reports | 2026-12-21 | text, 2,135 characters | yes |
| Monaco Tribune | refuses the app, asleep |  |  |  |
| Monaco-Matin | 50 reports | 2026-12-21 | text, 6,689 characters | yes |
| Montana Free Press | 8 reports | 2026-12-22 | text, 5,898 characters | yes |
| Montana Public Radio | 10 reports | 2026-12-19 | text, 2,127 characters | yes |
| Montreal Gazette | 18 reports | 2026-12-21 | text, 446 characters | yes |
| Mosaique FM | 40 reports | 2026-12-22 | text, 575 characters | yes |
| Mother Jones | 10 reports | 2026-12-21 | text, 3,189 characters | yes |
| MPR News | 30 reports | 2026-12-22 | text, 13,158 characters | yes |
| Mwananchi | refuses the app, asleep |  |  |  |
| Myanmar Now | 10 reports | 2026-12-22 | text, 2,075 characters | yes |
| MyJoyOnline | 50 reports | 2026-12-22 | text, 3,552 characters | yes |
| MyRGV | 50 reports | 2026-12-22 | preview and Source: refuses the app | does not load |
| N1 Serbia | 50 reports | 2026-12-22 | text, 1,660 characters | yes |
| Namibian Sun | offers no public feed, asleep |  |  |  |
| Naoero Bulletin | offers no public feed, asleep |  |  |  |
| NASA | 10 reports | 2026-12-22 | text, 952 characters | yes |
| NASA Earth | 10 reports | 2026-12-21 | text, 4,820 characters | yes |
| Nation | refuses the app, asleep |  |  |  |
| National Review | 20 reports | 2026-12-21 | preview and Source: refuses the app | does not load |
| Nauru Media News | wrong certificate, asleep |  |  |  |
| NBC News | 25 reports | 2026-12-22 | text, 3,535 characters | yes |
| NC Newsline | 100 reports | 2026-12-21 | text, 3,777 characters | yes |
| NDTV | 20 reports | 2026-12-22 | text, 3,073 characters | yes |
| Nebraska Public Media | offers no public feed, asleep |  |  |  |
| NetNewsLedger | 10 reports | 2026-12-21 | text, 5,877 characters | yes |
| Nevada Public Radio | 1 reports | 2026-12-21 | text, 6,034 characters | yes |
| New Hampshire Bulletin | 100 reports | 2026-12-21 | text, 12,068 characters | yes |
| New Hampshire Public Radio | 10 reports | 2026-12-21 | text, 1,008 characters | yes |
| New Hampshire Union Leader | refuses the app, asleep |  |  |  |
| New Jersey Monitor | 100 reports | 2026-12-21 | text, 2,005 characters | yes |
| New Vision | offers no public feed, asleep |  |  |  |
| New York Post | 20 reports | 2026-12-22 | text, 5,545 characters | yes |
| News Diggers | 10 reports | 2026-12-22 | text, 841 characters | none |
| Newsbook | 10 reports | 2026-12-22 | text, 837 characters | yes |
| NHK World | 7 reports | 2026-08-08 | text, 577 characters | none |
| Niger Inter | 10 reports | 2026-12-16 | text, 4,766 characters | yes |
| NJ Spotlight News | 10 reports | 2026-12-22 | text, 7,393 characters | yes |
| NJ.com | refuses the app, asleep |  |  |  |
| NK News | 120 reports | 2026-12-22 | text, 1,055 characters | yes |
| NOAA | 10 reports | 2026-12-21 | preview and Source: refuses the app | does not load |
| NOLA.com | 50 reports | 2026-12-22 | text, 2,080 characters | yes |
| North Dakota Monitor | 100 reports | 2026-12-21 | text, 5,014 characters | yes |
| NOS | 20 reports | 2026-12-22 | text, 1,267 characters | yes |
| NotiCel | 50 reports | 2026-12-21 | text, 4,448 characters | yes |
| Novinky | 30 reports | 2026-12-22 | text, 2,404 characters | yes |
| NPR | 10 reports | 2026-12-22 | text, 1,489 characters | none |
| NPR | 10 reports | 2026-12-22 | text, 2,917 characters | none |
| NPR Politics | 10 reports | 2026-12-21 | text, 6,017 characters | yes |
| NRK | 98 reports | 2026-12-22 | text, 9,031 characters | none |
| NU.nl | 30 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | yes |
| Nyasa Times | 10 reports | 2026-12-22 | text, 1,571 characters | yes |
| O Democrata | 10 reports | 2026-12-21 | text, 4,595 characters | yes |
| O País | 5 reports | 2026-12-22 | text, 1,456 characters | yes |
| OC Media | 16 reports | 2026-12-21 | text, 531 characters | yes |
| Ohio Capital Journal | 100 reports | 2026-12-21 | preview and Source: refuses the app | does not load |
| Ohio Statehouse News Bureau | 3 reports | 2026-12-21 | text, 3,930 characters | yes |
| Oklahoma Voice | 100 reports | 2026-12-21 | preview and Source: refuses the app | does not load |
| Omaha World-Herald | asks to wait |  |  |  |
| Onlinekhabar English | 20 reports | 2026-12-22 | text, 1,840 characters | yes |
| OpenSecrets Finance Watch | refuses the app, asleep |  |  |  |
| OpenSecrets Watch | refuses the app, asleep |  |  |  |
| Oregon Capital Chronicle | 100 reports | 2026-12-21 | text, 4,262 characters | yes |
| Oregon Public Broadcasting | 46 reports | 2026-12-22 | text, 4,472 characters | yes |
| ORF | 30 reports | 2026-12-22 | text, 1,553 characters | yes |
| Orient | cannot be read, asleep |  |  |  |
| Ottawa Citizen | 15 reports | 2026-12-22 | text, 1,016 characters | yes |
| Oubangui Médias | 10 reports | 2026-12-21 | preview and Source: text only for subscribers or in a browser | yes |
| Pacific Islands News Association | 1 reports | 2026-12-22 | text, 5,518 characters | none |
| Pacific Islands News Association | 1 reports | 2026-12-22 | text, 5,518 characters | none |
| PBS NewsHour | 20 reports | 2026-12-22 | text, 3,258 characters | yes |
| Pennsylvania Capital-Star | 100 reports | 2026-12-21 | text, 2,256 characters | yes |
| Perfil | 50 reports | 2026-12-22 | text, 3,499 characters | yes |
| Peterborough Examiner | 50 reports | 2023-10-30 | preview and Source: text only for subscribers or in a browser | yes |
| Phileleftheros | 20 reports | 2026-12-22 | text, 2,896 characters | yes |
| Phys.org | 30 reports | 2026-12-22 | text, 12,616 characters | yes |
| Pitchfork | 30 reports | 2026-12-21 | text, 2,611 characters | yes |
| Plusinfo | 10 reports | 2026-12-22 | text, 3,716 characters | yes |
| Politiken | 20 reports | 2026-12-22 | text, 2,228 characters | none |
| Polsat News | 50 reports | 2026-12-22 | text, 2,222 characters | does not load |
| Portland Press Herald | 50 reports | 2026-12-22 | preview and Source: refuses the app | none |
| Post-Courier | 10 reports | 2026-12-22 | text, 745 characters | yes |
| Postimees | 25 reports | 2026-12-22 | text, 3,200 characters | yes |
| Prairie Public | 10 reports | 2026-12-21 | text, 1,864 characters | yes |
| Premium Times | 15 reports | 2026-12-22 | text, 7,610 characters | yes |
| Proceso Digital | 100 reports | 2026-12-22 | preview and Source: no answer | none |
| ProPublica | 20 reports | 2026-12-21 | text, 3,506 characters | yes |
| Proto Thema | 100 reports | 2026-12-22 | text, 6,959 characters | yes |
| Public Eye Lesotho | 12 reports | 2026-12-18 | text, 2,346 characters | yes |
| Punch | 30 reports | 2026-12-22 | text, 3,527 characters | does not load |
| Radio Dabanga | 12 reports | 2026-12-21 | text, 4,181 characters | yes |
| Radio Liechtenstein | offers no public feed, asleep |  |  |  |
| Radio Okapi | offers no public feed, asleep |  |  |  |
| Rappler | 10 reports | 2026-12-22 | text, 3,941 characters | yes |
| Reason | 48 reports | 2026-12-22 | text, 7,934 characters | does not load |
| Regina Leader-Post | 4 reports | 2026-12-21 | text, 442 characters | yes |
| República GT | 25 reports | 2026-12-22 | text, 4,001 characters | yes |
| Rhode Island Current | 100 reports | 2026-12-21 | text, 7,804 characters | yes |
| RNZ | 41 reports | 2026-12-22 | text, 4,257 characters | yes |
| RNZ Pacific | 17 reports | 2026-12-22 | text, 1,125 characters | yes |
| RNZ Pacific | 17 reports | 2026-12-22 | text, 1,125 characters | yes |
| RNZ Pacific | 17 reports | 2026-12-22 | text, 1,125 characters | yes |
| RNZ Pacific | 17 reports | 2026-12-22 | text, 1,125 characters | yes |
| RNZ Pacific | 17 reports | 2026-12-22 | text, 1,125 characters | yes |
| RNZ Pacific | 17 reports | 2026-12-22 | text, 1,125 characters | yes |
| RNZ Pacific | 17 reports | 2026-12-22 | text, 1,125 characters | yes |
| Rolling Stone | 10 reports | 2026-12-22 | text, 1,106 characters | yes |
| RTÉ News | 20 reports | 2026-12-22 | text, 7,320 characters | yes |
| RTL Today | 20 reports | 2026-12-22 | text, 1,527 characters | yes |
| RTL Today Luxembourg | 28 reports | 2026-12-22 | text, 1,527 characters | yes |
| RTNB | site not found, asleep |  |  |  |
| RTP Notícias | 50 reports | 2026-12-22 | text, 2,432 characters | does not load |
| RÚV | 40 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | none |
| Sahara Médias | 10 reports | 2026-12-21 | text, 663 characters | yes |
| Samoa Global News | 10 reports | 2026-12-21 | text, 2,573 characters | yes |
| San Antonio Express-News | 44 reports | 2026-12-22 | text, 462 characters | yes |
| San Antonio Report | 10 reports | 2026-12-22 | text, 6,094 characters | yes |
| San Marcos Daily Record | 2 reports | 2026-12-17 | text, 2,471 characters | yes |
| San Marino Fixing | refuses the app, asleep |  |  |  |
| Saskatoon StarPhoenix | 5 reports | 2026-12-21 | text, 1,159 characters | yes |
| SBS News | 25 reports | 2026-08-26 | text, 4,891 characters | yes |
| SC Daily Gazette | refuses the app, asleep |  |  |  |
| Schneier on Security | 10 reports | 2026-12-21 | text, 1,439 characters | none |
| ScienceDaily | 60 reports | 2026-12-21 | text, 5,513 characters | yes |
| SecurityWeek | 10 reports | 2026-12-21 | preview and Source: refuses the app | none |
| Seneweb | 50 reports | 2026-12-22 | text, 1,479 characters | yes |
| Seven Days | 10 reports | 2026-12-21 | text, 6,745 characters | yes |
| Seychelles Nation | offers no public feed, asleep |  |  |  |
| Shabait | 10 reports | 2026-12-21 | text, 1,412 characters | yes |
| SIBC | 30 reports | 2026-12-22 | text, 2,532 characters | does not load |
| Sidwaya | 10 reports | 2026-12-22 | text, 1,459 characters | yes |
| Sierra Leone Telegraph | 9 reports | 2026-12-21 | text, 19,752 characters | yes |
| Sky Sports | 20 reports | 2026-12-22 | text, 3,078 characters | yes |
| Sky Sports F1 | 20 reports | 2026-12-21 | text, 858 characters | yes |
| Sloboden Pechat | 10 reports | 2026-12-22 | text, 4,036 characters | yes |
| SME | 20 reports | 2026-12-22 | preview and Source: refuses the app | yes |
| Somali Guardian | 10 reports | 2026-12-21 | text, 5,826 characters | yes |
| SooToday | 60 reports | 2026-12-22 | text, 3,741 characters | yes |
| Sophos News | 9 reports | 2026-12-18 | text, 29,260 characters | none |
| Source New Mexico | 100 reports | 2026-12-21 | text, 2,899 characters | yes |
| South Carolina Public Radio | 10 reports | 2026-12-21 | text, 776 characters | yes |
| South China Morning Post | 50 reports | 2026-12-22 | preview and Source: refuses the app | yes |
| South Dakota Public Broadcasting | 4 reports | 2026-12-21 | text, 7,867 characters | yes |
| South Dakota Searchlight | 100 reports | 2026-12-21 | text, 8,719 characters | yes |
| SRF News | 86 reports | 2026-12-22 | text, 6,367 characters | yes |
| St. Catharines Standard | asks to wait |  |  |  |
| St. Louis Post-Dispatch | 50 reports | 2026-08-03 | text, 1,158 characters | yes |
| STAT | 20 reports | 2026-12-21 | text, 925 characters | yes |
| STP-Press | 10 reports | 2026-12-18 | text, 1,591 characters | yes |
| Stuff | 68 reports | 2026-12-22 | preview and Source: no answer | yes |
| Sudbury.com | 39 reports | 2026-12-22 | text, 3,741 characters | yes |
| Sveriges Radio Ekot | 20 reports | 2026-12-22 | preview and Source: page gone | yes |
| SVT Nyheter | 100 reports | 2026-12-22 | text, 4,219 characters | yes |
| Swaziland News | 19 reports | 2026-12-22 | text, 2,579 characters | yes |
| Sydney Morning Herald | 20 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | yes |
| Tagesschau | 40 reports | 2026-12-22 | text, 10,519 characters | yes |
| Taipei Times | 49 reports | 2026-12-22 | text, 4,810 characters | yes |
| Tal Cual | 20 reports | 2026-12-22 | text, 2,558 characters | yes |
| Tampa Bay Times | 26 reports | 2026-12-21 | text, 443 characters | yes |
| TASS | 100 reports | 2026-12-22 | text, 953 characters | none |
| Tatoli | 10 reports | 2026-12-22 | text, 1,498 characters | yes |
| TBnewswatch | refuses the app, asleep |  |  |  |
| Tchadinfos | 10 reports | 2026-12-22 | text, 2,748 characters | yes |
| TDM Macau | wrong certificate, asleep |  |  |  |
| TechCrunch | 20 reports | 2026-12-21 | text, 4,160 characters | yes |
| TechRadar | 50 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | yes |
| Téla Nón | 10 reports | 2026-12-22 | text, 2,918 characters | yes |
| Telegrafi | 30 reports | 2026-12-22 | text, 878 characters | yes |
| Telex | 50 reports | 2026-12-22 | text, 2,363 characters | yes |
| Tennessee Lookout | 100 reports | 2026-12-21 | text, 2,731 characters | yes |
| Texas Public Radio | 5 reports | 2026-12-21 | text, 6,460 characters | yes |
| Texas Standard | 120 reports | 2026-12-21 | text, 3,107 characters | yes |
| The Arizona Republic | 78 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| The Astana Times | 10 reports | 2026-12-22 | text, 1,993 characters | yes |
| The Baltimore Sun | 7 reports | 2026-12-22 | preview and Source: text only for subscribers or in a browser | yes |
| The Big Bend Sentinel | 10 reports | 2026-12-18 | text, 2,322 characters | yes |
| The Boston Globe | 100 reports | 2026-12-22 | text, 675 characters | yes |
| The Chronicle Herald | 16 reports | 2026-12-21 | text, 412 characters | does not load |
| The Citizen | 40 reports | 2026-12-22 | text, 1,053 characters | yes |
| The Clarion-Ledger | 14 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| The Colorado Sun | 10 reports | 2026-12-22 | text, 1,928 characters | yes |
| The Connecticut Mirror | 40 reports | 2026-12-22 | text, 6,047 characters | yes |
| The Daily Sentinel | 11 reports | 2026-12-21 | text, 1,760 characters | yes |
| The Daily Star | 120 reports | 2026-12-22 | text, 1,292 characters | yes |
| The Dallas Morning News | 108 reports | 2026-12-22 | text, 478 characters | yes |
| The Denver Post | 7 reports | 2026-12-22 | text, 4,442 characters | yes |
| The Des Moines Register | 40 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| The Eagle | asks to wait |  |  |  |
| The Economist | 120 reports | 2026-12-21 | preview and Source: refuses the app | none |
| The Express Tribune | 73 reports | 2026-12-22 | text, 4,244 characters | yes |
| The Guardian | 45 reports | 2026-12-22 | text, 7,654 characters | yes |
| The Guardian | 20 reports | 2026-12-21 | text, 4,280 characters | yes |
| The Guardian Australia | 20 reports | 2026-12-22 | text, 7,654 characters | yes |
| The Guardian UK | 120 reports | 2026-12-22 | text, 13,135 characters | yes |
| The Hacker News | 50 reports | 2026-12-22 | text, 5,632 characters | yes |
| The Hill | 100 reports | 2026-12-22 | preview and Source: refuses the app | does not load |
| The Hindu | 60 reports | 2026-12-22 | text, 1,862 characters | yes |
| The Huntsville Item | 13 reports | 2026-12-21 | text, 697 characters | yes |
| The Independent | 64 reports | 2026-12-22 | text, 5,183 characters | yes |
| The Independent Uganda | 10 reports | 2026-12-18 | preview and Source: no answer | none |
| The Independent UK | 48 reports | 2026-12-22 | text, 411 characters | yes |
| The Indian Express | 120 reports | 2026-12-22 | text, 3,149 characters | yes |
| The Indianapolis Star | 73 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| The Japan Times | 30 reports | 2026-12-22 | text, 1,344 characters | yes |
| The Kaselehlie Press | offers no public feed, asleep |  |  |  |
| The Kathmandu Post | 40 reports | 2026-12-22 | text, 1,261 characters | yes |
| The Kyiv Independent | 15 reports | 2026-12-22 | text, 1,954 characters | yes |
| The Laotian Times | 13 reports | 2026-12-22 | text, 2,411 characters | none |
| The Namibian | 10 reports | 2026-12-22 | text, 2,935 characters | yes |
| The Nation Malawi | no answer in time |  |  |  |
| The Nevada Independent | 100 reports | 2026-12-21 | text, 7,169 characters | yes |
| The New Dawn Liberia | 10 reports | 2026-12-22 | text, 414 characters | yes |
| The New York Times | 57 reports | 2026-12-22 | text, 0 characters | yes |
| The New York Times | 49 reports | 2026-12-22 | text, 0 characters | yes |
| The News & Observer | no answer in time |  |  |  |
| The News International | 100 reports | 2026-12-17 | text, 1,911 characters | yes |
| The Next Web | 10 reports | 2026-12-21 | text, 3,625 characters | yes |
| The Oklahoman | 38 reports | 2026-12-22 | preview and Source: asks other programs to pay | does not load |
| The Oregonian | refuses the app, asleep |  |  |  |
| The Philadelphia Inquirer | 62 reports | 2026-12-22 | text, 11,753 characters | yes |
| The Post and Courier | 110 reports | 2026-12-22 | text, 544 characters | yes |
| The Providence Journal | 20 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| The Public's Radio | 15 reports | 2026-10-10 | text, 1,039 characters | does not load |
| The Reporter Lesotho | 5 reports | 2026-12-21 | text, 330 characters | yes |
| The Salt Lake Tribune | 33 reports | 2026-12-22 | text, 1,759 characters | yes |
| The Scoop | 10 reports | 2026-12-12 | text, 2,932 characters | yes |
| The Seattle Times | 29 reports | 2026-12-22 | text, 4,449 characters | yes |
| The Standard | 44 reports | 2026-12-22 | text, 1,489 characters | yes |
| The Standard Gambia | 15 reports | 2026-12-21 | text, 2,534 characters | yes |
| The Straits Times | 38 reports | 2026-12-22 | text, 9,668 characters | yes |
| The Tennessean | 54 reports | 2026-12-22 | preview and Source: asks other programs to pay | yes |
| The Texas Tribune | 20 reports | 2026-12-21 | text, 8,382 characters | yes |
| The Times of Israel | refuses the app, asleep |  |  |  |
| The Verge | 10 reports | 2026-12-21 | text, 3,344 characters | yes |
| The Virginian-Pilot | 7 reports | 2026-12-22 | text, 1,452 characters | yes |
| The Voice Botswana | 15 reports | 2026-12-22 | text, 4,541 characters | yes |
| The Washington Post | no answer in time |  |  |  |
| The Wichita Eagle | no answer in time |  |  |  |
| Threatpost | 10 reports | 2022-08-31 | text, 3,425 characters | does not load |
| Times Colonist | refuses the app, asleep |  |  |  |
| Times of Eswatini | 10 reports | 2026-12-22 | text, 4,987 characters | yes |
| Times Record News | 12 reports | 2026-12-21 | preview and Source: asks other programs to pay | yes |
| Times Union | 26 reports | 2026-12-21 | text, 1,140 characters | yes |
| Timor Post | 35 reports | 2026-12-22 | text, 4,950 characters | yes |
| TOLOnews | refuses the app, asleep |  |  |  |
| Toronto Star | 50 reports | 2023-07-13 | text, 493 characters | yes |
| Trend News Agency | 25 reports | 2026-12-22 | text, 2,702 characters | yes |
| TSA Algérie | 10 reports | 2026-12-22 | text, 2,362 characters | yes |
| Tunis Afrique Presse | wrong certificate, asleep |  |  |  |
| Turkmenistan Golden Age | 56 reports | 2026-12-22 | text, 2,575 characters | yes |
| Tuvalu Government | offers no public feed, asleep |  |  |  |
| Tuvalu TV | offers no public feed, asleep |  |  |  |
| TVN Noticias | 120 reports | 2026-12-22 | text, 2,908 characters | yes |
| TVN24 | 60 reports | 2026-12-22 | text, 930 characters | none |
| Tyler Morning Telegraph | 23 reports | 2026-12-22 | text, 4,333 characters | yes |
| Ukrainska Pravda | 20 reports | 2026-12-22 | text, 1,864 characters | yes |
| Utah News Dispatch | refuses the app, asleep |  |  |  |
| UzDaily | 20 reports | 2026-12-22 | text, 3,475 characters | yes |
| Vancouver Sun | 18 reports | 2026-12-21 | text, 442 characters | yes |
| Vanguard | 20 reports | 2026-12-22 | preview and Source: refuses the app | yes |
| Vanuatu Independent | 50 reports | 2026-06-08 | text, 6,915 characters | yes |
| Variety | 10 reports | 2026-12-22 | text, 10,205 characters | yes |
| Vatican News | 50 reports | 2026-12-21 | text, 5,787 characters | yes |
| VBTC | 10 reports | 2026-12-22 | text, 1,142 characters | yes |
| VentureBeat | asks to wait |  |  |  |
| Vermont Public | 2 reports | 2026-12-21 | text, 14,898 characters | yes |
| VG | 42 reports | 2026-12-22 | text, 2,847 characters | yes |
| Vientiane Times | offers no public feed, asleep |  |  |  |
| Vijesti | 30 reports | 2026-12-22 | text, 19,464 characters | yes |
| Virginia Mercury | refuses the app, asleep |  |  |  |
| Vísir | 118 reports | 2026-12-22 | text, 797 characters | yes |
| VnExpress International | 60 reports | 2026-12-22 | text, 6,739 characters | yes |
| Vox | 10 reports | 2026-12-22 | text, 2,936 characters | yes |
| Vox Congo | 10 reports | 2026-12-21 | text, 4,506 characters | yes |
| VPM | 6 reports | 2026-12-15 | text, 4,676 characters | yes |
| VRT NWS | 50 reports | 2026-11-30 | text, 3,439 characters | yes |
| VTDigger | 30 reports | 2026-12-21 | text, 5,108 characters | yes |
| Waco Tribune-Herald | 19 reports | 2023-04-14 | text, 1,150 characters | yes |
| Wall Street Journal | 20 reports | 2025-01-27 | text, 0 characters | none |
| WAMU | 10 reports | 2026-12-21 | preview and Source: refuses the app | does not load |
| Washington Examiner | 10 reports | 2026-12-22 | text, 860 characters | yes |
| Washington State Standard | 100 reports | 2026-12-21 | text, 3,212 characters | yes |
| Waterloo Region Record | 50 reports | 2023-10-30 | preview and Source: text only for subscribers or in a browser | yes |
| WBEZ Chicago | 16 reports | 2026-12-21 | text, 8,501 characters | yes |
| WDEL | 12 reports | 2026-12-22 | text, 5,324 characters | yes |
| West Virginia Public Broadcasting | offers no public feed, asleep |  |  |  |
| West Virginia Watch | 100 reports | 2026-12-21 | text, 5,546 characters | yes |
| WFYI | 5 reports | 2026-12-21 | text, 2,329 characters | yes |
| Windsor News Today | offers no public feed, asleep |  |  |  |
| Windsor Star | 7 reports | 2026-12-21 | text, 442 characters | yes |
| Winnipeg Free Press | 10 reports | 2026-12-22 | text, 5,070 characters | yes |
| Wired | 50 reports | 2026-12-21 | text, 6,824 characters | yes |
| Wisconsin Examiner | 100 reports | 2026-12-21 | preview and Source: refuses the app | does not load |
| Wisconsin Public Radio | 10 reports | 2026-12-21 | text, 3,308 characters | yes |
| WITF | 50 reports | 2026-12-21 | text, 4,421 characters | yes |
| World Health Organization | 83 reports | 2026-10-10 | text, 5,991 characters | yes |
| WPLN News | 16 reports | 2026-12-21 | text, 3,879 characters | yes |
| WTAW | 20 reports | 2026-12-22 | text, 3,929 characters | yes |
| WUNC | 8 reports | 2026-12-21 | text, 9,862 characters | yes |
| WUSF | 18 reports | 2026-12-22 | text, 6,059 characters | yes |
| WWNO | 10 reports | 2026-12-18 | text, 5,958 characters | yes |
| WyoFile | 10 reports | 2026-12-22 | text, 5,341 characters | yes |
| Wyoming Public Media | 8 reports | 2026-12-22 | text, 2,325 characters | yes |
| WYPR | 10 reports | 2026-12-21 | text, 3,200 characters | yes |
| Xinhua | offers no public feed, asleep |  |  |  |
| Yle Uutiset | 20 reports | 2026-12-22 | text, 1,477 characters | yes |
| Yonhap News | 92 reports | 2026-12-22 | text, 1,415 characters | yes |
| ZDNET | 25 reports | 2026-12-21 | text, 4,375 characters | yes |
| ZimLive | refuses the app, asleep |  |  |  |
