// Puts the soundtrack under the picture without encoding the picture again. See record.mjs.
import AVFoundation

let args = CommandLine.arguments
guard args.count == 4 else { fatalError("mux.swift <picture.mp4> <sound.m4a> <out.mp4>") }
let url = { (s: String) in URL(fileURLWithPath: s) }
let (picture, sound) = (AVURLAsset(url: url(args[1])), AVURLAsset(url: url(args[2])))
let film = AVMutableComposition()
for (asset, kind) in [(picture, AVMediaType.video), (sound, AVMediaType.audio)] {
  guard let from = asset.tracks(withMediaType: kind).first, let to = film.addMutableTrack(withMediaType: kind, preferredTrackID: kCMPersistentTrackID_Invalid) else { fatalError("no \(kind.rawValue)") }
  try to.insertTimeRange(CMTimeRange(start: .zero, duration: CMTimeMinimum(asset.duration, picture.duration)), of: from, at: .zero)
}
try? FileManager.default.removeItem(at: url(args[3]))
guard let out = AVAssetExportSession(asset: film, presetName: AVAssetExportPresetPassthrough) else { fatalError("no exporter") }
out.outputURL = url(args[3])
out.outputFileType = .mp4
out.shouldOptimizeForNetworkUse = true
let done = DispatchSemaphore(value: 0)
out.exportAsynchronously { done.signal() }
done.wait()
print(out.status == .completed ? "wrote \(args[3])" : "failed: \(String(describing: out.error))")
