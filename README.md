# Genius To Go

Open a PDF, keep its chapter bookmarks, and listen from the chapter you pick. The file stays on the device.

https://danieldonelon.github.io/genius-to-go/

## On a computer

Open the link in Edge. Use **Open PDF**, or drop a PDF on the page. **Try the sample** plays a short book with chapter bookmarks.

## On iPhone

Open the link in Safari. Tap **Share**, then **Add to Home Screen**. The icon is Genius To Go.

Leave the app on the screen while it reads. During playback the app asks the phone to keep the screen awake. If the phone still sleeps, set **Auto-Lock** to **Never** under Settings → Display & Brightness, and leave Low Power Mode off. Pressing the side button or leaving the app pauses the reading. Your place is saved.

## What the PDF needs

A PDF with real text. Chapter bookmarks in the file become the chapter list. If there are no bookmarks, Genius To Go lists the pages instead.

A scan that is only a picture of the page has nothing to read yet.

## Privacy

The PDF is opened in the browser. A copy is saved only in this device's storage so you can continue later. Nothing is uploaded.

## Run the folder locally

The PDF reader uses a worker, so open it from a small web server:

```
py -3 -m http.server 8765
```

Then visit http://127.0.0.1:8765/

PDF.js is included under `vendor/` under the Mozilla Apache 2.0 license.
