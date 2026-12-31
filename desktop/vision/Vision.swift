import AppKit
import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

// On-device picture reading for Lens, with the operating system's own Vision framework: no model download and no
// network. One request per line on standard input, one JSON answer per line on standard output. The parent owns every
// file this helper reads or writes. People are counted, never identified.

typealias Object = [String: Any]
let context = CIContext(options: [.cacheIntermediates: false])
let printLock = NSLock()
var prints: [String: VNFeaturePrintObservation] = [:]
var printOrder: [String] = []

struct Failure: Error { let message: String }

/// The picture with its recorded rotation applied, at most `edge` pixels on its long side.
func load(_ path: String, _ edge: Int = 2048) throws -> CGImage {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: edge,
          ] as CFDictionary) else { throw Failure(message: "This file could not be read as a picture.") }
    return image
}
func number(_ value: CGFloat) -> Double { (Double(value) * 10000).rounded() / 10000 }
/// Vision counts from the bottom-left corner; the app counts from the top-left.
func box(_ rect: CGRect) -> [Double] { [number(rect.minX), number(1 - rect.maxY), number(rect.width), number(rect.height)] }
func unitRect(_ value: Any?) -> CGRect? {
    guard let parts = value as? [Double], parts.count == 4 else { return nil }
    let rect = CGRect(x: parts[0], y: parts[1], width: parts[2], height: parts[3]).intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
    return rect.width > 0.004 && rect.height > 0.004 ? rect : nil
}
func region(_ image: CGImage, _ unit: CGRect?, _ pad: CGFloat = 0) -> CGImage {
    guard let unit else { return image }
    let padX = unit.width * pad, padY = unit.height * pad
    let grown = unit.insetBy(dx: -padX, dy: -padY).intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
    let w = CGFloat(image.width), h = CGFloat(image.height)
    return image.cropping(to: CGRect(x: grown.minX * w, y: grown.minY * h, width: grown.width * w, height: grown.height * h).integral) ?? image
}

func metadata(_ path: String) -> Object {
    guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let all = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? Object else { return [:] }
    var out: Object = ["type": (CGImageSourceGetType(source) as String?) ?? "", "frames": CGImageSourceGetCount(source)]
    let exif = all[kCGImagePropertyExifDictionary as String] as? Object ?? [:]
    let tiff = all[kCGImagePropertyTIFFDictionary as String] as? Object ?? [:]
    let gps = all[kCGImagePropertyGPSDictionary as String] as? Object ?? [:]
    let iptc = all[kCGImagePropertyIPTCDictionary as String] as? Object ?? [:]
    out["width"] = all[kCGImagePropertyPixelWidth as String]
    out["height"] = all[kCGImagePropertyPixelHeight as String]
    out["orientation"] = all[kCGImagePropertyOrientation as String]
    out["profile"] = all[kCGImagePropertyProfileName as String]
    func text(_ key: String, _ value: Any?) {
        if let value = value as? String, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { out[key] = String(value.prefix(300)) }
        else if let value = value as? [Any], let first = value.first { out[key] = "\(first)" }
        else if let value = value as? NSNumber { out[key] = value }
    }
    text("taken", exif[kCGImagePropertyExifDateTimeOriginal as String])
    text("takenOffset", exif[kCGImagePropertyExifOffsetTimeOriginal as String])
    text("digitized", exif[kCGImagePropertyExifDateTimeDigitized as String])
    text("changed", tiff[kCGImagePropertyTIFFDateTime as String])
    text("make", tiff[kCGImagePropertyTIFFMake as String])
    text("model", tiff[kCGImagePropertyTIFFModel as String])
    text("software", tiff[kCGImagePropertyTIFFSoftware as String])
    text("artist", tiff[kCGImagePropertyTIFFArtist as String])
    text("copyright", tiff[kCGImagePropertyTIFFCopyright as String])
    text("lens", exif[kCGImagePropertyExifLensModel as String])
    text("exposure", exif[kCGImagePropertyExifExposureTime as String])
    text("aperture", exif[kCGImagePropertyExifFNumber as String])
    text("iso", exif[kCGImagePropertyExifISOSpeedRatings as String])
    text("focal", exif[kCGImagePropertyExifFocalLength as String])
    text("focal35", exif[kCGImagePropertyExifFocalLenIn35mmFilm as String])
    text("caption", iptc[kCGImagePropertyIPTCCaptionAbstract as String])
    text("credit", iptc[kCGImagePropertyIPTCCredit as String])
    text("byline", iptc[kCGImagePropertyIPTCByline as String])
    text("city", iptc[kCGImagePropertyIPTCCity as String])
    text("country", iptc[kCGImagePropertyIPTCCountryPrimaryLocationName as String])
    if let lat = gps[kCGImagePropertyGPSLatitude as String] as? Double, let lng = gps[kCGImagePropertyGPSLongitude as String] as? Double {
        let south = (gps[kCGImagePropertyGPSLatitudeRef as String] as? String)?.uppercased() == "S"
        let west = (gps[kCGImagePropertyGPSLongitudeRef as String] as? String)?.uppercased() == "W"
        var point: Object = ["lat": south ? -lat : lat, "lng": west ? -lng : lng]
        if let altitude = gps[kCGImagePropertyGPSAltitude as String] as? Double { point["altitude"] = altitude }
        if let heading = gps[kCGImagePropertyGPSImgDirection as String] as? Double { point["heading"] = heading }
        if let date = gps[kCGImagePropertyGPSDateStamp as String] as? String { point["date"] = date }
        if let time = gps[kCGImagePropertyGPSTimeStamp as String] as? String { point["time"] = time }
        out["gps"] = point
    }
    return out
}

/// A 64-bit difference hash: the same picture resized or recompressed keeps nearly the same bits.
func differenceHash(_ image: CGImage) -> String {
    let width = 9, height = 8
    var pixels = [UInt8](repeating: 0, count: width * height)
    guard let canvas = CGContext(data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return "" }
    canvas.interpolationQuality = .high
    canvas.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    var bits: UInt64 = 0
    for row in 0..<height { for column in 0..<(width - 1) { bits = bits << 1 | (pixels[row * width + column] > pixels[row * width + column + 1] ? 1 : 0) } }
    return String(bits, radix: 16).leftPadded(16)
}
extension String { func leftPadded(_ size: Int) -> String { count >= size ? self : String(repeating: "0", count: size - count) + self } }

func iou(_ a: CGRect, _ b: CGRect) -> CGFloat {
    let shared = a.intersection(b)
    if shared.isNull || shared.isEmpty { return 0 }
    let area = shared.width * shared.height
    return area / (a.width * a.height + b.width * b.height - area)
}

/// The main subjects: lifted foreground objects first, then animals and the parts that draw the eye. A near copy of an
/// earlier box is not a second subject. The framework's animal names cover only cats and dogs (a fox comes back as a
/// cat), so only the box is used.
func subjects(_ image: CGImage, _ handler: VNImageRequestHandler, _ animals: [VNRecognizedObjectObservation], _ objectness: VNSaliencyImageObservation?, _ attention: VNSaliencyImageObservation?) -> [Object] {
    var found: [(CGRect, String, Double, Int?)] = []
    if #available(macOS 14.0, *) {
        let request = VNGenerateForegroundInstanceMaskRequest()
        if (try? handler.perform([request])) != nil, let mask = request.results?.first {
            let buffer = mask.instanceMask
            CVPixelBufferLockBaseAddress(buffer, .readOnly)
            let width = CVPixelBufferGetWidth(buffer), height = CVPixelBufferGetHeight(buffer), stride = CVPixelBufferGetBytesPerRow(buffer)
            if CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_OneComponent8, let base = CVPixelBufferGetBaseAddress(buffer)?.assumingMemoryBound(to: UInt8.self) {
                var edges: [Int: (Int, Int, Int, Int, Int)] = [:]
                for y in 0..<height { for x in 0..<width {
                    let value = Int(base[y * stride + x])
                    if value == 0 { continue }
                    let e = edges[value] ?? (x, y, x, y, 0)
                    edges[value] = (min(e.0, x), min(e.1, y), max(e.2, x), max(e.3, y), e.4 + 1)
                } }
                for (value, e) in edges where e.4 > width * height / 800 {
                    let rect = CGRect(x: CGFloat(e.0) / CGFloat(width), y: 1 - CGFloat(e.3 + 1) / CGFloat(height), width: CGFloat(e.2 - e.0 + 1) / CGFloat(width), height: CGFloat(e.3 - e.1 + 1) / CGFloat(height))
                    found.append((rect, "subject", Double(mask.confidence), value))
                }
            }
            CVPixelBufferUnlockBaseAddress(buffer, .readOnly)
        }
    }
    for animal in animals { found.append((animal.boundingBox, "animal", Double(animal.confidence), nil)) }
    for part in objectness?.salientObjects ?? [] { found.append((part.boundingBox, "area", Double(part.confidence), nil)) }
    for part in attention?.salientObjects ?? [] { found.append((part.boundingBox, "area", Double(part.confidence) * 0.8, nil)) }
    var kept: [(CGRect, String, Double, Int?)] = []
    for item in found {
        let area = item.0.width * item.0.height
        // A speck, or a box around almost the whole picture, is not a subject.
        if area < 0.0015 || area > 0.82 { continue }
        if kept.contains(where: { iou($0.0, item.0) > 0.55 }) { continue }
        // Part of a subject already lifted whole.
        if item.3 == nil, kept.contains(where: { $0.3 != nil && $0.0.intersection(item.0).width * $0.0.intersection(item.0).height > area * 0.8 }) { continue }
        kept.append(item)
    }
    return kept.sorted { ($0.3 != nil ? 1 : 0, $0.0.width * $0.0.height) > ($1.3 != nil ? 1 : 0, $1.0.width * $1.0.height) }.prefix(8).map { item in
        var out: Object = ["box": box(item.0), "kind": item.1, "confidence": (item.2 * 100).rounded() / 100]
        if let instance = item.3 { out["instance"] = instance }
        return out
    }
}

func look(_ path: String) throws -> Object {
    let image = try load(path)
    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    let classify = VNClassifyImageRequest(), objectness = VNGenerateObjectnessBasedSaliencyImageRequest(), attention = VNGenerateAttentionBasedSaliencyImageRequest()
    let animals = VNRecognizeAnimalsRequest(), codes = VNDetectBarcodesRequest(), people = VNDetectHumanRectanglesRequest(), faces = VNDetectFaceRectanglesRequest()
    // One request failing (an unsupported device) must not lose the others.
    for request in [classify, objectness, attention, animals, codes, people, faces] as [VNRequest] { try? handler.perform([request]) }
    let labels: [Object] = (classify.results ?? []).filter { $0.hasMinimumRecall(0.01, forPrecision: 0.8) || $0.confidence > 0.35 }.prefix(14).map { ["label": $0.identifier.replacingOccurrences(of: "_", with: " "), "confidence": (Double($0.confidence) * 100).rounded() / 100] }
    return [
        "metadata": metadata(path), "width": image.width, "height": image.height, "hash": differenceHash(image),
        "labels": labels,
        "subjects": subjects(image, handler, animals.results ?? [], objectness.results?.first, attention.results?.first),
        "codes": (codes.results ?? []).compactMap { item -> Object? in item.payloadStringValue.map { ["value": String($0.prefix(2000)), "box": box(item.boundingBox)] } },
        "people": max((people.results ?? []).count, (faces.results ?? []).count),
    ]
}

/// Words in the picture. Separate from `look`: the first use loads the system's reading model, which can take seconds,
/// and the picture must not wait for it.
func readText(_ request: Object) throws -> Object {
    let image = region(try load(request["path"] as? String ?? "", 3072), unitRect(request["box"]))
    let text = VNRecognizeTextRequest()
    text.recognitionLevel = .accurate
    text.usesLanguageCorrection = true
    if #available(macOS 13.0, *) { text.automaticallyDetectsLanguage = true }
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([text])
    let lines: [Object] = (text.results ?? []).compactMap { item in
        guard let best = item.topCandidates(1).first else { return nil }
        return ["text": best.string, "confidence": (Double(best.confidence) * 100).rounded() / 100, "box": box(item.boundingBox)]
    }
    return ["text": Array(lines.prefix(200))]
}

func write(_ image: CGImage, _ path: String, _ png: Bool) throws {
    let type = png ? UTType.png.identifier : UTType.jpeg.identifier
    guard let out = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, type as CFString, 1, nil) else { throw Failure(message: "The picture could not be written.") }
    CGImageDestinationAddImage(out, image, png ? nil : [kCGImageDestinationLossyCompressionQuality: 0.88] as CFDictionary)
    if !CGImageDestinationFinalize(out) { throw Failure(message: "The picture could not be written.") }
}
func fit(_ image: CGImage, _ edge: Int) -> CGImage {
    let long = max(image.width, image.height)
    if long <= edge { return image }
    let scale = CGFloat(edge) / CGFloat(long), width = max(1, Int(CGFloat(image.width) * scale)), height = max(1, Int(CGFloat(image.height) * scale))
    guard let canvas = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return image }
    canvas.interpolationQuality = .high
    canvas.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return canvas.makeImage() ?? image
}
func crop(_ request: Object) throws -> Object {
    guard let path = request["path"] as? String, let out = request["out"] as? String else { throw Failure(message: "A crop needs a picture and a destination.") }
    let image = region(try load(path, request["sourceEdge"] as? Int ?? 4096), unitRect(request["box"]), CGFloat(request["pad"] as? Double ?? 0))
    let result = fit(image, request["edge"] as? Int ?? 1024)
    try write(result, out, (request["png"] as? Bool) ?? false)
    return ["width": result.width, "height": result.height]
}
/// The subject in a region without its background.
func cutout(_ request: Object) throws -> Object {
    guard let path = request["path"] as? String, let out = request["out"] as? String else { throw Failure(message: "A cut-out needs a picture and a destination.") }
    guard #available(macOS 14.0, *) else { throw Failure(message: "Cutting out a subject needs macOS 14 or later.") }
    let image = region(try load(path, 4096), unitRect(request["box"]), 0.04)
    let handler = VNImageRequestHandler(cgImage: image, options: [:]), mask = VNGenerateForegroundInstanceMaskRequest()
    try handler.perform([mask])
    guard let found = mask.results?.first, !found.allInstances.isEmpty else { throw Failure(message: "No clear subject was found in this part of the picture.") }
    let buffer = try found.generateMaskedImage(ofInstances: found.allInstances, from: handler, croppedToInstancesExtent: true)
    let masked = CIImage(cvPixelBuffer: buffer)
    guard let result = context.createCGImage(masked, from: masked.extent) else { throw Failure(message: "The cut-out could not be drawn.") }
    try write(fit(result, request["edge"] as? Int ?? 2048), out, true)
    return ["width": result.width, "height": result.height]
}

func printOf(_ path: String, _ unit: CGRect?, _ pad: CGFloat = 0.06) throws -> VNFeaturePrintObservation {
    let key = path + (unit.map { "|\($0.minX),\($0.minY),\($0.width),\($0.height)" } ?? "")
    printLock.lock()
    let known = prints[key]
    printLock.unlock()
    if let known { return known }
    let request = VNGenerateImageFeaturePrintRequest()
    request.imageCropAndScaleOption = .scaleFit
    try VNImageRequestHandler(cgImage: region(try load(path, 1024), unit, pad), options: [:]).perform([request])
    guard let result = request.results?.first else { throw Failure(message: "The picture could not be compared.") }
    printLock.lock()
    defer { printLock.unlock() }
    prints[key] = result; printOrder.append(key)
    if printOrder.count > 600 { for old in printOrder.prefix(200) { prints[old] = nil }; printOrder.removeFirst(200) }
    return result
}
/// The numbers a comparison is made from, so a kept picture is measured once and compared again without its file: the
/// distance of two pictures is the straight-line distance of their numbers (the same value `rank` gives, within 0.02).
/// Each number is one signed byte times `scale`.
func printNumbers(_ request: Object) throws -> Object {
    guard let paths = request["paths"] as? [String] else { throw Failure(message: "Choose the pictures to measure.") }
    let unit = unitRect(request["box"])
    return ["results": paths.map { path -> Object in
        autoreleasepool {
            do {
                let request = VNGenerateImageFeaturePrintRequest()
                request.imageCropAndScaleOption = .scaleFit
                let image = try load(path, 1024)
                try VNImageRequestHandler(cgImage: region(image, unit, 0.06), options: [:]).perform([request])
                guard let found = request.results?.first, found.elementType == .float else { return [:] }
                let numbers = found.data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
                let largest = numbers.reduce(Float(0)) { max($0, abs($1)) }
                guard largest > 0 else { return [:] }
                let bytes = numbers.map { UInt8(bitPattern: Int8(($0 / largest * 127).rounded())) }
                return ["print": Data(bytes).base64EncodedString(), "scale": Double(largest) / 127, "hash": differenceHash(unit == nil ? image : region(image, unit))]
            } catch { return [:] }
        }
    }]
}
/// How far each candidate picture is from the chosen region (0 is the same picture) and its difference hash.
func rank(_ request: Object) throws -> Object {
    guard let path = request["path"] as? String, let candidates = request["candidates"] as? [String] else { throw Failure(message: "A comparison needs a picture and candidates.") }
    let query = try printOf(path, unitRect(request["box"]))
    return ["results": candidates.map { candidate -> Object in
        do {
            let other = try printOf(candidate, nil)
            var distance: Float = 0
            try query.computeDistance(&distance, to: other)
            return ["distance": (Double(distance) * 1000).rounded() / 1000, "hash": differenceHash(try load(candidate, 256))]
        } catch { return [:] }
    }]
}

/// Loads the system's models before a picture arrives: the first use after a quiet period can take seconds.
func warm() {
    guard let canvas = CGContext(data: nil, width: 320, height: 240, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
    canvas.setFillColor(CGColor(red: 0.2, green: 0.4, blue: 0.6, alpha: 1)); canvas.fill(CGRect(x: 0, y: 0, width: 320, height: 240))
    canvas.setFillColor(CGColor(red: 0.9, green: 0.7, blue: 0.2, alpha: 1)); canvas.fillEllipse(in: CGRect(x: 110, y: 60, width: 100, height: 120))
    guard let image = canvas.makeImage() else { return }
    var requests: [VNRequest] = [VNClassifyImageRequest(), VNGenerateObjectnessBasedSaliencyImageRequest(), VNGenerateAttentionBasedSaliencyImageRequest(), VNRecognizeAnimalsRequest(), VNDetectHumanRectanglesRequest(), VNDetectFaceRectanglesRequest(), VNGenerateImageFeaturePrintRequest()]
    if #available(macOS 14.0, *) { requests.insert(VNGenerateForegroundInstanceMaskRequest(), at: 0) }
    let text = VNRecognizeTextRequest()
    text.recognitionLevel = .accurate
    if #available(macOS 13.0, *) { text.automaticallyDetectsLanguage = true }
    requests.append(text)
    for request in requests { try? VNImageRequestHandler(cgImage: image, options: [:]).perform([request]) }
}

let output = FileHandle.standardOutput
let writing = NSLock()
func reply(_ object: Object) {
    guard var data = try? JSONSerialization.data(withJSONObject: object) else { return }
    data.append(0x0a)
    writing.lock()
    defer { writing.unlock() }
    output.write(data)
}
func handle(_ request: Object) {
    let id = request["id"] ?? 0
    do {
        let started = Date()
        var answer: Object
        switch request["op"] as? String {
        case "look": answer = try look(request["path"] as? String ?? "")
        case "text": answer = try readText(request)
        case "crop": answer = try crop(request)
        case "cutout": answer = try cutout(request)
        case "rank": answer = try rank(request)
        case "print": answer = try printNumbers(request)
        case "warm": warm(); answer = ["ready": true]
        default: throw Failure(message: "Unknown request.")
        }
        answer["id"] = id
        answer["ms"] = Int(Date().timeIntervalSince(started) * 1000)
        reply(answer)
    } catch let error as Failure { reply(["id": id, "error": error.message]) }
    // Framework errors can carry file paths; only a plain reason leaves the helper.
    catch { reply(["id": id, "error": "The picture could not be read on this Mac."]) }
}
// Crops must not wait behind a picture being read, nor reading behind the words, so each kind of work has its own lane.
let lanes: [String: DispatchQueue] = [
    "crop": DispatchQueue(label: "crop", qos: .userInitiated, attributes: .concurrent),
    "look": DispatchQueue(label: "look", qos: .userInitiated),
    "rank": DispatchQueue(label: "rank", qos: .userInitiated),
    "print": DispatchQueue(label: "print", qos: .utility),
    "text": DispatchQueue(label: "text", qos: .userInitiated),
    "warm": DispatchQueue(label: "warm", qos: .utility),
]
let crops = DispatchSemaphore(value: 4), work = DispatchGroup()
while let line = readLine(strippingNewline: true) {
    guard let data = line.data(using: .utf8), let request = (try? JSONSerialization.jsonObject(with: data)) as? Object else { continue }
    let op = request["op"] as? String ?? ""
    let lane = op == "cutout" ? lanes["look"]! : lanes[op] ?? lanes["crop"]!
    lane.async(group: work) {
        autoreleasepool {
            if op == "crop" { crops.wait() }
            handle(request)
            if op == "crop" { crops.signal() }
        }
    }
}
work.wait()
