import {z} from 'zod';

/** Contracts for Predictions (docs/PREDICTIONS_SPEC_2026-11-05.md). Outcomes are a closed,
 * declared set; numeric and date questions are asked as declared ranges (bins). Every model
 * output is validated by the host before anything is committed; the model never writes or acts. */
export const PREDICTION_SCHEMA='gods-eye.prediction.v1';
export const RECOMMENDATION_ACTIONS=['watch_subject','verify_claim','review_source','research_question','gather_evidence'] as const;
export type RecommendationAction=typeof RECOMMENDATION_ACTIONS[number];

const id=z.string().trim().min(1).max(160);
/** How many records someone can choose for one question. */
export const MOST_CHOSEN_RECORDS=40;
const digest=z.string().regex(/^[0-9a-f]{64}$/);
/** Exact retained calculation issued by the price-history owner. */
export const priceReceiptProofSchema=z.object({
 recordId:id,recordRevision:z.number().int().nonnegative(),sourceId:id,sourceVersion:id,
 sourceGeneration:z.number().int().nonnegative(),policyRevision:id,payloadSha256:digest,
 edition:digest,symbol:z.string().regex(/^[A-Z0-9.^=-]{1,24}$/),currency:z.string().regex(/^[A-Z]{3}$/),
 mic:z.string().regex(/^[A-Z0-9]{4}$/),reviewId:id,listingInstrumentId:id,
 level:z.number().finite().positive(),horizon:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).strict();
export type PriceReceiptProof=z.infer<typeof priceReceiptProofSchema>;
export const predictionQuestionSchema=z.object({
 subjectId:id,
 /** Further subjects the question is about ("Will A beat B?"), up to three. Each binds like the first. */
 relatedSubjectIds:z.array(id).max(3).optional(),
 /** Records the person chose for it (reports, a table, a note): always part of its evidence. */
 evidenceRecordIds:z.array(id).max(MOST_CHOSEN_RECORDS).optional(),
 requiredPriceEvidence:priceReceiptProofSchema.optional(),
 /** How much of what Memory links to the subjects is read: what fits the question (the default), or everything. */
 memoryReach:z.enum(['best','all']).optional(),
 /** How the outcomes were made: categorical by default; numeric or date ranges for those questions. */
 form:z.enum(['categorical','numeric_range','date_range']).optional(),
 text:z.string().trim().min(10).max(600),
 outcomes:z.array(z.object({id:z.string().trim().regex(/^[a-z0-9_-]{1,40}$/),label:z.string().trim().min(1).max(120),criterion:z.string().trim().min(10).max(600),resolvingSourceKind:z.string().trim().min(3).max(120)}).strict()).min(2).max(8),
 horizon:z.string().datetime(),
 knownSince:z.string().datetime().optional(),
}).strict().superRefine((value,ctx)=>{
 if(new Set(value.outcomes.map(item=>item.id)).size!==value.outcomes.length)ctx.addIssue({code:'custom',message:'Outcome IDs must be unique.'});
 const related=value.relatedSubjectIds||[];
 if(new Set([value.subjectId,...related]).size!==related.length+1)ctx.addIssue({code:'custom',message:'Each subject may appear only once.'});
});
export type PredictionQuestion=z.infer<typeof predictionQuestionSchema>;

/** probabilities: the model's stated probability per declared outcome (protocol shadow-probability-v1).
 * Recorded before resolution and never revised after it; shown as uncalibrated until scored. */
/** The parts of the reasons. All optional: an answer without them is still an answer, and a wrong one is only left out. */
const modelReasonsShape={
 /** The chance of the chosen answer before the evidence. The model's own estimate: it has no source and says so. */
 startingRate:z.object({probability:z.number().min(0).max(1),why:z.string().trim().min(5).max(600)}).optional().catch(undefined),
 /** What the evidence says, one thing at a time, and the answer that it speaks for. */
 points:z.array(z.object({toward:z.string().min(1).max(40),text:z.string().trim().min(10).max(900)})).max(12).optional().catch(undefined),
 wouldChange:z.string().trim().min(5).max(700).optional().catch(undefined),
};
export interface ModelReasons{startingRate?:{probability:number;why:string};points?:Array<{toward:string;text:string}>;wouldChange?:string}
/** The reasons as they are kept: only points with a source of the pack, and the figures that their sources do not hold. */
export interface PredictionReasons extends ModelReasons{points:Array<{toward:string;text:string}>;leftOut?:number;figures:{checked:number;missing:Array<{figure:string;sourceIds:string[]}>}}
export const modelPredictionSchema=z.object({...modelReasonsShape,outcome:z.string().min(1).max(40),argument:z.string().trim().min(20).max(6000),citations:z.array(z.string().min(1).max(220)).min(1).max(60),
 probabilities:z.record(z.string().max(40),z.number().min(0).max(1)).optional()}).strict();
export const FORECAST_PROTOCOL='shadow-probability-v1';
/** A combined forecast: several independent Predict samples, averaged per outcome (Halawi et al. 2024
 * found aggregation of samples improves calibration). The committed probabilities are the mean of the
 * revised lead sample and the other valid samples. */
export const ENSEMBLE_METHOD='mean-of-framed-samples-v2';
/** Each combined-forecast sample is a separate model call with its own analyst brief (owner, 9 November:
 * "different prompt for each sub-agent"). Same evidence, same rules, different way of looking. */
export const FORECAST_FRAMES=[
 {id:'outside_view',label:'Outside view',brief:'Start from the outside view: how often do questions like this one resolve each way? Use the base rate when one is given, and reference classes you can justify from the cited evidence. Move away from that starting point only as far as the specific evidence clearly requires.'},
 {id:'inside_view',label:'Evidence view',brief:'Work from the specific evidence: what each cited source says, how recent and direct it is, and what it shows about timing and the actors\' stated plans. Weigh direct statements above commentary, and say which source moves you most.'},
 {id:'red_team',label:'Red team',brief:'Be the red team: assume the most obvious answer is wrong and look for what the evidence leaves out, delays, reversals, missing confirmations and incentives. Keep the outcome you choose honest; you may still pick the obvious one if the evidence really supports it.'},
] as const;
export type ForecastFrameId=typeof FORECAST_FRAMES[number]['id'];
export const ENSEMBLE_SAMPLE_CHOICES=[1,3] as const;
export const modelCriticSchema=z.object({objections:z.array(z.object({kind:z.enum(['uncited_claim','ignored_counter_evidence','criterion_mismatch','thin_coverage','other']),text:z.string().trim().min(5).max(1200)}).strict()).max(20)}).strict();
export const modelRevisionSchema=modelPredictionSchema.extend({response:z.string().trim().min(5).max(3000)}).strict();
export const modelRecommendationsSchema=z.object({
 recommendations:z.array(z.object({action:z.enum(RECOMMENDATION_ACTIONS),targetId:id,rationale:z.string().trim().min(10).max(2000),citations:z.array(z.string().min(1).max(220)).min(1).max(30),expectedEffect:z.string().trim().min(5).max(600),risk:z.string().trim().min(3).max(600),reversibility:z.enum(['reversible','partly_reversible','irreversible']),tripwires:z.array(z.string().trim().min(3).max(300)).max(6)}).strict()).max(3),
 explanation:z.string().trim().max(2000).optional(),
}).strict();

/** The model interface. Predict, Critic, Revise and Recommend are the only model
 * calls; each returns JSON text that the host parses and validates. */
export interface PredictionModel{
 readonly id:string;
 /** Where the model runs. Local-only evidence is sent only to a 'local' model; an
  * undeclared model is treated as cloud. */
 readonly locality?:'local'|'cloud';
 call(step:'predict'|'control'|'critic'|'revise'|'recommend'|'outlook'|'facts',prompt:string,signal:AbortSignal):Promise<string>;
}
/** The default: no model call is authorised until the owner allows it. */
// Declared local so the authorisation refusal, not the locality rule, is what a caller sees.
export const UNAUTHORISED_PREDICTION_MODEL:PredictionModel={id:'unauthorised',locality:'local',call:async()=>{throw Object.assign(Error('Model calls for Predictions are not authorised. Ask the owner to allow them and set spending limits.'),{statusCode:403});}};
