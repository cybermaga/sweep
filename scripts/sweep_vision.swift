// SWEEP plan import · on-device image steps (Apple ImageIO + Core Image + Vision). No network.
//
//   sweep-vision orient  <in-image> <out.png> [maxSide]        → JSON {w,h,orientation,format}
//       Decodes JPEG/PNG/HEIC/WebP with ImageIO, applies the EXIF orientation, downsamples to maxSide (default 2600).
//   sweep-vision corners <oriented.png>                        → JSON {corners:[[x,y]x4] (tl,tr,br,bl, px, y down), confidence}
//       Suggested page quadrilateral (VNDetectRectanglesRequest); falls back to the full image.
//   sweep-vision rectify <oriented.png> <corners.json> <out.png> [outLongSide]  → JSON {w,h}
//       CIPerspectiveCorrection to the quadrilateral + mild contrast normalisation.
//   sweep-vision ocr <image.png>                               → JSON {items:[{text,conf,box:[x,y,w,h] px y-down}]}
//       VNRecognizeTextRequest (accurate, en/de, no language correction so room codes are not "fixed").
import Foundation
import CoreImage
import ImageIO
import Vision
import UniformTypeIdentifiers

func out(_ o: Any) { let d = try! JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]); FileHandle.standardOutput.write(d); FileHandle.standardOutput.write("\n".data(using: .utf8)!) }
func fail(_ m: String) -> Never { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(2) }

func loadCG(_ path: String) -> CGImage {
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
        let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { fail("cannot decode image") }
  return img
}
func writePNG(_ img: CGImage, _ path: String) {
  guard let dst = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, UTType.png.identifier as CFString, 1, nil) else { fail("cannot write") }
  CGImageDestinationAddImage(dst, img, nil); if !CGImageDestinationFinalize(dst) { fail("cannot finalize png") }
}

let a = CommandLine.arguments
guard a.count >= 3 else { fail("usage: sweep-vision orient|corners|rectify|ocr ...") }
let ctx = CIContext(options: [.useSoftwareRenderer: false])

switch a[1] {
case "orient":
  guard a.count >= 4 else { fail("orient <in> <out.png> [maxSide]") }
  let maxSide = a.count >= 5 ? Int(a[4]) ?? 2600 : 2600
  guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: a[2]) as CFURL, nil) else { fail("cannot open image") }
  let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any] ?? [:]
  let orientation = props[kCGImagePropertyOrientation] as? Int ?? 1
  let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                               kCGImageSourceThumbnailMaxPixelSize: maxSide]
  guard let img = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { fail("cannot decode image") }
  writePNG(img, a[3])
  out(["w": img.width, "h": img.height, "orientation": orientation, "format": (CGImageSourceGetType(src) as String?) ?? "unknown",
       "source_w": props[kCGImagePropertyPixelWidth] as? Int ?? 0, "source_h": props[kCGImagePropertyPixelHeight] as? Int ?? 0])

case "corners":
  let img = loadCG(a[2]); let W = Double(img.width), H = Double(img.height)
  let req = VNDetectRectanglesRequest()
  req.maximumObservations = 4; req.minimumConfidence = 0.2; req.minimumSize = 0.2; req.quadratureTolerance = 30; req.minimumAspectRatio = 0.2
  try? VNImageRequestHandler(cgImage: img, options: [:]).perform([req])
  let best = (req.results ?? []).max { ($0.boundingBox.width * $0.boundingBox.height) < ($1.boundingBox.width * $1.boundingBox.height) }
  if let r = best {
    let p = { (q: CGPoint) -> [Double] in [Double(q.x) * W, (1 - Double(q.y)) * H] }
    out(["corners": [p(r.topLeft), p(r.topRight), p(r.bottomRight), p(r.bottomLeft)], "confidence": Double(r.confidence), "method": "vision-rectangle"])
  } else {
    out(["corners": [[0, 0], [W, 0], [W, H], [0, H]], "confidence": 0.0, "method": "full-image"])
  }

case "rectify":
  guard a.count >= 5 else { fail("rectify <oriented.png> <corners.json> <out.png> [outLongSide]") }
  let img = loadCG(a[2]); let H = Double(img.height)
  guard let d = try? Data(contentsOf: URL(fileURLWithPath: a[3])), let cs = (try? JSONSerialization.jsonObject(with: d)) as? [[Double]], cs.count == 4 else { fail("corners must be [[x,y]x4]") }
  let ci = CIImage(cgImage: img)
  let v = { (p: [Double]) -> CIVector in CIVector(x: p[0], y: H - p[1]) }      // Core Image origin is bottom-left
  guard let f = CIFilter(name: "CIPerspectiveCorrection") else { fail("no CIPerspectiveCorrection") }
  f.setValue(ci, forKey: kCIInputImageKey)
  f.setValue(v(cs[0]), forKey: "inputTopLeft"); f.setValue(v(cs[1]), forKey: "inputTopRight")
  f.setValue(v(cs[2]), forKey: "inputBottomRight"); f.setValue(v(cs[3]), forKey: "inputBottomLeft")
  guard var o = f.outputImage else { fail("perspective failed") }
  let long = a.count >= 6 ? Double(a[5]) ?? 2400 : 2400
  let s = long / max(o.extent.width, o.extent.height)
  o = o.transformed(by: CGAffineTransform(scaleX: s, y: s))
  if let cc = CIFilter(name: "CIColorControls") { cc.setValue(o, forKey: kCIInputImageKey); cc.setValue(1.0, forKey: "inputSaturation"); cc.setValue(1.15, forKey: "inputContrast"); if let r = cc.outputImage { o = r } }
  o = o.transformed(by: CGAffineTransform(translationX: -o.extent.origin.x, y: -o.extent.origin.y))
  guard let cg = ctx.createCGImage(o, from: CGRect(x: 0, y: 0, width: floor(o.extent.width), height: floor(o.extent.height))) else { fail("render failed") }
  writePNG(cg, a[4]); out(["w": cg.width, "h": cg.height])

case "ocr":
  let img = loadCG(a[2]); let W = Double(img.width), H = Double(img.height)
  let req = VNRecognizeTextRequest()
  req.recognitionLevel = (a.count >= 4 && a[3] == "fast") ? .fast : .accurate; req.usesLanguageCorrection = false; req.recognitionLanguages = ["en-US", "de-DE"]; req.minimumTextHeight = 0.006
  do { try VNImageRequestHandler(cgImage: img, options: [:]).perform([req]) } catch { fail("ocr failed: \(error)") }
  var items: [[String: Any]] = []
  for r in req.results ?? [] {
    guard let c = r.topCandidates(1).first else { continue }
    let b = r.boundingBox
    items.append(["text": c.string, "conf": Double(c.confidence),
                  "box": [Double(b.minX) * W, (1 - Double(b.maxY)) * H, Double(b.width) * W, Double(b.height) * H]])
  }
  out(["items": items, "w": W, "h": H, "engine": "Apple Vision VNRecognizeTextRequest (accurate, on-device)"])

default: fail("unknown command")
}
