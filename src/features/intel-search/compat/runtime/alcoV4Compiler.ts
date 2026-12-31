/**
 * @deprecated The standalone V4 investigation compiler is retired.
 *
 * Historical routes may still import this symbol while old run records are
 * readable, but no current Intel Search execution path is allowed to compile
 * or execute V4 Investigation IR. The ALCO harness graph, canonical
 * Investigation State, State Auditor, verifier, gate, and Final Publisher own
 * those responsibilities now.
 */
export function compileInvestigationIR(_input: unknown): any {
  throw new Error('Standalone ALCO V4 compilation is retired. Use the canonical ALCO harness runtime.');
}
