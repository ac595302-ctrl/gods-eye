/** Scene scripts (owner, 12 Dec 2026: models "write code much better"; the Node Engine must let them build the way they
 * build in Blender). A scene script is a small JavaScript-like program a model writes to describe a construct. The app
 * never runs it as JavaScript: this file reads it into a syntax tree and sceneScriptRun.ts walks that tree with its own
 * bounded evaluator, which can only produce scene data. The language is the everyday subset models write fluently:
 * const/let, functions and arrows, loops, conditionals, arrays, objects, template strings and Math. There is no
 * access to the host: no this, new, class, import, regular expressions, prototypes or global objects. */

export type Node={type:string;at:number}&Record<string,any>;
export class SceneScriptError extends Error{
 constructor(message:string,readonly at:number|undefined,readonly line?:number,readonly column?:number){super(message);this.name='SceneScriptError';}
}
/** Line and column (both from 1) of an offset in the source. */
export function lineOf(source:string,at:number){let line=1,start=0;for(let i=0;i<at&&i<source.length;i++)if(source.charCodeAt(i)===10){line++;start=i+1;}return {line,column:at-start+1};}
export function scriptError(source:string,message:string,at?:number){
 if(at===undefined)return new SceneScriptError(message,undefined);
 const {line,column}=lineOf(source,at);return new SceneScriptError(`Line ${line}: ${message}`,at,line,column);
}

type Token={kind:'num'|'str'|'name'|'punct'|'template'|'eof';value:any;at:number;nl:boolean;end:number};
const PUNCT=['>>>=','...','===','!==','**=','<<=','>>=','>>>','&&=','||=','??=','=>','==','!=','<=','>=','&&','||','??','?.','++','--','+=','-=','*=','/=','%=','&=','|=','^=','**','<<','>>',
 '{','}','(',')','[',']',';',',','.','<','>','+','-','*','/','%','!','?',':','=','&','|','^','~'];
const UNAVAILABLE=new Set(['this','new','class','import','export','super','yield','await','async','with','delete','instanceof','in','try','catch','throw','switch','case','default','var','void','eval','arguments','debugger','extends','static','get','set']);
const KEYWORDS=new Set(['const','let','function','return','if','else','for','of','while','do','break','continue','true','false','null','typeof','undefined']);
export const MAX_SCRIPT_CHARS=200_000;

/** Reads the source into tokens. Template strings carry their parts and the tokens of each ${…}. */
export function tokenize(source:string,offset=0,end=source.length):Token[]{
 const out:Token[]=[];let at=offset,nl=false;
 const fail=(message:string,where=at)=>{throw scriptError(source,message,where);};
 while(at<end){
  const c=source[at];
  if(c==='\n'){nl=true;at++;continue;}
  if(c===' '||c==='\t'||c==='\r'||c==='\f'||c==='\v'||c==='\u00a0'||c==='\ufeff'){at++;continue;}
  if(c==='/'&&source[at+1]==='/'){while(at<end&&source[at]!=='\n')at++;continue;}
  if(c==='/'&&source[at+1]==='*'){const close=source.indexOf('*/',at+2);if(close<0||close>=end)fail('A comment is not closed.');if(source.slice(at,close).includes('\n'))nl=true;at=close+2;continue;}
  const start=at;
  if(/[0-9]/.test(c)||(c==='.'&&/[0-9]/.test(source[at+1]||''))){
   let text='';
   if(c==='0'&&/[xXbBoO]/.test(source[at+1]||'')){const base=/[xX]/.test(source[at+1])?16:/[bB]/.test(source[at+1])?2:8;at+=2;const digits=base===16?/[0-9a-fA-F_]/:base===2?/[01_]/:/[0-7_]/;while(at<end&&digits.test(source[at]))text+=source[at++];
    const value=parseInt(text.replace(/_/g,''),base);if(!text||Number.isNaN(value))fail('A number is not readable.',start);out.push({kind:'num',value,at:start,nl,end:at});nl=false;continue;}
   while(at<end&&/[0-9_]/.test(source[at]))text+=source[at++];
   if(source[at]==='.'&&source[at+1]!=='.'){text+=source[at++];while(at<end&&/[0-9_]/.test(source[at]))text+=source[at++];}
   if(/[eE]/.test(source[at]||'')&&/[0-9+-]/.test(source[at+1]||'')){text+=source[at++];if(/[+-]/.test(source[at]))text+=source[at++];while(at<end&&/[0-9]/.test(source[at]))text+=source[at++];}
   if(/[A-Za-z_$]/.test(source[at]||''))fail(source[at]==='n'?'BigInt numbers are not available in scene scripts.':'A number runs into a name.',start);
   out.push({kind:'num',value:Number(text.replace(/_/g,'')),at:start,nl,end:at});nl=false;continue;
  }
  if(/[A-Za-z_$\u00c0-\uffff]/.test(c)){let name='';while(at<end&&/[A-Za-z0-9_$\u00c0-\uffff]/.test(source[at]))name+=source[at++];out.push({kind:'name',value:name,at:start,nl,end:at});nl=false;continue;}
  if(c==='"'||c==="'"){
   at++;let value='';
   for(;;){if(at>=end)fail('A string is not closed.',start);const d=source[at];if(d===c){at++;break;}if(d==='\n')fail('A string runs past the end of its line.',start);
    if(d==='\\'){const [text,next]=escape(source,at,fail);value+=text;at=next;continue;}value+=d;at++;}
   out.push({kind:'str',value,at:start,nl,end:at});nl=false;continue;
  }
  if(c==='`'){
   at++;const quasis:string[]=[],exprs:Token[][]=[];let text='';
   for(;;){
    if(at>=end)fail('A template string is not closed.',start);const d=source[at];
    if(d==='`'){at++;quasis.push(text);break;}
    if(d==='\\'){const [piece,next]=escape(source,at,fail);text+=piece;at=next;continue;}
    if(d==='$'&&source[at+1]==='{'){
     quasis.push(text);text='';at+=2;const open=at;let depth=0,quote='';
     for(;;){if(at>=end)fail('A ${…} in a template string is not closed.',open);const e=source[at];
      if(quote){if(e==='\\')at++;else if(e===quote)quote='';at++;continue;}
      if(e==='"'||e==="'"||e==='`'){quote=e;at++;continue;}
      if(e==='{')depth++;else if(e==='}'){if(!depth)break;depth--;}at++;}
     exprs.push(tokenize(source,open,at));at++;continue;
    }
    text+=d;at++;
   }
   out.push({kind:'template',value:{quasis,exprs},at:start,nl,end:at});nl=false;continue;
  }
  const punct=PUNCT.find(p=>source.startsWith(p,at));
  if(!punct)fail(`The character “${c}” is not part of the scene script language.`);
  // Optional chaining is ?. only when no digit follows (a ? .5 : 1 stays a conditional).
  if(punct==='?.'&&/[0-9]/.test(source[at+2]||'')){out.push({kind:'punct',value:'?',at,nl,end:at+1});at++;nl=false;continue;}
  out.push({kind:'punct',value:punct,at,nl,end:at+punct!.length});at+=punct!.length;nl=false;
 }
 out.push({kind:'eof',value:null,at:end,nl,end});
 return out;
}
function escape(source:string,at:number,fail:(message:string,where?:number)=>never):[string,number]{
 const e=source[at+1];
 const simple:Record<string,string>={n:'\n',t:'\t',r:'\r',b:'\b',f:'\f',v:'\v','0':'\0','\\':'\\',"'":"'",'"':'"','`':'`','$':'$','\n':''};
 if(e in simple)return [simple[e],at+2];
 if(e==='x'){const hex=source.slice(at+2,at+4);if(!/^[0-9a-fA-F]{2}$/.test(hex))fail('A \\x escape needs two hex digits.',at);return [String.fromCharCode(parseInt(hex,16)),at+4];}
 if(e==='u'){
  if(source[at+2]==='{'){const close=source.indexOf('}',at+3),hex=source.slice(at+3,close);if(close<0||!/^[0-9a-fA-F]{1,6}$/.test(hex)||parseInt(hex,16)>0x10ffff)fail('A \\u{…} escape is not readable.',at);return [String.fromCodePoint(parseInt(hex,16)),close+1];}
  const hex=source.slice(at+2,at+6);if(!/^[0-9a-fA-F]{4}$/.test(hex))fail('A \\u escape needs four hex digits.',at);return [String.fromCharCode(parseInt(hex,16)),at+6];
 }
 if(e===undefined)fail('A string ends in a backslash.',at);
 return [e,at+2];
}

const BINARY:Record<string,number>={'??':1,'||':2,'&&':3,'|':4,'^':5,'&':6,'==':7,'!=':7,'===':7,'!==':7,'<':8,'>':8,'<=':8,'>=':8,'<<':9,'>>':9,'>>>':9,'+':10,'-':10,'*':11,'/':11,'%':11,'**':12};
const ASSIGN=new Set(['=','+=','-=','*=','/=','%=','**=','<<=','>>=','>>>=','&=','|=','^=','&&=','||=','??=']);

/** Parses a whole script, or (for the streamed preview) a run of complete top-level statements. */
export function parseScript(source:string,offset=0,end=source.length):Node{
 if(source.length>MAX_SCRIPT_CHARS)throw scriptError(source,`A scene script is limited to ${MAX_SCRIPT_CHARS.toLocaleString('en-US')} characters.`);
 const parser=new Parser(source,tokenize(source,offset,end));
 const body:Node[]=[];while(!parser.is('eof'))body.push(parser.statement());
 return {type:'Program',at:offset,body};
}

class Parser{
 private i=0;
 constructor(private source:string,private tokens:Token[]){}
 private get t(){return this.tokens[this.i];}
 private peek(n=1){return this.tokens[Math.min(this.i+n,this.tokens.length-1)];}
 is(kind:Token['kind'],value?:any){const t=this.t;return t.kind===kind&&(value===undefined||t.value===value);}
 private isPunct(value:string){return this.is('punct',value);}
 private isName(value:string){return this.is('name',value);}
 private fail(message:string,at=this.t.at):never{throw scriptError(this.source,message,at);}
 private describe(t:Token){return t.kind==='eof'?'the end of the script':t.kind==='template'?'a template string':t.kind==='str'?`the string "${String(t.value).slice(0,30)}"`:`“${t.value}”`;}
 private next(){const t=this.t;if(t.kind!=='eof')this.i++;return t;}
 private expect(value:string){if(!this.isPunct(value))this.fail(`Expected “${value}” but found ${this.describe(this.t)}.`);return this.next();}
 private eat(value:string){if(this.isPunct(value)){this.next();return true;}return false;}
 private name(){const t=this.t;if(t.kind!=='name')this.fail(`Expected a name but found ${this.describe(t)}.`);this.checkName(t);this.next();return t.value as string;}
 private checkName(t:Token){
  if(UNAVAILABLE.has(t.value))this.fail(`“${t.value}” is not available in scene scripts.`,t.at);
  if(KEYWORDS.has(t.value)&&t.value!=='undefined')this.fail(`“${t.value}” cannot be used as a name.`,t.at);
 }
 /** A statement ends at a semicolon, a line break, a closing brace or the end (JavaScript's automatic semicolons). */
 private end(){if(this.eat(';'))return;if(this.isPunct('}')||this.is('eof')||this.t.nl)return;this.fail(`Expected the end of the statement but found ${this.describe(this.t)}.`);}

 statement():Node{
  const t=this.t;
  if(t.kind==='punct'){
   if(t.value===';'){this.next();return {type:'Empty',at:t.at};}
   if(t.value==='{')return this.block();
  }
  if(t.kind==='name'){
   switch(t.value){
    case 'const':case 'let':{const node=this.declaration();this.end();return node;}
    case 'var':this.fail('Use const or let; var is not available in scene scripts.');
    case 'function':{this.next();const name=this.name();const fn=this.functionRest(t.at,name);return {type:'FunctionDeclaration',at:t.at,name,fn};}
    case 'if':{this.next();this.expect('(');const test=this.expression();this.expect(')');const then=this.statement();const otherwise=this.isName('else')?(this.next(),this.statement()):null;return {type:'If',at:t.at,test,then,otherwise};}
    case 'while':{this.next();this.expect('(');const test=this.expression();this.expect(')');return {type:'While',at:t.at,test,body:this.statement()};}
    case 'do':{this.next();const body=this.statement();if(!this.isName('while'))this.fail('Expected while after a do block.');this.next();this.expect('(');const test=this.expression();this.expect(')');this.eat(';');return {type:'DoWhile',at:t.at,test,body};}
    case 'for':return this.forStatement();
    case 'return':{this.next();const argument=this.isPunct(';')||this.isPunct('}')||this.is('eof')||this.t.nl?null:this.expression();this.end();return {type:'Return',at:t.at,argument};}
    case 'break':case 'continue':{this.next();if(this.t.kind==='name'&&!this.t.nl)this.fail('Labels are not available in scene scripts.');this.end();return {type:t.value==='break'?'Break':'Continue',at:t.at};}
   }
  }
  const expression=this.expression();this.end();return {type:'Expression',at:t.at,expression};
 }
 private block():Node{const open=this.expect('{');const body:Node[]=[];while(!this.isPunct('}')){if(this.is('eof'))this.fail('A block is not closed with “}”.',open.at);body.push(this.statement());}this.next();return {type:'Block',at:open.at,body};}
 private declaration(allowNoInit=false):Node{
  const t=this.next(),kind=t.value as 'const'|'let',declarations:Node[]=[];
  do{const target=this.pattern();let init:Node|null=null;
   if(this.eat('='))init=this.assignment();
   else if(kind==='const'&&!allowNoInit)this.fail('A const needs a value (const name = value).');
   else if(target.type!=='Identifier'&&!allowNoInit)this.fail('A destructuring declaration needs a value.');
   declarations.push({type:'Declarator',at:target.at,target,init});
  }while(this.eat(','));
  return {type:'Declaration',at:t.at,kind,declarations};
 }
 private forStatement():Node{
  const t=this.next();this.expect('(');
  if((this.isName('const')||this.isName('let'))){
   const save=this.i;const kind=this.next().value;const target=this.pattern();
   if(this.isName('of')){this.next();const iterable=this.assignment();this.expect(')');return {type:'ForOf',at:t.at,kind,target,iterable,body:this.statement()};}
   if(this.isName('in'))this.fail('for…in is not available; use for (const key of Object.keys(object)).');
   this.i=save;
  }
  const init=this.isPunct(';')?null:(this.isName('const')||this.isName('let'))?this.declaration(true):{type:'Expression',at:this.t.at,expression:this.expression()};
  this.expect(';');const test=this.isPunct(';')?null:this.expression();this.expect(';');
  const update=this.isPunct(')')?null:this.expression();this.expect(')');
  return {type:'For',at:t.at,init,test,update,body:this.statement()};
 }
 private pattern():Node{
  const t=this.t;
  if(this.isPunct('[')){this.next();const elements:(Node|null)[]=[];
   while(!this.isPunct(']')){
    if(this.isPunct(',')){this.next();elements.push(null);continue;}
    if(this.eat('...')){elements.push({type:'Rest',at:this.t.at,argument:this.pattern()});if(!this.isPunct(']'))this.fail('A rest element must be last.');break;}
    elements.push(this.patternDefault());if(!this.isPunct(']'))this.expect(',');
   }
   this.expect(']');return {type:'ArrayPattern',at:t.at,elements};}
  if(this.isPunct('{')){this.next();const properties:Node[]=[];
   while(!this.isPunct('}')){
    if(this.eat('...')){properties.push({type:'Rest',at:this.t.at,argument:{type:'Identifier',at:this.t.at,name:this.name()}});if(!this.isPunct('}'))this.fail('A rest property must be last.');break;}
    const keyToken=this.t;const key=keyToken.kind==='str'?(this.next(),String(keyToken.value)):keyToken.kind==='num'?(this.next(),String(keyToken.value)):(this.next(),keyToken.kind==='name'?keyToken.value:this.fail(`Expected a property name but found ${this.describe(keyToken)}.`,keyToken.at));
    let value:Node;
    if(this.eat(':'))value=this.patternDefault();
    else{if(keyToken.kind!=='name')this.fail('A shorthand property needs a name.',keyToken.at);this.checkName(keyToken);value={type:'Identifier',at:keyToken.at,name:key};if(this.eat('='))value={type:'DefaultPattern',at:keyToken.at,target:value,fallback:this.assignment()};}
    properties.push({type:'PatternProperty',at:keyToken.at,key,value});
    if(!this.isPunct('}'))this.expect(',');
   }
   this.expect('}');return {type:'ObjectPattern',at:t.at,properties};}
  return {type:'Identifier',at:t.at,name:this.name()};
 }
 private patternDefault():Node{const target=this.pattern();return this.eat('=')?{type:'DefaultPattern',at:target.at,target,fallback:this.assignment()}:target;}
 private functionRest(at:number,name?:string):Node{
  this.expect('(');const params=this.parameters(')');const body=this.block();
  return {type:'Function',at,name,params,body,arrow:false};
 }
 private parameters(close:string):Node[]{
  const params:Node[]=[];
  while(!this.isPunct(close)){
   if(this.eat('...')){params.push({type:'Rest',at:this.t.at,argument:this.pattern()});if(!this.isPunct(close))this.fail('A rest parameter must be last.');break;}
   params.push(this.patternDefault());if(!this.isPunct(close))this.expect(',');
  }
  this.expect(close);return params;
 }

 expression():Node{
  const first=this.assignment();if(!this.isPunct(','))return first;
  const expressions=[first];while(this.eat(','))expressions.push(this.assignment());
  return {type:'Sequence',at:first.at,expressions};
 }
 /** Whether the tokens from here are an arrow function's parameters: ( … ) => or name =>. */
 private arrowAhead(){
  if(this.t.kind==='name'&&this.peek().kind==='punct'&&this.peek().value==='=>'&&!this.peek().nl)return true;
  if(!this.isPunct('('))return false;
  let depth=0;for(let j=this.i;j<this.tokens.length;j++){const t=this.tokens[j];if(t.kind==='eof')return false;
   if(t.kind==='punct'){if(t.value==='('||t.value==='['||t.value==='{')depth++;else if(t.value===')'||t.value===']'||t.value==='}'){depth--;if(!depth){const after=this.tokens[j+1];return Boolean(after&&after.kind==='punct'&&after.value==='=>'&&!after.nl);}}}}
  return false;
 }
 private assignment():Node{
  const t=this.t;
  if(this.arrowAhead()){
   const params=this.t.kind==='name'?[{type:'Identifier',at:this.t.at,name:this.name()}]:(this.next(),this.parameters(')'));
   this.expect('=>');
   const body=this.isPunct('{')?this.block():this.assignment();
   return {type:'Function',at:t.at,params,body,arrow:true};
  }
  const left=this.conditional();
  if(this.t.kind==='punct'&&ASSIGN.has(this.t.value)){
   const op=this.next().value;
   if(left.type!=='Identifier'&&left.type!=='Member')this.fail('Only a name or a property can be assigned.',left.at);
   if(left.type==='Member'&&left.optional)this.fail('An optional chain cannot be assigned.',left.at);
   return {type:'Assign',at:left.at,op,target:left,value:this.assignment()};
  }
  return left;
 }
 private conditional():Node{
  const test=this.binary(0);
  if(!this.eat('?'))return test;
  const then=this.assignment();this.expect(':');const otherwise=this.assignment();
  return {type:'Conditional',at:test.at,test,then,otherwise};
 }
 private binary(min:number):Node{
  let left=this.unary();
  for(;;){
   const t=this.t;if(t.kind!=='punct')return left;const precedence=BINARY[t.value];
   if(precedence===undefined||precedence<=min)return left;
   this.next();
   // ** is right-associative; every other operator is left-associative.
   const right=t.value==='**'?this.binary(precedence-1):this.binary(precedence);
   left={type:t.value==='&&'||t.value==='||'||t.value==='??'?'Logical':'Binary',at:left.at,op:t.value,left,right};
  }
 }
 private unary():Node{
  const t=this.t;
  if(t.kind==='punct'&&['!','-','+','~'].includes(t.value)){this.next();const argument=this.unary();if(this.isPunct('**'))this.fail('Put the unary expression in brackets before **.');return {type:'Unary',at:t.at,op:t.value,argument};}
  if(t.kind==='name'&&t.value==='typeof'){this.next();return {type:'Unary',at:t.at,op:'typeof',argument:this.unary()};}
  if(t.kind==='punct'&&(t.value==='++'||t.value==='--')){this.next();const argument=this.unary();if(argument.type!=='Identifier'&&argument.type!=='Member')this.fail(`${t.value} needs a name or a property.`,t.at);return {type:'Update',at:t.at,op:t.value,prefix:true,argument};}
  const value=this.postfix();
  if(this.t.kind==='punct'&&(this.t.value==='++'||this.t.value==='--')&&!this.t.nl){
   const op=this.next().value;if(value.type!=='Identifier'&&value.type!=='Member')this.fail(`${op} needs a name or a property.`,value.at);
   return {type:'Update',at:value.at,op,prefix:false,argument:value};
  }
  return value;
 }
 private postfix():Node{
  let value=this.primary(),chain=false;
  for(;;){
   const t=this.t;
   if(this.isPunct('.')){this.next();const name=this.t;if(name.kind!=='name')this.fail(`Expected a property name after “.” but found ${this.describe(name)}.`);this.next();value={type:'Member',at:value.at,object:value,property:name.value,computed:false,optional:false,chain};continue;}
   if(this.isPunct('?.')){this.next();chain=true;
    if(this.isPunct('(')){this.next();value={type:'Call',at:value.at,callee:value,args:this.args(),optional:true,chain};continue;}
    if(this.isPunct('[')){this.next();const property=this.expression();this.expect(']');value={type:'Member',at:value.at,object:value,property,computed:true,optional:true,chain};continue;}
    const name=this.t;if(name.kind!=='name')this.fail('Expected a property name after “?.”.');this.next();value={type:'Member',at:value.at,object:value,property:name.value,computed:false,optional:true,chain};continue;}
   if(this.isPunct('[')){this.next();const property=this.expression();this.expect(']');value={type:'Member',at:value.at,object:value,property,computed:true,optional:false,chain};continue;}
   if(this.isPunct('(')){this.next();value={type:'Call',at:value.at,callee:value,args:this.args(),optional:false,chain};continue;}
   if(t.kind==='template'&&!t.nl)this.fail('Tagged templates are not available in scene scripts.');
   return value;
  }
 }
 private args():Node[]{
  const out:Node[]=[];
  while(!this.isPunct(')')){if(this.is('eof'))this.fail('A call is not closed with “)”.');
   out.push(this.isPunct('...')?{type:'Spread',at:this.next().at,argument:this.assignment()}:this.assignment());
   if(this.is('eof'))this.fail('A call is not closed with “)”.');
   if(!this.isPunct(')'))this.expect(',');}
  this.next();return out;
 }
 private primary():Node{
  const t=this.t;
  switch(t.kind){
   case 'num':this.next();return {type:'Literal',at:t.at,value:t.value};
   case 'str':this.next();return {type:'Literal',at:t.at,value:t.value};
   case 'template':{this.next();const {quasis,exprs}=t.value as {quasis:string[];exprs:Token[][]};
    return {type:'Template',at:t.at,quasis,expressions:exprs.map(tokens=>{const inner=new Parser(this.source,tokens);if(inner.is('eof'))this.fail('An empty ${} in a template string.',t.at);const node=inner.expression();if(!inner.is('eof'))inner.fail('Unexpected text inside ${…}.');return node;})};}
   case 'name':{
    if(t.value==='true'||t.value==='false'){this.next();return {type:'Literal',at:t.at,value:t.value==='true'};}
    if(t.value==='null'){this.next();return {type:'Literal',at:t.at,value:null};}
    if(t.value==='undefined'){this.next();return {type:'Literal',at:t.at,value:undefined};}
    if(t.value==='function'){this.next();const name=this.t.kind==='name'?this.name():undefined;return this.functionRest(t.at,name);}
    this.checkName(t);this.next();return {type:'Identifier',at:t.at,name:t.value};
   }
   case 'punct':
    if(t.value==='('){this.next();const inner=this.expression();this.expect(')');return {...inner,parenthesized:true};}
    if(t.value==='['){this.next();const elements:Node[]=[];
     while(!this.isPunct(']')){if(this.is('eof'))this.fail('An array is not closed with “]”.',t.at);
      if(this.isPunct(',')){this.fail('Arrays with holes are not available; write undefined.');}
      elements.push(this.isPunct('...')?{type:'Spread',at:this.next().at,argument:this.assignment()}:this.assignment());
      if(this.is('eof'))this.fail('An array is not closed with “]”.',t.at);
      if(!this.isPunct(']'))this.expect(',');}
     this.next();return {type:'Array',at:t.at,elements};}
    if(t.value==='{'){this.next();const properties:Node[]=[];
     while(!this.isPunct('}')){if(this.is('eof'))this.fail('An object is not closed with “}”.',t.at);
      if(this.isPunct('...')){properties.push({type:'Spread',at:this.next().at,argument:this.assignment()});if(!this.isPunct('}'))this.expect(',');continue;}
      const keyToken=this.t;let key:string|Node;
      if(keyToken.kind==='name'||keyToken.kind==='str'){key=String(keyToken.value);this.next();}
      else if(keyToken.kind==='num'){key=String(keyToken.value);this.next();}
      else if(this.isPunct('[')){this.next();key=this.assignment();this.expect(']');}
      else this.fail(`Expected a property name but found ${this.describe(keyToken)}.`);
      if(this.eat(':'))properties.push({type:'Property',at:keyToken.at,key,value:this.assignment()});
      else if(this.isPunct('(')&&typeof key==='string'){properties.push({type:'Property',at:keyToken.at,key,value:this.functionRest(keyToken.at,key)});}
      else{if(keyToken.kind!=='name')this.fail('A shorthand property needs a name.',keyToken.at);this.checkName(keyToken);properties.push({type:'Property',at:keyToken.at,key,value:{type:'Identifier',at:keyToken.at,name:key}});}
      if(this.is('eof'))this.fail('An object is not closed with “}”.',t.at);
      if(!this.isPunct('}'))this.expect(',');}
     this.next();return {type:'Object',at:t.at,properties};}
    if(t.value==='/')this.fail('Regular expressions are not available in scene scripts.');
  }
  this.fail(`Unexpected ${this.describe(t)}.`);
 }
}

/** The end of the longest run of complete top-level statements in streamed source, from `from` (a statement boundary
 * already accepted), for the live preview. A boundary is a line break or semicolon at the top level; it is accepted
 * only when the next line starts with something that cannot continue the statement (not `.`, an operator or `else`)
 * and the text up to it parses (`parses`), so `foo()\n  .bar()`, `if (a) x()\nelse y()` and a for header followed by
 * its body on the next line are never cut. Returns `from` when nothing more is complete. */
export function completePrefix(source:string,from:number,parses:(start:number,end:number)=>boolean):number{
 let depth=0,quote='',comment='',lastEnd=from,pending=-1;
 const templateDepth:number[]=[];
 for(let at=from;at<source.length;at++){
  const c=source[at];
  if(comment==='line'){if(c==='\n'){comment='';if(!depth)pending=at+1;}continue;}
  if(comment==='block'){if(c==='*'&&source[at+1]==='/'){comment='';at++;}continue;}
  if(quote){
   if(c==='\\'){at++;continue;}
   if(quote==='`'){if(c==='`')quote='';else if(c==='$'&&source[at+1]==='{'){templateDepth.push(depth);depth++;quote='';at++;}continue;}
   if(c===quote)quote='';else if(c==='\n')return lastEnd;continue;
  }
  if(c==='/'&&source[at+1]==='/'){comment='line';at++;continue;}
  if(c==='/'&&source[at+1]==='*'){comment='block';at++;continue;}
  if(c===' '||c==='\t'||c==='\r'||c==='\n'){if(c==='\n'&&!depth)pending=at+1;continue;}
  if(pending>=0){
   // The first character after a boundary: it decides whether the statement before it is complete.
   const word=/^[A-Za-z_$][\w$]*/.exec(source.slice(at,at+12))?.[0];
   if(word!==undefined&&at+word.length>=source.length)return lastEnd;
   if((c==='+'||c==='-')&&at+1>=source.length)return lastEnd;
   const continues=/[.?:+\-*/%&|^=<>,)\]}]/.test(c)&&!((c==='+'&&source[at+1]==='+')||(c==='-'&&source[at+1]==='-'))||word==='else';
   if(!continues&&parses(lastEnd,pending))lastEnd=pending;
   pending=-1;
  }
  if(c==='"'||c==="'"||c==='`'){quote=c;continue;}
  if(c==='('||c==='['||c==='{')depth++;
  else if(c===')'||c===']'||c==='}'){depth--;if(templateDepth.length&&depth===templateDepth[templateDepth.length-1]){templateDepth.pop();quote='`';continue;}if(depth<0)return lastEnd;}
  else if(c===';'&&!depth)pending=at+1;
 }
 return lastEnd;
}
