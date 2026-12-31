import {z} from 'zod';
export const datasetInputSchema=z.object({name:z.string().trim().min(1).max(180),format:z.enum(['csv','tsv','json']),text:z.string().min(1).max(15*1024*1024)}).strict();
export const datasetQuerySchema=z.object({datasetId:z.string().uuid(),version:z.string().regex(/^[a-f0-9]{64}$/),operation:z.enum(['count','sum','mean','min','max']),column:z.number().int().min(0).max(255).optional(),filters:z.array(z.object({column:z.number().int().min(0).max(255),operator:z.enum(['eq','contains','gt','lt']),value:z.union([z.string().max(1000),z.number().finite()])}).strict()).max(8).default([])}).strict();
export type DatasetQuery=z.infer<typeof datasetQuerySchema>;
export type DatasetCell=string|number|boolean|null;
export interface TypedDataset{id:string;version:string;name:string;headers:string[];rows:DatasetCell[][];sourceRecords:number[];estimatedBytes:number}
export interface DatasetProfile{id:string;version:string;name:string;rows:number;columns:Array<{index:number;name:string;empty:number;numeric:number;text:number;boolean:number}>;coverage:'complete-parsed-input';formulaEvaluation:false}
export interface CalculationReceipt{id:string;datasetId:string;version:string;operation:DatasetQuery['operation'];column?:number;result:number|null;sourceRowCount:number;matchedRows:number;usedRows:number;excludedRows:number;sourceRecordSample:number[];matchedRecordSample:number[];query:DatasetQuery;method:string;createdAt:string}
