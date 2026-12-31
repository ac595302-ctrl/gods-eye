import type { Express, RequestHandler } from 'express';
import { Base64InputError, decodeBoundedBase64 } from '../../../platform/network/server/boundedBase64';
import { extractGeminiResponseText } from '../../ask-ai/server/providers/stream/geminiStreamParts';
import { withGeminiNativeSafety } from '../../../platform/ai/runtime/geminiSafety';
export interface DocumentRouteDependencies {
  aiApiLimiter: RequestHandler; requireSensitiveRead: RequestHandler; getEnv(...names: string[]): string;
}
/** Existing bounded extraction/model metadata APIs; no new parser or billing route. */
export function registerDocumentRoutes(app: Express, deps: DocumentRouteDependencies) {
  const { aiApiLimiter, requireSensitiveRead, getEnv } = deps;
  // BEGIN PRESERVED DOCUMENT ROUTES
  app.get("/api/models", aiApiLimiter, requireSensitiveRead, async (_req, res) => {
    try {
      const groqApiKey = getEnv("GROQ_API_KEY", "VITE_GROQ_API_KEY");
      if (!groqApiKey) return res.status(400).json({ error: "Groq API key is not configured" });

      const Groq = (await import("groq-sdk")).default;
      const groq = new Groq({ apiKey: groqApiKey });
      const models = await groq.models.list();
      res.json(models.data.map(m => m.id));
    } catch (error) {
      res.status(500).json({ error: String(error) });
    }
  });

  app.post("/api/parse-document", aiApiLimiter, requireSensitiveRead, async (req, res) => {
    try {
      const { base64, mimeType, fileName, extractOnly } = req.body;
      if (!base64) return res.status(400).json({ error: "Missing base64 data" });

      const safeMimeType = String(mimeType || "application/octet-stream");
      const safeFileName = String(fileName || "uploaded_evidence").slice(0, 180);
      let buffer: Buffer;
      try {
        buffer = decodeBoundedBase64(base64, 8_000_000);
      } catch (error) {
        if (error instanceof Base64InputError) return res.status(error.status).json({ error: error.message });
        throw error;
      }

      const systemPrompt = "Analyze this multimedia evidence. Provide a detailed summary of the content, extracting any names, locations, dates, or key entities that could be useful for an intelligence dossier.\n\nIMPORTANT: You must also provide a brief identification name for this evidence in the format 'main_identifier.media_source' (e.g., 'john_doe.linkedin_profile', 'red_car.traffic_cam'). Put this name on the very first line of your response wrapped in <name> tags, like <name>john_doe.linkedin_profile</name>.";

      if (safeMimeType.startsWith("image/")) {
        const geminiApiKey = getEnv("GEMINI_API_KEY", "VITE_GEMINI_API_KEY");
        if (!geminiApiKey) {
          return res.json({
            text: `<name>${safeFileName.replace(/\.[^/.]+$/, "")}.image_evidence</name>\nImage evidence was attached, but image parsing requires a configured Gemini key. File: ${safeFileName}. MIME: ${safeMimeType}.`,
            parser: "image-metadata-fallback",
            degraded: true,
          });
        }

        const { GoogleGenAI } = await import("@google/genai");
        const ai = new GoogleGenAI({ apiKey: geminiApiKey });
        const response = await ai.models.generateContent({
          model: "gemini-3.5-flash",
          contents: {
            parts: [
              {
                inlineData: {
                  data: base64,
                  mimeType: safeMimeType,
                },
              },
              { text: systemPrompt },
            ],
          },
          config: withGeminiNativeSafety({}),
        });

        return res.json({
          text: extractGeminiResponseText(response) || "Failed to parse image content.",
          parser: "gemini-server-image",
        });
      }

      let extractedText = "";

      if (safeMimeType === "application/pdf") {
        const { PDFParse } = await import("pdf-parse");
        const parser = new PDFParse({ data: buffer });
        try {
          const data = await parser.getText();
          extractedText = data.text;
        } finally {
          await (parser as { destroy?: () => Promise<void> | void }).destroy?.();
        }
      } else if (safeMimeType.startsWith("text/")) {
        extractedText = buffer.toString("utf-8");
      } else {
        extractedText = buffer.toString("utf-8");
      }

      if (extractOnly) {
        return res.json({
          text: `<name>${safeFileName.replace(/\.[^/.]+$/, "")}.document_evidence</name>\n${extractedText || `Document evidence was attached, but no readable text was extracted from ${safeFileName}.`}`,
          parser: "text-extraction-only",
          degraded: false,
          extractedChars: extractedText.length,
        });
      }

      const groqApiKey = getEnv("GROQ_API_KEY", "VITE_GROQ_API_KEY");
      if (!groqApiKey) {
        return res.json({
          text: `<name>${safeFileName.replace(/\.[^/.]+$/, "")}.document_evidence</name>\n${extractedText || `Document evidence was attached, but no readable text was extracted from ${safeFileName}.`}`,
          parser: "text-extraction-fallback",
          degraded: true,
        });
      }

      const Groq = (await import("groq-sdk")).default;
      const groq = new Groq({ apiKey: groqApiKey });

      let messages: any[] = [];
      let model = "llama-3.3-70b-versatile";

      if (extractedText.length > 400000) {
        extractedText = extractedText.substring(0, 400000) + "\n\n...[TRUNCATED TO FIT MAX INPUT TOKENS]";
      }
      messages = [
        { role: "system", content: systemPrompt },
        { role: "user", content: `File Name: ${safeFileName}\n\nContent:\n${extractedText}` }
      ];

      const chatCompletion = await groq.chat.completions.create({
        messages,
        model,
        temperature: 0.1,
        max_tokens: 8192,
      });

      const text = chatCompletion.choices[0]?.message?.content || "";
      res.json({ text, parser: "groq-server-document" });
    } catch (error) {
      console.error("Parse document error:", error);
      res.status(500).json({ error: "Failed to parse document" });
    }
  });

  // END PRESERVED DOCUMENT ROUTES
}
