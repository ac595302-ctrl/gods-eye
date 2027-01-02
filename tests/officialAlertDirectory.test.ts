import assert from 'node:assert/strict';
import {parseAuthorityDirectory} from '../src/features/world-map/server/live/authorityDirectory';
import {OFFICIAL_ALERT_DIRECTORY,searchOfficialAlertDirectory} from '../src/features/world-map/runtime/officialAlertDirectory';
assert.equal(searchOfficialAlertDirectory(' israel ')[0]?.authority,'Home Front Command');
const source = {countryName:'Example',authorityCountry:'ex',authorityAbbrev:'test',sourceIsOfficial:true,
  registerUrl:'https://alertingauthority.wmo.int/authorities.php?recId=5', byLanguage:[{code:'en',name:'Example: Weather service'}]};
const additional = parseAuthorityDirectory({sources:[{source},{source},null,
  {source:{...source,registerUrl:source.registerUrl+'#bad'}},
  {source:{...source,registerUrl:'https://untrusted.example/authorities.php?recId=4'}},
  {source:{...source,registerUrl:source.registerUrl+'1',sourceIsOfficial:false}}]});
assert.equal(additional.length,1);
assert.equal(searchOfficialAlertDirectory('example test',additional)[0]?.authority,'Weather service');
assert.equal(searchOfficialAlertDirectory('IDF',additional)[0]?.authority,'Home Front Command');
assert.equal(searchOfficialAlertDirectory('united weather').length,2);
assert.equal(searchOfficialAlertDirectory('unlisted country').length,0);
assert.equal(new Set(OFFICIAL_ALERT_DIRECTORY.map(row=>row.url)).size,OFFICIAL_ALERT_DIRECTORY.length);
assert(OFFICIAL_ALERT_DIRECTORY.every(row=>new URL(row.url).protocol==='https:'));
console.log('Official alert directory search and links passed');
