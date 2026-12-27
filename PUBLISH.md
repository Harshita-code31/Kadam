# Put Kadam online

## 1. Code on GitHub
Push this folder to a GitHub repository. `.gitignore` keeps `.env` (your keys) out. Use Git, not GitHub's drag-and-drop upload, which does not follow `.gitignore`.

## 2. Server on Azure (main choice)
Azure for Students gives $100 of credit for 12 months with no card. The Basic B1 server costs about $13 a month, so the credit lasts roughly 7 months. When it runs out, Azure turns the server off instead of charging you.

1. Sign up at https://azure.microsoft.com/free/students with your college email. If it asks for a card, you are on the wrong page.
2. At https://portal.azure.com, choose **Create a resource > Web App**.
3. **Basics tab:**
   - Subscription: Azure for Students
   - Resource group: create one named `learning-path`
   - Name: `kadam-app`, or add a few letters if it is taken. This becomes part of the address
   - Publish: Code. Runtime: **Node 24 LTS**. Operating system: **Linux**
   - Region: the closest one that is allowed. Student accounts are limited to a few. To see yours, open **Policy > Assignments > Allowed resource deployment regions**.
   - Pricing plan: **Basic B1**. Check the monthly price it shows, and do not pick Standard or Premium.
4. **Deployment tab:** enable continuous deployment, connect GitHub, and choose this repository and the `main` branch.
5. **Monitoring tab:** turn Application Insights off. It is not needed and can use credit.
6. Create it, then open the new app and set:
   - **Settings > Environment variables:** add `APIFY_TOKEN` and `GEMINI_API_KEY`
   - **Settings > Configuration:** startup command `node server/index.js`, **Always on** set to On, **HTTPS only** set to On
   - **Monitoring > Health check:** path `/health`
   - Keep it at **one instance**. The daily caps are counted inside the server.
7. Open the address shown on the Overview page. You should see "it is running".
8. In **Cost Management > Budgets**, add a $15 monthly budget with an email alert.

To stop spending credit, delete the App Service **plan**. Stopping only the app does not stop the cost.

### Backup: Render
Free with no credit to watch, but it pauses after 15 quiet minutes and can take about a minute to wake. Pausing also clears shared saved paths and daily counts.

1. Sign up at https://render.com with GitHub and stay on the free plan.
2. Choose **New > Blueprint** and pick the repository. Render reads `render.yaml`.
3. Type in `APIFY_TOKEN` and `GEMINI_API_KEY` when it asks.

## 3. Extension people can install
Run this with your own address:

    npm run release -- https://your-server-address

It creates `dist/kadam.zip`. Then either:
- **GitHub:** attach the zip to a release. People unzip it, then use Load unpacked in `chrome://extensions`.
- **Chrome Web Store:** upload the zip. This needs a developer account with a one-time fee, a privacy policy address (`https://your-server-address/privacy`) and Google's review.

## Limits online
- Each person gets 6 new paths or syllabus readings a day, and everyone together gets 25. Change them with `PATHS_PER_PERSON` and `PATHS_PER_DAY` in Render. Your Apify credit and Gemini's limits can run out sooner. At 25 paths a day, Apify could cost a few dollars a day, so set a monthly spending limit in Apify and lower `PATHS_PER_DAY` to match it.
- On Azure, saved paths survive restarts and are deleted after 7 days. A restart does clear the daily counts.
- If the server address changes, make a new zip. People with the old one must install it again.
- Kadam gets YouTube data through a third-party Apify Actor, not YouTube's API. Before a public launch, check YouTube's Terms of Service on automated access and the Chrome Web Store rules.
