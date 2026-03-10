const CALENDAR_API =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events/import";
const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";

// Web Application OAuth client — works in all Chromium browsers via launchWebAuthFlow
const WEB_CLIENT_ID = "403191514790-54h9nhjfdr2ild4i7hqb6bmkntdpvs3a.apps.googleusercontent.com";

/* ---------- Message handler ---------- */

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.action !== "importEvents") return;
  handleImport(msg.events)
    .then(sendResponse)
    .catch((err) => sendResponse({ success: false, error: err.message }));
  return true; // keep channel open for async response
});

async function handleImport(events) {
  let token;
  try {
    token = await getToken();
  } catch (err) {
    return { success: false, error: "OAuth failed: " + err.message };
  }

  let imported = 0;
  const errors = [];

  for (const event of events) {
    const body = buildRequestBody(event);
    let resp = await callApi(token, body);

    // Retry once on 401 (expired token)
    if (resp.status === 401) {
      await clearToken();
      try {
        token = await getToken();
      } catch (err) {
        errors.push(`Re-auth failed: ${err.message}`);
        break;
      }
      resp = await callApi(token, body);
    }

    if (resp.ok) {
      imported++;
    } else {
      const data = await resp.json().catch(() => ({}));
      errors.push(
        `"${event.summary}": ${data.error?.message || resp.statusText}`
      );
    }
  }

  if (errors.length > 0 && imported === 0) {
    return { success: false, error: errors.join("; ") };
  }
  return { success: true, imported, errors };
}

/* ---------- Calendar API ---------- */

function buildRequestBody(event) {
  const body = {
    iCalUID: event.iCalUID,
    summary: event.summary,
    description: event.description,
    location: event.location,
    start: event.start,
    end: event.end,
  };
  if (event.recurrence) body.recurrence = event.recurrence;
  return body;
}

function callApi(token, body) {
  return fetch(CALENDAR_API, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

/* ---------- Auth: launchWebAuthFlow for all browsers ---------- */

async function getToken() {
  // Check for a cached token first
  const cached = await getCachedToken();
  if (cached) return cached;

  // Launch OAuth popup
  const redirectUrl = chrome.identity.getRedirectURL();
  const authUrl =
    "https://accounts.google.com/o/oauth2/v2/auth" +
    "?client_id=" + encodeURIComponent(WEB_CLIENT_ID) +
    "&redirect_uri=" + encodeURIComponent(redirectUrl) +
    "&response_type=token" +
    "&scope=" + encodeURIComponent(CALENDAR_SCOPE) +
    "&prompt=select_account";

  const responseUrl = await new Promise((resolve, reject) => {
    chrome.identity.launchWebAuthFlow(
      { url: authUrl, interactive: true },
      (url) => {
        if (chrome.runtime.lastError || !url) {
          reject(new Error(chrome.runtime.lastError?.message || "Auth cancelled"));
        } else {
          resolve(url);
        }
      }
    );
  });

  // Parse token from URL fragment: ...#access_token=xxx&expires_in=3600&...
  const hash = new URL(responseUrl).hash.substring(1);
  const params = new URLSearchParams(hash);
  const token = params.get("access_token");
  const expiresIn = parseInt(params.get("expires_in") || "3600", 10);

  if (!token) throw new Error("No access_token in auth response");

  // Cache token with expiry
  await chrome.storage.local.set({
    ics_drop_token: token,
    ics_drop_token_expiry: Date.now() + expiresIn * 1000,
  });

  return token;
}

async function clearToken() {
  await chrome.storage.local.remove(["ics_drop_token", "ics_drop_token_expiry"]);
}

async function getCachedToken() {
  const data = await chrome.storage.local.get(["ics_drop_token", "ics_drop_token_expiry"]);
  if (data.ics_drop_token && data.ics_drop_token_expiry > Date.now() + 60000) {
    return data.ics_drop_token;
  }
  return null;
}
