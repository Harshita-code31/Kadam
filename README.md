# Kadam: YouTube, one step at a time

*Kadam (कदम) means "step" in Hindi.*

A Chrome side panel that turns a learning goal into the shortest complete YouTube path: one video, one playlist, or a custom sequence. It works in the order a beginner needs and avoids teaching the same thing twice.

## Set up

You need Node 22.9 or later and Chrome 123 or later.

1. Run `npm install`.
2. Copy `.env.example` to `.env`.
3. In Google Cloud Console, create a project, enable **YouTube Data API v3**, create an API key, and restrict it to that API. Put it in `.env` as `YOUTUBE_API_KEY`.
4. Create a free Gemini key at [Google AI Studio](https://aistudio.google.com/apikey) and put it in `.env` as `GEMINI_API_KEY`. Do not turn on billing if you want to stay on the free tier.
5. Run `npm start` and leave it running.
6. In Chrome, open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select the `extension` folder.
7. Click the extension's icon to open the panel.

## Two ways to use it

- **Type a goal.** The AI plans the topics for you.
- **Add a syllabus (optional).** Paste it or choose a PDF, check the topics, then find videos one unit at a time. Use the goal box to pick a part, such as "only unit 2". Photos are not supported yet.

A syllabus is not saved by the server, but it is sent to Google Gemini, so remove personal details first.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Starts the local server |
| `npm run release -- https://your-server` | Makes the zip other people install |
| `npm test` | Runs the automated tests, with no keys or cost |
| `npm run blind:make` | Builds a blind scoring sheet, using part of your free daily limits |
| `npm run blind:score` | Scores the sheet after you fill it in |

## Limits

- A custom path can use about 20 YouTube searches. YouTube allows 100 a day by default. Finished paths are saved for 7 days and cost nothing to reopen.
- YouTube does not give transcripts of other people's videos through its API, so videos are judged from titles, descriptions and chapters.
- `npm start` runs the server on your own computer only. To let other people use it, follow [PUBLISH.md](PUBLISH.md).
- It uses Gemini 3.6 Flash, with 3.5 Flash-Lite as a faster backup. On the free tier Google limits how often you can use it and may use what you type to improve its products, so keep private details out of your goals.
- The free tier has no web search, so outside recommendations are not found automatically. Add ones you trust to `recommendations.json`, using the exact channel or video name and the page that recommends it:
  `[{ "name": "Channel name", "url": "https://page-that-recommends-it" }]`
