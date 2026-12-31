import Foundation
import ImageIO
import Vision

// One image on stdin, one JSON result on stdout. No originals persist, model
// service calls, inferred captions or authorization from recognized text.
let maxBytes = 16 * 1024 * 1024
let input = FileHandle.standardInput.readData(ofLength: maxBytes + 1)
guard !input.isEmpty, input.count <= maxBytes,
      let source = CGImageSourceCreateWithData(input as CFData, nil),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? Int,
      let height = properties[kCGImagePropertyPixelHeight] as? Int,
      width > 0, height > 0, width <= 10000, height <= 10000,
      width * height <= 24_000_000 else {
    FileHandle.standardError.write(Data("Image input exceeds bounded OCR limits or is invalid.\n".utf8))
    exit(2)
}
do {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    request.recognitionLanguages = ["en-US"]
    try VNImageRequestHandler(data: input, options: [:]).perform([request])
    let observations = request.results ?? []
    var rows: [[String: Any]] = []
    var characters = 0
    var truncated = false
    for observation in observations {
        guard let candidate = observation.topCandidates(1).first else { continue }
        if rows.count >= 3000 || characters + candidate.string.count > 131072 {
            truncated = true
            break
        }
        characters += candidate.string.count
        let box = observation.boundingBox
        rows.append(["text": candidate.string, "confidence": candidate.confidence,
                     "box": ["x": box.origin.x, "y": box.origin.y, "width": box.width, "height": box.height]])
    }
    let result: [String: Any] = ["schema": "godseye-screenshot-ocr/1", "engine": "Apple Vision",
                                "revision": request.revision, "width": width, "height": height,
                                "language_correction": false, "language": "en-US", "truncated": truncated,
                                "observations": rows, "text": rows.compactMap { $0["text"] as? String }.joined(separator: "\n"),
                                "review_state": "unreviewed OCR; historical UI is not verified application evidence"]
    FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys]))
} catch {
    FileHandle.standardError.write(Data(("OCR failed: " + error.localizedDescription + "\n").utf8))
    exit(1)
}
