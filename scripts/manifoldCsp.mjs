import {createHash} from 'node:crypto';

// Manifold 3.2.1's Emscripten Embind loader generates two kinds of JS adapter with Function().
// Desktop permits WASM compilation, but intentionally denies JS string evaluation. These ordinary closures
// perform the same typed conversions/calls/destruction without code generation. Vendor files stay untouched.
// Version/source hash is a deliberate fail-closed review boundary; preserve Manifold's Apache-2.0 licence.
const PINNED_SHA256='9392f8e3b7f9d3cae83c0e7c5a17acaaf017230b8931b3739fb21ea4c852a0b5';
const invoker=`function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc,isAsync){
 if(argTypes.length<2)throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!");
 const method=argTypes[1]!==null&&classType!==null,expected=argTypes.length-2;
 const invoke=function(...args){
  if(args.length!==expected)throwBindingError('function '+humanName+' called with '+args.length+' arguments, expected '+expected);
  const destructors=usesDestructorStack(argTypes)?[]:null,wired=[];
  if(method)wired.push(argTypes[1].toWireType(destructors,this));
  for(let i=0;i<expected;i++)wired.push(argTypes[i+2].toWireType(destructors,args[i]));
  const result=cppInvokerFunc(cppTargetFunc,...wired);
  if(destructors)runDestructors(destructors);
  else for(let i=method?1:2;i<argTypes.length;i++)if(argTypes[i].destructorFunction!==null)argTypes[i].destructorFunction(wired[i-(method?1:2)]);
  if(argTypes[0].name!=="void")return argTypes[0].fromWireType(result);
 };
 Object.defineProperty(invoke,'length',{value:expected});return createNamedFunction(humanName,invoke);
}`;
const caller=`function __emval_get_method_caller(argCount,argTypes,kind){
 argTypes>>>=0;const types=emval_lookupTypes(argCount,argTypes),retType=types.shift();
 const invoke=function(obj,func,destructorsRef,args){
  let offset=0;const values=[];
  for(const type of types){values.push(type.readValueFromPointer(args+offset));offset+=type.argPackAdvance;}
  const result=kind===1?Reflect.construct(func,values):kind===0?Reflect.apply(func,obj,values):Reflect.apply(Function.prototype.call,func,values);
  if(!retType.isVoid)return emval_returnValue(retType,destructorsRef,result);
 };
 return emval_addMethodCaller(createNamedFunction('methodCaller<('+types.map(type=>type.name).join(', ')+') => '+retType.name+'>',invoke));
}`;
export function manifoldCspSource(code){
 if(createHash('sha256').update(code).digest('hex')!==PINNED_SHA256)throw Error('Manifold CSP adapter: pinned loader changed; review its bindings before updating.');
 const replace=(start,end,replacement)=>{const a=code.indexOf(start),b=code.indexOf(end,a+start.length);if(a<0||b<0)throw Error('Manifold CSP adapter boundary missing.');code=code.slice(0,a)+replacement+code.slice(b);};
 replace('function craftInvokerFunction(','var __embind_register_class_constructor',invoker);
 replace('function __emval_get_method_caller(','function __emval_get_property',caller);
 if(code.includes('newFunc(Function,'))throw Error('Manifold CSP adapter left a dynamic JS factory.');
 return code;
}
/** @returns {import('vite').Plugin} */
export function manifoldCspPlugin(){return {name:'manifold-csp-static-bindings',enforce:'pre',transform(code,id){
 if(!id.replaceAll('\\','/').endsWith('/node_modules/manifold-3d/manifold.js'))return null;
 return {code:manifoldCspSource(code),map:null};
}};}
