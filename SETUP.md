# Posting Desk: setup guide

Posting Desk is your own scheduler. You upload a video once, write one caption (or a different one per platform), pick a time, and it posts a Reel to Instagram and Facebook, a TikTok, and a YouTube Short.

Setting it up has three parts:

1. **Put it online** so it's awake when a post is due (about $5 a month).
2. **Make a free developer app** on Meta, TikTok and Google. This is what lets the app post for you.
3. **Connect your accounts** in the app's Accounts tab.

Do part 1 first, because each developer app asks for the web address the app lives at.

---

## Part 1. Put it online (Railway, about $5 a month)

Railway's Hobby plan is $5 a month and includes $5 of usage. This app is small, so it should stay inside that. Storage is $0.15 per GB a month, and the app deletes each video 7 days after it has posted, so it stays small.

1. Put this folder in a **private** GitHub repository (Claude can do this for you).
2. Go to [railway.com](https://railway.com), sign in with GitHub, and choose the Hobby plan.
3. **New Project → Deploy from GitHub repo →** pick the repository. Railway finds the Dockerfile and builds it.
4. In the service, open **Settings → Networking → Generate Domain**. You get an address like `https://posting-desk-production.up.railway.app`. This is your **app address**.
5. Right-click the service → **Attach volume**, mount path `/data`.
6. Open **Variables** and add:
   - `BASE_URL` = your app address (no slash at the end)
   - `APP_PASSWORD` = a long password you'll use to log in
   - `DATA_DIR` = `/data`
7. Open your app address. You should see the login page.

You'll add the app keys from Part 2 to these same Variables as you go. Railway restarts the app each time you save.

> **Just trying it on your Mac?** Run `npm install` then `npm start` in this folder and open http://localhost:3000. Facebook and YouTube sign-ins work on localhost; TikTok needs the online address. Posts only go out while your Mac is awake, so use Railway for real scheduling.

---

## Part 2a. Meta app (Instagram + Facebook)

**Before you start:** your Instagram must be a **Creator or Business** account, and it must be **linked to your Facebook Page** (Instagram app → Settings → Accounts Center, or Page settings → Linked accounts).

1. Go to [developers.facebook.com](https://developers.facebook.com) → **My Apps → Create App**.
2. Name it (e.g. "Posting Desk"). When it asks for use cases, pick **"Manage everything on your Page"** and **"Manage messaging & content on Instagram"** (the Facebook Login version, not "Instagram login"). For the app type, choose **Business** if asked.
3. In the app dashboard, find **Facebook Login for Business → Settings** and paste this into **Valid OAuth Redirect URIs**:
   `YOUR-APP-ADDRESS/auth/meta/callback`
   (The Accounts tab shows the exact address with a Copy button.)
4. Under each use case, make sure these permissions are added: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, `business_management`.
5. **App settings → Basic:** copy the **App ID** and **App Secret** into Railway as `META_APP_ID` and `META_APP_SECRET`. Also fill in **Privacy Policy URL** = `YOUR-APP-ADDRESS/privacy` and **Terms of Service URL** = `YOUR-APP-ADDRESS/terms` (the app already has these pages).
6. Switch the app from **Development** to **Live** at the top of the dashboard.

You don't need Meta's App Review: since you're an admin of the app, the permissions work for your own accounts.

**Connect:** in Posting Desk, Accounts → Instagram + Facebook → **Connect**. On Facebook's screen, tick **every** Page and Instagram account you want to post to (for example OnlyCityy and KARAT). Each one shows up on the Accounts card. To add a brand later, press **Update Pages and Instagrams** and tick it.

**Limits:** Facebook allows 30 API posts a day per Page, and Instagram 100. Facebook Reels must be 3 to 90 seconds; Instagram Reels up to 15 minutes.

---

## Part 2b. TikTok app

1. Go to [developers.tiktok.com](https://developers.tiktok.com), log in, and **Manage apps → Connect an app**.
2. Fill in the app details. For **Terms of Service URL** and **Privacy Policy URL** use `YOUR-APP-ADDRESS/terms` and `YOUR-APP-ADDRESS/privacy`. Platform: **Web**, with your app address as the website.
3. **Add products:** **Login Kit** and **Content Posting API**. In Content Posting API, turn on **Direct Post**.
4. **Scopes:** make sure `user.info.basic`, `video.publish` and `video.upload` are added.
5. In **Login Kit**, add the redirect URI: `YOUR-APP-ADDRESS/auth/tiktok/callback`.
6. Copy the **Client key** and **Client secret** into Railway as `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`.
7. **Submit for review.** TikTok asks for a short screen recording of the flow: log in to Posting Desk, connect TikTok, make a post with the TikTok tab showing (it already has the privacy picker, comment/duet/stitch switches and the promotion disclosure TikTok requires), and show it appear on TikTok.

**While the review is pending:**
- Direct posts only work if your TikTok account is set to **private**, and they're visible only to you.
- Instead, in the post's TikTok tab choose **"Send to my TikTok inbox"**. TikTok sends you a notification; you open it in the app, add a sound if you want, and post it publicly. That's how most people use it until approval comes through.

---

## Part 2c. Google app (YouTube)

1. Go to [console.cloud.google.com](https://console.cloud.google.com) → create a **new project** (e.g. "Posting Desk").
2. **APIs & Services → Library →** search **YouTube Data API v3 → Enable**.
3. **Google Auth Platform** (or "OAuth consent screen"): choose **External**, fill in the app name and your email. Add the scope `.../auth/youtube.upload` and `.../auth/youtube.readonly`. Add yourself as a **test user**.
4. **Clients → Create client →** type **Web application**. Under **Authorized redirect URIs** add `YOUR-APP-ADDRESS/auth/youtube/callback`.
5. Copy the **Client ID** and **Client secret** into Railway as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
6. Back on the consent screen's **Audience** page, press **Publish app** to move it to **In production**. This matters: in "Testing" mode Google signs you out every 7 days. You don't need Google's verification for your own use; when you connect, Google shows "Google hasn't verified this app". Click **Advanced → Go to Posting Desk**.

**Until Google audits the app**, videos upload as **private**. Posting Desk shows a note when that happens; open YouTube Studio and switch them to Public. To lift this, fill in Google's [YouTube API Services audit form](https://support.google.com/youtube/contact/yt_api_form) (free; it can take a few weeks).

**Limits:** 100 uploads a day. Vertical videos up to 3 minutes appear as Shorts.

---

## Part 3. Using it

- **More than one brand:** connect as many accounts as you like. In each post, tick exactly which accounts it goes to (e.g. Instagram · @onlycityy and TikTok · Cityy). The app remembers what you ticked last time. To add another TikTok or YouTube channel, press **Connect another** and sign in to that account.
- **New post:** drop in a video, write your caption, and tick the accounts. Each platform has its own tab (shared by all accounts on that platform) for a different caption and its own settings (YouTube title and "made for kids", TikTok privacy, Instagram grid option).
- **Thumbnail:** add a JPG or PNG (under 2 MB, 1080×1920 is best) under the video. It's used on YouTube, Instagram and Facebook. TikTok's API can't take an uploaded image, so in the TikTok tab you pick a frame from the video instead. YouTube only allows custom thumbnails on verified channels (verify yours once at youtube.com/verify). If a platform refuses the thumbnail, the video still posts and the post shows a note.
- **YouTube** has its own Title field in the YouTube tab; your caption becomes the description (or write a different one there).
- **Schedule** posts at the time you pick (in your computer's time zone). **Post now** sends it straight away. **Save draft** keeps it without a time.
- The **Calendar** shows everything by day. Click a day to schedule on it. Colors: brown = scheduled, green = posted, amber = needs attention, red = failed.
- **Queue** lists what's coming up and what went out, with links to each live post.
- If a platform fails, open the post: it shows the reason and a **Retry** button for that platform only. Platforms that already posted aren't posted twice.
- Once a post has gone out anywhere it can't be edited (it's already public). You can still delete it from the scheduler.

## Videos that work everywhere

MP4, H.264 video, AAC audio, 1080×1920 (9:16), 24 to 60 fps, 3 to 90 seconds. That fits all four platforms' rules, including Facebook Reels' 90-second cap. Your usual reel renders already match.

## If something breaks

- **"Reconnect" errors:** go to Accounts and press Reconnect on that platform.
- **Instagram "no Instagram linked":** your Instagram isn't linked to the Page you picked, or you didn't tick it on Facebook's screen. Fix the link, then Reconnect.
- **The app restarted mid-post:** the post shows "The app restarted while this was posting." Check the platform; if the post isn't there, press Retry.
