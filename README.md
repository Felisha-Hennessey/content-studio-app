# Content Studio

A private social media planner for creators, coaches and small businesses, made to work with Claude.
Plan posts on a calendar, preview your Instagram grid, keep every caption and
video in one place, and post from your phone in a few taps. Claude chats can
add posts, write captions and drop finished videos straight into it.
A week after each post, add its numbers (or send Claude an Insights
screenshot) and your best posts come back to repost about 3 months later.
Get a phone reminder when it's time to post, and share a simple
link-in-bio page with all your links.

**It never signs in to or posts on your social accounts.** You post by hand.

Your studio runs on **your own free Cloudflare account**. Nobody else, including
the person who sold it to you, can see your posts, videos or password.

## Set it up (about 15 minutes)

**Want Claude to walk you through it?** See [Set up with Claude's help](SETUP-WITH-CLAUDE.md): Claude coaches you one step at a time and reads your screenshots.

You need: your license code (from your purchase email), a free
[GitHub](https://github.com/signup) account and a free
[Cloudflare](https://dash.cloudflare.com/sign-up) account.

1. **Turn on Cloudflare storage (R2).** In Cloudflare, open **R2 Object Storage**
   in the left menu and follow the steps. Cloudflare asks for a card, but the
   free allowance (10 GB) costs nothing.
2. **Tap the button:**

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Felisha-Hennessey/content-studio-app)

3. Sign in to Cloudflare and connect GitHub when asked.
4. Under **APP_PASSWORD**, type the password you'll use to open your studio
   (at least 12 characters). Leave everything else as it is.
5. Tap **Create and deploy** and wait for the green check (2 to 4 minutes).
6. Open your studio's address (it ends in `.workers.dev`), sign in with your
   password, and paste your license code.
7. On your phone, open the same address and add it to your home screen
   (iPhone: Share, then **Add to Home Screen**. Android: menu, then **Add to Home screen**).

Then connect Claude: in your studio, open **Files**, then **Connect Claude**,
and follow the steps there.

**Post reminders:** on each phone, open the studio from your home screen, go to
**Files**, tap **Turn on reminders on this device** and choose **Allow**.
(iPhone needs iOS 16.4 or newer and the home screen app, not Safari.)

**Link in bio:** in **Files**, tap **Make my page**, add your links, switch the
page on and copy its address (it ends in `/links`) into your profiles. It's the
only page of your studio anyone can see without your password.

## Keeping it safe

- Use a long password you don't use anywhere else. After 10 wrong tries the
  studio stops accepting passwords for 15 minutes.
- To change your password: Cloudflare, **Workers & Pages**, `content-studio`,
  **Settings**, **Variables and Secrets**, edit `APP_PASSWORD`.
- To cut off every Claude chat at once: Files tab, **Disconnect all Claude chats**.

## Updates (automatic)

Your studio updates itself. Once a day, your copy of the code (in your GitHub
account) checks for a new version. If there is one, it copies it in and
Cloudflare rebuilds your studio within a few minutes. Your posts, videos,
password and license code are never touched.

After an update, close the studio app on your phone and open it again to see
what's new.

- **Update right now:** in your GitHub copy, open **Actions**, then
  **Get Content Studio updates**, then **Run workflow**.
- **Stop automatic updates:** same place, tap **...** and choose
  **Disable workflow**. Turn it back on with **Enable workflow**.
- Changes you make to the code yourself are replaced by updates.

**Set up your studio before automatic updates existed?** Turn them on once
(about 2 minutes):

1. Open [this file](https://raw.githubusercontent.com/Felisha-Hennessey/content-studio-app/main/.github/workflows/auto-update.yml), select all the text and copy it.
2. In your own GitHub copy (usually named `content-studio`), tap **Add file**,
   then **Create new file**.
3. For the name, type `.github/workflows/auto-update.yml` exactly.
4. Paste the text, tap **Commit changes**, then **Commit changes** again.
5. To get the newest version now: **Actions**, **Get Content Studio updates**, **Run workflow**.

---

**License:** one license code = one studio for you or your business. Not open source; no resale or sharing. See [LICENSE](LICENSE).

<details><summary>Technical notes</summary>

Next.js on Cloudflare Workers (OpenNext). Posts in D1 (binding `DB`), files in
R2 (binding `MEDIA`), both created on first deploy. Big files stream through
`worker.ts` in parts with signed, expiring links. Optional R2 API keys
(`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`)
switch to direct-to-R2 links. Post reminders are Web Push (keys made
automatically and kept in D1) sent by a once-a-minute Cron Trigger. The public
link-in-bio page is `/links`. `SESSION_SECRET` is optional (made automatically
and kept in D1). Claude connector: `<site>/mcp` (OAuth with the studio password).

</details>
