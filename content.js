(() => {
  /* ---------- DOM setup ---------- */
  const overlay = document.createElement("div");
  overlay.id = "ics-drop-overlay";
  overlay.innerHTML =
    '<div id="ics-drop-overlay-label"><div>Drop .ics file(s) to import</div></div>';
  document.body.appendChild(overlay);

  /*<div style="font-size: 12px; margin-top: 4px;">The page will refresh to display it</div>*/1
  const toast = document.createElement("div");
  toast.id = "ics-drop-toast";
  document.body.appendChild(toast);

  /* ---------- Theme detection ---------- */
  function detectTheme() {
    const bg = getComputedStyle(document.body).backgroundColor;
    const match = bg.match(/\d+/g);
    if (match) {
      const [r, g, b] = match.map(Number);
      // Relative luminance: light if > 128
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      overlay.classList.toggle("light", luminance > 128);
    }
  }

  // Detect on load and watch for theme changes (Google Calendar toggles body styles)
  detectTheme();
  new MutationObserver(detectTheme).observe(document.body, {
    attributes: true,
    attributeFilter: ["style", "class"],
  });

  /* ---------- Toast helper ---------- */
  let toastTimer;
  function showToast(message, type) {
    clearTimeout(toastTimer);
    toast.textContent = message;
    toast.className = type;
    requestAnimationFrame(() => toast.classList.add("show"));
    toastTimer = setTimeout(() => toast.classList.remove("show"), 4000);
  }

  /* ---------- Spring physics ---------- */
  // Outside: stiffer spring, overlay is attracted toward cursor
  // Inside: looser spring, overlay follows cursor gently
  const STIFFNESS_OUTSIDE = 0.045;
  const STIFFNESS_INSIDE = 0.025;
  const DAMPING_OUTSIDE = 0.82;
  const DAMPING_INSIDE = 0.85;
  const ATTRACT_STRENGTH = 0.2;  // how strongly overlay pulls toward cursor when outside
  const FOLLOW_STRENGTH = 0.12;  // how much overlay follows cursor when inside
  const EPSILON = 0.05;

  let springX = 0, springY = 0;
  let velX = 0, velY = 0;
  let targetX = 0, targetY = 0;
  let isHovering = false;
  let animFrameId = null;

  function springTick() {
    const stiffness = isHovering ? STIFFNESS_INSIDE : STIFFNESS_OUTSIDE;
    const damping = isHovering ? DAMPING_INSIDE : DAMPING_OUTSIDE;

    const dx = targetX - springX;
    const dy = targetY - springY;
    velX += dx * stiffness;
    velY += dy * stiffness;
    velX *= damping;
    velY *= damping;
    springX += velX;
    springY += velY;

    overlay.style.translate = `${springX}px ${springY}px`;

    // Keep animating if still moving
    if (Math.abs(velX) > EPSILON || Math.abs(velY) > EPSILON ||
        Math.abs(dx) > EPSILON || Math.abs(dy) > EPSILON) {
      animFrameId = requestAnimationFrame(springTick);
    } else {
      animFrameId = null;
    }
  }

  function startSpring() {
    if (!animFrameId) animFrameId = requestAnimationFrame(springTick);
  }

  function resetSpring() {
    targetX = 0;
    targetY = 0;
    startSpring();
  }

  /* ---------- Drag state ---------- */
  let dragCounter = 0;

  function showOverlay() {
    overlay.classList.add("visible");
    startSpring();
  }

  function hideOverlay() {
    overlay.classList.remove("visible", "hovering");
    isHovering = false;
    resetSpring();
  }

  document.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragCounter++;
    if (dragCounter === 1) showOverlay();
  });

  document.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dragCounter--;
    if (dragCounter === 0) hideOverlay();
  });

  document.addEventListener("dragover", (e) => {
    e.preventDefault();

    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;

    // Check if cursor is inside overlay bounds
    const rect = overlay.getBoundingClientRect();
    const inside = e.clientX >= rect.left && e.clientX <= rect.right &&
                   e.clientY >= rect.top && e.clientY <= rect.bottom;

    if (inside !== isHovering) {
      isHovering = inside;
      overlay.classList.toggle("hovering", inside);
    }

    if (inside) {
      // Inside: overlay follows cursor gently
      targetX = (e.clientX - cx) * FOLLOW_STRENGTH;
      targetY = (e.clientY - cy) * FOLLOW_STRENGTH;
    } else {
      // Outside: overlay is attracted toward the cursor (magnetic pull)
      // Direction from overlay center toward cursor
      const overlayMidX = (rect.left + rect.right) / 2;
      const overlayMidY = (rect.top + rect.bottom) / 2;
      const dirX = e.clientX - overlayMidX;
      const dirY = e.clientY - overlayMidY;
      targetX = dirX * ATTRACT_STRENGTH;
      targetY = dirY * ATTRACT_STRENGTH;
    }

    startSpring();
  });

  document.addEventListener("drop", (e) => {
    e.preventDefault();
    dragCounter = 0;
    hideOverlay();

    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    for (const file of files) {
      processFile(file);
    }
  });

  /* ---------- File processing ---------- */
  function processFile(file) {
    if (!file.name.toLowerCase().endsWith(".ics")) {
      showToast(`"${file.name}" is not an .ics file.`, "error");
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const events = parseICS(reader.result);
        if (events.length === 0) {
          showToast(`No events found in "${file.name}".`, "error");
          return;
        }
        chrome.runtime.sendMessage(
          { action: "importEvents", events, fileName: file.name },
          (resp) => {
            if (chrome.runtime.lastError) {
              showToast(chrome.runtime.lastError.message, "error");
              return;
            }
            if (resp.success) {
              const n = resp.imported;
              showToast(
                `Imported ${n} event${n !== 1 ? "s" : ""} from ${file.name}.`,
                "success"
              );
              // Reload so Google Calendar fetches the newly imported events
              setTimeout(() => location.reload(), 1000);
            } else {
              showToast(resp.error || "Import failed.", "error");
            }
          }
        );
      } catch (err) {
        showToast(`Parse error: ${err.message}`, "error");
      }
    };
    reader.onerror = () =>
      showToast(`Failed to read "${file.name}".`, "error");
    reader.readAsText(file);
  }

  /* ---------- ICS parsing (uses vendored ICAL global) ---------- */
  function parseICS(text) {
    const jcal = ICAL.parse(text);
    const comp = new ICAL.Component(jcal);

    // Register VTIMEZONE components so ical.js resolves TZIDs on events
    for (const vtz of comp.getAllSubcomponents("vtimezone")) {
      const tz = new ICAL.Timezone(vtz);
      ICAL.TimezoneService.register(tz.tzid, tz);
    }

    const vevents = comp.getAllSubcomponents("vevent");
    return vevents.map((ve) => parseVEvent(new ICAL.Event(ve)));
  }

  function parseVEvent(event) {
    const result = {
      iCalUID: event.uid,
      summary: event.summary || "(No title)",
      description: event.description || "",
      location: event.location || "",
      start: formatDateTime(event.startDate),
      end: formatDateTime(event.endDate),
    };

    // Recurrence rules
    const comp = event.component;
    const props = [];
    for (const name of ["rrule", "exdate", "rdate"]) {
      for (const prop of comp.getAllProperties(name)) {
        props.push(prop.toICALString());
      }
    }
    if (props.length > 0) result.recurrence = props;

    return result;
  }

  function formatDateTime(icalTime) {
    if (!icalTime) return {};
    if (icalTime.isDate) {
      // All-day: YYYY-MM-DD
      return { date: icalTime.toString() };
    }
    // Timed event with timezone: send local time + timeZone
    if (icalTime.zone && icalTime.zone !== ICAL.Timezone.utcTimezone) {
      const pad = (n) => String(n).padStart(2, "0");
      const local =
        `${icalTime.year}-${pad(icalTime.month)}-${pad(icalTime.day)}` +
        `T${pad(icalTime.hour)}:${pad(icalTime.minute)}:${pad(icalTime.second)}`;
      return { dateTime: local, timeZone: icalTime.zone.tzid };
    }
    // UTC or no timezone
    return { dateTime: icalTime.toJSDate().toISOString() };
  }
})();
