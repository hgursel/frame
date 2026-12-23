# Frame for Browser

Start in Frame chat. Chrome opens the first requested site in a separate window using your existing website sign-ins. Follow-up requests reuse that window until you close it. Frame can work with several task tabs and their website popups. It does not automatically take over unrelated tabs, even ones you add to the same window.

## Setup

1. Run `npm ci && npm run build` and restart Frame behind trusted HTTPS. Enable **Admin → Plugins → Frame for Browser**. Each project owner makes Browser available under **Project settings → Plugins**. The optional default starts off. Chats without an override follow the project default.
2. Open **Settings → Frame for Browser**. Download and extract the ZIP into a durable folder. In Chrome 120+ on Windows, open `chrome://extensions`, enable Developer mode and choose **Load unpacked**. For an existing install, replace its extracted contents and reload the extension. Review new display and notification permissions. Old side-panel builds are incompatible with the new API.
3. Create a one-time pairing code in Frame. Click the extension icon, enter the Frame HTTPS address and code, name the device and connect. Codes expire in 10 minutes. Pairing lasts 30 days unless revoked sooner. Keep Chrome running. When several browsers are paired, select one in Frame Settings. Use the paired profile on the same computer as Frame for reliable display placement.
4. In Frame's **+** menu, enable **Browser**. Try “Open our ticket portal, find the open tickets and compare the two oldest records in separate tabs.” Enabling Browser alone opens no window. The first navigation opens one.
5. Adjust monitor placement, maximization and notifications in Frame Settings on that device. Frame requests the other display where available. The OS controls final placement. The first window comes to the front. Later tab changes stay inside it. Results appear in Frame and the window stays open.

The extension uses the existing Frame server. Reverse proxies should support WebSocket upgrades on `/api/browser/device/wake`. The socket signals that work is ready. HTTPS polling also works when upgrades are unavailable. No native helper, external relay or additional model endpoint is required. Managed distribution and Chrome policy approval are deployment decisions.

## Supervision

- Sign in or complete MFA on the website and click **Continue** in Frame. Chrome can notify you about pending reviews. All prompts and approval buttons stay in Frame.
- **Take control** pauses browser commands during a run. Navigate manually, then continue in Frame. Recheck any action already sent before retrying. **Stop** cancels the task. The toolbar popup also offers an emergency stop. Closing the final task tab ends its session. Releasing tabs leaves the website open.
- Normal link navigation, search and scrolling are best-effort classifications. Unrecognized controls, forms and potential autosaves can require review. Check the site, record, values and exact batch before approving. A batch can partially complete. No automatic replay or rollback occurs.
- **Downloads** require individual approval in Frame. A named direct link on the current site can import a UTF-8 CSV, TXT, Markdown, PDF or DOCX file up to 10 MiB into this chat's Sources. PDF and DOCX extraction require document tools. A custom export, redirect, cross-site link or browser-native dialog may require downloading the file yourself and attaching it in Frame. No monitoring of your Downloads folder occurs.
- **Analysis** uses a Python tool in an offline bubblewrap environment. Python sees selected chat sources read-only and can write to the current chat's output folder. Install Frame's managed document tools for pandas and related libraries. Linux must allow unprivileged namespaces, including a network namespace. No host fallback is provided. General shell tools and executable skills remain disabled for browser runs.
- **Uploads** require separate approval of the exact file and website. Only outputs from this conversation and files explicitly attached in this conversation qualify. Imported files need explicit attachment before direct upload. A visible standard file input can accept a file up to 10 MiB. Selecting it can trigger immediate transmission. Check the displayed website and form destination carefully. The receiving site controls its own subsequent processing.

## Scope and acceptance

Device tokens can claim and complete scoped commands, report child tabs and release their own sessions. They cannot send prompts, browse chat history, fetch arbitrary files or approve actions. Browser sessions use per-account ownership checks. A worker restart restores only tab grants in Chrome session storage that still match Frame. Browser or server restarts can end control. Interrupted tasks never automatically resume. Browser conversations stay excluded from automatic knowledge learning. Used extracts and screenshots remain in the chat.

Snapshots include limited page text, tables and up to 300 controls. Screenshots require a vision model and Chrome debugger permission. Closed shadow roots, unusual frames, native dialogs, CAPTCHA and controls requiring trusted input can need human intervention. Browser automation is unavailable in incognito, Excel and scheduled runs.

Run `npm run check`, `npm test`, `npm run build` and `npm run test:browser-extension` with full Chromium. The extension fixture uses the real Pi worker with a deterministic model and local test site. Verify physical dual-monitor placement, managed Chrome policy, login, notifications, custom controls, uploads, cancellation and actual model behavior on the intended Windows machines before rollout.
