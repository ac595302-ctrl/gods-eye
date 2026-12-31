/** A small transparent vocabulary for action wording, not a translator or an
 * entity resolver. It is used only with a shared retained actor AND an unmapped
 * shared subject. A broad category or translated action cannot form a Story. */
const groups:Record<string,string[]>={
 declare:['declares','declared','declaring','declara','declarou','declaro','declare','declarer','declarado','dichiara','dichiarato'],
 outbreak:['outbreak','outbreaks','brote','brotes','flambee','flambees','focolaio','surto'],
 emergency:['emergency','emergencies','emergencia','emergencias','urgence','urgences','emergenza'],
 international:['international','internationale','internacional','internazionale'],
 reopen:['reopen','reopened','reopens','reopening','reabierto','reabre','reouverture','rouvre','riaperto','reabertura'],
 inspection:['inspection','inspections','inspeccion','inspecciones','ispezione','inspecao'],
 reduce:['reduce','reduces','reduced','reduction','reductions','lowered','lowers','cuts','cut','recorta','reduz','reduit','baisse','abbassa'],
};
export const coverageLexemeMap=new Map(Object.entries(groups).flatMap(([canonical,words])=>words.map(word=>[word,canonical] as const)));
export const coverageActionTerms=new Set(Object.keys(groups));
