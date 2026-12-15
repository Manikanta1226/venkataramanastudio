# Studio Photo Maker

A simple website for a photo studio with three options:

- **4 Passport Photos (4pp)**: 4 photos at 1.3 × 1.7 in, on the top half of a 4 × 6 in sheet
- **8 Passport Photos (8pp)**: 8 photos at 1.3 × 1.7 in, filling a 4 × 6 in sheet
- Up to 4 different customers can share one passport sheet
- **Aadhaar Card**: card corners found automatically, front and back straightened and placed at real card size on a 4 × 6 in sheet
- **Photos on A4**: 1 to 5 photos arranged on one A4 page, colour or black & white, saved as a PDF; "Clean paper" whitens photos of documents
- Can be installed as an app and works offline; it updates itself after each deploy

Everything runs in the browser, on the phone or computer. Photos are never uploaded anywhere.

## What happens to a passport photo

1. Face found, head straightened, cropped to 1.3 × 1.7 in with the face in the middle
2. Green curtain (and its shadows) replaced by one plain colour sampled from the curtain
3. Gentle skin smoothing on the face only (eyes, brows, lips, bindi, moles and face shape are kept)
4. Brightness corrected (dark faces lifted, very bright faces toned down)
5. 4 × 6 in sheet at 300 DPI (1200 × 1800 px)
6. Photos arranged in 2 columns × 4 rows (8pp) or the top 2 rows (4pp)
7. A thin border around each photo, for cutting
8. Final check list shown on screen

Optional manual adjustments: zoom, move, brightness, skin smoothing on/off, background colour.

## Run locally

```
npm install
npm run dev
```

## Deploy on Vercel

Push this folder to a GitHub repository, then import it in Vercel. Vercel detects Vite automatically:

- Build command: `npm run build`
- Output directory: `dist`

Or deploy from the command line with `npx vercel`.

The AI models (`public/models`) are served by the site itself: MediaPipe face landmarks, and MODNet
portrait matting (Apache-2.0) for the cut-out, with MediaPipe segmentation as an automatic fallback. The MediaPipe runtime is copied into
`public/wasm` during build.

`data/` holds sample customer photos and is excluded in `.gitignore`. Do not commit it.
