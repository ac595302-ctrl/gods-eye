import {scriptError,type Node} from './parse';

/** The scene script evaluator: walks the syntax tree from parse.ts with its own values and scopes. Nothing in a script
 * can reach a JavaScript object of the host: arrays and plain objects are the script's own data (objects have no
 * prototype, and __proto__, prototype and constructor are refused as keys), functions are the script's closures or
 * the host's listed builtins, and properties of arrays, strings and numbers come from fixed method tables. Every
 * evaluation step counts against a budget, and the wall clock is checked as it runs, so a loop that never ends
 * stops with a readable error instead of hanging the app. */

export class Closure{constructor(readonly node:Node,readonly scope:Scope,readonly name:string){}}
/** A host function a script may call. `props` are its own read-only properties (Number.isInteger, …). */
export class Builtin{constructor(readonly name:string,readonly call:(args:Value[],run:Evaluator,at:number)=>Value,readonly props?:Record<string,Value>){}}
export type Value=undefined|null|boolean|number|string|Value[]|ScriptObject|Closure|Builtin;
export type ScriptObject={[key:string]:Value};
export const isObject=(value:Value):value is ScriptObject=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&!(value instanceof Closure)&&!(value instanceof Builtin);
export const newObject=(entries?:Iterable<[string,Value]>):ScriptObject=>{const out=Object.create(null) as ScriptObject;if(entries)for(const [k,v] of entries)out[k]=v;return out;};
const FORBIDDEN=new Set(['__proto__','prototype','constructor']);

export type Limits={steps:number;milliseconds:number;depth:number;arrayLength:number;stringLength:number;objectKeys:number};
export const DEFAULT_LIMITS:Limits={steps:12_000_000,milliseconds:4000,depth:200,arrayLength:250_000,stringLength:250_000,objectKeys:50_000};

class Scope{
 private vars=new Map<string,{value:Value;constant:boolean;ready:boolean}>();
 constructor(readonly parent:Scope|null){}
 declare(name:string,value:Value,constant:boolean,run:Evaluator,at:number){if(this.vars.has(name))throw run.error(`${name} is already declared in this block.`,at);this.vars.set(name,{value,constant,ready:true});}
 hoist(name:string){this.vars.set(name,{value:undefined,constant:false,ready:true});}
 /** let/const are unusable until their declaration runs (JavaScript's temporal dead zone). */
 reserve(name:string){if(!this.vars.has(name))this.vars.set(name,{value:undefined,constant:false,ready:false});}
 initialise(name:string,value:Value,constant:boolean){this.vars.set(name,{value,constant,ready:true});}
 find(name:string):{value:Value;constant:boolean;ready:boolean}|undefined{let scope:Scope|null=this;while(scope){const slot=scope.vars.get(name);if(slot)return slot;scope=scope.parent;}return undefined;}
}
const BREAK={kind:'break'} as const,CONTINUE={kind:'continue'} as const;
type Completion=undefined|typeof BREAK|typeof CONTINUE|{kind:'return';value:Value};

export class Evaluator{
 steps=0;private started=Date.now();private depth=0;
 readonly globals:Scope;
 constructor(public source:string,globals:Record<string,Value>,readonly limits:Limits=DEFAULT_LIMITS){
  this.globals=new Scope(null);for(const [name,value] of Object.entries(globals))this.globals.initialise(name,value,true);
 }
 error(message:string,at?:number){return scriptError(this.source,message,at);}
 private tick(at:number){
  if(++this.steps>this.limits.steps)throw this.error(`The script ran past its ${this.limits.steps.toLocaleString('en-US')}-step limit (a loop that never ends, or far too much work).`,at);
  if((this.steps&0xffff)===0&&Date.now()-this.started>this.limits.milliseconds)throw this.error(`The script ran longer than ${this.limits.milliseconds/1000} seconds.`,at);
 }
 /** Runs a program's statements in the global scope (the streamed preview runs one run of statements at a time). */
 runProgram(program:Node){
  this.hoist(program.body,this.globals);
  for(const statement of program.body){const done=this.exec(statement,this.globals);if(done)throw this.error(done.kind==='return'?'return is only allowed inside a function.':`${done.kind} is only allowed inside a loop.`,statement.at);}
 }
 private hoist(body:Node[],scope:Scope){
  for(const statement of body){
   if(statement.type==='FunctionDeclaration')scope.initialise(statement.name,new Closure(statement.fn,scope,statement.name),false);
   else if(statement.type==='Declaration')for(const d of statement.declarations)for(const name of patternNames(d.target))scope.reserve(name);
  }
 }

 exec(node:Node,scope:Scope):Completion{
  this.tick(node.at);
  switch(node.type){
   case 'Empty':case 'FunctionDeclaration':return;
   case 'Expression':this.eval(node.expression,scope);return;
   case 'Declaration':
    for(const d of node.declarations){const value=d.init?this.eval(d.init,scope):undefined;if(d.init&&d.init.type==='Function'&&d.target.type==='Identifier'&&value instanceof Closure&&!d.init.name)this.bind(d.target,new Closure(value.node,value.scope,d.target.name),scope,node.kind);else this.bind(d.target,value,scope,node.kind);}
    return;
   case 'Block':{const inner=new Scope(scope);this.hoist(node.body,inner);for(const statement of node.body){const done=this.exec(statement,inner);if(done)return done;}return;}
   case 'If':return truthy(this.eval(node.test,scope))?this.exec(node.then,scope):node.otherwise?this.exec(node.otherwise,scope):undefined;
   case 'While':
    while(truthy(this.eval(node.test,scope))){const done=this.exec(node.body,scope);if(done===BREAK)break;if(done&&done!==CONTINUE)return done;}
    return;
   case 'DoWhile':
    do{const done=this.exec(node.body,scope);if(done===BREAK)break;if(done&&done!==CONTINUE)return done;}while(truthy(this.eval(node.test,scope)));
    return;
   case 'For':{
    const loop=new Scope(scope);
    if(node.init){if(node.init.type==='Declaration'){for(const d of node.init.declarations)for(const name of patternNames(d.target))loop.reserve(name);}this.exec(node.init,loop);}
    const perIteration=node.init?.type==='Declaration'&&node.init.kind==='let'?patternNamesOf(node.init):[];
    let current=loop;
    for(;;){
     if(node.test&&!truthy(this.eval(node.test,current)))break;
     const done=this.exec(node.body,current);if(done===BREAK)break;if(done&&done!==CONTINUE)return done;
     // Each iteration has its own copy of the let variables, so closures made in the loop keep their own value.
     if(perIteration.length){const next=new Scope(scope);for(const name of perIteration)next.initialise(name,current.find(name)!.value,false);current=next;}
     if(node.update)this.eval(node.update,current);
    }
    return;
   }
   case 'ForOf':{
    const iterable=this.eval(node.iterable,scope);
    const items=Array.isArray(iterable)?iterable:typeof iterable==='string'?Array.from(iterable):null;
    if(!items)throw this.error(`for…of needs an array or a string, not ${describe(iterable)}.`,node.iterable.at);
    for(let index=0;index<items.length;index++){
     const inner=new Scope(scope);this.bind(node.target,items[index],inner,node.kind);
     const done=this.exec(node.body,inner);if(done===BREAK)break;if(done&&done!==CONTINUE)return done;
    }
    return;
   }
   case 'Return':return {kind:'return',value:node.argument?this.eval(node.argument,scope):undefined};
   case 'Break':return BREAK;
   case 'Continue':return CONTINUE;
  }
  throw this.error(`Unknown statement ${node.type}.`,node.at);
 }

 private bind(target:Node,value:Value,scope:Scope,kind:'const'|'let'|'param'|'assign'){
  switch(target.type){
   case 'Identifier':
    if(kind==='assign'){this.assign(target.name,value,scope,target.at);return;}
    if(kind==='param'){scope.declare(target.name,value,false,this,target.at);return;}
    scope.initialise(target.name,value,kind==='const');return;
   case 'DefaultPattern':this.bind(target.target,value===undefined?this.eval(target.fallback,scope):value,scope,kind);return;
   case 'ArrayPattern':{
    const items=Array.isArray(value)?value:typeof value==='string'?Array.from(value):null;
    if(!items)throw this.error(`Cannot unpack ${describe(value)} as an array.`,target.at);
    target.elements.forEach((element:Node|null,index:number)=>{if(!element)return;if(element.type==='Rest')this.bind(element.argument,items.slice(index),scope,kind);else this.bind(element,items[index],scope,kind);});
    return;
   }
   case 'ObjectPattern':{
    if(value===null||value===undefined)throw this.error(`Cannot unpack ${describe(value)} as an object.`,target.at);
    const used=new Set<string>();
    for(const property of target.properties){
     if(property.type==='Rest'){const rest=newObject();if(isObject(value))for(const key of Object.keys(value))if(!used.has(key))rest[key]=value[key];this.bind(property.argument,rest,scope,kind);continue;}
     used.add(property.key);this.bind(property.value,this.member(value,property.key,property.at),scope,kind);
    }
    return;
   }
  }
  throw this.error('This cannot be assigned.',target.at);
 }
 private assign(name:string,value:Value,scope:Scope,at:number){
  const slot=scope.find(name);
  if(!slot)throw this.error(`${name} is not declared; use const or let first.`,at);
  if(!slot.ready)throw this.error(`${name} is used before its declaration.`,at);
  if(slot.constant)throw this.error(`${name} is a const and cannot be changed; use let.`,at);
  slot.value=value;
 }

 eval(node:Node,scope:Scope):Value{
  this.tick(node.at);
  switch(node.type){
   case 'Literal':return node.value;
   case 'Identifier':{const slot=scope.find(node.name);if(!slot)throw this.error(`${node.name} is not defined.`,node.at);if(!slot.ready)throw this.error(`${node.name} is used before its declaration.`,node.at);return slot.value;}
   case 'Template':{let text=node.quasis[0];node.expressions.forEach((expression:Node,index:number)=>{text+=toText(this.eval(expression,scope))+node.quasis[index+1];});return this.text(text,node.at);}
   case 'Array':{const out:Value[]=[];for(const element of node.elements){if(element.type==='Spread'){const items=this.eval(element.argument,scope);if(!Array.isArray(items)&&typeof items!=='string')throw this.error(`Only an array or a string can be spread into an array, not ${describe(items)}.`,element.at);for(const item of items)out.push(item);}else out.push(this.eval(element,scope));}return this.array(out,node.at);}
   case 'Object':{
    const out=newObject();
    for(const property of node.properties){
     if(property.type==='Spread'){const from=this.eval(property.argument,scope);if(isObject(from))for(const key of Object.keys(from))out[key]=from[key];else if(Array.isArray(from))from.forEach((item,index)=>{out[String(index)]=item;});else if(from!==null&&from!==undefined)throw this.error(`Only an object can be spread into an object, not ${describe(from)}.`,property.at);continue;}
     const key=typeof property.key==='string'?property.key:toKey(this.eval(property.key,scope));
     if(FORBIDDEN.has(key))throw this.error(`“${key}” cannot be used as a property name.`,property.at);
     const value=this.eval(property.value,scope);
     out[key]=value instanceof Closure&&property.value.type==='Function'&&!property.value.name?new Closure(value.node,value.scope,key):value;
    }
    if(Object.keys(out).length>this.limits.objectKeys)throw this.error('An object has too many properties.',node.at);
    return out;
   }
   case 'Function':return new Closure(node,scope,node.name||'function');
   case 'Unary':{
    if(node.op==='typeof'&&node.argument.type==='Identifier'&&!scope.find(node.argument.name))return 'undefined';
    const value=this.eval(node.argument,scope);
    switch(node.op){case '!':return !truthy(value);case '-':return -toNumber(value);case '+':return toNumber(value);case '~':return ~toNumber(value);case 'typeof':return typeOf(value);}
    break;
   }
   case 'Update':{
    const old=toNumber(this.eval(node.argument,scope)),next=node.op==='++'?old+1:old-1;
    this.store(node.argument,next,scope);return node.prefix?next:old;
   }
   case 'Binary':return this.binary(node.op,this.eval(node.left,scope),this.eval(node.right,scope),node.at);
   case 'Logical':{const left=this.eval(node.left,scope);
    if(node.op==='&&')return truthy(left)?this.eval(node.right,scope):left;
    if(node.op==='||')return truthy(left)?left:this.eval(node.right,scope);
    return left===null||left===undefined?this.eval(node.right,scope):left;}
   case 'Conditional':return truthy(this.eval(node.test,scope))?this.eval(node.then,scope):this.eval(node.otherwise,scope);
   case 'Assign':{
    if(node.op==='='){const value=this.eval(node.value,scope);this.store(node.target,value,scope);return value;}
    const current=this.eval(node.target,scope);
    if(node.op==='&&='){if(!truthy(current))return current;const value=this.eval(node.value,scope);this.store(node.target,value,scope);return value;}
    if(node.op==='||='){if(truthy(current))return current;const value=this.eval(node.value,scope);this.store(node.target,value,scope);return value;}
    if(node.op==='??='){if(current!==null&&current!==undefined)return current;const value=this.eval(node.value,scope);this.store(node.target,value,scope);return value;}
    const value=this.binary(node.op.slice(0,-1),current,this.eval(node.value,scope),node.at);this.store(node.target,value,scope);return value;
   }
   case 'Sequence':{let value:Value;for(const expression of node.expressions)value=this.eval(expression,scope);return value;}
   case 'Member':{
    const object=this.eval(node.object,scope);
    if(node.optional&&(object===null||object===undefined))return undefined;
    return this.member(object,node.computed?toKey(this.eval(node.property,scope)):node.property,node.at);
   }
   case 'Call':{
    let callee:Value;
    if(node.callee.type==='Member'){const object=this.eval(node.callee.object,scope);if(node.callee.optional&&(object===null||object===undefined))return undefined;callee=this.member(object,node.callee.computed?toKey(this.eval(node.callee.property,scope)):node.callee.property,node.callee.at);}
    else callee=this.eval(node.callee,scope);
    if(node.optional&&(callee===null||callee===undefined))return undefined;
    const args:Value[]=[];
    for(const argument of node.args){if(argument.type==='Spread'){const items=this.eval(argument.argument,scope);if(!Array.isArray(items))throw this.error(`Only an array can be spread into a call, not ${describe(items)}.`,argument.at);args.push(...items);}else args.push(this.eval(argument,scope));}
    if(!(callee instanceof Closure)&&!(callee instanceof Builtin))throw this.error(`${calleeName(node.callee)} is not a function (it is ${describe(callee)}).`,node.at);
    return this.call(callee,args,node.at);
   }
  }
  throw this.error(`Unknown expression ${node.type}.`,node.at);
 }

 /** Calls a script function or a builtin (builtins such as Array.map call back through here). */
 call(fn:Value,args:Value[],at:number):Value{
  if(fn instanceof Builtin)return fn.call(args,this,at);
  if(!(fn instanceof Closure))throw this.error(`${describe(fn)} is not a function.`,at);
  if(this.depth+1>this.limits.depth)throw this.error(`Functions called each other more than ${this.limits.depth} levels deep (endless recursion?).`,at);
  this.depth++;
  try{
   const scope=new Scope(fn.scope),node=fn.node;
   node.params.forEach((param:Node,index:number)=>{if(param.type==='Rest')this.bind(param.argument,this.array(args.slice(index),at),scope,'param');else this.bind(param,args[index],scope,param.type==='Identifier'?'param':'let');});
   if(node.body.type!=='Block')return this.eval(node.body,scope);
   const body=new Scope(scope);this.hoist(node.body.body,body);
   for(const statement of node.body.body){const done=this.exec(statement,body);if(done){if(done.kind==='return')return done.value;throw this.error(`${done.kind} is only allowed inside a loop.`,statement.at);}}
   return undefined;
  }finally{this.depth--;}
 }

 private store(target:Node,value:Value,scope:Scope){
  if(target.type==='Identifier'){this.assign(target.name,value,scope,target.at);return;}
  const object=this.eval(target.object,scope),key=target.computed?toKey(this.eval(target.property,scope)):target.property as string;
  if(Array.isArray(object)){
   const index=Number(key);
   if(!Number.isInteger(index)||index<0||String(index)!==key)throw this.error(key==='length'?'Set an array’s length by slicing it instead.':`An array index must be a whole number, not “${key}”.`,target.at);
   if(index>object.length)throw this.error(`Index ${index} leaves a hole after the array’s end (${object.length}); use push.`,target.at);
   if(index>=this.limits.arrayLength)throw this.error('An array is too long.',target.at);
   object[index]=value;return;
  }
  if(isObject(object)){
   if(FORBIDDEN.has(key))throw this.error(`“${key}” cannot be used as a property name.`,target.at);
   if(!(key in object)&&Object.keys(object).length>=this.limits.objectKeys)throw this.error('An object has too many properties.',target.at);
   object[key]=value;return;
  }
  throw this.error(`Cannot set “${key}” on ${describe(object)}.`,target.at);
 }

 member(object:Value,key:string,at:number):Value{
  if(object===null||object===undefined)throw this.error(`Cannot read “${key}” of ${object===null?'null':'undefined'}.`,at);
  if(FORBIDDEN.has(key))throw this.error(`“${key}” is not available in scene scripts.`,at);
  if(Array.isArray(object)){
   if(key==='length')return object.length;
   const index=Number(key);if(Number.isInteger(index)&&String(index)===key)return object[index];
   const method=ARRAY_METHODS[key];if(method)return new Builtin(key,(args,run,callAt)=>method(object,args,run,callAt));
   throw this.error(`Arrays have no “${key}”.`,at);
  }
  if(typeof object==='string'){
   if(key==='length')return object.length;
   const index=Number(key);if(Number.isInteger(index)&&String(index)===key)return object[index];
   const method=STRING_METHODS[key];if(method)return new Builtin(key,(args,run,callAt)=>method(object,args,run,callAt));
   throw this.error(`Strings have no “${key}”.`,at);
  }
  if(typeof object==='number'){
   const method=NUMBER_METHODS[key];if(method)return new Builtin(key,args=>method(object,args));
   throw this.error(`Numbers have no “${key}”.`,at);
  }
  if(isObject(object))return Object.hasOwn(object,key)?object[key]:undefined;
  if(object instanceof Closure||object instanceof Builtin){if(key==='name')return object.name;if(object instanceof Builtin&&object.props&&Object.hasOwn(object.props,key))return object.props[key];throw this.error(`Functions have no “${key}”.`,at);}
  throw this.error(`${describe(object)} has no “${key}”.`,at);
 }

 binary(op:string,left:Value,right:Value,at:number):Value{
  switch(op){
   case '+':{const a=primitive(left),b=primitive(right);if(typeof a==='string'||typeof b==='string')return this.text(toText(a)+toText(b),at);return toNumber(a)+toNumber(b);}
   case '-':return toNumber(left)-toNumber(right);
   case '*':return toNumber(left)*toNumber(right);
   case '/':return toNumber(left)/toNumber(right);
   case '%':return toNumber(left)%toNumber(right);
   case '**':return toNumber(left)**toNumber(right);
   case '&':return toNumber(left)&toNumber(right);
   case '|':return toNumber(left)|toNumber(right);
   case '^':return toNumber(left)^toNumber(right);
   case '<<':return toNumber(left)<<toNumber(right);
   case '>>':return toNumber(left)>>toNumber(right);
   case '>>>':return toNumber(left)>>>toNumber(right);
   case '===':return left===right;
   case '!==':return left!==right;
   case '==':return looseEqual(left,right);
   case '!=':return !looseEqual(left,right);
   case '<':case '>':case '<=':case '>=':{const a=primitive(left),b=primitive(right);
    const [x,y]=typeof a==='string'&&typeof b==='string'?[a,b]:[toNumber(a),toNumber(b)];
    return op==='<'?x<y:op==='>'?x>y:op==='<='?x<=y:x>=y;}
  }
  throw this.error(`Unknown operator ${op}.`,at);
 }
 array(items:Value[],at:number){if(items.length>this.limits.arrayLength)throw this.error(`An array is longer than ${this.limits.arrayLength.toLocaleString('en-US')} items.`,at);return items;}
 text(value:string,at:number){if(value.length>this.limits.stringLength)throw this.error('A string is too long.',at);return value;}
}

function patternNames(target:Node):string[]{
 switch(target.type){
  case 'Identifier':return [target.name];
  case 'DefaultPattern':return patternNames(target.target);
  case 'Rest':return patternNames(target.argument);
  case 'ArrayPattern':return target.elements.flatMap((element:Node|null)=>element?patternNames(element):[]);
  case 'ObjectPattern':return target.properties.flatMap((property:Node)=>patternNames(property.type==='Rest'?property.argument:property.value));
 }
 return [];
}
const patternNamesOf=(declaration:Node)=>declaration.declarations.flatMap((d:Node)=>patternNames(d.target));
const calleeName=(node:Node):string=>node.type==='Identifier'?node.name:node.type==='Member'&&!node.computed?`${calleeName(node.object)}.${node.property}`:'This';

export const truthy=(value:Value)=>value!==undefined&&value!==null&&value!==false&&value!==0&&value!==''&&!Number.isNaN(value);
export function typeOf(value:Value){if(value===null)return 'object';if(value instanceof Closure||value instanceof Builtin)return 'function';if(Array.isArray(value))return 'object';return typeof value;}
export function describe(value:Value):string{
 if(value===undefined)return 'undefined';if(value===null)return 'null';
 if(Array.isArray(value))return `an array of ${value.length}`;
 if(value instanceof Closure||value instanceof Builtin)return `the function ${value.name}`;
 if(typeof value==='object')return 'an object';
 if(typeof value==='string')return `the string "${value.slice(0,40)}"`;
 return String(value);
}
function primitive(value:Value):Value{
 if(Array.isArray(value))return value.map(item=>item===null||item===undefined?'':toText(primitive(item))).join(',');
 if(value instanceof Closure||value instanceof Builtin)return `[function ${value.name}]`;
 if(isObject(value))return '[object Object]';
 return value;
}
export function toNumber(value:Value):number{const p=primitive(value);if(typeof p==='number')return p;if(p===undefined)return NaN;if(p===null)return 0;if(typeof p==='boolean')return p?1:0;const text=String(p).trim();return text===''?0:Number(text);}
export function toText(value:Value):string{const p=primitive(value);return p===undefined?'undefined':p===null?'null':String(p);}
const toKey=(value:Value)=>typeof value==='string'?value:toText(value);
const isPrimitive=(value:Value)=>value===null||value===undefined||typeof value==='number'||typeof value==='string'||typeof value==='boolean';
function looseEqual(a:Value,b:Value){
 if((a===null||a===undefined)&&(b===null||b===undefined))return true;
 if(isPrimitive(a)&&isPrimitive(b))return a==b;// eslint-disable-line eqeqeq
 return a===b;
}

type Method<T>=(self:T,args:Value[],run:Evaluator,at:number)=>Value;
const fn=(value:Value,run:Evaluator,at:number,name:string)=>{if(!(value instanceof Closure)&&!(value instanceof Builtin))throw run.error(`${name} needs a function, not ${describe(value)}.`,at);return value;};
const int=(value:Value,fallback:number)=>value===undefined?fallback:Math.trunc(toNumber(value))||0;
const rel=(value:Value,length:number,fallback:number)=>{const n=int(value,fallback);return n<0?Math.max(0,length+n):Math.min(length,n);};
export const ARRAY_METHODS:Record<string,Method<Value[]>>={
 map:(self,[f],run,at)=>{const g=fn(f,run,at,'map');return run.array(self.map((item,index)=>run.call(g,[item,index,self],at)),at);},
 forEach:(self,[f],run,at)=>{const g=fn(f,run,at,'forEach');self.forEach((item,index)=>{run.call(g,[item,index,self],at);});return undefined;},
 filter:(self,[f],run,at)=>{const g=fn(f,run,at,'filter');return self.filter((item,index)=>truthy(run.call(g,[item,index,self],at)));},
 find:(self,[f],run,at)=>{const g=fn(f,run,at,'find');return self.find((item,index)=>truthy(run.call(g,[item,index,self],at)));},
 findIndex:(self,[f],run,at)=>{const g=fn(f,run,at,'findIndex');return self.findIndex((item,index)=>truthy(run.call(g,[item,index,self],at)));},
 some:(self,[f],run,at)=>{const g=fn(f,run,at,'some');return self.some((item,index)=>truthy(run.call(g,[item,index,self],at)));},
 every:(self,[f],run,at)=>{const g=fn(f,run,at,'every');return self.every((item,index)=>truthy(run.call(g,[item,index,self],at)));},
 reduce:(self,args,run,at)=>{const g=fn(args[0],run,at,'reduce');if(args.length<2&&!self.length)throw run.error('reduce of an empty array needs a start value.',at);let index=args.length<2?1:0,acc=args.length<2?self[0]:args[1];for(;index<self.length;index++)acc=run.call(g,[acc,self[index],index,self],at);return acc;},
 flatMap:(self,[f],run,at)=>{const g=fn(f,run,at,'flatMap');const out:Value[]=[];self.forEach((item,index)=>{const value=run.call(g,[item,index,self],at);if(Array.isArray(value))out.push(...value);else out.push(value);});return run.array(out,at);},
 flat:(self,[depth],run,at)=>{const flat=(items:Value[],d:number):Value[]=>items.flatMap(item=>Array.isArray(item)&&d>0?flat(item,d-1):[item]);return run.array(flat(self,int(depth,1)),at);},
 concat:(self,args,run,at)=>run.array(self.concat(...args.map(item=>Array.isArray(item)?item:[item])),at),
 slice:(self,[a,b])=>self.slice(rel(a,self.length,0),rel(b,self.length,self.length)),
 splice:(self,[a,b,...items],run,at)=>{const start=rel(a,self.length,0);const removed=self.splice(start,b===undefined?self.length-start:Math.max(0,int(b,0)),...items);run.array(self,at);return removed;},
 push:(self,items,run,at)=>{for(const item of items)self.push(item);run.array(self,at);return self.length;},
 pop:self=>self.pop(),shift:self=>self.shift(),
 unshift:(self,items,run,at)=>{self.unshift(...items);run.array(self,at);return self.length;},
 indexOf:(self,[item])=>self.indexOf(item),lastIndexOf:(self,[item])=>self.lastIndexOf(item),includes:(self,[item])=>self.includes(item),
 join:(self,[separator],run,at)=>run.text(self.map(item=>item===null||item===undefined?'':toText(item)).join(separator===undefined?',':toText(separator)),at),
 reverse:self=>self.reverse(),
 sort:(self,[f],run,at)=>{if(f===undefined)return self.sort((a,b)=>{const x=toText(a),y=toText(b);return x<y?-1:x>y?1:0;});const g=fn(f,run,at,'sort');return self.sort((a,b)=>toNumber(run.call(g,[a,b],at))||0);},
 fill:(self,[value,a,b])=>self.fill(value,rel(a,self.length,0),rel(b,self.length,self.length)),
 at:(self,[index])=>{const n=int(index,0);return self[n<0?self.length+n:n];},
 entries:(self,_,run,at)=>run.array(self.map((item,index)=>[index,item]),at),
 keys:(self,_,run,at)=>run.array(self.map((_item,index)=>index),at),
};
export const STRING_METHODS:Record<string,Method<string>>={
 slice:(self,[a,b])=>self.slice(rel(a,self.length,0),rel(b,self.length,self.length)),
 substring:(self,[a,b])=>self.substring(int(a,0),b===undefined?self.length:int(b,0)),
 toUpperCase:self=>self.toUpperCase(),toLowerCase:self=>self.toLowerCase(),trim:self=>self.trim(),trimStart:self=>self.trimStart(),trimEnd:self=>self.trimEnd(),
 split:(self,[separator,limit],run,at)=>run.array(separator===undefined?[self]:self.split(toText(separator),limit===undefined?undefined:int(limit,0)),at),
 padStart:(self,[length,fill],run,at)=>run.text(self.padStart(Math.min(int(length,0),run.limits.stringLength),fill===undefined?' ':toText(fill)),at),
 padEnd:(self,[length,fill],run,at)=>run.text(self.padEnd(Math.min(int(length,0),run.limits.stringLength),fill===undefined?' ':toText(fill)),at),
 repeat:(self,[count],run,at)=>{const n=int(count,0);if(n<0||self.length*n>run.limits.stringLength)throw run.error('A repeated string is too long.',at);return self.repeat(n);},
 includes:(self,[part])=>self.includes(toText(part)),startsWith:(self,[part])=>self.startsWith(toText(part)),endsWith:(self,[part])=>self.endsWith(toText(part)),
 indexOf:(self,[part])=>self.indexOf(toText(part)),
 replace:(self,[part,by])=>{if(typeof by!=='string')return self.replace(toText(part),toText(by));return self.replace(toText(part),()=>by);},
 replaceAll:(self,[part,by],run,at)=>run.text(self.split(toText(part)).join(toText(by)),at),
 charAt:(self,[index])=>self.charAt(int(index,0)),charCodeAt:(self,[index])=>self.charCodeAt(int(index,0)),
 at:(self,[index])=>{const n=int(index,0);return self[n<0?self.length+n:n];},
 concat:(self,args,run,at)=>run.text(self+args.map(toText).join(''),at),
};
export const NUMBER_METHODS:Record<string,(self:number,args:Value[])=>Value>={
 toFixed:(self,[digits])=>self.toFixed(Math.min(20,Math.max(0,int(digits,0)))),
 toPrecision:(self,[digits])=>digits===undefined?String(self):self.toPrecision(Math.min(21,Math.max(1,int(digits,1)))),
 toString:(self,[radix])=>self.toString(radix===undefined?10:Math.min(36,Math.max(2,int(radix,10)))),
};
