# Bruno document fixtures

These files contain synthetic text only. The checked-in binaries make local E2E runs independent of image and Office authoring software. `manifest.json` lists the uploaded fixtures and expected markers.

The raster masters were rendered with `generate-images.swift` using the macOS system font. `sips` encoded `image.png` as JPEG, TIFF, BMP, and HEIC. The BMP and TIFF were resized to 1000 pixels on their longest edge so each fits the F0 4 MiB limit. `sips` also encoded `page-one.png`, `page-two.png`, and `page-three.png` as JPEG. `generate-documents.py` embedded those JPEGs into image-only two- and three-page PDFs and generated the native PDF, Office packages, HTML, and uncompressed TIFF over 4 MiB. The large TIFF uses a uniform pixel field so it compresses efficiently in Git while remaining above the upload limit on disk.

To regenerate on macOS, run the Swift script with this directory as its argument, convert the PNG files with `sips -s format`, resize the positive BMP and TIFF with `sips -Z 1000`, then run `python3 generate-documents.py`. Regeneration can change raster encodings between macOS releases; inspect OCR markers and byte limits before replacing checked-in binaries.
