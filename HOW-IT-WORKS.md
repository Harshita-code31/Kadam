# How it works

## In 30 seconds
YouTube has great lessons, but they are scattered and repetitive. I built a Chrome extension that turns a goal into the shortest complete path. It decides whether you need one video, a playlist or a custom course, then puts everything in order and links the steps together.

## The steps

| Step | Who does it | File |
|---|---|---|
| Work out what the topic should cover and list it in order, leaving out what the learner knows | AI | `server/ai.js` |
| Search YouTube, through an Apify Actor | Code | `server/youtube.js` |
| Decide: one video, a playlist, or a custom path | AI | `server/ai.js` |
| Remove videos that are short, old, little-watched, mid-series or in the wrong language | Code | `server/rules.js` |
| Answer yes/no questions about each remaining video | AI | `server/ai.js` |
| Score, break ties, and remove repeats | Code | `server/rules.js` |
| Show the path, swaps and progress | Extension | `extension/sidepanel.js` |

## With a syllabus (optional)
The syllabus replaces the AI's own topic list, and everything after that works the same way.

1. The AI copies the topics out of the text or PDF, unit by unit.
2. The learner checks and corrects them. A misread topic is cheap to fix here and expensive later.
3. It looks for one video or playlist for the whole unit first, and searches topic by topic only for the gaps. Every search costs a little, so this matters.
4. If one teacher covers the unit, it keeps only their videos on it and groups them by syllabus topic.
5. Code, not AI, makes sure every topic ends up either covered or listed as having no good video.

"Covered" means the title, description or chapters say so. It is not proof that the video teaches the topic well.

## How a video is chosen
1. **Must pass all:** answers the question, right language, right level, makes sense alone, still current.
2. **Points:** clear explanation +2, recommended outside YouTube +2 (from your own list in `recommendations.json`), shows examples +1, mostly selling -2, strong fit for this learner +2, weak fit -2, credible teacher +2, and up to +3 for views (10,000 is 1 point, 100,000 is 2, a million is 3).
3. **Tie-breaker:** like-to-view ratio, then the shorter video.
4. **Repeats:** if a video fully teaches a later subtopic, that subtopic is skipped.
5. **Gaps:** if nothing passes, the panel says so instead of showing a weak video.

These weights are my starting judgment, not proven values.

## Decisions and why
- **Whole videos, not clips.** The first prototype jumped to sections of videos. It felt abrupt when I tested it, so I dropped it.
- **Roadmap first, then the best video for each topic.** Asked how to become an AI product manager, Kadam once returned a 13-video course with a perfect topic list but about 45 views per video. Matching titles had won over credibility. Now careers, skills and hobbies always get a roadmap first and a separate search for each topic. Playlists are used only for textbook subjects such as a syllabus unit, and only when the course is well watched. The cost is more searches: a big roadmap uses about 10 to 17, at roughly 1 cent each.
- **Popularity is a signal, not the judge.** Views add up to 3 points and a credible teacher adds 2, but a video must first answer the question, in the right language and at the right level.
- **Match the teacher to the learner, not to a fixed rule.** Kadam first picked playlists mostly because their titles matched the syllabus. Now the AI compares up to 3 well-watched teachers by their titles, descriptions, views, likes and public student comments (up to 15 on each of 3 videos), works out who really learns from each one, and explains the match. In one test of an earlier version, which used YouTube's own API on the same syllabus unit, a Hinglish learner got Gate Smashers and an English learner got Sudhakar Atchala. No teacher is preferred in the code.
- **Let the learner disagree.** Other suitable teachers are one click away. The last few switches stay in the browser and are sent as a hint with the next request.
- **Trim playlists to the request.** In testing, asking for one unit of an Operating Systems syllabus returned a whole 77-video course. The AI had checked that the playlist covered the unit, but nothing removed the rest. After the fix, the same unit came back as 15 videos under its 6 topics.
- **Apify instead of the YouTube API.** YouTube's API allows about 100 searches a day, so Kadam now searches through an Apify Actor. The trade-offs: it costs money per result, depends on a third party, and gives no playlists or spoken language. Comments come from a second Actor, only for matching teachers, because reading them for every video would add about 45 cents to a big roadmap. A teacher's course is rebuilt by searching for the topic with their name.
- **Plan before searching.** Otherwise YouTube's results decide what gets taught.
- **Code for facts, AI for judgment.** Code is cheaper and gives the same answer every time.
- **AI answers yes/no questions, not "rate this out of 10".** Yes/no answers can be checked.
- **The AI cannot invent videos.** Only IDs returned by YouTube are accepted.
- **Gemini's free tier.** I first built this on a paid AI model, then switched because the project needed to cost nothing to run. The trade-off was losing automatic web search.
- **A separate server.** API keys stay out of the extension, where anyone could read them.
- **Daily caps online.** Everyone shares one free allowance, so each person gets 6 new paths a day and everyone together gets 25. Saved paths are free.
- **An always-on server.** A free server falls asleep and can keep a first visitor waiting for up to a minute. Student credit covers one that stays awake. The panel can still handle a sleeping server, so moving to a free host stays possible.

## Known weaknesses
- It has not watched the videos. A good description can hide a bad lesson.
- Comments lean positive, some videos have none, and they show who a teacher suits, not whether learners learned more.
- There is no spoken-language tag, and single videos are judged without comments, so one in the wrong language can slip through.
- Like ratios favour loyal audiences, which is why they only break ties.
- The syllabus comes from the AI's own knowledge, not a live source, so check it for new or fast-changing topics.
- Outside recommendations are only as good as the list I add by hand.

## Evaluation (not run yet)
To measure the picks, run `npm run blind:make`, score `eval/out/sheet.csv` without opening `key.json`, then run `npm run blind:score`. It compares each pick with YouTube's top result for the same search. Results will be added here, with the number of pairs and raters.
