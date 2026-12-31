import type {InvestigatePane} from './tools';

/** What a look-up gives, before the first one: the parts of the answer by name, in the form that the answer has. */
type Expect=readonly [title:string,line:string];
export const EXPECTS:Partial<Record<InvestigatePane,readonly Expect[]>>={
 domain:[['Registration','Who registered it, through whom, and until when.'],['Where it points','Its addresses, name servers and mail protection.'],['Names on certificates','Other names that use the same certificates.'],['How it looked','Public screenshots and the months archived each year.']],
 host:[['Network','Who holds the address and the block it is in.'],['Open services','Ports already known to be open, and what usually runs there.'],['Possible weaknesses','Published references for the software seen, by year.'],['Names','Host names that use the address.']],
 history:[['Every archived copy','The months that have a copy, on one chart.'],['Two versions compared','The exact lines that were added and removed.'],['The copy itself','Opens the archived page for the date you choose.']],
 username:[['Public pages','Profile pages that use the name, with links.'],['Kinds of site','The pages counted by the kind of site.'],['What was checked','How many sites answered, and which did not.']],
 company:[['Register entry','Legal name, office, status and register number.'],['Who owns whom','Reported parents and subsidiaries, as a tree.'],['Sanctions list','Names spelled alike on the US list.'],['Names like it','Other registered companies to choose from.']],
 spending:[['Money by year','Contracts and grants in each of the last ten years.'],['Who paid','The departments, with the share of each.'],['Largest contracts','What each was for, when it began, and the record of it.']],
 nonprofit:[['The last tax year','What came in, what was spent, what it owns and owes.'],['Money by year','Income beside spending, for up to fifteen years.'],['Tax returns','Each return, to open and read.']],
 aircraft:[['The aircraft','Its type, its country and who it is registered to.'],['A photo','From people who photograph aircraft, with their name.'],['Where it is','Its position, height and speed, when it sends them.']],
 flaw:[['The flaw','What it does, and how serious it is.'],['Used in attacks','Whether it is on the US list, and the chance in the next 30 days.'],['What it affects','The products and the versions.'],['For a product name','Its newest flaws, from newest to oldest.']],
 wallet:[['Balance','What the address holds now, and its number of transactions.'],['Recent money in and out','The last payments, drawn by their size.'],['Over time','Money in above the line, money out below it.'],['Counterparties','The other addresses, and any that is on a list.']],
 mail:[['The path','Each server the message passed, and the time it took.'],['Sender checks','Whether the sending domain vouches for it.'],['Worth checking','What does not add up in the headers.']],
 shadow:[['Times that fit','The time or times of day that match the shadow.'],['Height of the sun','Its height through the day, with the matching times marked.'],['Sun on this date','Sunrise, sunset and its highest point at the place.']],
};
export default function Expects({pane}:{pane:InvestigatePane}){
 const items=EXPECTS[pane];
 return items?<section className="inv-section inv-expects" aria-label="What you get"><dl>{items.map(([title,line])=><div key={title}><dt>{title}</dt><dd>{line}</dd></div>)}</dl></section>:null;
}
