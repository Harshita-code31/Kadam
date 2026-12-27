const page = (title, body) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<style>:root{color-scheme:light dark}body{font:17px/1.6 system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1.25rem}h2{margin-top:2rem;font-size:1.2rem}</style><body>${body}</body></html>`;

export const PAGES = {
  '/': page('Kadam: YouTube, one step at a time', `<h1>Kadam: YouTube, one step at a time</h1>
<p>A Chrome extension that turns a goal or a syllabus into a short, ordered path of YouTube videos, and tells you what it could not cover.</p>
<p>This address is the server behind the extension, and it is running.</p><p><a href="/privacy">Privacy policy</a></p>`),
  '/privacy': page('Privacy policy: Kadam', `<h1>Privacy policy</h1><p>Last updated 27 December 2026.</p>
<h2>What is sent</h2><p>When you build a path, the extension sends your goal, language, level, what you say you already know, and any syllabus you add to our server.</p>
<h2>Who receives it</h2><p>Our server sends it to Google Gemini, which plans the topics and checks the videos. On Gemini's free plan, Google may use it to improve its products, and people may review it. Please leave out names, roll numbers and other private details. Search phrases based on your request go to YouTube. Our hosting provider carries the traffic and may keep its own technical logs.</p>
<h2>What is kept</h2><p>Finished paths are reused for up to 7 days and then deleted, without your name or address. Syllabus files are not saved. Your internet address is held in memory only to count daily use. It is cleared when the server restarts or when the first request of a new day arrives. Your saved paths and progress stay in your own browser, and removing the extension deletes them.</p>
<h2>What we do not do</h2><p>There are no accounts, ads or tracking. We do not sell data or read your browsing or YouTube history. Use of information complies with the Chrome Web Store User Data Policy, including the Limited Use requirements.</p>
<h2>YouTube</h2><p>This extension uses YouTube API Services. By using it you agree to the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>. See also the <a href="https://policies.google.com/privacy">Google Privacy Policy</a>.</p>
<h2>Contact</h2><p>Use the support link on the page where you got the extension.</p>`),
};
