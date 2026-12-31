import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';
import { createHttpRequestLifetime } from '../../../server/httpRequestLifetime';
const signals=new AsyncLocalStorage<AbortSignal>();
export const currentReaderSignal=()=>signals.getStore();
/** Scope only reader endpoints; do not alter unrelated transport authority. */
export const readerRequestLifetime:RequestHandler=(req,res,next)=>{
 const lifetime=createHttpRequestLifetime(req,res);
 signals.run(lifetime.signal,()=>next());
};
export const withReaderWorkSignal=<T>(signal:AbortSignal,work:()=>T):T=>signals.run(signal,work);
