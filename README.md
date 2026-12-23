# VRC Recognizer

This repository currently contains a single-page local test harness for the VRC Recognizer project. The page checks that the local Sidhant SDK loads and can record basic browser activity. It is a test harness, not a speech-recognition implementation.

## Run the test page

The page expects the SDK to be available at `http://127.0.0.1:4000/sdk.js` and to expose `window.Sidhant.start()` after loading.

1. Start the local SDK service on port `4000`.
2. From this directory, serve the page:

   ```sh
   python3 -m http.server 8000
   ```

3. Open [http://localhost:8000/test.html](http://localhost:8000/test.html).

The page starts recording when the SDK is ready. Its buttons exercise a counter, update the status message, and deliberately throw a test error.

## Project contents

- `test.html`: the local SDK integration test page.

The dated directories are archived workspace material and are intentionally excluded from this repository.