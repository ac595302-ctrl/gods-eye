/** Timing for the advisory synthesis checkpoint during a report. */
export const REPORT_RESEARCH_POLICY = { durationMs: 600_000, synthesisReserveMs: 90_000 } as const;

/**
 * Report design brief (owner, 16 Dec 2026: reports "look kinda shit", "production-level designs", "the research has
 * visuals the reports dont share"). Research on AI design tools (Dec 2026) points to three things that work: give
 * the model the real design tokens, ask for composed blocks rather than loose atoms, and ask for one check of the
 * result against the brief. The report reader draws each chapter's first scene at document width (ReportDocument).
 * 25 Dec 2026: reports asked for the old fixed visuals as well, and for one small drawing at most; the drawing is now the
 * first form, and its look rules stand in one place (cohesiveSceneInstructions).
 * 22 Dec 2026: the brief gives no colours by number and no row of key figures any more. A drawing takes the app's own
 * styles and variables, so that it looks like the page around it in both looks.
 */
const REPORT_DESIGN = `REPORT DESIGN: a report is read from top to bottom, then exported or printed. Begin with the result in one to three sentences. Then a summary of three to five points, each with its number, unit and date inside the sentence. Each chapter (## heading) begins with what it shows, in one sentence.
DRAWINGS: illustrate the report as a good magazine illustrates a long feature. Each chapter that has amounts, dates, places, a process or a set of relations has its own godseye-scene directly after its first sentence; a chapter without them has none. The most important chapter has the lead drawing: the largest and richest one, the one picture that a reader would remember. Two chapters do not use the same form for a different kind of question. The rules for a drawing (YOU ARE THE DESIGNER, CRAFT, COLOUR) apply in full: choose the form that shows the point, not the simplest one.
The report shows a drawing at the width of the page, about 720 px, and the PDF, Word and PowerPoint files hold it as a picture on white paper. So use only the colour variables, and put nothing that matters behind a control. A photo stands with its publisher. Name the unit, the period and the source in one line under a drawing. Each fact stands once: in the text, the table or the drawing. Keep an exception that changes what a number means. No closing chapter that says the summary again.
REUSE RETAINED VISUALS: when a Unified Memory read returns retainedVisuals (a visual an earlier Intel Search analysis made), prefer reusing it where it fits a chapter over drawing a new one: read each record:<id> it names, replace that token with the citation ID the read gave, then adjust it to this brief. Never keep a record:<id> token or an old citation ID in the report.
Before you finish, look at each drawing once: it can be read at 720 px and on paper; no text is clipped, cut with an ellipsis or line-clamped; there is no empty area, filler or invented number; it says something that the words alone do not.`;

export const reportSynthesisInstructions =
  `REPORT DELIVERY LIFECYCLE: plan time for synthesis, citations and the complete report artifact. Establish a useful core report from authoritative, relevant evidence before expanding optional coverage. Hundreds of search hits do not establish relevance, independent corroboration or completeness. Once the main questions are supported, write the report; avoid repetitive searches and optional media hunts that prevent delivery. If coverage is limited, deliver the supported findings with precise gaps rather than only progress commentary. A host synthesis reminder may arrive in this same turn; it grants no additional tools or permissions. Never invent evidence to finish.\n\nREPORT FOLLOW-UP: when this chat already has a report and the person asks to add something, return only the new section under one ## heading; the app puts it in the report. When the person asks to change, shorten or reorder the report, return the complete changed report. Cite only source IDs that this turn returned or that the prompt lists; read an earlier saved record again before you cite it.\n\n${REPORT_DESIGN}`;
