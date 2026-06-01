#!/usr/bin/env osascript -l JavaScript
//
// render_pdf.js — rasterize each page of a PDF to a PNG using macOS-native
// PDFKit + CoreGraphics. No Python, no third-party deps.
//
// Usage:
//   osascript -l JavaScript render_pdf.js <pdf_path> <output_dir> [scale]
//
// Writes <output_dir>/page_0001.png, page_0002.png, ... and prints the
// page count to stdout. Exits non-zero with a message on stderr if the
// PDF cannot be opened.

ObjC.import("Quartz");
ObjC.import("AppKit");
ObjC.import("CoreGraphics");

function run(argv) {
    if (argv.length < 2) {
        throw new Error("usage: render_pdf.js <pdf_path> <output_dir> [scale]");
    }

    var pdfPath = argv[0];
    var outputDir = argv[1];
    var scale = argv.length >= 3 ? parseFloat(argv[2]) : 2.0;
    if (!(scale > 0)) scale = 2.0;

    $.NSFileManager.defaultManager
        .createDirectoryAtPathWithIntermediateDirectoriesAttributesError(
            outputDir, true, $(), $()
        );

    var pdfURL = $.NSURL.fileURLWithPath(pdfPath);
    var pdfDoc = $.PDFDocument.alloc.initWithURL(pdfURL);
    if (pdfDoc.isNil()) {
        throw new Error("Could not open PDF (not a valid PDF or file missing): " + pdfPath);
    }

    var pageCount = pdfDoc.pageCount;

    for (var i = 0; i < pageCount; i++) {
        var page = pdfDoc.pageAtIndex(i);
        var bounds = page.boundsForBox($.kPDFDisplayBoxMediaBox);

        var w = Math.ceil(bounds.size.width * scale);
        var h = Math.ceil(bounds.size.height * scale);

        var colorSpace = $.CGColorSpaceCreateDeviceRGB();
        var ctx = $.CGBitmapContextCreate(
            $.nil, w, h, 8, w * 4, colorSpace,
            $.kCGImageAlphaPremultipliedLast
        );

        $.CGContextSetRGBFillColor(ctx, 1, 1, 1, 1);
        $.CGContextFillRect(ctx, $.CGRectMake(0, 0, w, h));
        $.CGContextScaleCTM(ctx, scale, scale);

        var nsctx = $.NSGraphicsContext.graphicsContextWithCGContextFlipped(ctx, false);
        $.NSGraphicsContext.setCurrentContext(nsctx);
        page.drawWithBox($.kPDFDisplayBoxMediaBox);

        var cgImage = $.CGBitmapContextCreateImage(ctx);
        var bitmapRep = $.NSBitmapImageRep.alloc.initWithCGImage(cgImage);
        var pngData = bitmapRep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $());

        var pageNum = String(i + 1).padStart(4, "0");
        var outPath = outputDir + "/page_" + pageNum + ".png";
        pngData.writeToFileAtomically(outPath, true);
    }

    return String(pageCount);
}
