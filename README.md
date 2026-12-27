# Kadam: YouTube, one step at a time

*Kadam (कदम) means "step" in Hindi.*

A Chrome side panel that turns a learning goal into the shortest complete YouTube path: one video, one playlist, or a custom sequence. It works in the order a beginner needs and avoids teaching the same thing twice.

## Set up

You need Node 22.9 or later and Chrome 123 or later.

1. Run `npm install`.
2. Copy `.env.example` to `.env`.
3. Create an account at [Apify](https://apify.com), copy your token from [Settings > API & Integrations](https://console.apify.com/settings/integrations), and put it in `.env` as `APIFY_TOKEN`. It runs a [YouTube search Actor](https://apify.com/grow_media/youtube-search-api) and a [comments Actor](https://apify.com/apidojo/youtube-comments-scraper).
4. Create a free Gemini key at [Google AI Studio](https://aistudio.google.com/apikey) and put it in `.env` as `GEMINI_API_KEY`. Do not turn on billing if you want to stay on the free tier.
5. Run `npm start` and leave it running.
6. In Chrome, open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select the `extension` folder.
7. Click the extension's icon to open the panel.

## Two ways to use it

- **Type a goal.** The AI plans the topics for you.
- **Add a syllabus (optional).** Paste it into the box, or attach or drop a PDF, photo or text file. Check the topics, then find videos one unit at a time. Type in the same box to pick a part, such as "only unit 2".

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

- Apify charges for each search result: $0.0005 in December 2026, so about 1 cent for a 20-result search. A large custom path can cost 10 to 20 cents. Comparing teachers for a textbook subject adds up to 8 cents for comments. Finished paths are saved for 7 days and cost nothing to reopen.
- The search Actor does not return playlists or spoken language. Comments come from a second Actor and are read only when matching teachers. A "course" is one teacher's own videos on the topic, found by search, and it may miss some of their lessons.
- The Actor does not return transcripts, so videos are judged from titles, descriptions and chapters.
- `npm start` runs the server on your own computer only. To let other people use it, follow [PUBLISH.md](PUBLISH.md).
- It uses Gemini 3.6 Flash, with 3.5 Flash-Lite as a faster backup. On the free tier Google limits how often you can use it and may use what you type to improve its products, so keep private details out of your goals.
- The free tier has no web search, so outside recommendations are not found automatically. Add ones you trust to `recommendations.json`, using the exact channel or video name and the page that recommends it:
  `[{ "name": "Channel name", "url": "https://page-that-recommends-it" }]`
