// Copyright (c) MyAIAgent. All rights reserved.
// One-time fixture source; generated binaries are checked in for cross-platform runs.

import AppKit
import Foundation

let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)

func render(_ text: String, name: String) throws {
    let width = 1800
    let height = 1200
    guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width,
        pixelsHigh: height, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
        isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0,
        bitsPerPixel: 0), let context = NSGraphicsContext(bitmapImageRep: bitmap) else {
        fatalError("Cannot create fixture bitmap")
    }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    NSColor.white.setFill()
    NSRect(x: 0, y: 0, width: width, height: height).fill()
    let style = NSMutableParagraphStyle()
    style.alignment = .center
    let attributes: [NSAttributedString.Key: Any] = [
        .font: NSFont.boldSystemFont(ofSize: 116),
        .foregroundColor: NSColor.black,
        .paragraphStyle: style,
    ]
    (text as NSString).draw(in: NSRect(x: 90, y: 410, width: 1620, height: 350),
        withAttributes: attributes)
    context.flushGraphics()
    NSGraphicsContext.restoreGraphicsState()
    guard let png = bitmap.representation(using: .png, properties: [:]) else {
        fatalError("Cannot encode fixture PNG")
    }
    try png.write(to: directory.appendingPathComponent(name))
}

try render("Bruno Mango Delta", name: "image.png")
try render("Bruno Cedar Pearl", name: "page-one.png")
try render("Bruno Violet Lantern", name: "page-two.png")
try render("Bruno Silver Orchard", name: "page-three.png")
