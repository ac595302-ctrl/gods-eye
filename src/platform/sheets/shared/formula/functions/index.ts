/** Registers every function family with the evaluator (F-407 C1). Import this once before evaluating formulas. */
import './math';
import './stats';
import './logical';
import './text';
import './dates';
import './lookup';
import './financial';

export { functionNames, functionSpec } from '../evaluate';
