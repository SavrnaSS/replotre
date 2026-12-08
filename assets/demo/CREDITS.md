# Demo footage

Stock clips used in the landing-page studio demo (`landing.html`, `#demo`).
Downloaded 2026-11-19 from Mixkit under the Mixkit Stock Video Free License
(https://mixkit.co/license/#videoFree). Re-encoded to 540×960 H.264, 24 fps, no audio.

| File | Source clip | Trim |
|---|---|---|
| vlog.mp4 | "Portrait of an influencer talking to the camera" — https://mixkit.co/free-stock-video/portrait-of-an-influencer-talking-to-the-camera-42323/ | 0.5s → 9.5s (replaced 34487 on 2026-11-19) |
| friends.mp4 | "Pair of happy girls dancing in front of the camera" — https://mixkit.co/free-stock-video/pair-of-happy-girls-dancing-in-front-of-the-camera-42311/ | 3.5s → 9.5s |

Posters (`*-poster.jpg`) and timeline strips (`*-strip.jpg`) are frames extracted from these files.
Before launch, re-check the licence page for current terms.

Note: the vlog.mp4 backdrop shows retail cereal boxes with legible brand names; review before using in paid marketing.

## How it works cards

Short muted loops (3.5–5 s), downloaded 2026-11-19 from Mixkit under the same free licence.
Import tiles are cropped to 16:10 (400×250); the Export phone is 360×640.

| File | Source clip | Trim / crop |
|---|---|---|
| import-1.mp4 | https://mixkit.co/free-stock-video/cheerful-girl-recording-herself-with-a-colorful-background-42308/ | 6.0s +3.5s, crop y=110 |
| import-2.mp4 | https://mixkit.co/free-stock-video/behind-the-scenes-of-a-speaker-talking-on-camera-34486/ | 3.0s +3.5s, crop y=400 |
| import-3.mp4 | https://mixkit.co/free-stock-video/influencers-dancing-in-a-recording-a-tik-tok-video-42315/ | 5.0s +3.5s, crop y=160 |
| import-4.mp4 | https://mixkit.co/free-stock-video/two-girls-take-a-selfie-having-fun-and-dancing-in-42313/ | 4.0s +3.5s, crop y=230 |
| export.mp4 | https://mixkit.co/free-stock-video/happy-woman-dancing-happily-in-a-colorful-spot-42306/ | 1.0s +5s |

The matching .jpg files are each clip's first frame, used as the poster.

## Hero footage wall

wall-1.jpg … wall-12.jpg are 270×480 stills taken from the clips above (42323, 42311, 42308, 34486, 42315, 42313, 42306). The live wall tiles reuse import-*.mp4, export.mp4, friends.mp4 and vlog.mp4.

## Looks carousel

looks.mp4 (540×960, 6 s) and looks.jpg come from Mixkit 42308, "Cheerful girl recording herself with a colorful background" (https://mixkit.co/free-stock-video/cheerful-girl-recording-herself-with-a-colorful-background-42308/), trimmed from 2.5 s to 8.5 s.

## Template previews

`assets/templates/<id>.mp4` and `<id>.jpg` are 360×640 loops rendered by `node scripts/build-template-previews.mjs`: Replotre's own template renderer composited over the Mixkit clips above (vlog, looks, export, friends). Copy shown in them is demo text. Re-run the script after changing a template's look.

All 14 gallery previews are Replotre's own renders (re-rendered 2026-12-08). Third-party reference videos that some cards used earlier (SkilledCut, Pinterest) were removed from the product.
