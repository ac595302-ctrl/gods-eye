import assert from 'node:assert/strict';
import {answerOf,choicesInQuestion,dateInQuestion,namedExactly,namedInReports,nameKey,namesInQuestion} from '../src/features/predictions/ui/questionReading';

// Predictions reads the question itself, with no model: the kind of answer, the day, the names (owner, 20 Dec 2026: the
// form was not "easy to use"). Expected values are written from a calendar, not from the code.
const now=new Date(2026,11,20,10);

for(const [question,answer] of [
 ['Will the Fed cut rates by the end of March?','yesno'],['Does Netflix report more than $0.68 a share?','yesno'],
 ['When will the port agreement be ratified?','date'],['What month will the vote take place?','date'],
 ['How many seats will the party win?','number'],['How high will inflation be in June?','number'],
 ['What will the price of gold be on March 1?','number'],['What will the closing price of AAPL be?','number'],
 ['Who will win the final?','names'],['Which country will host the summit?','names'],['What team will sign Sancho?','names'],
 ['What will the president announce?','yesno']] as const)assert.equal(answerOf(question),answer,question);

for(const [question,day] of [
 ['Will it happen by 2027-02-03?','2027-02-03'],
 ['Will the vote pass by March 31?','2027-03-31'],['Will the vote pass by December 24?','2026-12-24'],
 ['Will the vote pass before Jan 15th, 2028?','2028-01-14'],['Will it open on the 5th of May 2027?','2027-05-05'],
 ['Will the Fed cut rates by the end of March?','2027-03-31'],['Will it close by the end of the year?','2026-12-31'],
 ['Will it close by the end of 2027?','2027-12-31'],['Will it close by the end of the month?','2026-12-31'],
 ['Will rates fall before June?','2027-05-31'],['Will rates fall in February 2028?','2028-02-29'],
 ['Will rates fall next month?','2027-01-31'],['Will rates fall next quarter?','2027-03-31'],['Will rates fall this week?',null],
 ['Will rates fall next week?','2026-12-27'],['Will rates fall within 10 days?','2026-12-30'],['Will it happen in three months?','2027-03-20'],
 ['Will it happen before 2028?','2027-12-31'],['Will it happen by 2030?','2030-12-31'],['Will it happen tomorrow?','2026-12-21'],
 ['May the court hear the case?',null],['Will it have happened by March 3, 2020?',null],['Will Netflix report a profit?',null]] as const)assert.equal(dateInQuestion(question,now),day,question);

assert.deepEqual(namesInQuestion('Will Netflix (NFLX) report more than $0.68 a share?'),['NFLX','Netflix']);
assert.deepEqual(namesInQuestion('Will the Federal Reserve cut rates by the end of March?'),['Federal Reserve']);
assert.deepEqual(namesInQuestion('Will Trump and Xi meet before June?'),['Trump and Xi','Trump','Xi']);
assert.deepEqual(namesInQuestion('When will the Bank of England raise its rate?'),['Bank of England']);
assert.deepEqual(namesInQuestion('Will “The Odyssey” win Best Picture?').slice(0,1),['The Odyssey']);
assert.deepEqual(namesInQuestion('will rates fall next month?'),[]);
// A short month, as the drafted dates write it, is not looked up as a name; a person called Jan still is one.
assert.deepEqual(namesInQuestion('Will Netflix Jan 21, 2027 results beat by the end of Mar?'),['Netflix']);
assert.deepEqual(namesInQuestion('Will Jan Novak win before Sept. 3?'),['Jan Novak']);
// A company's legal form belongs to its name and is no name by itself.
assert.deepEqual(namesInQuestion('Will Netflix, Inc. close above $90 on January 15, 2027?'),['Netflix Inc']);
assert.deepEqual(namesInQuestion('Will Seagate, Ltd. or Micron, Inc. raise prices?'),['Seagate Ltd','Micron Inc']);

assert.deepEqual(choicesInQuestion('Who will win the final, Arsenal or the Chelsea Blues?'),['Arsenal','Chelsea Blues']);
assert.deepEqual(choicesInQuestion('Which side will lead: Harbour Union, Civic List, or Free Quay?'),['Harbour Union','Civic List','Free Quay']);
assert.deepEqual(choicesInQuestion('Who will win on Monday or Tuesday?'),[]);

// A legal form is not a difference; a similar name is never taken as the same one.
assert.equal(nameKey('Netflix, Inc.'),nameKey('Netflix'));
const record=(label:string,extra={})=>({id:label,label,kind:'entity',subtype:'organization',description:'',...extra});
assert.deepEqual(namedExactly('Netflix',[record('Netflix House'),record('Netflix, Inc.')]).map(item=>item.label),['Netflix, Inc.']);
assert.deepEqual(namedExactly('Trump',[record('Donald Trump'),record('Trump Organization')]),[]);
assert.deepEqual(namedExactly('Apple',[record('Apple',{blocked:'The listing is not reviewed.'})]),[],'a record that cannot be a subject is not chosen');

// The reports that Memory already linked may carry the fuller name of who the question names.
const linked=[{label:'Regional Port Council',articles:['A1']},{label:'Donald Trump',articles:['A1','A2']},{label:'Port of Trumpton',articles:['A1','A2','A3']}];
assert.equal(namedInReports('Will Trump sign the port bill?',linked)?.label,'Donald Trump');
assert.equal(namedInReports('Will the Regional Port Council agree?',linked)?.label,'Regional Port Council');
assert.equal(namedInReports('Will rates fall?',linked),undefined);
console.log('prediction question reading: ok');
