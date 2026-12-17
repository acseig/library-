# Shelf: an offline audiobook library

A web app you install to your phone or computer's home screen. It downloads audiobooks onto the device and plays them with no connection.

## What it does
- **Find books:** search and download free, public-domain LibriVox audiobooks, served by the Internet Archive.
- **Add files:** import audiobooks you already own (MP3, M4B, M4A, OGG, FLAC). If you add several files, each one becomes a chapter.
- **Add from a link:** paste an archive.org item page or a direct link to an audio file.
- **Player:** remembers your place in every book, skips back 15 s and forward 30 s, has a chapter list, speeds from 0.75× to 3×, a sleep timer (set minutes or end of chapter) and bookmarks. Lock-screen and headphone controls work, and it rewinds 10 s if you resume after a long pause.
- **Offline:** the app itself is cached by a service worker, and the audio is stored in the browser's IndexedDB. Downloads that get cut off pick up where they stopped.

## Running it
There's no build step. These are plain static files.

- **On your computer:** run `python3 -m http.server 8000` in this folder, then open http://localhost:8000
- **On your phone:** the app has to be served over HTTPS before it can be installed and work offline. The easiest free option is GitHub Pages: push this folder to a repository, then go to Settings → Pages → Deploy from branch. Open the link on your phone and choose **Add to Home Screen** (Safari) or **Install app** (Chrome).

## Notes
- Books are stored only on the device where you downloaded them.
- Once the app is installed, the browser treats its storage as persistent and won't clear it on its own. A typical LibriVox book at 64 kbps takes 150–400 MB.
- Some websites block downloads from other apps. If a link fails, download the file yourself and use **Add files**.
