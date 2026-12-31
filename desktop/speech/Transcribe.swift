import Foundation
import Speech

// A small OS-framework helper, not a bundled speech model or an API client.
// The parent owns a private temporary WAV and deletes it on success/cancel/error.
func finish(_ text: String? = nil, _ error: String? = nil, _ failure: NSError? = nil) -> Never {
    var object: [String: Any] = error == nil ? ["text": text ?? "", "provider": "macOS on-device speech"] : ["error": error!]
    // Do not return localized descriptions/userInfo: they can contain file paths
    // or recognition material. Only documented OS domains and numeric codes.
    if let failure = failure, ["kLSRErrorDomain", "kAFAssistantErrorDomain"].contains(failure.domain) {
        object["errorDomain"] = failure.domain
        object["errorCode"] = failure.code
    }
    if let data = try? JSONSerialization.data(withJSONObject: object) { FileHandle.standardOutput.write(data) }
    exit(error == nil ? 0 : 1)
}
guard CommandLine.arguments.count == 2 else { finish(nil, "Invalid dictation request.") }
let argument = CommandLine.arguments[1]
if argument == "--status" {
    let object: [String: Any] = ["onDevice": SFSpeechRecognizer(locale: Locale.current)?.supportsOnDeviceRecognition ?? false,
        "authorization": SFSpeechRecognizer.authorizationStatus().rawValue, "locale": Locale.current.identifier]
    if let data = try? JSONSerialization.data(withJSONObject: object) { FileHandle.standardOutput.write(data) }
    exit(0)
}
var task: SFSpeechRecognitionTask?
var activeRecognizer: SFSpeechRecognizer?
var activeRequest: SFSpeechURLRecognitionRequest?
SFSpeechRecognizer.requestAuthorization { status in
    DispatchQueue.main.async {
        guard status == .authorized else { finish(nil, "Allow Speech Recognition for God's Eye in System Settings > Privacy & Security, then try again.") }
        guard let recognizer = SFSpeechRecognizer(locale: Locale.current), recognizer.supportsOnDeviceRecognition else {
            finish(nil, "On-device speech is unavailable for your system language. Enable that language's Dictation support in macOS settings; no audio was sent online.")
        }
        if argument == "--check" { finish() }
        activeRecognizer = recognizer
        let request = SFSpeechURLRecognitionRequest(url: URL(fileURLWithPath: argument))
        activeRequest = request
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = false
        request.taskHint = .dictation
        task = recognizer.recognitionTask(with: request) { result, error in
            if let result = result, result.isFinal { finish(result.bestTranscription.formattedString) }
            if let error = error { finish(nil, "Local transcription could not finish. Check your system Dictation language and try a shorter recording.", error as NSError) }
        }
    }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 50) {
    task?.cancel(); finish(nil, "Local transcription timed out. Try a shorter recording.")
}
RunLoop.main.run()
