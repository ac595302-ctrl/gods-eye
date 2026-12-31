/** Words that say nothing about what a headline reports. */
export const COMMON = new Set('a an the and or of to in on at for with from by as is are was were be been it its this that after over into about says said will has have had new his her their who what when how why not but than more amid out up us vs'.split(' '));
export const wordKey = (word: string) => word.toLowerCase().replace(/['’]s$/, '').replace(/[^\p{L}\p{N}]/gu, '');

/** Words that judge, praise or charge (loaded language), with their common forms. A run of a headline's own words is
 * framing only when it holds one of these, or is a lowercase compound such as "second-degree" (owner, 17 Dec 2026:
 * "Some marks are on words that are only another angle of the story, not framing": details such as "send emails and
 * edit files" or "Starting At $100 A Month" are another angle, not framing). */
export const LOADED = new Set(('star stars hero heroes historic landmark grabs grab grabbed slams slam slammed blasts blast blasted rips '
  + 'ripped torches torched destroys destroyed hostile pathetic chaos chaotic radical extremist extreme shocking shock '
  + 'shocked stunning stuns stunned bombshell disaster disastrous crisis scandal scandals controversial embattled defiant '
  + 'mocks mocked ridicules ridiculed meltdown scathing damning devastating devastated unprecedented dramatic dramatically '
  + 'massive huge miracle triumph triumphant humiliating humiliation humiliated disgrace disgraced shameful bold sweeping '
  + 'unhinged bizarre wild alarming alarm dire doomed sneaky secretly quietly finally claims claim claimed insists insisted '
  + 'admits admitted concedes conceded boasts boasted brags touts touted hails hailed praises praised lashes lashed fumes '
  + 'fuming furious fury outrage outraged outrageous slammed accuses accused blames blamed attacks attacked war '
  + 'crackdown cracks lies lying liar fake hoax rigged corrupt corruption reckless dangerous threat threatens threatened '
  + 'fears feared panic panicked scramble scrambles surge surges soars soared plunges plunged plummets plummeted collapse '
  + 'collapses tumbles slump spectacular brilliant genius stupid absurd ridiculous laughable embarrassing embarrassment '
  + 'gaffe blunder fiasco debacle catastrophe catastrophic nightmare horror horrific brutal brutally savage vicious '
  + 'controversy clash clashes feud showdown battle fight slaps slapped snubs snubbed defies defied caves caved '
  + 'backtracks backtracked flip-flops dodges dodged evades evaded downplays downplayed hypes hyped overhyped').split(' '));
