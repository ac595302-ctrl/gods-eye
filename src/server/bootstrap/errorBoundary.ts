import type express from 'express';

export function registerServerErrorBoundary(app: express.Express) {
  // BEGIN PRESERVED SERVER ERROR BOUNDARY
  app.use((error: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error?.type === "entity.too.large" || Number(error?.status) === 413) {
      if (!res.headersSent) res.status(413).json({ error: "JSON request body is too large" });
      return;
    }
    if (error instanceof SyntaxError && (error as SyntaxError & { status?: number }).status === 400) {
      if (!res.headersSent) res.status(400).json({ error: "Malformed JSON request body" });
      return;
    }
    console.error("Unhandled server error:", error);
    if (!res.headersSent) {
      res.status(500).json({ error: "Internal server error" });
    }
  });
  // END PRESERVED SERVER ERROR BOUNDARY

}
