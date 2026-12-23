# Third-party notices

PhotoStudio uses the following third-party software. Their licenses apply to
those components; the PhotoStudio project itself is released under MIT.

| Component | Version | License | Use |
| --- | --- | --- | --- |
| [Electron](https://www.electronjs.org/) | 45.8.2 | MIT | Desktop runtime |
| [@openai/agents](https://www.npmjs.com/package/@openai/agents) | 0.25.0 | MIT | In-app AI assistant harness |
| [Zod](https://zod.dev/) | 4.6.7 | MIT | Tool input schemas |
| [tesseract.js](https://tesseract.js.org/) | 7.0.0 | Apache-2.0 | Local OCR (main process) |
| [tesseract.js-core](https://www.npmjs.com/package/tesseract.js-core) | 7.0.0 | Apache-2.0 | Tesseract WASM OCR engine |
| [@tesseract.js-data/chi_sim](https://www.npmjs.com/package/@tesseract.js-data/chi_sim) | 1.0.0 | MIT | Chinese OCR traineddata |
| [@tesseract.js-data/eng](https://www.npmjs.com/package/@tesseract.js-data/eng) | 1.0.0 | MIT | English OCR traineddata |
| [ag-psd](https://github.com/Agamnentzar/ag-psd) | 34.2.8 | MIT | PSD import / export |
| [pngjs](https://github.com/pngjs/pngjs) | 7.0.0 | MIT | PNG encode/decode for PSD layers |
| [Playwright](https://playwright.dev/) | 1.49.1 | Apache-2.0 | Development / E2E tests only |

Transitive dependencies are installed from npm according to `app/package-lock.json`;
their license metadata is available in the installed packages. Run
`npm ls --all` or inspect `node_modules/*/LICENSE*` for full texts.

The bundled demo nebula image is from Unsplash (photo ID
`photo-1462331940025-496dfbfc7564`) under the Unsplash License. See
`study/DEMO_IMAGE_SOURCE.md` in the original research workspace for provenance.

"Photoshop" is a trademark of Adobe Inc. This project is independent and
contains no Adobe code or assets.
